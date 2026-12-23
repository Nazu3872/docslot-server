import { Router, type Request, type Response } from "express";
import type Stripe from "stripe";
import { env } from "../config/env.js";
import { ApiError, asyncHandler, ok, paginationMeta, parsePagination } from "../lib/http.js";
import { finalizeCheckoutSession, markCheckoutFailed } from "../lib/payments.js";
import { requireStripe, stripe } from "../lib/stripe.js";
import { authMiddleware, roleMiddleware } from "../middleware/auth.js";
import { AppointmentModel } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";

export const paymentsRouter = Router();

/** Patient's own payment history. */
paymentsRouter.get(
  "/",
  authMiddleware,
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 8, 50);
    const filter = { patient: req.user!._id };
    const [items, total] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("appointment", "date timeSlot status fee")
        .populate("doctor", "name specialization"),
      PaymentModel.countDocuments(filter),
    ]);
    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

/**
 * Server-side verification endpoint used when Stripe redirects back to the
 * success page. Never trusts the frontend — the session is fetched from
 * Stripe and checked before the appointment becomes PAID.
 */
paymentsRouter.get(
  "/verify",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const sessionId = String(req.query.session_id || "").trim();
    if (!sessionId) throw new ApiError(400, "Missing payment session id.");

    const client = requireStripe();
    const session = await client.checkout.sessions.retrieve(sessionId);
    const appointmentId = session.metadata?.appointmentId;
    if (!appointmentId) throw new ApiError(400, "Payment session is not linked to an appointment.");

    const appointment = await AppointmentModel.findById(appointmentId);
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (req.user!.role !== "admin" && String(appointment.patient) !== String(req.user!._id)) {
      throw new ApiError(403, "You do not have access to this payment.");
    }

    const result = await finalizeCheckoutSession(sessionId);
    const updated = await AppointmentModel.findById(appointmentId)
      .populate("doctor", "name specialization clinic fee")
      .populate("patient", "name email phone");
    ok(res, { ...result, appointment: updated });
  })
);

/**
 * Stripe webhook. Mounted in app.ts with express.raw() so the signature can be
 * verified against the exact request body. Optional backup for the verify route.
 */
export async function stripeWebhookHandler(req: Request, res: Response) {
  if (!stripe || !env.stripeWebhookSecret) {
    res.status(503).json({ success: false, message: "Stripe webhook is not configured." });
    return;
  }
  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    res.status(400).json({ success: false, message: "Missing Stripe signature." });
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, signature, env.stripeWebhookSecret);
  } catch {
    res.status(400).json({ success: false, message: "Invalid Stripe signature." });
    return;
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") await finalizeCheckoutSession(session.id);
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      await markCheckoutFailed(event.data.object as Stripe.Checkout.Session, "Payment failed or expired");
    }
    res.json({ received: true });
  } catch (err) {
    console.error("[stripe-webhook]", err);
    res.status(500).json({ success: false, message: "Webhook handling failed." });
  }
}
