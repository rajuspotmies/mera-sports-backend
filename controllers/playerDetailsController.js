import { resolveEventByIdentifier } from "../utils/eventResolver.js";
import { detailRequirements, loadPlayerDetails, savePlayerDetails } from "../utils/eventPlayerDetails.js";

const fail = (res, err, label) => {
    if (err.statusCode >= 400 && err.statusCode < 500) {
        return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    }
    console.error(`${label}:`, err);
    res.status(500).json({ success: false, message: "Could not load your details. Please try again." });
};

const eventOr404 = async (req, res) => {
    const event = await resolveEventByIdentifier(req.params.eventId, "*");
    if (!event) res.status(404).json({ success: false, message: "Event not found" });
    return event;
};

// GET /api/player/events/:eventId/details
export const getEventDetailsForPlayer = async (req, res) => {
    try {
        const event = await eventOr404(req, res);
        if (event) res.json({ success: true, ...(await loadPlayerDetails(event, req.user.id)) });
    } catch (err) {
        fail(res, err, "PLAYER EVENT DETAILS");
    }
};

// POST /api/player/events/:eventId/details  { tshirtSize?, address? }
export const saveEventDetailsForPlayer = async (req, res) => {
    try {
        const event = await eventOr404(req, res);
        if (!event) return;
        await savePlayerDetails(event, req.user.id, req.body);
        res.json({ success: true, ...(await loadPlayerDetails(event, req.user.id)) });
    } catch (err) {
        fail(res, err, "SAVE PLAYER EVENT DETAILS");
    }
};

// GET /api/player/tshirts?eventIds=1,2  — of those events, the ones with a T-shirt.
export const listMyTshirts = async (req, res) => {
    try {
        const ids = [...new Set(String(req.query.eventIds || "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 50);
        const events = [];
        for (const id of ids) {
            const event = await resolveEventByIdentifier(id, "*");
            if (!event || !detailRequirements(event).tshirt) continue;
            // A finished event has nothing left to show or change.
            if (event.end_date && String(event.end_date).slice(0, 10) < new Date().toISOString().slice(0, 10)) continue;
            const { tshirt } = await loadPlayerDetails(event, req.user.id);
            events.push({ eventId: event.id, eventName: event.name, ...tshirt });
        }
        res.json({ success: true, events });
    } catch (err) {
        fail(res, err, "LIST MY TSHIRTS");
    }
};
