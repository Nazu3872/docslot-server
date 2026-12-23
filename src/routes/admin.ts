import { Router } from "express";
import { Types } from "mongoose";
import { hash } from "bcryptjs";
import { z } from "zod";
import { ApiError, asyncHandler, escapeRegex, ok, paginationMeta, parsePagination } from "../lib/http.js";
import { expireStaleAppointments } from "../lib/payments.js";
import { authMiddleware, roleMiddleware } from "../middleware/auth.js";
import { AppointmentModel, APPOINTMENT_STATUSES, PAYMENT_STATUSES } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";
import { USER_ROLES, UserModel } from "../models/User.js";
import { todayStr } from "../utils/slots.js";

export const adminRouter = Router();
adminRouter.use(authMiddleware, roleMiddleware("admin"));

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

// ───────────────────────── Dashboard ─────────────────────────
adminRouter.get(
  "/dashboard",
  asyncHandler(async (_req, res) => {
    const today = todayStr();
    await expireStaleAppointments();

    const [
      totalPatients,
      totalDoctors,
      totalAppointments,
      pendingPayment,
      awaitingConfirmation,
      confirmedUpcoming,
      completed,
      blockedUsers,
      revenueAgg,
      monthlyRevenueRaw,
      monthlyAppointmentsRaw,
      statusRaw,
      specializationRaw,
      topDoctorsRaw,
      recent,
    ] = await Promise.all([
      UserModel.countDocuments({ role: "patient" }),
      UserModel.countDocuments({ role: "doctor" }),
      AppointmentModel.countDocuments({}),
      AppointmentModel.countDocuments({ status: "PENDING" }),
      AppointmentModel.countDocuments({ status: "PAID" }),
      AppointmentModel.countDocuments({ status: "CONFIRMED", date: { $gte: today } }),
      AppointmentModel.countDocuments({ status: "COMPLETED" }),
      UserModel.countDocuments({ isBlocked: true }),
      PaymentModel.aggregate([
        { $match: { status: "PAID" } },
        { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
      PaymentModel.aggregate([
        { $match: { status: "PAID", paidAt: { $gte: sixMonthsAgoStart() } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
            amount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
      AppointmentModel.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgoStart() } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            count: { $sum: 1 },
          },
        },
      ]),
      AppointmentModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      UserModel.aggregate([
        { $match: { role: "doctor" } },
        { $group: { _id: { $ifNull: ["$specialization", "Unspecified"] }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AppointmentModel.aggregate([
        { $match: { status: { $in: ["PAID", "CONFIRMED", "COMPLETED"] } } },
        {
          $group: {
            _id: "$doctor",
            appointments: { $sum: 1 },
            revenue: { $sum: "$fee" },
          },
        },
        { $sort: { revenue: -1, appointments: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: "users",
            localField: "_id",
            foreignField: "_id",
            as: "doctor",
            pipeline: [{ $project: { name: 1, specialization: 1, clinic: 1 } }],
          },
        },
        { $unwind: { path: "$doctor", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            doctorId: "$_id",
            name: "$doctor.name",
            specialization: "$doctor.specialization",
            appointments: 1,
            revenue: 1,
          },
        },
      ]),
      AppointmentModel.find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("patient", "name email")
        .populate("doctor", "name specialization"),
    ]);

    const months = lastSixMonths();
    const revMap = new Map(monthlyRevenueRaw.map((m) => [m._id as string, m]));
    const apptMap = new Map(monthlyAppointmentsRaw.map((m) => [m._id as string, m]));
    const monthlyRevenue = months.map((month) => ({
      month,
      amount: Number(revMap.get(month)?.amount || 0),
      count: Number(revMap.get(month)?.count || 0),
    }));
    const monthlyAppointments = months.map((month) => ({
      month,
      count: Number(apptMap.get(month)?.count || 0),
    }));

    ok(res, {
      cards: {
        totalPatients,
        totalDoctors,
        totalAppointments,
        pendingPayment,
        awaitingConfirmation,
        confirmedUpcoming,
        completed,
        blockedUsers,
        totalRevenue: Number(revenueAgg[0]?.total || 0),
        paidPayments: Number(revenueAgg[0]?.count || 0),
      },
      monthlyRevenue,
      monthlyAppointments,
      statusDistribution: statusRaw.map((s) => ({ status: s._id as string, count: s.count as number })),
      specializationDistribution: specializationRaw.map((s) => ({ name: s._id as string, count: s.count as number })),
      topDoctors: topDoctorsRaw,
      recentAppointments: recent,
    });
  })
);

// ───────────────────────── Users ─────────────────────────
adminRouter.get(
  "/users",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 8, 50);
    const search = String(req.query.search || "").trim();
    const role = String(req.query.role || "").trim();
    const blocked = String(req.query.blocked || "").trim();
    const sort = String(req.query.sort || "newest");

    const filter: Record<string, unknown> = {};
    if (role && (USER_ROLES as readonly string[]).includes(role)) filter.role = role;
    if (blocked === "true") filter.isBlocked = true;
    if (blocked === "false") filter.isBlocked = false;
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
    }

    const [items, total] = await Promise.all([
      UserModel.find(filter)
        .sort(sort === "name_asc" ? { name: 1 } : { createdAt: -1 })
        .skip(skip)
        .limit(limit),
      UserModel.countDocuments(filter),
    ]);

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

adminRouter.patch(
  "/users/:id/role",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const body = z.object({ role: z.enum(USER_ROLES) }).parse(req.body);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "User not found.");
    if (String(req.user!._id) === id) throw new ApiError(400, "You cannot change your own role.");

    const user = await UserModel.findById(id);
    if (!user) throw new ApiError(404, "User not found.");

    if (user.role === "doctor" && body.role !== "doctor") {
      const active = await AppointmentModel.countDocuments({
        doctor: user._id,
        status: { $in: ["PENDING", "PAID", "CONFIRMED"] },
      });
      if (active > 0) {
        throw new ApiError(409, `This doctor has ${active} active appointment(s). Resolve them before changing the role.`);
      }
    }

    user.role = body.role;
    if (body.role === "doctor" && !user.specialization) {
      user.specialization = "General Physician";
      user.clinic = user.clinic || "DocSlot Clinic";
      user.fee = user.fee || 30;
    }
    await user.save();
    ok(res, user.toJSON(), { message: `${user.name}'s role is now ${body.role}.` });
  })
);

adminRouter.patch(
  "/users/:id/block",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const body = z.object({ isBlocked: z.boolean() }).parse(req.body);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "User not found.");
    if (String(req.user!._id) === id) throw new ApiError(400, "You cannot block your own account.");

    const user = await UserModel.findByIdAndUpdate(id, { isBlocked: body.isBlocked }, { new: true });
    if (!user) throw new ApiError(404, "User not found.");
    ok(res, user.toJSON(), {
      message: body.isBlocked ? `${user.name} has been blocked.` : `${user.name} has been unblocked.`,
    });
  })
);

