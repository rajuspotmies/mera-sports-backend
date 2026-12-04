// Walkover / retired / disqualified results for knockout, league and pool matches.
import { supabaseAdmin } from "../config/supabaseClient.js";
import { invalidateMatchesCache } from "../utils/matchesCache.js";
import {
    OUTCOME_TYPES, entrantId, liveOutcome, markOutcome, outcomeColumns, revertOutcome, settleWalkovers,
} from "../utils/matchOutcome.js";

const MAX_NOTE = 300;

const refuse = (res, message, status = 400) => res.status(status).json({ success: false, message });
const now = () => new Date().toISOString();
const isTeamTieRow = (row) => !row.bracket_match_id && !!(row.player_a?.teamMatchupId || row.player_b?.teamMatchupId);
/** League and pool matches: nothing advances, so only the row is written. */
const isGroupRow = (row) => String(row.round_name || "").trim().toUpperCase() === "LEAGUE";

async function loadMatch(matchId) {
    const { data: row, error } = await supabaseAdmin.from("matches").select("*").eq("id", matchId).maybeSingle();
    if (error) throw error;
    if (!row) return {};
    if (!row.bracket_id || isGroupRow(row)) return { row };
    const { data: bracket, error: bracketError } = await supabaseAdmin
        .from("event_brackets").select("id, mode, bracket_data").eq("id", row.bracket_id).maybeSingle();
    if (bracketError) throw bracketError;
    return { row, bracket: bracket?.mode === "BRACKET" && bracket.bracket_data?.rounds?.length ? bracket : null };
}

const findInBracket = (rounds, id) => {
    for (const [roundIndex, round] of rounds.entries()) {
        const matchIndex = (round?.matches || []).findIndex((m) => String(m?.id) === String(id));
        if (matchIndex >= 0) return { match: round.matches[matchIndex], round, roundIndex, matchIndex };
    }
    return null;
};

async function saveBracket(bracket) {
    const { error } = await supabaseAdmin
        .from("event_brackets")
        .update({ bracket_data: bracket.bracket_data, draw_data: bracket.bracket_data, updated_at: now() })
        .eq("id", bracket.id);
    if (error) throw error;
}

/**
 * Copy bracket matches that changed into `matches`. Rows are only added to a
 * round whose schedule is already generated; otherwise "Generate Matches"
 * creates them later with the same result.
 */
export async function mirrorBracketMatches({ bracket, matchIds, eventId, categoryId }) {
    if (!matchIds.length) return;
    const { data: rows, error } = await supabaseAdmin
        .from("matches").select("id, bracket_match_id, round_name, status").eq("bracket_id", bracket.id);
    if (error) throw error;
    const rounds = bracket.bracket_data.rounds;
    for (const id of matchIds) {
        const found = findInBracket(rounds, id);
        if (!found) continue;
        const { match, round, matchIndex } = found;
        const players = { player_a: entrantId(match.player1) ? match.player1 : null, player_b: entrantId(match.player2) ? match.player2 : null };
        const result = outcomeColumns(match);
        const existing = (rows || []).find((r) => String(r.bracket_match_id || "") === String(id));
        if (existing) {
            // A row that lost its walkover goes back to waiting; a played result is never touched here.
            const reset = !result && !match.winner ? { status: "SCHEDULED", winner: null, score: null } : {};
            const { error: updateError } = await supabaseAdmin
                .from("matches").update({ ...players, ...(result || reset), updated_at: now() }).eq("id", existing.id);
            if (updateError) throw updateError;
        } else if (result && (rows || []).some((r) => r.round_name === round.name)) {
            const { error: insertError } = await supabaseAdmin.from("matches").insert({
                event_id: eventId, category_id: categoryId, bracket_id: bracket.id, bracket_match_id: String(id),
                round_name: round.name, match_index: matchIndex, ...players, ...result,
            });
            if (insertError) throw insertError;
        }
    }
}

/**
 * Called after normal scoring has moved winners forward: someone may now be
 * facing a match where both players were absent.
 */
