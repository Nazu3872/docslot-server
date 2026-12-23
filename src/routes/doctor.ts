import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError, asyncHandler, escapeRegex, ok, paginationMeta, parsePagination } from "../lib/http.js";
import { expireStaleAppointments } from "../lib/payments.js";
import { authMiddleware, roleMiddleware } from "../middleware/auth.js";
import { AppointmentModel, APPOINTMENT_STATUSES } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";
import { UserModel } from "../models/User.js";
import { isBookableDate, isSlot, todayStr } from "../utils/slots.js";

export const doctorRouter = Router();
doctorRouter.use(authMiddleware, roleMiddleware("doctor"));

const PATIENT_FIELDS = "name email phone";

function lastSixMonths(): string[] {
  const months: string[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

function sixMonthsAgoStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
}

/** Doctor dashboard stats, all computed from real database records via aggregation. */
doctorRouter.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const doctorId = req.user!._id;
    const today = todayStr();

    await expireStaleAppointments();

    const [
      totalAppointments,
      awaitingConfirmation,
      upcomingConfirmed,
      completed,
      todayAppointments,
      earningsAgg,
      monthlyEarningsRaw,
      statusRaw,
      recent,
    ] = await Promise.all([
      AppointmentModel.countDocuments({ doctor: doctorId }),
      AppointmentModel.countDocuments({ doctor: doctorId, status: "PAID" }),
      AppointmentModel.countDocuments({ doctor: doctorId, status: "CONFIRMED", date: { $gte: today } }),
      AppointmentModel.countDocuments({ doctor: doctorId, status: "COMPLETED" }),
      AppointmentModel.countDocuments({ doctor: doctorId, date: today, status: { $in: ["PAID", "CONFIRMED"] } }),
      PaymentModel.aggregate([
        { $match: { doctor: doctorId, status: "PAID" } },
        { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
      PaymentModel.aggregate([
        { $match: { doctor: doctorId, status: "PAID", paidAt: { $gte: sixMonthsAgoStart() } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
            amount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
      AppointmentModel.aggregate([
        { $match: { doctor: doctorId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      AppointmentModel.find({ doctor: doctorId })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("patient", PATIENT_FIELDS),
    ]);

    const months = lastSixMonths();
    const monthlyMap = new Map(monthlyEarningsRaw.map((m) => [m._id as string, m]));
    const monthlyEarnings = months.map((month) => ({
      month,
      amount: Number(monthlyMap.get(month)?.amount || 0),
      count: Number(monthlyMap.get(month)?.count || 0),
    }));

    const statusDistribution = statusRaw.map((s) => ({ status: s._id as string, count: s.count as number }));

    ok(res, {
      cards: {
        totalAppointments,
        awaitingConfirmation,
        upcomingConfirmed,
        completed,
        todayAppointments,
        totalEarnings: Number(earningsAgg[0]?.total || 0),
        paidAppointments: Number(earningsAgg[0]?.count || 0),
      },
      monthlyEarnings,
      statusDistribution,
      recentAppointments: recent,
    });
  })
);

/** Doctor's own appointments: search by patient name, filter by status/date, sort, paginate. */
doctorRouter.get(
  "/appointments",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 6, 50);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const date = String(req.query.date || "").trim();
    const sort = String(req.query.sort || "newest");

    await expireStaleAppointments();

    const filter: Record<string, unknown> = { doctor: req.user!._id };
    if (status && (APPOINTMENT_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) filter.date = date;
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      const patientIds = await UserModel.find({ role: "patient", name: rx }).distinct("_id");
      filter.patient = { $in: patientIds };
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
        .populate("patient", PATIENT_FIELDS),
      AppointmentModel.countDocuments(filter),
    ]);

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

doctorRouter.get(
  "/appointments/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");

    await expireStaleAppointments();
    const appointment = await AppointmentModel.findOne({ _id: id, doctor: req.user!._id }).populate(
      "patient",
      PATIENT_FIELDS
    );
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    ok(res, appointment);
  })
);

const statusActionSchema = z.object({
  action: z.enum(["approve", "decline", "complete"]),
  note: z.string().trim().max(500).optional().default(""),
});

/** Doctor handles the status flow: approve/decline a paid booking, then mark it completed. */
doctorRouter.patch(
  "/appointments/:id/status",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const body = statusActionSchema.parse(req.body);

    const appointment = await AppointmentModel.findOne({ _id: id, doctor: req.user!._id });
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    const now = new Date();
    if (body.action === "approve") {
      if (appointment.status !== "PAID") {
        throw new ApiError(400, `Only paid appointments awaiting confirmation can be approved (current: ${appointment.status}).`);
      }
      appointment.status = "CONFIRMED";
      appointment.statusHistory.push({
        status: "CONFIRMED",
        note: body.note || "Confirmed by doctor",
        by: req.user!._id,
        byRole: "doctor",
        at: now,
      });
    } else if (body.action === "decline") {
      if (appointment.status !== "PAID") {
        throw new ApiError(400, `Only paid appointments awaiting confirmation can be declined (current: ${appointment.status}).`);
      }
      appointment.status = "DECLINED";
      appointment.activeSlot = false;
      appointment.cancelReason = body.note || "Declined by doctor";
      appointment.statusHistory.push({
        status: "DECLINED",
        note: body.note || "Declined by doctor — refund will be processed manually",
        by: req.user!._id,
        byRole: "doctor",
        at: now,
      });
    } else {
      if (appointment.status !== "CONFIRMED") {
        throw new ApiError(400, `Only confirmed appointments can be completed (current: ${appointment.status}).`);
      }
      appointment.status = "COMPLETED";
      appointment.completedAt = now;
      // A consultation summary typed in the "Mark as completed" dialog doubles as the
      // patient-facing doctor's note when no separate note has been saved yet.
      if (body.note && !appointment.doctorNotes) appointment.doctorNotes = body.note;
      appointment.statusHistory.push({
        status: "COMPLETED",
        note: body.note || "Consultation completed",
        by: req.user!._id,
        byRole: "doctor",
        at: now,
      });
    }

    await appointment.save();
    await appointment.populate("patient", PATIENT_FIELDS);
    ok(res, appointment, { message: "Appointment updated." });
  })
);

const updateAppointmentSchema = z.object({
  doctorNotes: z.string().trim().max(1000, "Notes must be 1000 characters or fewer.").optional(),
  date: z.string().refine(isBookableDate, "Please choose a date within the next 30 days.").optional(),
  timeSlot: z.string().refine(isSlot, "Please choose a valid time slot.").optional(),
});

doctorRouter.patch(
  "/appointments/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const body = updateAppointmentSchema.parse(req.body);

    const appointment = await AppointmentModel.findOne({ _id: id, doctor: req.user!._id });
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    if (body.date !== undefined || body.timeSlot !== undefined) {
      if (!["PAID", "CONFIRMED"].includes(appointment.status)) {
        throw new ApiError(400, "Only paid or confirmed appointments can be rescheduled.");
      }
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
          note: `Rescheduled by doctor to ${nextDate} at ${nextSlot}`,
          by: req.user!._id,
          byRole: "doctor",
        });
      }
    }
    if (body.doctorNotes !== undefined) appointment.doctorNotes = body.doctorNotes;

    try {
      await appointment.save();
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ApiError(409, "That slot is already booked. Please choose another time.");
      }
      throw err;
    }
    await appointment.populate("patient", PATIENT_FIELDS);
    ok(res, appointment, { message: "Appointment updated." });
  })
);

const profileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(80).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^$|^[0-9+\-\s()]{6,20}$/, "Please enter a valid phone number.")
    .optional(),
  specialization: z.string().trim().min(2, "Specialization is required.").max(80).optional(),
  clinic: z.string().trim().min(2, "Clinic or hospital name is required.").max(120).optional(),
  fee: z.coerce.number().min(1, "Fee must be at least $1.").max(5000, "Fee looks too high.").optional(),
  experienceYears: z.coerce.number().min(0).max(60, "Experience must be 60 years or less.").optional(),
  bio: z.string().trim().max(1200, "Bio must be 1200 characters or fewer.").optional(),
});

doctorRouter.get(
  "/profile",
  asyncHandler(async (req, res) => {
    ok(res, req.user!.toJSON());
  })
);

doctorRouter.patch(
  "/profile",
  asyncHandler(async (req, res) => {
    const body = profileSchema.parse(req.body);
    const user = req.user!;
    if (body.name !== undefined) user.name = body.name;
    if (body.phone !== undefined) user.phone = body.phone;
    if (body.specialization !== undefined) user.specialization = body.specialization;
    if (body.clinic !== undefined) user.clinic = body.clinic;
    if (body.fee !== undefined) user.fee = body.fee;
    if (body.experienceYears !== undefined) user.experienceYears = body.experienceYears;
    if (body.bio !== undefined) user.bio = body.bio;
    await user.save();
    ok(res, user.toJSON(), { message: "Profile updated." });
  })
);
