// One identity per entrant in a knockout draw.
//
// The same person can reach a bracket slot under several ids: the user id, the
// registration row id, the registration number ("REG-…") or the public player
// code ("P1196"). Every "is this player already placed?" check compares ids, so
// two spellings of one person count as two people. On QA event 42 that left a
// 32-player draw showing everyone as unplaced while Round 1 already held them,
// and Auto Seed placed them a second time. Every write from the admin screen is
// passed through here so a slot always stores the canonical id:
//   singles -> users.id, doubles/team registration -> player_teams.id.
// Admin-made doubles pairs ("pair_…") and promoted pool/league entrants that are
// not registrations are left exactly as they are.
import { supabaseAdmin } from "../config/supabaseClient.js";
import { filterRegistrationsForCategory } from "./categoryMatching.js";
import { INACTIVE_STATUS_FILTER } from "./registrationRules.js";

const key = (v) => (v == null ? "" : String(v).trim());

/** Map of every known alias -> canonical entrant id, for one category. */
export const loadEntrantAliases = async (eventId, categoryId, categoryLabel) => {
    const { data, error } = await supabaseAdmin
        .from("event_registrations")
        .select("id, registration_no, player_id, team_id, categories, users:player_id ( id, player_id )")
        .eq("event_id", eventId)
        .not("status", "in", INACTIVE_STATUS_FILTER);
    if (error) throw error;
    const rows = filterRegistrationsForCategory(data || [], categoryId, categoryLabel || "");
    const aliases = new Map();
    for (const reg of rows) {
        const user = Array.isArray(reg.users) ? reg.users[0] : reg.users;
        const canonical = key(reg.team_id) || key(user?.id) || key(reg.player_id);
        if (!canonical) continue;
        const names = [canonical, reg.id, reg.registration_no];
        // A player code identifies the person, which is a team entry only through its member.
        if (!reg.team_id) names.push(user?.player_id, reg.player_id);
        for (const n of names) {
            const k = key(n);
            if (k && !aliases.has(k)) aliases.set(k, canonical);
        }
    }
    return aliases;
};

/** The slot player with its canonical id, or the slot unchanged when it is not a known alias. */
export const canonicalSlot = (slot, aliases) => {
    if (!slot || typeof slot !== "object" || !aliases?.size) return slot;
    const id = key(slot.id ?? slot.player_id);
    if (!id || id.startsWith("pair_")) return slot;
    const canonical = aliases.get(id) || aliases.get(key(slot.playerId));
    return canonical && canonical !== id ? { ...slot, id: canonical } : slot;
};
