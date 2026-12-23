import { Router } from "express";
import { asyncHandler, ok } from "../lib/http.js";
import { AppointmentModel } from "../models/Appointment.js";
import { UserModel } from "../models/User.js";

export const publicRouter = Router();

publicRouter.get(
  "/stats",
  asyncHandler(async (_req, res) => {
    const [doctors, patients, completedAppointments, totalAppointments, specializations] = await Promise.all([
      UserModel.countDocuments({ role: "doctor", isBlocked: false }),
      UserModel.countDocuments({ role: "patient" }),
      AppointmentModel.countDocuments({ status: "COMPLETED" }),
      AppointmentModel.countDocuments({}),
      UserModel.distinct("specialization", { role: "doctor", isBlocked: false, specialization: { $ne: "" } }),
    ]);

    ok(res, {
      doctors,
      patients,
      completedAppointments,
      totalAppointments,
      specializations: specializations.length,
    });
  })
);

publicRouter.get(
  "/specializations",
  asyncHandler(async (_req, res) => {
    const rows = await UserModel.aggregate([
      { $match: { role: "doctor", isBlocked: false, specialization: { $ne: "" } } },
      {
        $group: {
          _id: "$specialization",
          doctors: { $sum: 1 },
          minFee: { $min: "$fee" },
        },
      },
      { $sort: { doctors: -1, _id: 1 } },
      { $project: { _id: 0, name: "$_id", doctors: 1, minFee: 1 } },
    ]);
    ok(res, rows);
  })
);
