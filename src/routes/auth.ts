import { Router } from "express";
import { compare, hash } from "bcryptjs";
import { z } from "zod";
import { env, isGoogleConfigured } from "../config/env.js";
import { ApiError, asyncHandler, ok } from "../lib/http.js";
import { authMiddleware } from "../middleware/auth.js";
import { UserModel } from "../models/User.js";
import { signToken } from "../utils/jwt.js";

export const authRouter = Router();

const phoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9+\-\s()]{6,20}$/, "Please enter a valid phone number");

const registerSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters").max(80, "Name is too long"),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72, "Password is too long"),
  phone: phoneSchema,
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, "Email is required"),
  password: z.string().min(1, "Password is required"),
});

const googleSchema = z.object({
  credential: z.string().min(20, "Google credential is missing"),
});

const updateMeSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters").max(80).optional(),
  phone: phoneSchema.optional(),
});

const passwordSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, "New password must be at least 8 characters").max(72),
});

/** Public registration always creates a Patient. Role can never be chosen from the client. */
authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const existing = await UserModel.findOne({ email: body.email });
    if (existing) throw new ApiError(409, "An account with this email already exists. Please sign in instead.");

    const passwordHash = await hash(body.password, 10);
    const user = await UserModel.create({
      name: body.name,
      email: body.email,
      phone: body.phone,
      passwordHash,
      role: "patient",
    });

    const token = signToken(user);
    ok(res, { token, user: user.toJSON() }, { message: "Account created successfully." });
  })
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const user = await UserModel.findOne({ email: body.email }).select("+passwordHash");
    if (!user || !user.passwordHash) throw new ApiError(401, "Invalid email or password.");
    if (user.isBlocked) throw new ApiError(403, "Your account has been blocked. Please contact support.");

    const matches = await compare(body.password, user.passwordHash);
    if (!matches) throw new ApiError(401, "Invalid email or password.");

    const token = signToken(user);
    const safeUser = user.toJSON();
    ok(res, { token, user: safeUser }, { message: "Signed in successfully." });
  })
);

/**
 * Google sign-in: the browser receives a Google ID token (credential) and
 * sends it here. We verify it with Google, then issue our own JWT.
 * New Google users are always created as patients.
 */
authRouter.post(
  "/google",
  asyncHandler(async (req, res) => {
    if (!isGoogleConfigured()) throw new ApiError(503, "Google sign-in is not configured.");
    const { credential } = googleSchema.parse(req.body);

    const googleRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!googleRes.ok) throw new ApiError(401, "Google sign-in failed. Please try again.");
    const info = (await googleRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
    };

    if (info.aud !== env.googleClientId) throw new ApiError(401, "Google sign-in failed: client mismatch.");
    if (!info.email || !info.sub) throw new ApiError(401, "Google account did not share an email address.");
    if (String(info.email_verified) !== "true") throw new ApiError(401, "Your Google email is not verified.");

    const email = info.email.toLowerCase();
    let user = await UserModel.findOne({ email });
    if (user) {
      if (user.isBlocked) throw new ApiError(403, "Your account has been blocked. Please contact support.");
      if (!user.googleId) {
        user.googleId = info.sub;
        await user.save();
      }
    } else {
      user = await UserModel.create({
        name: info.name || email.split("@")[0],
        email,
        googleId: info.sub,
        role: "patient",
      });
    }

    const token = signToken(user);
    ok(res, { token, user: user.toJSON() }, { message: "Signed in with Google." });
  })
);

authRouter.get(
  "/me",
  authMiddleware,
  asyncHandler(async (req, res) => {
    ok(res, req.user!.toJSON());
  })
);

authRouter.patch(
  "/me",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const body = updateMeSchema.parse(req.body);
    const user = req.user!;
    if (body.name !== undefined) user.name = body.name;
    if (body.phone !== undefined) user.phone = body.phone;
    await user.save();
    ok(res, user.toJSON(), { message: "Profile updated." });
  })
);

authRouter.patch(
  "/me/password",
  authMiddleware,
  asyncHandler(async (req, res) => {
    const body = passwordSchema.parse(req.body);
    const user = await UserModel.findById(req.user!._id).select("+passwordHash");
    if (!user) throw new ApiError(404, "Account not found.");

    if (user.passwordHash) {
      if (!body.currentPassword) throw new ApiError(400, "Current password is required.");
      const matches = await compare(body.currentPassword, user.passwordHash);
      if (!matches) throw new ApiError(400, "Current password is incorrect.");
    }

    user.passwordHash = await hash(body.newPassword, 10);
    await user.save();
    ok(res, { updated: true }, { message: "Password updated successfully." });
  })
);
