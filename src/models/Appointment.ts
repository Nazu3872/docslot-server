import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const APPOINTMENT_STATUSES = [
  "PENDING",
  "PAID",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "DECLINED",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const PAYMENT_STATUSES = ["UNPAID", "PAID", "FAILED"] as const;
export type AppointmentPaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Statuses that still hold a time slot. */
export const ACTIVE_SLOT_STATUSES: AppointmentStatus[] = ["PENDING", "PAID", "CONFIRMED", "COMPLETED"];

const historySchema = new Schema(
  {
    status: { type: String, required: true },
    note: { type: String, default: "" },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byRole: { type: String, default: "" },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const appointmentSchema = new Schema(
  {
    patient: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    doctor: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    timeSlot: { type: String, required: true },
    reason: { type: String, default: "", trim: true, maxlength: 500 },
    fee: { type: Number, required: true, min: 0 }, // saved doctor fee at booking time
    status: { type: String, enum: APPOINTMENT_STATUSES, default: "PENDING", index: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "UNPAID", index: true },
    // true while this appointment occupies the doctor's slot (used by the unique index)
    activeSlot: { type: Boolean, default: true },
    expiresAt: { type: Date, default: null },
    doctorNotes: { type: String, default: "", trim: true, maxlength: 1000 },
    paidAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledBy: { type: String, default: "" },
    cancelReason: { type: String, default: "" },
    paymentIntentId: { type: String, default: "" },
    transactionId: { type: String, default: "" },
    statusHistory: { type: [historySchema], default: [] },
  },
  { timestamps: true }
);

/**
 * Business rule enforced by the database: one doctor cannot have two active
 * appointments for the same date and time slot. Even two simultaneous requests
 * cannot both succeed because MongoDB rejects the duplicate key.
 */
appointmentSchema.index(
  { doctor: 1, date: 1, timeSlot: 1 },
  { unique: true, partialFilterExpression: { activeSlot: true } }
);

export type Appointment = InferSchemaType<typeof appointmentSchema>;
export type AppointmentDoc = HydratedDocument<Appointment>;

export const AppointmentModel = model("Appointment", appointmentSchema);
