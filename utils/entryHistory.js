/**
 * What happened to a player's entries, for their dashboard:
 *  - entries they no longer hold because someone replaced them,
 *  - who cancelled the cancelled ones.
 *
 * Read from registration_changes (what was done) and registration_requests
 * (whether the player or captain asked for it). Fail-soft: the dashboard must
 * load even if this cannot be read.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";

const FIELDS = "id, kind, event_id, registration_id, registration_no, category_label, from_player_id, to_player_id, to_player_name, changed_by, created_at";
const EMPTY = { replacedEntries: [], cancelledBy: new Map() };

const rowsOf = ({ data, error }) => {
    if (error) throw error;
    return data || [];
};

/**
 * @param {string} userId
 * @param {Array} registrations  the entries the dashboard already shows
 * @returns {Promise<{ replacedEntries: Array, cancelledBy: Map<string, string> }>}
 *          cancelledBy: registration id -> "Cancelled by you / admin / captain"
 */
export const loadEntryHistory = async (userId, registrations) => {
    try {
        const held = new Set(registrations.map((r) => String(r.id)));
        const cancelled = registrations.filter((r) => r.status === "cancelled");

        const [replacements, cancellations] = await Promise.all([
            supabaseAdmin.from("registration_changes").select(FIELDS)
                .eq("kind", "replace_player").eq("from_player_id", userId)
                .order("created_at", { ascending: false }).then(rowsOf),
            cancelled.length
                ? supabaseAdmin.from("registration_changes").select(FIELDS)
                    .eq("kind", "cancel_entry").in("registration_id", cancelled.map((r) => r.id))
                    .order("created_at", { ascending: false }).then(rowsOf)
                : [],
        ]);

        // An entry the player holds again is shown as the entry itself, and
        // only the latest replacement of one entry is listed.
        const listed = new Set();
        const gone = replacements.filter((c) => {
            const key = String(c.registration_id || c.id);
            if (held.has(key) || listed.has(key)) return false;
            listed.add(key);
            return true;
        });

        const ids = [...gone, ...cancellations].map((c) => c.registration_id).filter(Boolean);
        const eventIds = [...new Set(gone.map((c) => c.event_id).filter(Boolean))];
        const [requests, events] = await Promise.all([
            ids.length
                ? supabaseAdmin.from("registration_requests")
                    .select("registration_id, kind, requested_by, new_player_id")
                    .eq("status", "approved").in("registration_id", ids).then(rowsOf)
                : [],
            eventIds.length
                ? supabaseAdmin.from("events")
                    .select("id, public_id, name, sport, start_date, end_date, location")
                    .in("id", eventIds).then(rowsOf)
                : [],
        ]);

        // "you" when this player asked, "captain" when their captain did,
        // otherwise the organiser did it on their own.
        const who = (asked) => (!asked ? "admin" : String(asked) === String(userId) ? "you" : "captain");

        const cancelledBy = new Map();
        for (const c of cancellations) {
            const key = String(c.registration_id);
            if (cancelledBy.has(key)) continue;
            const request = requests.find((r) => r.kind === "cancel" && String(r.registration_id) === key);
            // A captain cancels a team entry directly: they are who changed it.
            const direct = String(c.changed_by) === String(c.from_player_id) ? c.changed_by : null;
            cancelledBy.set(key, `Cancelled by ${who(request?.requested_by || direct)}`);
        }

        const eventById = new Map(events.map((e) => [String(e.id), e]));
        const replacedEntries = gone.map((c) => {
            const request = requests.find((r) => r.kind === "replace"
                && String(r.registration_id) === String(c.registration_id)
                && String(r.new_player_id) === String(c.to_player_id));
            return {
                id: `replaced-${c.id}`,
                registration_no: c.registration_no,
                status: "replaced",
                change_label: `Replaced by ${who(request?.requested_by)}`,
                replaced_with: c.to_player_name,
                changed_at: c.created_at,
                created_at: c.created_at,
                categories: c.category_label ? [c.category_label] : [],
                events: eventById.get(String(c.event_id)) || null,
                player_id: userId,
            };
        });

        return { replacedEntries, cancelledBy };
    } catch (err) {
        console.error("ENTRY HISTORY:", err?.message || err);
        return EMPTY;
    }
};
