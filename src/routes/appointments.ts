import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError, asyncHandler, escapeRegex, ok, paginationMeta, parsePagination } from "../lib/http.js";
import { createCheckoutForAppointment, expireStaleAppointments } from "../lib/payments.js";
import { authMiddleware, roleMiddleware } from "../middleware/auth.js";
import { AppointmentModel, APPOINTMENT_STATUSES } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";
import { UserModel } from "../models/User.js";
import { isBookableDate, isSlot, PENDING_HOLD_MINUTES } from "../utils/slots.js";

export const appointmentsRouter = Router();
appointmentsRouter.use(authMiddleware);

const DOCTOR_FIELDS = "name email specialization clinic fee experienceYears bio";
const PATIENT_FIELDS = "name email phone";

const createSchema = z.object({
  doctorId: z.string().min(1, "Please choose a doctor."),
  date: z.string().refine(isBookableDate, "Please choose a date within the next 30 days."),
  timeSlot: z.string().refine(isSlot, "Please choose a valid time slot."),
  reason: z.string().trim().max(500, "Reason must be 500 characters or fewer.").optional().default(""),
});

const updateSchema = z.object({
  reason: z.string().trim().max(500, "Reason must be 500 characters or fewer.").optional(),
  date: z.string().refine(isBookableDate, "Please choose a date within the next 30 days.").optional(),
  timeSlot: z.string().refine(isSlot, "Please choose a valid time slot.").optional(),
});

/** Creates a PENDING appointment that holds the slot for 30 minutes, then starts Stripe Checkout. */
appointmentsRouter.post(
  "/",
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    if (!Types.ObjectId.isValid(body.doctorId)) throw new ApiError(404, "Doctor not found.");

    await expireStaleAppointments();

    const doctor = await UserModel.findOne({ _id: body.doctorId, role: "doctor", isBlocked: false });
    if (!doctor) throw new ApiError(404, "Doctor not found or currently unavailable.");

    const clash = await AppointmentModel.findOne({
      doctor: doctor._id,
      date: body.date,
      timeSlot: body.timeSlot,
      activeSlot: true,
    });
    if (clash) throw new ApiError(409, "This slot was just booked. Please choose another time.");

    const patient = req.user!;
    const appointment = await AppointmentModel.create({
      patient: patient._id,
      doctor: doctor._id,
      date: body.date,
      timeSlot: body.timeSlot,
      reason: body.reason,
      fee: doctor.fee,
      status: "PENDING",
      paymentStatus: "UNPAID",
      activeSlot: true,
      expiresAt: new Date(Date.now() + PENDING_HOLD_MINUTES * 60 * 1000),
      statusHistory: [
        { status: "PENDING", note: "Appointment requested — awaiting payment", by: patient._id, byRole: "patient" },
      ],
    });

    try {
      const { checkoutUrl } = await createCheckoutForAppointment(appointment, patient, doctor.name);
      await appointment.populate("doctor", DOCTOR_FIELDS);
      ok(res, { appointment, checkoutUrl }, { message: "Slot reserved. Redirecting to secure payment…" });
    } catch (err) {
      await PaymentModel.deleteMany({ appointment: appointment._id });
      await AppointmentModel.deleteOne({ _id: appointment._id });
      throw err;
    }
  })
);

/** Patient's own appointments with search, status filter, sort and pagination. */
appointmentsRouter.get(
  "/",
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 6, 50);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const sort = String(req.query.sort || "newest");

    await expireStaleAppointments();

    const filter: Record<string, unknown> = { patient: req.user!._id };
    if (status && (APPOINTMENT_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      const doctorIds = await UserModel.find({ role: "doctor", name: rx }).distinct("_id");
      filter.doctor = { $in: doctorIds };
    }

    const sorts: Record<string, Record<string, 1 | -1>> = {
      newest: { createdAt: -1 },
      date_asc: { date: 1, timeSlot: 1 },
      date_desc: { date: -1, timeSlot: -1 },
    };

    const [items, total] = await Promise.all([
      AppointmentModel.find(filter)
        .sort(sorts[sort] || sorts.newest)
        .skip(skip)
        .limit(limit)
        .populate("doctor", DOCTOR_FIELDS),
      AppointmentModel.countDocuments(filter),
    ]);

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

appointmentsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");

    await expireStaleAppointments();
    const appointment = await AppointmentModel.findById(id)
      .populate("doctor", DOCTOR_FIELDS)
      .populate("patient", PATIENT_FIELDS);
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    const user = req.user!;
    const patientId = String((appointment.patient as unknown as { _id: unknown })._id);
    const doctorId = String((appointment.doctor as unknown as { _id: unknown })._id);
    const allowed = user.role === "admin" || String(user._id) === patientId || (user.role === "doctor" && String(user._id) === doctorId);
    if (!allowed) throw new ApiError(403, "You do not have access to this appointment.");

    ok(res, appointment);
  })
);