export async function carryWalkoversForward({ bracket, eventId, categoryId }) {
    const touched = settleWalkovers(bracket?.bracket_data?.rounds);
    if (!touched.length) return;
    await saveBracket(bracket);
    await mirrorBracketMatches({ bracket, matchIds: touched, eventId, categoryId });
}

const parseSets = (value) => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > 9) return null;
    const sets = value.map((s) => ({ player1: Number(s?.player1), player2: Number(s?.player2) }));
    const valid = (n) => Number.isInteger(n) && n >= 0 && n <= 9999;
    return sets.every((s) => valid(s.player1) && valid(s.player2)) ? sets : null;
};

// POST /api/admin/matches/:matchId/outcome
// { type, absentPlayerId } or { type, bothAbsent: true }, optional sets (player1 = player_a) and note
export const recordMatchOutcome = async (req, res) => {
    try {
        const { type, absentPlayerId, bothAbsent, note } = req.body || {};
        if (!OUTCOME_TYPES.includes(type)) return refuse(res, "Choose Walkover, Retired or Disqualified.");
        if (bothAbsent && type === "RETIRED") return refuse(res, "Both players cannot be marked as retired. Choose Walkover or Disqualified.");
        const played = parseSets(type === "WALKOVER" ? [] : req.body?.sets);
        if (!played) return refuse(res, "The scores entered are not valid.");

        const { row, bracket } = await loadMatch(req.params.matchId);
        if (!row) return refuse(res, "Match not found", 404);
        const group = isGroupRow(row);
        if (!group && (!bracket || (!row.bracket_match_id && !isTeamTieRow(row)))) {
            return refuse(res, "Walkover, retired and disqualified are available for knockout, league and pool matches only.");
        }
        if (row.status === "COMPLETED") return refuse(res, "This match already has a result.");

        const rounds = group ? [] : bracket.bracket_data.rounds;
        const found = !group && row.bracket_match_id ? findInBracket(rounds, row.bracket_match_id) : null;
        if (!group && row.bracket_match_id && !found) return refuse(res, "This match is no longer in the bracket. Generate the matches again.");

        const a = entrantId(row.player_a) ? row.player_a : found?.match.player1;
        const b = entrantId(row.player_b) ? row.player_b : found?.match.player2;
        if (!entrantId(a) || !entrantId(b)) return refuse(res, "Both players must be known before this match can be decided.");
        if (found?.match.winner) return refuse(res, "This match already has a result.");

        let side = "BOTH";
        if (!bothAbsent) {
            if (String(absentPlayerId) === entrantId(a)) side = "A";
            else if (String(absentPlayerId) === entrantId(b)) side = "B";
            else return refuse(res, "Choose which player the result applies to.");
        }
        const winnerRowPlayer = side === "A" ? b : side === "B" ? a : null;
        const text = String(note || "").trim().slice(0, MAX_NOTE);
        const score = { sets: played, outcome: { type, side, auto: false, ...(text ? { note: text } : {}) } };

        // Bracket first checks, then the row, so nothing is half written.
        let touched = [];
        if (found) {
            const { match } = found;
            const slotOf = (id) => (entrantId(match.player1) === id ? "player1" : entrantId(match.player2) === id ? "player2" : null);
            const absentSlot = side === "BOTH" ? "both" : slotOf(entrantId(side === "A" ? a : b));
            if (!absentSlot || !slotOf(entrantId(a)) || !slotOf(entrantId(b))) {
                return refuse(res, "The players in this match differ from the bracket. Generate the matches again.");
            }
            markOutcome(match, { type, side: absentSlot });
            const next = match.winnerTo ? findInBracket(rounds, match.winnerTo)?.match : null;
            if (match.winner && next && match.winnerToSlot) {
                next[match.winnerToSlot] = match[match.winner];
                touched.push(String(next.id));
            }
            touched.push(...settleWalkovers(rounds));
        }

        const { data: updated, error } = await supabaseAdmin
            .from("matches")
            .update({
                player_a: a, player_b: b, status: "COMPLETED",
                winner: winnerRowPlayer ? entrantId(winnerRowPlayer) : null,
                score, updated_at: now(),
            })
            .eq("id", row.id).select().single();
        if (error) throw error;

        if (found) {
            await saveBracket(bracket);
            await mirrorBracketMatches({ bracket, matchIds: [...new Set(touched)], eventId: row.event_id, categoryId: row.category_id });
        }

        await invalidateMatchesCache(row.event_id);
        return res.json({ success: true, match: updated });
    } catch (err) {
        console.error("RECORD MATCH OUTCOME ERROR:", err);
        return refuse(res, "Could not save the result. Please try again.", 500);
    }
};

