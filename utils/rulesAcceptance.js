/**
 * "Players must accept these rules to register" (events.rules_acceptance_required).
 * Off, or with no rules text, nothing here does anything.
 *
 * The client sends back the text it showed, so what is stored is what the
 * player saw, and a text edited in between is shown again. A payment already
 * made is never refused: those paths only record, they do not assert.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";

const normalize = (value) => String(value || "").replace(/\r\n?/g, "\n").trim();

/** The rules a player has to accept for this event; null when none. */
export const rulesToAccept = (event) =>
    event?.rules_acceptance_required === true ? normalize(event.rules_and_regulations) || null : null;

const hasAccepted = (event, accepted) => normalize(accepted) === rulesToAccept(event);

export const assertRulesAccepted = (event, accepted) => {
    if (!rulesToAccept(event) || hasAccepted(event, accepted)) return;
    const name = event.name || "this event";
    throw Object.assign(
        new Error(accepted
            ? `The rules of ${name} have changed. Please read and accept them again.`
            : `Please read and accept the rules of ${name} to continue.`),
        { statusCode: 400, code: "RULES_NOT_ACCEPTED" }
    );
};

/** Keep the acceptance. Does nothing unless the shown text matches the rules. */
export const recordRulesAcceptance = async (event, userId, accepted, { registrationId = null } = {}) => {
    const text = rulesToAccept(event);
    if (!text || !hasAccepted(event, accepted)) return;
    const { error } = await supabaseAdmin
        .from("rules_acceptances")
        .insert({ user_id: userId, event_id: event.id, registration_id: registrationId, rules_text: text });
    if (error) throw error;
};

/**
 * Add `rules_accepted_at` to registration rows (each with id, event_id,
 * player_id, created_at) for the admin screens: the acceptance given for that
 * entry, else the holder's last one before the entry was made. A failure leaves
 * the rows as they are; the list must still load.
 */
export const withRulesAcceptance = async (rows) => {
    const list = rows || [];
    const eventIds = [...new Set(list.map((r) => r.event_id).filter(Boolean))];
    if (eventIds.length === 0) return list;
    const { data, error } = await supabaseAdmin
        .from("rules_acceptances")
        .select("user_id, event_id, registration_id, accepted_at")
        .in("event_id", eventIds)
        .order("accepted_at", { ascending: false });
    if (error) {
        if (!["42P01", "PGRST205"].includes(error.code)) console.error("Rules acceptance lookup:", error);
        return list;
    }
    if (!data || data.length === 0) return list;

    const forEntry = new Map();
    const byPlayer = new Map();
    for (const a of data) {
        if (a.registration_id) {
            const key = `${a.registration_id}:${a.user_id}`;
            if (!forEntry.has(key)) forEntry.set(key, a.accepted_at);
        } else {
            const key = `${a.event_id}:${a.user_id}`;
            if (!byPlayer.has(key)) byPlayer.set(key, []);
            byPlayer.get(key).push(a.accepted_at);
        }
    }
    return list.map((row) => {
        const made = Date.parse(row.created_at);
        // A coach / institute accepts for the players it enters.
        const at = forEntry.get(`${row.id}:${row.player_id}`)
            || (byPlayer.get(`${row.event_id}:${row.entered_by || row.player_id}`) || []).find((t) => Date.parse(t) <= made);
        return at ? { ...row, rules_accepted_at: at } : row;
    });
};
