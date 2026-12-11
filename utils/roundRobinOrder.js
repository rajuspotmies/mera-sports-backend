/**
 * Order a group's round-robin pairs so nobody plays back-to-back where it can be avoided.
 *
 * Pairs used to be produced as i<j in a plain double loop, which put player 1 in the
 * first N-1 matches in a row. This picks matches one at a time, preferring in order:
 *   1. neither player was in the previous match (avoid back-to-back);
 *   2. the players who have played the fewest matches so far (keep everyone level);
 *   3. the players who have waited longest since their last match;
 *   4. the original pair order (stable, deterministic output).
 *
 * In very small groups some back-to-back matches cannot be avoided (3 players: every
 * match shares a player with every other), and then the least-bad match is chosen.
 *
 * @param {Array<[string, string]>} pairs player id pairs
 * @returns {Array<[string, string]>} the same pairs, reordered
 */
export function orderRoundRobinPairs(pairs) {
    const remaining = pairs.map((pair, index) => ({ pair, index }));
    const played = new Map();
    const lastSlot = new Map();
    const ordered = [];
    let previous = [];

    while (remaining.length > 0) {
        let bestPos = 0;
        let bestKey = null;
        remaining.forEach((item, pos) => {
            const [a, b] = item.pair;
            const clash = previous.includes(a) || previous.includes(b) ? 1 : 0;
            const load = (played.get(a) || 0) + (played.get(b) || 0);
            const lastA = lastSlot.has(a) ? lastSlot.get(a) : -Infinity;
            const lastB = lastSlot.has(b) ? lastSlot.get(b) : -Infinity;
            const recent = Math.max(lastA, lastB);
            const key = [clash, load, recent, item.index];
            if (!bestKey || compareKeys(key, bestKey) < 0) {
                bestKey = key;
                bestPos = pos;
            }
        });

        const [chosen] = remaining.splice(bestPos, 1);
        const [a, b] = chosen.pair;
        const slot = ordered.length;
        played.set(a, (played.get(a) || 0) + 1);
        played.set(b, (played.get(b) || 0) + 1);
        lastSlot.set(a, slot);
        lastSlot.set(b, slot);
        ordered.push(chosen.pair);
        previous = [a, b];
    }

    return ordered;
}

function compareKeys(x, y) {
    for (let i = 0; i < x.length; i++) {
        if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    }
    return 0;
}
