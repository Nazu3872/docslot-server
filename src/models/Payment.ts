import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const PAYMENT_RECORD_STATUSES = ["PENDING", "PAID", "FAILED", "CANCELLED"] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

const paymentSchema = new Schema(
  {
    appointment: { type: Schema.Types.ObjectId, ref: "Appointment", required: true },
    patient: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    doctor: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "usd" },
    status: { type: String, enum: PAYMENT_RECORD_STATUSES, default: "PENDING", index: true },
    stripeSessionId: { type: String, default: "", index: true },
    paymentIntentId: { type: String, default: "" },
    transactionId: { type: String, default: "" },
    paidAt: { type: Date, default: null },
    failureReason: { type: String, default: "" },
  },
  { timestamps: true }
);

/** Only one successful payment can ever exist for an appointment. */
paymentSchema.index(
  { appointment: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" } }
);

export type Payment = InferSchemaType<typeof paymentSchema>;
export type PaymentDoc = HydratedDocument<Payment>;

export const PaymentModel = model("Payment", paymentSchema);
