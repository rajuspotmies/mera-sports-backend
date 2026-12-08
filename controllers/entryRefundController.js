/**
 * Cancelling a coach's / institute's entries: the account asks, the admin
 * approves, the fee minus the event's deduction goes back.
 *
 * Off unless the event has institute_cancel_enabled. The last date and the
 * "no draw yet" rule are the ones every cancellation has (loadEntryContext),
 * checked when asked and again when approved.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { getManageableEventIds } from "../middleware/eventAccess.js";
import { createNotification } from "../services/notificationService.js";
import { cancelEntry } from "../utils/entryCancel.js";
import {
    deductionOf, findSentRefund, hasRefunds, methodOf, refundOf, refundView, saveRefund, sendRefund, syncRefunds,
} from "../utils/entryRefunds.js";
import { accountNameOf, hasEntries } from "../utils/instituteAccounts.js";
import { playerName } from "../utils/instituteEntries.js";
import { loadEntryContext } from "../utils/registrationReplace.js";
import { badRequestBody } from "../utils/registrationRules.js";
import { approvedAccount } from "./instituteRosterController.js";

const MAX_AT_ONCE = 100;
// A refund still "processing" with no Razorpay id after this has lost its answer.
const STALE_MS = 2 * 60 * 1000;
const NOT_READY = "This is not available yet. Please try again after the latest update has finished.";
const REG_FIELDS = "id, event_id, player_id, team_id, registration_no, status, categories, amount_paid, transaction_id, entered_by";

const refuse = (res, status, message, code) => res.status(status).json({ success: false, message, code });

const handle = (what, fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (err) {
        if (err?.statusCode && err.statusCode < 500 && err.message) {
            return res.status(err.statusCode).json({ success: false, ...badRequestBody(err) });
        }
        console.error(`${what} ERROR:`, err);
        return refuse(res, 500, "Something went wrong. Please try again.");
    }
};

const one = async (table, id, fields = "*") => {
    const { data, error } = await supabaseAdmin.from(table).select(fields).eq("id", id).maybeSingle();
    // 22P02: not an id at all.
    if (error && error.code !== "22P02") throw error;
    return data || null;
};

const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

// ── The account ─────────────────────────────────────────────────────────────

const forAccount = (what, fn) => handle(what, async (req, res) => {
    if (!(await hasEntries()) || !(await hasRefunds())) return refuse(res, 503, NOT_READY, "REFUNDS_UNAVAILABLE");
    const account = await approvedAccount(req, res);
    if (account) await fn(req, res, account);
});

/** One entry of a request. Returns the row written, or throws why not. */
const ask = async (account, id, reason, events) => {
    const no = (message, code) => Object.assign(new Error(message), { statusCode: 409, code });
    const reg = await one("event_registrations", id, REG_FIELDS);
    if (!reg || String(reg.entered_by) !== String(account.id)) throw no("Entry not found.", "NOT_FOUND");
    if (!events.has(reg.event_id)) events.set(reg.event_id, await one("events", reg.event_id));
    const event = events.get(reg.event_id);
    if (event?.institute_cancel_enabled !== true) {
        throw no("This event does not take cancellations. Contact the organiser.", "CANCEL_NOT_ALLOWED");
    }
    const { label } = await loadEntryContext({ reg, event, action: "cancel" });
    const [player, transaction] = await Promise.all([
        one("users", reg.player_id, "first_name, last_name"),
        reg.transaction_id ? one("transactions", reg.transaction_id, "payment_mode, payment_id") : null,
    ]);
    const paid = Number(reg.amount_paid) || 0;
    const percent = deductionOf(event);
    const refund = refundOf(paid, percent);
    const method = methodOf(transaction, refund);
    const { data, error } = await supabaseAdmin.from("entry_refunds").insert({
        status: "requested",
        method,
        event_id: reg.event_id,
        registration_id: reg.id,
        registration_no: reg.registration_no,
        category_label: label,
        player_name: playerName(player),
        account_id: account.id,
        account_name: accountNameOf(account),
        reason,
        paid_amount: paid,
        deduction_percent: percent,
        refund_amount: refund,
        razorpay_payment_id: method === "online" ? transaction.payment_id || null : null,
    }).select("*").single();
    if (error?.code === "23505") throw no("Cancellation was already asked for this entry.", "REQUEST_PENDING");
    if (error) throw error;
    return { row: data, event };
};

