/**
 * What follows once entries are written, by whichever path (online, QR, cart):
 *   - a category pushed over its openings is reported to the organiser (a
 *     payment already taken is never refused, so this can happen when the last
 *     places go while someone is paying)
 *   - the same categories leave the player's cart
 * Never throws and never delays the registration.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { createNotification } from "../services/notificationService.js";
import { categoryLabel, countCategoryEntries, loadActiveEventEntries, normalizeEventCategories } from "./registrationRules.js";

const categoryIdsOf = (groups) => [...new Set(
    (groups || []).flatMap((g) => (g.categories || []).map((c) => String(c?.id ?? ""))).filter(Boolean)
)];

const flagOverLimit = async (eventId, categoryIds, registrationNo) => {
    const { data: event, error } = await supabaseAdmin.from("events").select("*").eq("id", eventId).maybeSingle();
    if (error || !event?.assigned_to) return;
    const limited = normalizeEventCategories(event).filter((c) => c.openings && categoryIds.includes(String(c.id)));
    if (limited.length === 0) return;
    const active = await loadActiveEventEntries(event);
    for (const cat of limited) {
        const taken = countCategoryEntries(active, cat);
        if (taken <= cat.openings) continue;
        await createNotification(
            event.assigned_to,
            "Category over its limit",
            `${event.name}: "${categoryLabel(cat)}" now has ${taken} entries for ${cat.openings} places (latest registration ${registrationNo}). Keep it, or cancel it and refund.`,
            "warning",
            `/events/${event.id}?tab=transactions`
        );
    }
};

const clearCart = async (userId, eventId, categoryIds) => {
    const { error } = await supabaseAdmin
        .from("cart_items").delete()
        .eq("user_id", userId).eq("event_id", eventId).in("category_id", categoryIds);
    // Missing table (migration not run yet) is nothing to clear.
    if (error && !["42P01", "PGRST205"].includes(error.code)) console.warn("Cart clean-up failed:", error.message);
};

export const afterEntriesRecorded = async ({ userId, eventId, groups, registrationNo }) => {
    try {
        const ids = categoryIdsOf(groups);
        if (ids.length === 0) return;
        await Promise.allSettled([
            flagOverLimit(eventId, ids, registrationNo),
            clearCart(userId, eventId, ids),
        ]);
    } catch (err) {
        console.warn("After-registration checks failed:", err?.message || err);
    }
};