// ───────────────────────── Doctors CRUD ─────────────────────────
const doctorBase = {
  name: z.string().trim().min(2, "Full name must be at least 2 characters.").max(80),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address."),
  phone: z.string().trim().regex(/^$|^[0-9+\-\s()]{6,20}$/, "Please enter a valid phone number.").optional().default(""),
  specialization: z.string().trim().min(2, "Specialization is required.").max(80),
  clinic: z.string().trim().min(2, "Clinic or hospital name is required.").max(120),
  fee: z.coerce.number().min(1, "Fee must be at least $1.").max(5000, "Fee looks too high."),
  experienceYears: z.coerce.number().min(0).max(60, "Experience must be 60 years or less."),
  bio: z.string().trim().max(1200, "Bio must be 1200 characters or fewer.").optional().default(""),
};

const createDoctorSchema = z.object({
  ...doctorBase,
  password: z.string().min(8, "Temporary password must be at least 8 characters.").max(72),
});

const updateDoctorSchema = z.object({
  name: doctorBase.name.optional(),
  email: doctorBase.email.optional(),
  phone: doctorBase.phone.optional(),
  specialization: doctorBase.specialization.optional(),
  clinic: doctorBase.clinic.optional(),
  fee: doctorBase.fee.optional(),
  experienceYears: doctorBase.experienceYears.optional(),
  bio: doctorBase.bio.optional(),
  password: z.string().min(8, "Password must be at least 8 characters.").max(72).optional().or(z.literal("")),
});

