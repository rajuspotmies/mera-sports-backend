/**
 * Multi-sport events.
 *
 * An event row either has no `sports` list (a single-sport event, which every
 * rule outside this file keeps treating as before) or a list of
 * `{ key, sport, format, order }`. Each category then names its sport in
 * `sportKey`. A category belongs to exactly one sport and is identified only by
 * its id: two sports may have categories with the same name.
 *
 * Every function here is pure, so the rules can be tested without a database.
 */

/** `events.sport` of a multi-sport event (the column cannot be empty). */
export const MULTI_SPORT_VALUE = "multi-sport";

/** Same values as `events.event_format_type`; "" is knockout. */
export const SPORT_FORMATS = ["", "racket", "pool", "multi_individual"];

export const MIN_SPORTS = 2;
export const MAX_SPORTS = 30;

const KEY_PATTERN = /^[A-Za-z0-9-]{1,40}$/;
const MAX_SPORT_NAME = 60;

export const isMultiSport = (event) => Array.isArray(event?.sports) && event.sports.length > 0;

const text = (value) => String(value ?? "").trim();
const lower = (value) => text(value).toLowerCase();

/** @returns {{ sports: object[] } | { error: string }} */
export const normalizeSports = (input) => {
    if (!Array.isArray(input)) return { error: "Sports must be a list" };
    if (input.length < MIN_SPORTS) return { error: `Add at least ${MIN_SPORTS} sports, or create a single-sport event` };
    if (input.length > MAX_SPORTS) return { error: `An event can have at most ${MAX_SPORTS} sports` };

    const keys = new Set();
    const names = new Set();
    const sports = [];
    for (const [index, item] of input.entries()) {
        if (!item || typeof item !== "object") return { error: "Each sport needs a name and a format" };
        const key = text(item.key);
        const sport = text(item.sport);
        const format = item.format ?? "";
        if (!KEY_PATTERN.test(key)) return { error: "Each sport needs a valid key" };
        if (!sport || sport.length > MAX_SPORT_NAME) return { error: "Each sport needs a name" };
        if (lower(sport) === MULTI_SPORT_VALUE) return { error: "Choose an actual sport" };
        if (!SPORT_FORMATS.includes(format)) return { error: `"${sport}" has an unknown competition format` };
        if (keys.has(key)) return { error: "Two sports have the same key" };
        if (names.has(lower(sport))) return { error: `"${sport}" is added twice` };
        keys.add(key);
        names.add(lower(sport));
        sports.push({ key, sport, format, order: index });
    }
    return { sports };
};

const categoryName = (cat) => text(cat.category || cat.name);

const describe = (cat) =>
    [categoryName(cat) || "Category", text(cat.gender), text(cat.matchType || cat.match_type)].filter(Boolean).join(" · ");

/**
 * Every category has its own id and one sport of the event; a name may repeat in
 * another sport but not inside one.
 * @returns {string|null} what is wrong, or null
 */
export const categoriesError = (sports, categories) => {
    if (!Array.isArray(categories) || categories.length === 0) return "Add categories for each sport";
    const sportByKey = new Map(sports.map((s) => [s.key, s]));
    const ids = new Set();
    const identities = new Set();
    const used = new Set();

    for (const cat of categories) {
        if (!cat || typeof cat !== "object") return "Every category needs an id and a sport";
        const id = text(cat.id);
        if (!id) return `"${describe(cat)}" has no id`;
        // "<id>_R2" addresses one round of a category.
        if (/_(?:HR|R)\d+$/i.test(id)) return `"${describe(cat)}" has an id that is reserved for rounds`;
        if (ids.has(id)) return `Two categories share the id of "${describe(cat)}"`;
        ids.add(id);

        const sport = sportByKey.get(text(cat.sportKey));
        if (!sport) return `"${describe(cat)}" is not linked to a sport of this event`;
        used.add(sport.key);

        const identity = [sport.key, lower(categoryName(cat)), lower(cat.gender), lower(cat.matchType || cat.match_type)].join("|");
        if (identities.has(identity)) return `"${describe(cat)}" appears twice under ${sport.sport}`;
        identities.add(identity);
    }

    const empty = sports.find((s) => !used.has(s.key));
    return empty ? `Add at least one category for ${empty.sport}` : null;
};

/**
 * Changes an edit may not make once a sport or category holds competition data
 * or registrations.
 *
 * @param {object} args
 * @param {object[]} args.currentSports
 * @param {object[]} args.nextSports
 * @param {object[]} args.currentCategories
 * @param {object[]} args.nextCategories
 * @param {Set<string>} args.busyCategoryIds ids with registrations, draws, matches or league data
 * @returns {string|null}
 */
