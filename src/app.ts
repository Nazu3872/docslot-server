import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler, ok } from "./lib/http.js";
import { adminRouter } from "./routes/admin.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { authRouter } from "./routes/auth.js";
import { doctorRouter } from "./routes/doctor.js";
import { doctorsRouter } from "./routes/doctors.js";
import { paymentsRouter, stripeWebhookHandler } from "./routes/payments.js";
import { publicRouter } from "./routes/public.js";

const allowedOrigins = new Set([env.clientUrl, "http://localhost:3000", "http://127.0.0.1:3000"]);

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (
          allowedOrigins.has(origin) ||
          /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
          /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)
        ) {
          return callback(null, true);
        }
        return callback(null, false);
      },
    })
  );

  // Stripe webhook must receive the raw body for signature verification,
  // so it is mounted BEFORE express.json().
  app.post("/api/payments/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req, res) => {
    ok(res, { name: "DocSlot API", version: "1.0.0", health: "/api/health" });
  });

  app.get("/api/health", (_req, res) => {
    ok(res, {
      status: "ok",
      service: "docslot-server",
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/public", publicRouter);
  app.use("/api/doctors", doctorsRouter);
  app.use("/api/appointments", appointmentsRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/doctor", doctorRouter);
  app.use("/api/admin", adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
