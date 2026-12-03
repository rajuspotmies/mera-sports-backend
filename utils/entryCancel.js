/**
 * Cancel one entry (one event_registrations row): used by the captain, by the
 * admin, and when an admin approves a singles player's request.
 *
 * The row becomes `cancelled`: it frees the place, leaves the draws, and the
 * other entries of the same payment stay. No money moves here.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { createNotification } from "../services/notificationService.js";
import { invalidateDashboardForRegistration } from "./dashboardCache.js";
import { closePendingRequest } from "./pendingRequests.js";
import { loadEntryContext } from "./registrationReplace.js";

const memberList = (team) => {
    if (Array.isArray(team?.members)) return team.members;
    if (typeof team?.members === "string") {
        try { return JSON.parse(team.members); } catch { return []; }
    }
    return [];
};

const httpError = (message, code, statusCode) => Object.assign(new Error(message), { code, statusCode });

/**
 * @param {object} args
 * @param {object} args.reg        the entry
 * @param {object} args.event      the event (select *)
 * @param {object|null} args.team  its team, for a doubles / team entry
 * @param {string} args.actorId    who is cancelling
 * @param {string|null} args.actorName
 * @param {string} args.reason
 * @param {"player"|"admin"} args.by  an admin is not held to the player's last date
 * @param {boolean} [args.requested]  an admin approving what the player asked for
 * @returns {Promise<{ registrationNo: string, category: string }>}
 */
export const cancelEntry = async ({ reg, event, team = null, actorId, actorName = null, reason, by, requested = false }) => {
    const { cat, label } = await loadEntryContext({
        reg, event, action: by === "admin" ? "admin-cancel" : "cancel",
    });

    const { data: change, error: changeError } = await supabaseAdmin
        .from("registration_changes")
        .insert({
            kind: "cancel_entry",
            event_id: reg.event_id,
            registration_id: reg.id,
            registration_no: reg.registration_no,
            category_id: String(cat.id),
            category_label: label,
            from_player_id: reg.player_id,
            reason,
            changed_by: actorId,
            changed_by_name: actorName,
        })
        .select("id").single();
    if (changeError) {
        console.error("registration_changes insert failed:", changeError);
        throw httpError("This cannot be done just now, so nothing was changed. Please try again later.", "HISTORY_UNAVAILABLE", 409);
    }

    // Only if it is still in the state that was checked: an approval or a
    // rejection in between must not be overwritten.
    const { data: updated, error: updateError } = await supabaseAdmin
        .from("event_registrations")
        .update({ status: "cancelled" })
        .eq("id", reg.id)
        .eq("player_id", reg.player_id)
        .eq("status", reg.status)
        .select("id");
    if (updateError || !updated || updated.length === 0) {
        await supabaseAdmin.from("registration_changes").delete().eq("id", change.id);
        if (updateError) throw updateError;
        throw httpError("This entry changed a moment ago. Reload and try again.", "ENTRY_CHANGED", 409);
    }

    await closePendingRequest(reg, { actorId, note: "The entry was cancelled" });

    const memberIds = memberList(team).map((m) => m?.id).filter(Boolean).map(String);
    await Promise.allSettled([
        invalidateDashboardForRegistration({ userId: reg.player_id, teamId: reg.team_id }),
        ...memberIds.map((userId) => invalidateDashboardForRegistration({ userId })),
    ]);

    const eventName = event.name || "the event";
    const what = team ? `"${team.team_name}" in ${eventName} (${label})` : `${eventName} (${label})`;
    const organiser = by === "admin" ? null : event.assigned_to || null;
    await Promise.allSettled([
        createNotification(
            reg.player_id,
            "Entry cancelled",
            requested
                ? `The organiser approved your request: your entry ${what}, registration number ${reg.registration_no}, is cancelled. Any refund is decided by the organiser under the refund policy.`
                : `Your entry ${what}, registration number ${reg.registration_no}, was cancelled${by === "admin" ? " by the organiser" : ""}. Any refund is decided by the organiser under the refund policy.`,
            "warning",
            "/dashboard?tab=events"
        ),
        ...memberIds.map((userId) => createNotification(
            userId,
            "Team entry cancelled",
            `The entry ${what} was cancelled.`,
            "warning",
            "/dashboard?tab=events"
        )),
        ...(organiser ? [createNotification(
            organiser,
            "An entry was cancelled",
            `Registration number ${reg.registration_no}: ${what}, fee ₹${Number(reg.amount_paid) || 0}. Check whether a refund is due.`,
            "info",
            `/events/${reg.event_id}?tab=transactions`
        )] : []),
    ]);

    return { registrationNo: reg.registration_no, category: label };
};
