// Rules for multi-sport events. Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
    baseCategoryId, bracketBelongsTo, categoriesError, changeError, isMultiSport, normalizeSports,
    requestCategory, withIdAsLabel,
} from "../utils/sportScope.js";

const SPORTS = [
    { key: "bad", sport: "Badminton", format: "racket" },
    { key: "tt", sport: "Table Tennis", format: "racket" },
];
const cat = (id, sportKey, name = "U-15", gender = "Male", matchType = "Singles") => ({ id, sportKey, category: name, gender, matchType });

test("an event without a sports list is a single-sport event", () => {
    for (const event of [undefined, null, {}, { sports: null }, { sports: [] }, { sports: "badminton" }]) {
        assert.equal(isMultiSport(event), false);
    }
    assert.equal(isMultiSport({ sports: SPORTS }), true);
});

test("sports are cleaned and ordered", () => {
    const { sports } = normalizeSports([{ key: "bad", sport: " Badminton ", format: "racket", junk: 1 }, { key: "swim", sport: "Swimming", format: "multi_individual" }]);
    assert.deepEqual(sports, [
        { key: "bad", sport: "Badminton", format: "racket", order: 0 },
        { key: "swim", sport: "Swimming", format: "multi_individual", order: 1 },
    ]);
});

test("invalid sport lists are refused", () => {
    const bad = [
        null,
        [SPORTS[0]],
        [SPORTS[0], { key: "bad", sport: "Chess", format: "" }],
        [SPORTS[0], { key: "x", sport: "badminton", format: "" }],
        [SPORTS[0], { key: "x", sport: "", format: "" }],
        [SPORTS[0], { key: "a_b", sport: "Chess", format: "" }],
        [SPORTS[0], { key: "x", sport: "Chess", format: "swiss" }],
        [SPORTS[0], { key: "x", sport: "multi-sport", format: "" }],
    ];
    for (const input of bad) assert.ok(normalizeSports(input).error, JSON.stringify(input));
});

test("the same category name is allowed in two sports", () => {
    assert.equal(categoriesError(SPORTS, [cat("1", "bad"), cat("2", "tt")]), null);
});

test("category problems are refused", () => {
    assert.match(categoriesError(SPORTS, [cat("1", "bad"), cat("2", "bad"), cat("3", "tt")]), /twice/);
    assert.match(categoriesError(SPORTS, [cat("1", "bad"), cat("1", "tt")]), /share the id/);
    assert.match(categoriesError(SPORTS, [cat("1", "bad"), cat("", "tt")]), /no id/);
    assert.match(categoriesError(SPORTS, [cat("1_R2", "bad"), cat("2", "tt")]), /reserved/);
    assert.match(categoriesError(SPORTS, [cat("1", "bad"), cat("2", undefined)]), /not linked/);
    assert.match(categoriesError(SPORTS, [cat("1", "bad")]), /Table Tennis/);
    assert.match(categoriesError(SPORTS, []), /Add categories/);
    assert.match(categoriesError(SPORTS, ["U-15"]), /id and a sport/);
});

test("categories and sports with data are protected", () => {
    const categories = [cat("1", "bad"), cat("2", "tt"), cat("3", "tt", "Open")];
    const change = (overrides, busy = ["1"]) => changeError({
        currentSports: SPORTS, nextSports: SPORTS, currentCategories: categories, nextCategories: categories,
        busyCategoryIds: new Set(busy), ...overrides,
    });
    assert.equal(change({}), null);
    assert.match(change({ nextCategories: categories.slice(1) }), /cannot be removed/);
    assert.match(change({ nextCategories: [cat("1", "tt", "Other"), ...categories.slice(1)] }), /cannot move/);
    assert.match(change({ nextSports: [SPORTS[1]] }), /Badminton cannot be removed/);
    assert.match(change({ nextSports: [{ ...SPORTS[0], format: "pool" }, SPORTS[1]] }), /format of Badminton/);
    assert.match(change({ nextSports: [{ ...SPORTS[0], sport: "Chess" }, SPORTS[1]] }), /another sport/);
    // the sport without data can still be edited, and an unused category removed
    assert.equal(change({ nextSports: [SPORTS[0], { ...SPORTS[1], format: "pool" }], nextCategories: categories.slice(0, 2) }), null);
});

test("round keys belong to their category", () => {
    assert.equal(baseCategoryId("1785400000042_R2"), "1785400000042");
    assert.equal(baseCategoryId("1785400000042_HR3"), "1785400000042");
    assert.equal(baseCategoryId("1785400000042"), "1785400000042");
});

test("a competition request names its category by id", () => {
    const categories = [cat("11", "bad"), cat("22", "tt")];
    const ask = (id, body = {}, required = true) => requestCategory(categories, id, [body, undefined], { required });
    assert.deepEqual(ask("11"), { id: "11" });
    assert.deepEqual(ask("22_R2"), { id: "22_R2" });
    assert.deepEqual(ask("22_HR3"), { id: "22_HR3" });
    // a name, another event's id, or nothing at all is refused
    assert.ok(ask("U-15 - Male - Singles").error);
    assert.ok(ask("99").error);
    assert.ok(ask(undefined).error);
    assert.ok(ask(undefined, { categoryName: "U-15" }, false).error);
    assert.deepEqual(ask(undefined, {}, false), { id: null });
});

test("every category name in a request becomes the id", () => {
    const body = { categoryLabel: "U-15", categoryName: "U-15", published: true };
    assert.deepEqual(withIdAsLabel(body, "11"), { categoryLabel: "11", categoryName: "11", published: true });
    assert.equal(body.categoryLabel, "U-15");
    assert.deepEqual(withIdAsLabel(undefined, "11"), {});
});

test("a draw belongs to one category and its rounds", () => {
    assert.equal(bracketBelongsTo({ category: "11" }, "11"), true);
    assert.equal(bracketBelongsTo({ category: "11_R2" }, "11"), true);
    assert.equal(bracketBelongsTo({ category: "U-15", category_id: "11" }, "11_R2"), true);
    assert.equal(bracketBelongsTo({ category: "22" }, "11"), false);
    assert.equal(bracketBelongsTo({ category: "U-15" }, "11"), false);
});
