import { Router } from "express";
import { Types } from "mongoose";
import { ApiError, asyncHandler, escapeRegex, ok, paginationMeta, parsePagination } from "../lib/http.js";
import { expireStaleAppointments } from "../lib/payments.js";
import { UserModel } from "../models/User.js";
import { AppointmentModel } from "../models/Appointment.js";
import { addDaysStr, isValidDateStr, MAX_ADVANCE_DAYS, TIME_SLOTS, todayStr } from "../utils/slots.js";

export const doctorsRouter = Router();

const SORTS: Record<string, Record<string, 1 | -1>> = {
  fee_asc: { fee: 1, name: 1 },
  fee_desc: { fee: -1, name: 1 },
  experience_desc: { experienceYears: -1, name: 1 },
  name_asc: { name: 1 },
  newest: { createdAt: -1 },
};

/** Public doctor directory with server-side search, filter, sort and pagination. */
doctorsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 6, 24);
    const search = String(req.query.search || "").trim();
    const specialization = String(req.query.specialization || "").trim();
    const sort = String(req.query.sort || "name_asc");

    const filter: Record<string, unknown> = { role: "doctor", isBlocked: false };
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: rx }, { specialization: rx }, { clinic: rx }];
    }
    if (specialization) {
      filter.specialization = new RegExp(`^${escapeRegex(specialization)}$`, "i");
    }

    const [items, total] = await Promise.all([
      UserModel.find(filter)
        .sort(SORTS[sort] || SORTS.name_asc)
        .skip(skip)
        .limit(limit),
      UserModel.countDocuments(filter),
    ]);

    ok(res, items, { pagination: paginationMeta(total, page, limit) });
  })
);

/** Doctor details plus the booked slots for a requested date. */
doctorsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!Types.ObjectId.isValid(id)) throw new ApiError(404, "Doctor not found.");

    const doctor = await UserModel.findOne({ _id: id, role: "doctor", isBlocked: false });
    if (!doctor) throw new ApiError(404, "Doctor not found.");

    const today = todayStr();
    const maxDate = addDaysStr(today, MAX_ADVANCE_DAYS);
    const requested = String(req.query.date || today);
    const date = isValidDateStr(requested) && requested >= today && requested <= maxDate ? requested : today;

    await expireStaleAppointments();
    const bookedSlots = await AppointmentModel.find({
      doctor: doctor._id,
      date,
      activeSlot: true,
    }).distinct("timeSlot");

    ok(res, {
      doctor,
      date,
      today,
      maxDate,
      timeSlots: TIME_SLOTS,
      bookedSlots,
    });
  })
);
