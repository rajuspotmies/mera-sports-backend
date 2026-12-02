import express from "express";
import {
    addToCart, createCartOrder, getCart, getCartCount, getCartOrderStatus, getMyPayments, removeFromCart, verifyCartPayment,
} from "../controllers/cartController.js";
import { authenticateUser as verifyToken } from "../middleware/authMiddleware.js";

// The logged-in player's own cart.
const router = express.Router();

router.get("/", verifyToken, getCart);
router.get("/count", verifyToken, getCartCount);
router.get("/payments", verifyToken, getMyPayments);
router.post("/", verifyToken, addToCart);
router.post("/checkout", verifyToken, createCartOrder);
router.post("/verify", verifyToken, verifyCartPayment);
router.get("/checkout/:orderId", verifyToken, getCartOrderStatus);
router.delete("/:id", verifyToken, removeFromCart);

export default router;
