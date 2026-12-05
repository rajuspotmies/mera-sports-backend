// The audit trail of date of birth, age and gender changes (profile_change_log),
// shown on the admin Age & Gender page.
import { supabaseAdmin } from "../config/supabaseClient.js";

const day = (value) => (value ? String(value).slice(0, 10) : "");
const plain = (value) => (value === null || value === undefined ? "" : String(value));

const nameOf = (u) => u?.name || `${u?.first_name || ""} ${u?.last_name || ""}`.trim() || null;

const diff = (before, updates) => {
    const changes = [];
    if (updates.dob !== undefined && day(updates.dob) !== day(before?.dob)) {
        changes.push({ field: "dob", old_value: day(before?.dob) || null, new_value: day(updates.dob) || null });
    }
    if (updates.gender !== undefined && plain(updates.gender) !== plain(before?.gender)) {
        changes.push({ field: "gender", old_value: before?.gender || null, new_value: updates.gender || null });
    }
    // An age that follows a new date of birth is not a change of its own.
    if (updates.dob === undefined && updates.age !== undefined && plain(updates.age) !== plain(before?.age)) {
        changes.push({ field: "age", old_value: plain(before?.age) || null, new_value: plain(updates.age) || null });
    }
    return changes;
};

/**
 * Records what a saved update changed. `before` is the row as it was, `by` is
 * who did it ({ id, role }). Call after the save; a failure here is logged and
 * never undoes or blocks it.
 */
export const logProfileChanges = async ({ userId, before, updates, by, source }) => {
    try {
        const changes = diff(before, updates);
        if (changes.length === 0) return;
        const ids = [...new Set([userId, by?.id].filter(Boolean))];
        const { data, error } = await supabaseAdmin.from("users").select("id, player_id, name, first_name, last_name, email").in("id", ids);
        if (error) throw error;
        const people = new Map((data || []).map((u) => [String(u.id), u]));
        const player = people.get(String(userId));
        const actor = people.get(String(by?.id));
        const { error: insertError } = await supabaseAdmin.from("profile_change_log").insert(changes.map((change) => ({
            ...change,
            user_id: userId,
            player_code: player?.player_id || null,
            player_name: nameOf(player),
            changed_by: by?.id || null,
            changed_by_name: nameOf(actor) || actor?.email || null,
            changed_by_role: by?.role || "player",
            source,
        })));
        if (insertError) throw insertError;
    } catch (err) {
        console.error("PROFILE CHANGE LOG ERROR:", userId, source, err?.message || err);
    }
};