async function doctorStatsMap(doctorIds: unknown[]) {
  const rows = await AppointmentModel.aggregate([
    { $match: { doctor: { $in: doctorIds } } },
    {
      $group: {
        _id: "$doctor",
        total: { $sum: 1 },
        active: { $sum: { $cond: [{ $in: ["$status", ["PENDING", "PAID", "CONFIRMED"]] }, 1, 0] } },
        completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
        revenue: {
          $sum: {
            $cond: [{ $and: [{ $eq: ["$paymentStatus", "PAID"] }, { $in: ["$status", ["PAID", "CONFIRMED", "COMPLETED"]] }] }, "$fee", 0],
          },
        },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), { total: r.total, active: r.active, completed: r.completed, revenue: r.revenue }]));
}

adminRouter.get(
  "/doctors",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 8, 50);
    const search = String(req.query.search || "").trim();
    const specialization = String(req.query.specialization || "").trim();
    const sort = String(req.query.sort || "newest");

    const filter: Record<string, unknown> = { role: "doctor" };
    if (specialization) filter.specialization = new RegExp(`^${escapeRegex(specialization)}$`, "i");
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: rx }, { email: rx }, { specialization: rx }, { clinic: rx }];
    }
    const sorts: Record<string, Record<string, 1 | -1>> = {
      newest: { createdAt: -1 },
      name_asc: { name: 1 },
      fee_asc: { fee: 1 },
      fee_desc: { fee: -1 },
      experience_desc: { experienceYears: -1 },
    };

    const [doctors, total] = await Promise.all([
      UserModel.find(filter)
        .sort(sorts[sort] || sorts.newest)
        .skip(skip)
        .limit(limit),
      UserModel.countDocuments(filter),
    ]);
    const stats = await doctorStatsMap(doctors.map((d) => d._id));
    const items = doctors.map((d) => ({
      ...d.toJSON(),
      stats: stats.get(String(d._id)) || { total: 0, active: 0, completed: 0, revenue: 0 },
    }));

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

adminRouter.post(
  "/doctors",
  asyncHandler(async (req, res) => {
    const body = createDoctorSchema.parse(req.body);
    const existing = await UserModel.findOne({ email: body.email });
    if (existing) throw new ApiError(409, "An account with this email already exists.");

    const { password, ...profile } = body;
    const passwordHash = await hash(password, 10);
    const doctor = await UserModel.create({ ...profile, passwordHash, role: "doctor" });
    ok(res, doctor.toJSON(), { message: `Dr. ${doctor.name} has been added.` });
  })
);

adminRouter.get(
  "/doctors/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Doctor not found.");
    const doctor = await UserModel.findOne({ _id: id, role: "doctor" });
    if (!doctor) throw new ApiError(404, "Doctor not found.");
    const stats = await doctorStatsMap([doctor._id]);
    ok(res, {
      ...doctor.toJSON(),
      stats: stats.get(String(doctor._id)) || { total: 0, active: 0, completed: 0, revenue: 0 },
    });
  })
);

adminRouter.patch(
  "/doctors/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Doctor not found.");
    const body = updateDoctorSchema.parse(req.body);

    const doctor = await UserModel.findOne({ _id: id, role: "doctor" });
    if (!doctor) throw new ApiError(404, "Doctor not found.");

    if (body.email && body.email !== doctor.email) {
      const taken = await UserModel.findOne({ email: body.email, _id: { $ne: doctor._id } });
      if (taken) throw new ApiError(409, "An account with this email already exists.");
      doctor.email = body.email;
    }
    if (body.name !== undefined) doctor.name = body.name;
    if (body.phone !== undefined) doctor.phone = body.phone;
    if (body.specialization !== undefined) doctor.specialization = body.specialization;
    if (body.clinic !== undefined) doctor.clinic = body.clinic;
    if (body.fee !== undefined) doctor.fee = body.fee;
    if (body.experienceYears !== undefined) doctor.experienceYears = body.experienceYears;
    if (body.bio !== undefined) doctor.bio = body.bio;
    if (body.password) doctor.passwordHash = await hash(body.password, 10);

    await doctor.save();
    ok(res, doctor.toJSON(), { message: `Dr. ${doctor.name}'s profile updated.` });
  })
);

