/**
 * Competition requests of a multi-sport event: a category is identified
 * only by its id (rules: utils/sportScope.js). Every guard here does nothing for
 * a single-sport event.
 */
import { supabaseAdmin } from "../config/supabaseClient.js";
import { resolveEventIdByIdentifier } from "../utils/eventResolver.js";
import { bracketBelongsTo, isMultiSport, requestCategory, withIdAsLabel } from "../utils/sportScope.js";

// Whether an event is multi-sport is fixed when it is created (updateEvent
// refuses to change it), so a single-sport event is looked up only once.
const singleSportEvents = new Set();

/** The event row (sports, categories) of a multi-sport event, else null. */
const loadMultiSportEvent = async (identifier, { publicIdentifier = false } = {}) => {
    const key = String(identifier ?? "").trim();
    if (!key || singleSportEvents.has(key)) return null;

    const eventId = publicIdentifier ? await resolveEventIdByIdentifier(key) : key;
    if (eventId === null || eventId === undefined) return null;

    // "*" so this works on a database that does not have the `sports` column yet.
    const { data, error } = await supabaseAdmin.from("events").select("*").eq("id", eventId).maybeSingle();
    if (error) {
        // 22P02: not an event id at all, so there is nothing to protect.
        if (error.code === "22P02") return null;
        throw error;
    }
    if (!data) return null;
    if (!isMultiSport(data)) {
        singleSportEvents.add(key);
        return null;
    }
    return data;
};

const refuse = (res, message) => res.status(400).json({ success: false, message, code: "CATEGORY_ID_REQUIRED" });

const lookupFailed = (res, err) => {
    console.error("SPORT CATEGORY SCOPE ERROR:", err?.message || err);
    return res.status(503).json({ success: false, message: "Could not check the event, please retry" });
};

// Express 5 re-reads `req.query` from the address on every access.
const replaceQuery = (req, query) =>
    Object.defineProperty(req, "query", { value: query, writable: true, configurable: true, enumerable: true });

/**
 * Guard for a route about one event and (usually) one category.
 *
 * @param {object} [options]
 * @param {(req) => unknown} [options.eventId] the event the request is about
 * @param {(req) => unknown} [options.categoryId] the category id the request carries
 * @param {boolean} [options.required] the request must name a category
 * @param {boolean} [options.keepLabels] the name is only shown in a message, never looked up
 * @param {boolean} [options.publicIdentifier] the event is addressed by its public id
 */
export const categoryScope = ({
    eventId = (req) => req.params?.id ?? req.params?.eventId,
    categoryId = (req) => req.params?.categoryId,
    required = true,
    keepLabels = false,
    publicIdentifier = false,
} = {}) => async (req, res, next) => {
    try {
        const event = await loadMultiSportEvent(eventId(req), { publicIdentifier });
        if (!event) return next();

        const query = req.query;
        const result = requestCategory(event.categories, categoryId(req), [req.body, query], { required });
        if (result.error) return refuse(res, result.error);
        if (result.id) {
            const rewrite = (source) => (keepLabels ? { ...source } : withIdAsLabel(source, result.id));
            if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
                req.body = rewrite(req.body);
                if (req.body.categoryId !== undefined) req.body.categoryId = result.id;
            }
            const nextQuery = rewrite(query);
            if (nextQuery.categoryId !== undefined) nextQuery.categoryId = result.id;
            replaceQuery(req, nextQuery);
        }
        return next();
    } catch (err) {
        return lookupFailed(res, err);
    }
};

/**
 * Guard for creating matches by hand (one, or `matches[]`). Each match must name
 * a category of its event, and any draw it asks to join must be that category's.
 * Sets `req.idOnlyEvents` so the controller never borrows another draw.
 */
export const newMatchesScope = async (req, res, next) => {
    try {
        const bulk = Array.isArray(req.body?.matches);
        const matches = bulk ? req.body.matches : [req.body];
        const events = new Map();
        const idOnlyEvents = new Set();
        const wanted = [];
        const scoped = [];

        for (const match of matches) {
            const key = String(match?.event_id ?? "").trim();
            if (key && !events.has(key)) events.set(key, await loadMultiSportEvent(key));
            const event = events.get(key);
            if (!event) {
                scoped.push(match);
                continue;
            }
            const result = requestCategory(event.categories, match.category_id, [match], { required: true });
            if (result.error) return refuse(res, result.error);
            idOnlyEvents.add(key);
            if (match.bracket_id) wanted.push({ eventKey: key, categoryId: result.id, bracketId: String(match.bracket_id) });
            scoped.push({ ...match, category_id: result.id, category_name: result.id });
        }

        if (wanted.length > 0) {
            const { data, error } = await supabaseAdmin
                .from("event_brackets")
                .select("id, event_id, category, category_id")
                .in("id", [...new Set(wanted.map((w) => w.bracketId))]);
            if (error && error.code !== "22P02") throw error;
            const rows = new Map((data || []).map((row) => [String(row.id), row]));
            const foreign = wanted.some((w) => {
                const row = rows.get(w.bracketId);
                return !row || String(row.event_id) !== w.eventKey || !bracketBelongsTo(row, w.categoryId);
            });
            if (foreign) return refuse(res, "That draw belongs to another category");
        }

        if (idOnlyEvents.size > 0) {
            req.idOnlyEvents = idOnlyEvents;
            req.body = bulk ? { ...req.body, matches: scoped } : scoped[0];
        }
        return next();
    } catch (err) {
        return lookupFailed(res, err);
    }
};