export const changeError = ({ currentSports, nextSports, currentCategories, nextCategories, busyCategoryIds }) => {
    const current = Array.isArray(currentCategories) ? currentCategories.filter((c) => c && typeof c === "object") : [];
    const next = new Map((nextCategories || []).map((c) => [text(c?.id), c]));
    const nextByKey = new Map(nextSports.map((s) => [s.key, s]));

    for (const cat of current) {
        const id = text(cat.id);
        if (!busyCategoryIds.has(id)) continue;
        const after = next.get(id);
        if (!after) return `"${describe(cat)}" cannot be removed: it has registrations, draws or matches`;
        if (text(after.sportKey) !== text(cat.sportKey)) {
            return `"${describe(cat)}" cannot move to another sport: it has registrations, draws or matches`;
        }
    }

    for (const sport of currentSports) {
        const inUse = current.some((c) => text(c.sportKey) === sport.key && busyCategoryIds.has(text(c.id)));
        if (!inUse) continue;
        const after = nextByKey.get(sport.key);
        if (!after) return `${sport.sport} cannot be removed: it has registrations, draws or matches`;
        if (lower(after.sport) !== lower(sport.sport)) return `${sport.sport} cannot be changed to another sport: it already has data`;
        if (after.format !== sport.format) return `The format of ${sport.sport} cannot change: it already has data`;
    }
    return null;
};

/** The category id a stored draw, league or match key belongs to ("<id>_R2" -> "<id>"). */
export const baseCategoryId = (key) => text(key).replace(/_(?:HR|R)\d+$/i, "");

/** Request fields that name a category by its text. */
const LABEL_FIELDS = ["categoryLabel", "categoryName", "category_name", "category"];

/** "table tennis" -> "Table Tennis". */
export const sportTitle = (sport) => text(sport).replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Every category of a multi-sport event carries its sport's name (`sportName`),
 * so registrations, receipts and lists can name it without reading the event.
 */
export const withSportNames = (categories, sports) => {
    const names = new Map((sports || []).map((s) => [s.key, sportTitle(s.sport)]));
    return (categories || []).map((cat) => {
        const sportName = names.get(text(cat?.sportKey));
        return sportName ? { ...cat, sportName } : cat;
    });
};

/** "Badminton · U-15" for a category of a multi-sport event, else the label as it is. */
export const withSport = (category, label) =>
    category && typeof category === "object" && category.sportName ? `${category.sportName} · ${label}` : label;

/**
 * A registration row of a multi-sport event, with `events.sport` naming the
 * sports it entered instead of "multi-sport". Other rows are returned as they are.
 */
export const withEnteredSports = (registration) => {
    if (registration?.events?.sport !== MULTI_SPORT_VALUE) return registration;
    const cats = Array.isArray(registration.categories) ? registration.categories : [];
    const names = [...new Set(cats.map((c) => c?.sportName).filter(Boolean))];
    return names.length > 0 ? { ...registration, events: { ...registration.events, sport: names.join(", ") } } : registration;
};

/** True when `key` is a category of the event, or a round of one. */
export const isEventCategoryKey = (categories, key) => {
    const base = baseCategoryId(key);
    return Boolean(base) && (categories || []).some((c) => text(c?.id) === base);
};

/**
 * A competition request of a multi-sport event names its category by id only.
 * Two sports may share a category name, so a name is never used to find data.
 *
 * @param {object[]} categories the event's categories
 * @param {unknown} categoryId the id the request carries, if any
 * @param {object[]} sources request objects (body, query) that may name a category
 * @param {{ required: boolean }} options whether the request must name a category
 * @returns {{ id: string|null } | { error: string }}
 */
export const requestCategory = (categories, categoryId, sources, { required }) => {
    const id = text(categoryId);
    if (!id) {
        const named = sources.some((source) => LABEL_FIELDS.some((field) => text(source?.[field])));
        return required || named ? { error: "Choose the category by its id" } : { id: null };
    }
    return isEventCategoryKey(categories, id) ? { id } : { error: "This category is not part of the event" };
};

/**
 * A copy of `source` in which every category name is replaced by the id. The
 * controllers fall back to the name when an id owns no data; with the two equal,
 * that fallback can only ever find this category's own rows.
 */
export const withIdAsLabel = (source, id) => {
    const copy = { ...(source || {}) };
    for (const field of LABEL_FIELDS) {
        if (copy[field] !== undefined) copy[field] = id;
    }
    return copy;
};

/** True when a draw row belongs to the category (or one of its rounds). */
export const bracketBelongsTo = (row, categoryId) => {
    const base = baseCategoryId(categoryId);
    return [row?.category_id, row?.category].some((key) => Boolean(key) && baseCategoryId(key) === base);
};
