import assert from "node:assert/strict";
import { test } from "node:test";
import { sortBySearchRank } from "../utils/searchRank.js";

const p = (first_name, last_name, player_id = "P0") => ({ first_name, last_name, player_id });
const names = (list) => list.map((x) => `${x.first_name} ${x.last_name}`);

test("a name starting with the search comes before deeper matches", () => {
    const newestFirst = [
        p("Jahnavipriya", "Geddada"), // matched on another field only
        p("Abishek", "Challa"),
        p("Omkar", "Potnuru"),
        p("Ravi", "Kumar"),
        p("Kiran", "Rao"),
        p("Karthik", "S"),
    ];
    assert.deepEqual(names(sortBySearchRank(newestFirst, "k")), [
        "Karthik S", "Kiran Rao", // first name starts with it
        "Ravi Kumar",             // surname starts with it
        "Abishek Challa", "Omkar Potnuru", // contains it
        "Jahnavipriya Geddada",
    ]);
});

test("an exact Player ID is first", () => {
    const list = [p("A", "B", "P56380"), p("C", "D", "P5638")];
    assert.equal(sortBySearchRank(list, "p5638")[0].player_id, "P5638");
});