/** POST /api/institute/entries/cancel { entryIds, reason } */
export const requestCancellations = forAccount("ENTRY CANCEL REQUEST", async (req, res, account) => {
    const ids = [...new Set((Array.isArray(req.body?.entryIds) ? req.body.entryIds : []).map(String))];
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (ids.length === 0) return refuse(res, 400, "Choose at least one entry.", "NO_ENTRIES");
    if (ids.length > MAX_AT_ONCE) return refuse(res, 400, `At most ${MAX_AT_ONCE} entries at once.`, "TOO_MANY_ENTRIES");
    if (!reason) return refuse(res, 400, "Give a reason for the cancellation.", "REASON_REQUIRED");

    const events = new Map();
    const asked = [];
    const refused = [];
    for (const id of ids) {
        try {
            asked.push(await ask(account, id, reason, events));
        } catch (err) {
            if (!err?.statusCode || err.statusCode >= 500) throw err;
            refused.push({ entryId: id, message: err.message });
        }
    }

    for (const event of new Set(asked.map((a) => a.event))) {
        if (!event.assigned_to) continue;
        const count = asked.filter((a) => a.event === event).length;
        await createNotification(
            event.assigned_to,
            "Cancellation request",
            `${accountNameOf(account)} asks to cancel ${count} ${count === 1 ? "entry" : "entries"} in ${event.name}.`,
            "info",
            "/coach-entries?tab=cancellations"
        );
    }
    res.json({ success: true, requested: asked.length, refused });
});

/** POST /api/institute/entries/cancel/:id/withdraw */
export const withdrawCancellation = forAccount("ENTRY CANCEL WITHDRAW", async (req, res, account) => {
    const row = await one("entry_refunds", req.params.id);
    if (!row || String(row.account_id) !== String(account.id)) return refuse(res, 404, "Request not found", "NOT_FOUND");
    const { data, error } = await supabaseAdmin.from("entry_refunds")
        .update({ status: "withdrawn", decided_at: new Date().toISOString() })
        .eq("id", row.id).eq("status", "requested").select("id");
    if (error) throw error;
    if (!data?.length) return refuse(res, 409, "The organiser has already answered this request.", "ALREADY_DECIDED");
    res.json({ success: true });
});

// ── The admin ───────────────────────────────────────────────────────────────

const adminView = (r, events) => ({
    ...refundView(r),
    eventId: r.event_id,
    eventName: events.get(String(r.event_id)) || "Event",
    registrationNo: r.registration_no,
    category: r.category_label,
    playerName: r.player_name,
    accountName: r.account_name,
    reason: r.reason,
    paymentId: r.razorpay_payment_id,
    failure: r.failure_reason,
    stuck: r.status === "processing" && !r.razorpay_refund_id
        && Date.now() - new Date(r.claimed_at || 0).getTime() > STALE_MS,
});

