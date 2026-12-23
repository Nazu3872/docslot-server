import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";

export class ApiError extends Error {
  status: number;
  errors?: unknown;

  constructor(status: number, message: string, errors?: unknown) {
    super(message);
    this.status = status;
    this.errors = errors;
    this.name = "ApiError";
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

export function ok<T>(res: Response, data: T, extra: Record<string, unknown> = {}) {
  return res.json({ success: true, data, ...extra });
}

export function parsePagination(
  query: Record<string, unknown>,
  defaultLimit = 8,
  maxLimit = 50
): { page: number; limit: number; skip: number } {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.min(maxLimit, Math.max(1, Math.floor(Number(query.limit) || defaultLimit)));
  return { page, limit, skip: (page - 1) * limit };
}

export function paginationMeta(total: number, page: number, limit: number) {
  return { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({ success: false, message: err.message, errors: err.errors });
    return;
  }

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    res.status(400).json({ success: false, message: errors[0]?.message || "Validation failed", errors });
    return;
  }

  // Duplicate key (unique index) - e.g. the slot was just taken by someone else
  if (typeof err === "object" && err !== null && (err as { code?: number }).code === 11000) {
    res.status(409).json({ success: false, message: "This record already exists." });
    return;
  }

  if (typeof err === "object" && err !== null && (err as { name?: string }).name === "CastError") {
    res.status(400).json({ success: false, message: "Invalid identifier." });
    return;
  }

  // Errors thrown by the Stripe SDK carry a `type` such as StripeInvalidRequestError.
  if (typeof err === "object" && err !== null && typeof (err as { type?: string }).type === "string") {
    const type = (err as { type: string }).type;
    if (type.startsWith("Stripe")) {
      if (type === "StripeInvalidRequestError") {
        res.status(400).json({ success: false, message: "The payment session is invalid or no longer exists." });
        return;
      }
      res.status(502).json({ success: false, message: "Payment provider is temporarily unavailable. Please try again." });
      return;
    }
  }

  console.error("[error]", err);
  res.status(500).json({ success: false, message: "Something went wrong on the server. Please try again." });
}

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ success: false, message: "API route not found." });
}
