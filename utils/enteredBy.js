/**
 * Entries made by a coach or institute head for a player on their list carry
 * event_registrations.entered_by / entered_by_name.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { isMissingColumn } from "./instituteAccounts.js";

/** An account made this entry (the name stays even if the account is gone). */
export const isAccountEntry = (reg) => Boolean(reg?.entered_by || reg?.entered_by_name);

/**
 * registration id -> { id, name } for the entries an account made. Asked for
 * separately so the existing lists never depend on the new columns; a failure
 * only leaves the mark off.
 */
export const loadEnteredBy = async (ids) => {
    const found = new Map();
    const list = [...new Set((ids || []).filter(Boolean))];
    try {
        for (let i = 0; i < list.length; i += 100) {
            const { data, error } = await supabaseAdmin
                .from("event_registrations").select("id, entered_by, entered_by_name").in("id", list.slice(i, i + 100));
            if (error) throw error;
            for (const row of data || []) {
                if (isAccountEntry(row)) found.set(String(row.id), { id: row.entered_by || null, name: row.entered_by_name || "" });
            }
        }
    } catch (err) {
        if (!isMissingColumn(err)) console.warn("Entered-by lookup:", err?.message || err);
    }
    return found;
};

/** Registration list rows with `entered_by` / `entered_by_name` where an account made them. */
export const withEnteredBy = async (rows) => {
    const marks = await loadEnteredBy((rows || []).map((r) => r.id));
    return (rows || []).map((r) => {
        const mark = marks.get(String(r.id));
        return mark ? { ...r, entered_by: mark.id, entered_by_name: mark.name } : r;
    });
};
