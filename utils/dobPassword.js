import bcrypt from "bcryptjs";

/** A real date of birth as YYYY-MM-DD, from 1900 to today; otherwise null. */
export const validDob = (value) => {
    const text = String(value || "");
    const date = new Date(`${text}T00:00:00Z`);
    const real = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
    return real && date <= new Date() && date.getUTCFullYear() >= 1900 ? text : null;
};

/** The default password of a player: the date of birth as DDMMYYYY. */
export const dobPassword = (dob) => {
    const [year, month, day] = String(dob).slice(0, 10).split("-");
    return `${day}${month}${year}`;
};

/**
 * Accounts created by mobile OTP have no date of birth yet, so no password.
 * Spread into the update that first fills the date of birth in; an account
 * that already has a password is never touched.
 */
export const firstPassword = async (user, dob) =>
    dob && !user.password ? { password: await bcrypt.hash(dobPassword(dob), 12) } : {};
