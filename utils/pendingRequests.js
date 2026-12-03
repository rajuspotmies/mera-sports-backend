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
