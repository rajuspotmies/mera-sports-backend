import express from "express";
import {
    updateInstituteProfile,
    requestBulkApproval,
    cancelBulkApproval,
    getApprovalStatus,
    finalizeBulkImport
} from "../controllers/instituteController.js";
import {
    getRoster,
    updateRosterPlayer,
    removeRosterPlayer,
    lookupPlayer,
    invitePlayer,
    searchPlayers
} from "../controllers/instituteRosterController.js";
import {
    createEntryOrder,
    downloadEntryReceipt,
    downloadPaymentReceipts,
    getEntries,
    getEntryEvents,
    getEntryOptions,
    getEntryOrderStatus,
    quoteEntries,
    submitQrEntries,
    uploadEntryDocument,
    verifyEntryPayment
} from "../controllers/instituteEntryController.js";
import { requestCancellations, withdrawCancellation } from "../controllers/entryRefundController.js";
import { verifyInstitute } from "../middleware/rbacMiddleware.js";

const router = express.Router();

// 1. PUT /api/institute/profile
router.put("/profile", verifyInstitute, updateInstituteProfile);

// 2. POST /api/institute/request-bulk-approval
router.post("/request-bulk-approval", verifyInstitute, requestBulkApproval);

// 2b. DELETE /api/institute/cancel-approval
router.delete("/cancel-approval", verifyInstitute, cancelBulkApproval);

// 2c. GET /api/institute/approval-status
router.get("/approval-status", verifyInstitute, getApprovalStatus);

// 3. POST /api/institute/bulk-import-finalize
router.post("/bulk-import-finalize", verifyInstitute, finalizeBulkImport);

// 4. GET /api/institute/approved-players
router.get("/approved-players", verifyInstitute, getRoster);

// 5. The account's player list: edit, remove, add an existing player
router.put("/players/:id", verifyInstitute, updateRosterPlayer);
router.delete("/players/:id", verifyInstitute, removeRosterPlayer);
router.post("/players/search", verifyInstitute, searchPlayers);
router.post("/players/lookup", verifyInstitute, lookupPlayer);
router.post("/players/invite", verifyInstitute, invitePlayer);

// 6. Entering the listed players in events, and what has been entered
router.get("/entries", verifyInstitute, getEntries);
router.get("/entries/events", verifyInstitute, getEntryEvents);
router.post("/entries/options", verifyInstitute, getEntryOptions);
router.post("/entries/quote", verifyInstitute, quoteEntries);
router.post("/entries/document", verifyInstitute, uploadEntryDocument);
router.post("/entries/qr", verifyInstitute, submitQrEntries);
router.post("/entries/cancel", verifyInstitute, requestCancellations);
router.post("/entries/cancel/:id/withdraw", verifyInstitute, withdrawCancellation);
router.post("/entries/order", verifyInstitute, createEntryOrder);
router.post("/entries/verify", verifyInstitute, verifyEntryPayment);
router.get("/entries/order/:orderId", verifyInstitute, getEntryOrderStatus);
router.get("/entries/receipt/:registrationNo/:playerId", verifyInstitute, downloadEntryReceipt);
router.get("/entries/payments/:paymentId/receipts", verifyInstitute, downloadPaymentReceipts);

export default router;
