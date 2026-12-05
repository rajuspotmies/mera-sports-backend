import { supabaseAdmin } from "../config/supabaseClient.js";
import { getManageableEventIds } from "../middleware/eventAccess.js";

const FIELDS = ["dob", "gender", "age"];
const CHUNK = 100;

const baseQuery = ({ field, search }) => {
    let query = supabaseAdmin.from("profile_change_log").select("*", { count: "exact" })
        .order("changed_at", { ascending: false }).order("id", { ascending: false });
    if (field) query = query.eq("field", field);
    if (search) query = query.or(`player_name.ilike.%${search}%,player_code.ilike.%${search}%,changed_by_name.ilike.%${search}%`);
    return query;
};

/** The players of an admin's assigned events: the only ones whose history they may read. */
const scopedPlayerIds = async (adminId) => {
    const eventIds = Array.from(await getManageableEventIds(adminId));
    if (eventIds.length === 0) return [];
    const ids = new Set();
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabaseAdmin
            .from("event_registrations").select("player_id").in("event_id", eventIds).order("id").range(from, from + 999);
        if (error) throw error;
        (data || []).forEach((r) => r.player_id && ids.add(r.player_id));
        if ((data || []).length < 1000) return [...ids];
    }
};

// GET /api/admin/profile-changes?page=&limit=&search=&field=
export const listProfileChanges = async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
        const filters = {
            field: FIELDS.includes(req.query.field) ? req.query.field : null,
            // Characters that would change the meaning of the filter are dropped.
            search: String(req.query.search || "").replace(/[,()*%\\"]/g, " ").trim().slice(0, 60),
        };
        const from = (page - 1) * limit;

        if (req.user.role === "superadmin") {
            const { data, error, count } = await baseQuery(filters).range(from, from + limit - 1);
            if (error) throw error;
            return res.json({ success: true, changes: data || [], total_count: count || 0 });
        }

        const ids = await scopedPlayerIds(req.user.id);
        const rows = [];
        let total = 0;
        for (let i = 0; i < ids.length; i += CHUNK) {
            const { data, error, count } = await baseQuery(filters).in("user_id", ids.slice(i, i + CHUNK)).range(0, from + limit - 1);
            if (error) throw error;
            rows.push(...(data || []));
            total += count || 0;
        }
        rows.sort((a, b) => String(b.changed_at).localeCompare(String(a.changed_at)) || b.id - a.id);
        res.json({ success: true, changes: rows.slice(from, from + limit), total_count: total });
    } catch (err) {
        console.error("PROFILE CHANGE LIST ERROR:", err);
        res.status(500).json({ success: false, message: "Could not load the change history" });
    }
};