adminRouter.delete(
  "/doctors/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Doctor not found.");
    const doctor = await UserModel.findOne({ _id: id, role: "doctor" });
    if (!doctor) throw new ApiError(404, "Doctor not found.");

    const count = await AppointmentModel.countDocuments({ doctor: doctor._id });
    if (count > 0) {
      throw new ApiError(409, `Dr. ${doctor.name} has ${count} appointment(s) in history. Block the account instead to keep records.`);
    }
    await UserModel.deleteOne({ _id: doctor._id });
    ok(res, { id }, { message: `Dr. ${doctor.name} has been removed.` });
  })
);

// ───────────────────────── Appointments ─────────────────────────
adminRouter.get(
  "/appointments",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 8, 50);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const paymentStatus = String(req.query.paymentStatus || "").trim();
    const date = String(req.query.date || "").trim();
    const sort = String(req.query.sort || "newest");

    await expireStaleAppointments();

    const filter: Record<string, unknown> = {};
    if (status && (APPOINTMENT_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (paymentStatus && (PAYMENT_STATUSES as readonly string[]).includes(paymentStatus)) {
      filter.paymentStatus = paymentStatus;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) filter.date = date;
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      const ids = await UserModel.find({ $or: [{ name: rx }, { email: rx }] }).distinct("_id");
      const or: Record<string, unknown>[] = [{ patient: { $in: ids } }, { doctor: { $in: ids } }];
      if (Types.ObjectId.isValid(search)) or.push({ _id: search });
      filter.$or = or;
    }

    const sorts: Record<string, Record<string, 1 | -1>> = {
      newest: { createdAt: -1 },
      date_asc: { date: 1, timeSlot: 1 },
      date_desc: { date: -1, timeSlot: -1 },
      fee_desc: { fee: -1 },
    };

    const [items, total] = await Promise.all([
      AppointmentModel.find(filter)
        .sort(sorts[sort] || sorts.newest)
        .skip(skip)
        .limit(limit)
        .populate("patient", "name email phone")
        .populate("doctor", "name specialization clinic fee"),
      AppointmentModel.countDocuments(filter),
    ]);

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

adminRouter.get(
  "/appointments/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const appointment = await AppointmentModel.findById(id)
      .populate("patient", "name email phone")
      .populate("doctor", "name specialization clinic fee");
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    ok(res, appointment);
  })
);

adminRouter.delete(
  "/appointments/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Appointment not found.");
    const appointment = await AppointmentModel.findById(id);
    if (!appointment) throw new ApiError(404, "Appointment not found.");

    if (!["CANCELLED", "DECLINED"].includes(appointment.status)) {
      throw new ApiError(409, "Only cancelled or declined appointments can be deleted. Cancel it first.");
    }
    const paid = await PaymentModel.countDocuments({ appointment: appointment._id, status: "PAID" });
    if (paid > 0 || appointment.paymentStatus === "PAID") {
      throw new ApiError(409, "This appointment has payment records and cannot be deleted.");
    }
    await PaymentModel.deleteMany({ appointment: appointment._id });
    await AppointmentModel.deleteOne({ _id: appointment._id });
    ok(res, { id }, { message: "Appointment deleted." });
  })
);

// ───────────────────────── Payments ─────────────────────────
adminRouter.get(
  "/payments",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 10, 50);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();

    const filter: Record<string, unknown> = {};
    if (["PENDING", "PAID", "FAILED", "CANCELLED"].includes(status)) filter.status = status;
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      const userIds = await UserModel.find({ name: rx }).distinct("_id");
      filter.$or = [
        { transactionId: rx },
        { stripeSessionId: rx },
        { patient: { $in: userIds } },
        { doctor: { $in: userIds } },
      ];
    }

    const [items, total, summary] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("appointment", "date timeSlot status fee")
        .populate("patient", "name email")
        .populate("doctor", "name specialization"),
      PaymentModel.countDocuments(filter),
      PaymentModel.aggregate([
        { $match: { status: "PAID" } },
        { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
    ]);

    ok(res, items, {
      pagination: paginationMeta(total, page, limit),
      summary: { totalPaid: Number(summary[0]?.total || 0), paidCount: Number(summary[0]?.count || 0) },
    });
  })
);