/** Patient can edit the reason or reschedule while the appointment is not finished. */
appointmentsRouter.patch(
  "/:id",
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const body = updateSchema.parse(req.body);

    await expireStaleAppointments();
    const appointment = await AppointmentModel.findOne({ _id: id, patient: req.user!._id });
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    if (!["PENDING", "PAID", "CONFIRMED"].includes(appointment.status)) {
      throw new ApiError(400, `This appointment cannot be edited because it is ${appointment.status}.`);
    }

    const rescheduling = body.date !== undefined || body.timeSlot !== undefined;
    if (rescheduling) {
      const nextDate = body.date ?? appointment.date;
      const nextSlot = body.timeSlot ?? appointment.timeSlot;
      if (nextDate !== appointment.date || nextSlot !== appointment.timeSlot) {
        const clash = await AppointmentModel.findOne({
          _id: { $ne: appointment._id },
          doctor: appointment.doctor,
          date: nextDate,
          timeSlot: nextSlot,
          activeSlot: true,
        });
        if (clash) throw new ApiError(409, "That slot is already booked. Please choose another time.");
        appointment.date = nextDate;
        appointment.timeSlot = nextSlot;
        appointment.statusHistory.push({
          status: appointment.status,
          note: `Rescheduled by patient to ${nextDate} at ${nextSlot}`,
          by: req.user!._id,
          byRole: "patient",
        });
      }
    }
    if (body.reason !== undefined) appointment.reason = body.reason;

    try {
      await appointment.save();
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ApiError(409, "That slot is already booked. Please choose another time.");
      }
      throw err;
    }
    await appointment.populate("doctor", DOCTOR_FIELDS);
    ok(res, appointment, { message: "Appointment updated." });
  })
);

/** Resume payment for a PENDING appointment. */
appointmentsRouter.post(
  "/:id/pay",
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");

    await expireStaleAppointments();
    const appointment = await AppointmentModel.findOne({ _id: id, patient: req.user!._id });
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (appointment.status !== "PENDING") {
      throw new ApiError(400, "This appointment does not need a payment right now.");
    }
    if (appointment.expiresAt && appointment.expiresAt.getTime() < Date.now()) {
      throw new ApiError(400, "This booking expired because payment was not completed in time. Please book a new slot.");
    }

    const doctor = await UserModel.findById(appointment.doctor);
    if (!doctor) throw new ApiError(404, "Doctor not found.");

    const { checkoutUrl } = await createCheckoutForAppointment(appointment, req.user!, doctor.name);
    appointment.expiresAt = new Date(Date.now() + PENDING_HOLD_MINUTES * 60 * 1000);
    await appointment.save();
    ok(res, { checkoutUrl });
  })
);

/** Patient (owner) or Admin can cancel before the appointment is completed. */
appointmentsRouter.post(
  "/:id/cancel",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";

    const appointment = await AppointmentModel.findById(id);
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    const user = req.user!;
    if (user.role !== "admin" && String(appointment.patient) !== String(user._id)) {
      throw new ApiError(403, "You do not have access to this appointment.");
    }
    if (!["PENDING", "PAID", "CONFIRMED"].includes(appointment.status)) {
      throw new ApiError(400, `This appointment cannot be cancelled because it is ${appointment.status}.`);
    }

    appointment.status = "CANCELLED";
    appointment.activeSlot = false;
    appointment.cancelledBy = user.role;
    appointment.cancelReason = reason || (user.role === "admin" ? "Cancelled by admin" : "Cancelled by patient");
    appointment.expiresAt = null;
    appointment.statusHistory.push({
      status: "CANCELLED",
      note: appointment.cancelReason + (appointment.paymentStatus === "PAID" ? " — refund will be processed manually" : ""),
      by: user._id,
      byRole: user.role,
    });
    await appointment.save();

    await PaymentModel.updateMany(
      { appointment: appointment._id, status: "PENDING" },
      { $set: { status: "CANCELLED", failureReason: "Appointment cancelled" } }
    );

    await appointment.populate("doctor", DOCTOR_FIELDS);
    await appointment.populate("patient", PATIENT_FIELDS);
    ok(res, appointment, { message: "Appointment cancelled." });
  })
);

/** Patient can delete their own unpaid cancelled/declined appointment. */
appointmentsRouter.delete(
  "/:id",
  roleMiddleware("patient"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");

    const appointment = await AppointmentModel.findOne({ _id: id, patient: req.user!._id });
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (!["CANCELLED", "DECLINED"].includes(appointment.status)) {
      throw new ApiError(400, "Only cancelled or declined appointments can be deleted.");
    }
    if (appointment.paymentStatus === "PAID") {
      throw new ApiError(409, "Paid appointments are kept for your records and cannot be deleted.");
    }

    await PaymentModel.deleteMany({ appointment: appointment._id });
    await AppointmentModel.deleteOne({ _id: appointment._id });
    ok(res, { id }, { message: "Appointment deleted." });
  })
);