/** A team tie that was already decided is reopened with the match that was undone. */
async function reopenTeamTie(row, bracket) {
    const rounds = bracket.bracket_data.rounds;
    const teams = [row.player_a?.teamId, row.player_b?.teamId].map(String);
    const round = rounds.find((r) => r?.name === row.round_name);
    const tie = (round?.matches || []).find((m) => teams.includes(entrantId(m.player1)) && teams.includes(entrantId(m.player2)));
    if (!tie?.winner) return { ok: true };

    const winnerTeam = entrantId(tie[tie.winner]);
    const next = tie.winnerTo ? findInBracket(rounds, tie.winnerTo) : null;
    if (next) {
        const { data: laterRows, error } = await supabaseAdmin
            .from("matches").select("player_a, player_b").eq("bracket_id", bracket.id).eq("round_name", next.round.name);
        if (error) throw error;
        if ((laterRows || []).some((m) => [m.player_a?.teamId, m.player_b?.teamId].map(String).includes(winnerTeam))) {
            return { ok: false, message: "The winning team's next round is already scheduled, so this cannot be undone." };
        }
    }
    const result = revertOutcome(rounds, tie.id);
    if (result.ok) await saveBracket(bracket);
    return result;
}

// DELETE /api/admin/matches/:matchId/outcome
export const undoMatchOutcome = async (req, res) => {
    try {
        const { row, bracket } = await loadMatch(req.params.matchId);
        if (!row) return refuse(res, "Match not found", 404);
        if (!row.score?.outcome || (!bracket && !isGroupRow(row))) return refuse(res, "There is no walkover, retired or disqualified result to undo.");
        if (row.score.outcome.auto) {
            return refuse(res, "This walkover follows from an earlier match where both players were absent. Undo that match instead.");
        }

        if (isGroupRow(row)) {
            // Nothing moved forward from a league or pool match.
        } else if (isTeamTieRow(row)) {
            const tie = await reopenTeamTie(row, bracket);
            if (!tie.ok) return refuse(res, tie.message);
        } else {
            const rounds = bracket.bracket_data.rounds;
            const found = findInBracket(rounds, row.bracket_match_id);
            let touched = [];
            // The mark is gone if the bracket was rebuilt; then only the row needs reopening.
            if (found && liveOutcome(found.match)) {
                const { data: rows, error } = await supabaseAdmin
                    .from("matches").select("bracket_match_id, status, score").eq("bracket_id", bracket.id);
                if (error) throw error;
                const played = new Set((rows || [])
                    .filter((m) => m.status === "COMPLETED" && !m.score?.outcome?.auto)
                    .map((m) => String(m.bracket_match_id)));
                const result = revertOutcome(rounds, found.match.id, (id) => played.has(id));
                if (!result.ok) return refuse(res, result.message);
                touched = result.touched.filter((id) => id !== String(found.match.id));
                await saveBracket(bracket);
                await mirrorBracketMatches({ bracket, matchIds: touched, eventId: row.event_id, categoryId: row.category_id });
            }
        }

        const { data: updated, error } = await supabaseAdmin
            .from("matches")
            .update({ status: "SCHEDULED", winner: null, score: null, updated_at: now() })
            .eq("id", row.id).select().single();
        if (error) throw error;

        await invalidateMatchesCache(row.event_id);
        return res.json({ success: true, match: updated });
    } catch (err) {
        console.error("UNDO MATCH OUTCOME ERROR:", err);
        return refuse(res, "Could not undo the result. Please try again.", 500);
    }
};
