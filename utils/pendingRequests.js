/**
 * A change made some other way leaves nothing for a waiting request to do:
 * accepting or approving it could only fail. Close it, so it does not sit there.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { createNotification } from "../services/notificationService.js";

/**
 * @param {object} reg        the entry that has just changed
 * @param {object} args
 * @param {string} args.actorId
 * @param {string} args.note        kept on the request
 * @param {string|null} args.tell   message for whoever asked; null = say nothing
 *                                  (they are told about the change itself)
 */
export const closePendingRequest = async (reg, { actorId, note, tell = null }) => {
    const { data, error } = await supabaseAdmin
        .from("registration_requests")
        .update({ status: "withdrawn", decided_by: actorId, decision_note: note, decided_at: new Date().toISOString() })
        .eq("registration_id", reg.id).eq("status", "pending")
        .select("id, requested_by, category_label, registration_no");
    // The entry has already changed: a failure here must not report that it did not.
    if (error) {
        console.error("Could not close the pending request of", reg.id, error);
        return;
    }
    if (!tell) return;
    await Promise.allSettled((data || []).map((r) => createNotification(
        r.requested_by,
        "Your request was closed",
        `${tell} ${r.category_label} (registration number ${r.registration_no}).`,
        "info",
        "/dashboard?tab=events"
    )));
};

const LISTED_REQUEST_FIELDS = "id, registration_id, kind, reason, category_label, registration_no, requested_by_name, new_player_name, new_player_code, created_at";

/**
 * The open requests the admin has to answer (a singles player's cancel or
 * replacement), by registration id. Only a label on the lists: a failure, or
 * the table not existing yet, gives an empty map instead of failing the page.
 * @param {Array<string|number>} ids  registration ids
 * @returns {Promise<Map<string, object>>}
 */
export const loadAdminRequests = async (ids) => {
    const byReg = new Map();
    const wanted = [...new Set((ids || []).filter(Boolean).map(String))];
    try {
        for (let i = 0; i < wanted.length; i += 200) {
            const { data, error } = await supabaseAdmin
                .from("registration_requests")
                .select(LISTED_REQUEST_FIELDS)
                .in("registration_id", wanted.slice(i, i + 200))
                .eq("approver", "admin").eq("status", "pending");
            if (error) throw error;
            (data || []).forEach((r) => byReg.set(String(r.registration_id), r));
        }
    } catch (err) {
        console.warn("Pending requests unavailable:", err?.message || err);
    }
    return byReg;
};

/** Registrations list: `pending_request` on each row that has one. */
export const withPendingRequests = async (rows) => {
    const list = rows || [];
    const byReg = await loadAdminRequests(list.map((r) => r.id));
    if (byReg.size === 0) return list;
    return list.map((r) => (byReg.has(String(r.id)) ? { ...r, pending_request: byReg.get(String(r.id)) } : r));
};

/**
 * Transactions list (one line per payment): `pending_request` on each entry
 * that has one, and every one of them as `pending_requests` on the line.
 */
export const withPaymentPendingRequests = async (lines) => {
    const list = lines || [];
    const byReg = await loadAdminRequests(list.flatMap((l) => l.registration_ids || [l.id]));
    if (byReg.size === 0) return list;
    return list.map((line) => {
        const ids = (line.registration_ids || [line.id]).map(String);
        const requests = ids.filter((id) => byReg.has(id)).map((id) => byReg.get(id));
        if (requests.length === 0) return line;
        return {
            ...line,
            pending_requests: requests,
            entries: (line.entries || []).map((e) => (byReg.has(String(e.id)) ? { ...e, pending_request: byReg.get(String(e.id)) } : e)),
        };
    });
};