/** GET /api/admin/entry-refunds */
export const listEntryRefunds = handle("ENTRY REFUNDS", async (req, res) => {
    if (!(await hasRefunds())) return res.json({ success: true, available: false, refunds: [] });
    // Same scope as the coach entry report.
    const scopedAdminId = req.user?.role === "superadmin" ? req.query.admin_id || null : req.user?.id;
    let eventIds = null;
    if (scopedAdminId) {
        eventIds = Array.from(await getManageableEventIds(scopedAdminId));
        if (eventIds.length === 0) return res.json({ success: true, available: true, refunds: [] });
    }
    const rows = [];
    for (let from = 0; ; from += 1000) {
        let query = supabaseAdmin.from("entry_refunds").select("*").neq("status", "withdrawn");
        if (eventIds) query = query.in("event_id", eventIds);
        const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    await syncRefunds(rows);
    const events = new Map();
    const ids = [...new Set(rows.map((r) => r.event_id))];
    if (ids.length) {
        const { data, error } = await supabaseAdmin.from("events").select("id, name").in("id", ids);
        if (error) throw error;
        (data || []).forEach((e) => events.set(String(e.id), e.name));
    }
    res.json({ success: true, available: true, refunds: rows.map((r) => adminView(r, events)) });
});

const loadFor = async (req, res) => {
    const row = await one("entry_refunds", req.params.id);
    if (!row) refuse(res, 404, "Request not found", "NOT_FOUND");
    return row;
};

/** Move a row on only from the state it was read in; null when someone else did. */
const claim = async (row, fields) => {
    let query = supabaseAdmin.from("entry_refunds").update(fields).eq("id", row.id).eq("status", row.status);
    if (row.status === "processing") query = query.eq("claimed_at", row.claimed_at);
    const { data, error } = await query.select("*");
    if (error) throw error;
    return data?.[0] || null;
};

const answered = (res) => refuse(res, 409, "This request was already answered. Reload the list.", "ALREADY_DECIDED");

/** POST /api/admin/entry-refunds/:id/approve — cancel the entry, then the money. */
export const approveEntryRefund = handle("ENTRY REFUND APPROVE", async (req, res) => {
    const row = await loadFor(req, res);
    if (!row) return;
    if (row.status !== "requested") return answered(res);
    const reg = await one("event_registrations", row.registration_id, REG_FIELDS);
    if (!reg) return refuse(res, 409, "This entry no longer exists. Reject the request.", "ENTRY_CHANGED");

    // Already cancelled: an earlier approval stopped before reaching the money.
    if (reg.status !== "cancelled") {
        const [event, team] = await Promise.all([
            one("events", reg.event_id),
            reg.team_id ? one("player_teams", reg.team_id) : null,
        ]);
        if (!event) return refuse(res, 404, "Event not found", "NOT_FOUND");
        await cancelEntry({
            reg, event, team,
            actorId: req.user.id,
            actorName: req.user.name || req.user.email || null,
            reason: row.reason || "Cancellation requested by the coach / institute",
            by: "admin",
            requestedBy: row.account_name || "your coach / institute",
        });
    }

    const now = new Date().toISOString();
    const status = row.method === "online" ? "processing" : row.method === "qr" ? "due" : "no_refund";
    let updated = await claim(row, { status, decided_by: req.user.id, decided_at: now, claimed_at: now });
    if (!updated) return answered(res);
    if (status === "processing") updated = await sendRefund(updated);
    res.json({ success: true, status: updated.status, failure: updated.failure_reason || null });
});

/** POST /api/admin/entry-refunds/:id/reject { note } — the entry stays. */
export const rejectEntryRefund = handle("ENTRY REFUND REJECT", async (req, res) => {
    const row = await loadFor(req, res);
    if (!row) return;
    if (row.status !== "requested") return answered(res);
    const note = String(req.body?.note || "").trim().slice(0, 500) || null;
    if (!(await claim(row, { status: "declined", decided_by: req.user.id, decision_note: note, decided_at: new Date().toISOString() }))) {
        return answered(res);
    }
    res.json({ success: true });
});

/** POST /api/admin/entry-refunds/:id/retry — send a failed online refund again. */
export const retryEntryRefund = handle("ENTRY REFUND RETRY", async (req, res) => {
    const row = await loadFor(req, res);
    if (!row) return;
    const stuck = row.status === "processing" && !row.razorpay_refund_id
        && Date.now() - new Date(row.claimed_at || 0).getTime() > STALE_MS;
    if (row.method !== "online" || !(row.status === "due" || stuck)) return answered(res);
    const claimed = await claim(row, { status: "processing", claimed_at: new Date().toISOString(), razorpay_refund_id: null });
    if (!claimed) return answered(res);
    const updated = await sendRefund(claimed);
    res.json({ success: true, status: updated.status, failure: updated.failure_reason || null });
});

/** POST /api/admin/entry-refunds/:id/mark-refunded { reference } — paid by hand. */
export const markEntryRefunded = handle("ENTRY REFUND MARK", async (req, res) => {
    const row = await loadFor(req, res);
    if (!row) return;
    if (row.status !== "due") return answered(res);
    const reference = String(req.body?.reference || "").trim().slice(0, 100);
    if (!reference) return refuse(res, 400, "Enter the reference number of the refund.", "REFERENCE_REQUIRED");
    // An online refund that did go through must not be paid a second time.
    if (row.method === "online" && row.razorpay_payment_id) {
        const sent = await findSentRefund(row).catch(() => null);
        if (sent && sent.status !== "due") {
            await saveRefund(row.id, sent);
            return refuse(res, 409, `Razorpay already refunded ${rupees(row.refund_amount)} for this entry. Do not pay it again.`, "ALREADY_REFUNDED");
        }
    }
    const updated = await claim(row, { status: "refunded", refund_reference: reference, failure_reason: null, refunded_at: new Date().toISOString() });
    if (!updated) return answered(res);
    res.json({ success: true, status: "refunded" });
});
