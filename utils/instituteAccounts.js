import { supabaseAdmin } from "../config/supabaseClient.js";

/**
 * The institute portal has two kinds of account: institute head and coach.
 * Both have the role "institutehead" and work the same way; only
 * users.account_type tells them apart. Empty means institute head, which is
 * what every account created before coaches existed is.
 */
export const ACCOUNT_TYPES = ["institute", "coach"];

export const accountTypeOf = (user) => (user?.account_type === "coach" ? "coach" : "institute");

/** The two fields both sites read from an account. */
export const accountFields = (user) => ({
    accountType: accountTypeOf(user),
    academyName: accountTypeOf(user) === "coach" ? user?.academy_name || "" : "",
});

/** The name an account goes by (also written on the players it imports). */
export const accountNameOf = (user) => user?.institute_name || user?.name || "";

/** PostgREST / Postgres saying a column does not exist (yet). */
export const isMissingColumn = (error) => error?.code === "42703" || error?.code === "PGRST204";

// Entries made by an account need the columns and table of a later migration.
// As with the list table, only a "yes" is remembered.
let entryTables = false;
export const hasEntries = async () => {
    if (entryTables) return true;
    for (const query of [
        supabaseAdmin.from("event_registrations").select("entered_by, entered_by_name").limit(1),
        supabaseAdmin.from("institute_checkouts").select("id").limit(1),
    ]) {
        const { error } = await query;
        if (!error) continue;
        if (isMissingColumn(error) || error.code === "42P01" || error.code === "PGRST205") return false;
        throw error;
    }
    return (entryTables = true);
};

// Player lists live in institute_players. The server can start before that
// migration has run (local runs, a failed migration), and must then keep
// matching by name. Only a "yes" is remembered, so the table is picked up as
// soon as it appears.
let rosterTable = false;
export const hasRoster = async () => {
    if (rosterTable) return true;
    const { error } = await supabaseAdmin.from("institute_players").select("id").limit(1);
    if (!error) return (rosterTable = true);
    if (error.code === "42P01" || error.code === "PGRST205") return false;
    throw error;
};
