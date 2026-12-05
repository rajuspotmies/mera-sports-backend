/**
 * The one summary a coach / institute gets about entries it paid for: on
 * submitting, and when the organiser approves or rejects them. Players get the
 * usual messages of their own. Never throws.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { accountNameOf } from "./instituteAccounts.js";
import { sendAccountEntrySummary } from "./mailer.js";

const HEADINGS = {
    confirmed: ["Entries confirmed", "These entries are paid and confirmed."],
    pending: ["Entries received (pending verification)", "We received these entries. The organiser will check your payment."],
    verified: ["Entries approved", "The organiser verified your payment. These entries are confirmed."],
    rejected: ["Entries rejected", "The organiser rejected the payment for these entries. Please contact the organiser."],
};

const categoriesText = (categories) => (Array.isArray(categories) ? categories : [categories])
    .map((c) => (c && typeof c === "object" ? `${c.sportName ? `${c.sportName}: ` : ""}${c.name}${c.gender ? ` (${c.gender})` : ""}${c.matchType ? ` ${c.matchType}` : ""}` : String(c ?? "")))
    .join(", ");

/**
 * @param {object} args
 * @param {string} args.accountId
 * @param {string[]} args.registrationIds  rows of this account to report
 * @param {"confirmed"|"pending"|"verified"|"rejected"} args.kind
 * @param {string|null} [args.reference]
 */
export const sendEntrySummary = async ({ accountId, registrationIds, kind, reference = null }) => {
    try {
        if (!accountId || !registrationIds?.length) return;
        const { data: account } = await supabaseAdmin.from("users").select("email, name, institute_name").eq("id", accountId).maybeSingle();
        if (!account?.email) return;
        const rows = [];
        for (let i = 0; i < registrationIds.length; i += 100) {
            const { data, error } = await supabaseAdmin.from("event_registrations")
                .select("id, event_id, player_id, registration_no, categories, amount_paid")
                .in("id", registrationIds.slice(i, i + 100)).eq("entered_by", accountId);
            if (error) throw error;
            rows.push(...(data || []));
        }
        if (rows.length === 0) return;
        const [{ data: players }, { data: events }] = await Promise.all([
            supabaseAdmin.from("users").select("id, first_name, last_name").in("id", [...new Set(rows.map((r) => r.player_id))]),
            supabaseAdmin.from("events").select("id, name").in("id", [...new Set(rows.map((r) => r.event_id))]),
        ]);
        const nameOf = new Map((players || []).map((p) => [String(p.id), `${p.first_name || ""} ${p.last_name || ""}`.trim()]));
        const eventOf = new Map((events || []).map((e) => [String(e.id), e.name]));
        const [heading, intro] = HEADINGS[kind] || HEADINGS.confirmed;
        await sendAccountEntrySummary(account.email, {
            accountName: accountNameOf(account),
            heading,
            intro,
            reference,
            amount: rows.reduce((sum, r) => sum + (Number(r.amount_paid) || 0), 0),
            lines: rows.map((r) => ({
                playerName: nameOf.get(String(r.player_id)) || "Player",
                eventName: eventOf.get(String(r.event_id)) || "Event",
                categories: categoriesText(r.categories),
                registrationNo: r.registration_no,
                amount: Number(r.amount_paid) || 0,
            })),
        });
    } catch (err) {
        console.error("Account entry summary failed:", err?.message || err);
    }
};
