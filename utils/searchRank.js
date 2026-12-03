/**
 * Order for player search results: the person whose NAME starts with what was
 * typed comes first, then the deeper matches. The search itself (which rows
 * match at all) is unchanged — this only decides their order.
 *
 * Keep in step with sports-admin-hub/src/lib/searchRank.ts.
 */
const clean = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();

export const OTHER_FIELD_RANK = 4;

/**
 *   0  the full name or Player ID is exactly the search
 *   1  the name starts with it
 *   2  another word of the name (surname), or the Player ID, starts with it
 *   3  the name contains it
 *   4  matched only in another field (email, mobile, city)
 */
export const searchRank = (player, search) => {
    const q = clean(search);
    if (!q) return OTHER_FIELD_RANK;
    const full = clean(`${player?.first_name ?? ""} ${player?.last_name ?? ""}`);
    const names = [full, clean(player?.name)].filter(Boolean);
    const code = clean(player?.player_id);

    if (code === q || names.includes(q)) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (code.startsWith(q) || names.some((n) => n.split(" ").some((w) => w.startsWith(q)))) return 2;
    const words = q.split(" ");
    if (names.some((n) => words.every((w) => n.includes(w)))) return 3;
    return OTHER_FIELD_RANK;
};

/**
 * Sort matched rows by rank; name matches then read alphabetically, the rest
 * keep the order they arrived in (newest first).
 */
export const sortBySearchRank = (players, search) =>
    players
        .map((player, index) => ({
            player,
            index,
            rank: searchRank(player, search),
            name: clean(`${player?.first_name ?? ""} ${player?.last_name ?? ""}`),
        }))
        .sort((a, b) =>
            a.rank - b.rank
            || (a.rank < OTHER_FIELD_RANK ? a.name.localeCompare(b.name) : 0)
            || a.index - b.index)
        .map((entry) => entry.player);
