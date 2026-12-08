/**
 * Money side of a coach's / institute's cancelled entry (table entry_refunds).
 *
 * Online payments are refunded through Razorpay, one refund per entry, against
 * the one payment that covered them all. QR payments are paid back by hand.
 * Before anything is sent, Razorpay is asked whether this entry was already
 * refunded, so a retry after a lost answer never pays twice.
 */
import Razorpay from "razorpay";
import { supabaseAdmin } from "../config/supabaseClient.js";

const MISSING = ["42P01", "PGRST205"];

// As with the other new tables, only a "yes" is remembered.
let table = false;
export const hasRefunds = async () => {
    if (table) return true;
    const { error } = await supabaseAdmin.from("entry_refunds").select("id").limit(1);
    if (!error) return (table = true);
    if (MISSING.includes(error.code)) return false;
    throw error;
};

export const deductionOf = (event) => Math.min(100, Math.max(0, Number(event?.cancel_deduction_percent) || 0));

export const refundOf = (paid, percent) => Math.round((Number(paid) || 0) * (100 - percent)) / 100;

/** How the money of an entry came in, which is how it goes back. */
export const methodOf = (transaction, refund) => {
    if (!(refund > 0)) return "none";
    return transaction?.payment_mode === "razorpay" ? "online" : "qr";
};

/** What either side is shown about one request. */
export const refundView = (r) => ({
    id: r.id,
    status: r.status,
    method: r.method,
    paid: Number(r.paid_amount) || 0,
    amount: Number(r.refund_amount) || 0,
    percent: Number(r.deduction_percent) || 0,
    reference: r.refund_reference || r.razorpay_refund_id || null,
    note: r.decision_note || null,
    date: r.created_at,
    refundedAt: r.refunded_at || null,
});

const razorpay = () => {
    const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } = process.env;
    if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) throw new Error("Razorpay credentials are not configured");
    return new Razorpay({ key_id: RAZORPAY_KEY_ID, key_secret: RAZORPAY_KEY_SECRET });
};

const reasonOf = (err) => String(err?.error?.description || err?.message || "Razorpay refused the refund").slice(0, 300);

export const saveRefund = async (id, fields) => {
    const { data, error } = await supabaseAdmin.from("entry_refunds").update(fields).eq("id", id).select("*").single();
    if (error) throw error;
    return data;
};

const stateOf = (refund) => {
    const fields = { razorpay_refund_id: refund.id, failure_reason: null };
    if (refund.status === "processed") return { ...fields, status: "refunded", refunded_at: new Date().toISOString() };
    if (refund.status === "failed") return { ...fields, status: "due", failure_reason: "Razorpay could not complete the refund" };
    return { ...fields, status: "processing" };
};

/** A refund already made for this request, if any. */
const findSent = async (client, row) => {
    const list = await client.payments.fetchMultipleRefund(row.razorpay_payment_id, { count: 100 });
    return (list?.items || []).find((r) => r.notes?.entryRefundId === String(row.id) && r.status !== "failed") || null;
};

export const findSentRefund = async (row) => {
    const refund = await findSent(razorpay(), row);
    return refund ? stateOf(refund) : null;
};

/**
 * Send one online refund. The caller has already claimed the row (status
 * "processing"). A refusal leaves it "due", with the reason, to retry.
 */
export const sendRefund = async (row) => {
    try {
        if (!row.razorpay_payment_id) throw new Error("The payment has no Razorpay payment id");
        const client = razorpay();
        const refund = await findSent(client, row) || await client.payments.refund(row.razorpay_payment_id, {
            amount: Math.round(Number(row.refund_amount) * 100),
            notes: { entryRefundId: String(row.id), registrationNo: String(row.registration_no || "") },
        });
        return await saveRefund(row.id, stateOf(refund));
    } catch (err) {
        console.error("Entry refund failed:", row.id, reasonOf(err));
        return saveRefund(row.id, { status: "due", failure_reason: reasonOf(err) });
    }
};

/** Ask Razorpay about refunds it had not finished. Never fails the caller. */
export const syncRefunds = async (rows) => {
    const waiting = rows.filter((r) => r.status === "processing" && r.razorpay_refund_id).slice(0, 20);
    for (const row of waiting) {
        try {
            const fields = stateOf(await razorpay().refunds.fetch(row.razorpay_refund_id));
            if (fields.status !== row.status) Object.assign(row, await saveRefund(row.id, fields));
        } catch (err) {
            console.error("Entry refund status:", row.id, reasonOf(err));
        }
    }
    return rows;
};
