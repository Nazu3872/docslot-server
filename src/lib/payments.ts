import type Stripe from "stripe";
import type { Types } from "mongoose";
import { env } from "../config/env.js";
import { AppointmentModel } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";
import type { UserDoc } from "../models/User.js";
import { ApiError } from "./http.js";
import { requireStripe } from "./stripe.js";

/**
 * PENDING bookings hold their slot for 30 minutes. Once that window passes
 * the appointment is cancelled and the slot is released automatically.
 */
export async function expireStaleAppointments() {
  const now = new Date();
  const stale = await AppointmentModel.find({
    status: "PENDING",
    expiresAt: { $lt: now },
  }).select("_id");

  if (stale.length === 0) return;

  const ids = stale.map((a) => a._id);
  await AppointmentModel.updateMany(
    { _id: { $in: ids }, status: "PENDING" },
    {
      $set: {
        status: "CANCELLED",
        activeSlot: false,
        cancelledBy: "system",
        cancelReason: "Payment window expired",
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          note: "Payment window expired — slot released automatically",
          byRole: "system",
          at: now,
        },
      },
    }
  );
  await PaymentModel.updateMany(
    { appointment: { $in: ids }, status: "PENDING" },
    { $set: { status: "CANCELLED", failureReason: "Checkout session expired" } }
  );
}

/** Creates a Stripe Checkout session for an appointment and stores a PENDING payment row. */
export async function createCheckoutForAppointment(
  appointment: { _id: Types.ObjectId; doctor: Types.ObjectId; date: string; timeSlot: string; fee: number },
  patient: Pick<UserDoc, "_id" | "email" | "name">,
  doctorName: string
): Promise<{ checkoutUrl: string; sessionId: string }> {
  const client = requireStripe();

  // Only one checkout attempt should be open at a time for an appointment.
  await PaymentModel.updateMany(
    { appointment: appointment._id, status: "PENDING" },
    { $set: { status: "CANCELLED", failureReason: "Superseded by a newer checkout session" } }
  );

  const session = await client.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: patient.email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: Math.round(appointment.fee * 100),
          product_data: {
            name: `Consultation — Dr. ${doctorName}`,
            description: `Appointment on ${appointment.date} at ${appointment.timeSlot}`,
          },
        },
      },
    ],
    metadata: {
      appointmentId: String(appointment._id),
      patientId: String(patient._id),
    },
    success_url: `${env.clientUrl}/dashboard/appointments/${String(appointment._id)}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.clientUrl}/dashboard/appointments/${String(appointment._id)}?cancelled=1`,
  });

  if (!session.url) throw new ApiError(502, "Could not start the payment session. Please try again.");

  await PaymentModel.create({
    appointment: appointment._id,
    patient: patient._id,
    doctor: appointment.doctor,
    amount: appointment.fee,
    currency: "usd",
    status: "PENDING",
    stripeSessionId: session.id,
  }).catch(() => null);

  return { checkoutUrl: session.url, sessionId: session.id };
}

export type FinalizeResult = {
  paid: boolean;
  alreadyPaid?: boolean;
  sessionStatus?: string;
};

/**
 * Verifies a Stripe Checkout session with Stripe's API and, only if Stripe
 * says it is paid, moves the appointment from PENDING to PAID. Safe to call
 * more than once (idempotent) — a duplicate cannot create a second paid record.
 */
export async function finalizeCheckoutSession(sessionId: string): Promise<FinalizeResult> {
  const client = requireStripe();
  const session = await client.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });

  const appointmentId = session.metadata?.appointmentId;
  if (!appointmentId) throw new ApiError(400, "Payment session is missing appointment details.");

  const appointment = await AppointmentModel.findById(appointmentId);
  if (!appointment) throw new ApiError(404, "Appointment not found for this payment.");

  if (session.payment_status !== "paid") {
    if (session.status === "expired") {
      await PaymentModel.updateOne(
        { stripeSessionId: session.id, status: "PENDING" },
        { $set: { status: "FAILED", failureReason: "Checkout session expired" } }
      );
    }
    return { paid: false, sessionStatus: session.status ?? undefined };
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || "";

  // 1. Mark this attempt as PAID. The partial unique index on Payment
  //    ({ appointment } where status = "PAID") stops a second successful payment.
  try {
    await PaymentModel.updateOne(
      { stripeSessionId: session.id },
      {
        $set: {
          status: "PAID",
          paidAt: new Date(),
          paymentIntentId,
          transactionId: paymentIntentId || session.id,
          failureReason: "",
        },
      }
    );
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
  }

  // 2. Atomically move the appointment PENDING -> PAID (only once).
  const updated = await AppointmentModel.findOneAndUpdate(
    { _id: appointmentId, status: "PENDING" },
    {
      $set: {
        status: "PAID",
        paymentStatus: "PAID",
        paidAt: new Date(),
        expiresAt: null,
        paymentIntentId,
        transactionId: paymentIntentId || session.id,
      },
      $push: {
        statusHistory: {
          status: "PAID",
          note: "Payment verified with Stripe",
          byRole: "system",
          at: new Date(),
        },
      },
    },
    { new: true }
  );

  if (!updated) {
    const current = await AppointmentModel.findById(appointmentId);
    if (current?.paymentStatus === "PAID") return { paid: true, alreadyPaid: true };
    return { paid: false, sessionStatus: session.status ?? undefined };
  }

  return { paid: true };
}

export async function markCheckoutFailed(session: Stripe.Checkout.Session, reason: string) {
  await PaymentModel.updateOne(
    { stripeSessionId: session.id, status: "PENDING" },
    { $set: { status: "FAILED", failureReason: reason } }
  );
}
