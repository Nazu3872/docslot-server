import type { NextFunction, Request, Response } from "express";
import { ApiError, asyncHandler } from "../lib/http.js";
import { UserModel, type UserDoc, type UserRole } from "../models/User.js";
import { verifyToken } from "../utils/jwt.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: UserDoc;
    }
  }
}

/**
 * Verifies the `Authorization: Bearer <token>` header on every private API.
 * The user is reloaded from MongoDB on each request so blocked accounts and
 * role changes take effect immediately instead of waiting for token expiry.
 */
export const authMiddleware = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new ApiError(401, "Please sign in to continue.");

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw new ApiError(401, "Your session has expired. Please sign in again.");
  }

  const user = await UserModel.findById(payload.sub);
  if (!user) throw new ApiError(401, "Account not found. Please sign in again.");
  if (user.isBlocked) throw new ApiError(403, "Your account has been blocked. Please contact support.");

  req.user = user;
  next();
});

/** Role-checking middleware: blocks valid tokens used outside their role. */
export const roleMiddleware =
  (...roles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new ApiError(401, "Please sign in to continue."));
    if (!roles.includes(req.user.role)) {
      return next(new ApiError(403, "You do not have permission to perform this action."));
    }
    next();
  };
