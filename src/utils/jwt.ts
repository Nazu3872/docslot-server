import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import type { UserRole } from "../models/User.js";

export type TokenPayload = {
  sub: string;
  role: UserRole;
};

export function signToken(user: { _id: unknown; role: UserRole }): string {
  const payload: TokenPayload = { sub: String(user._id), role: user.role };
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as SignOptions["expiresIn"],
  });
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, env.jwtSecret) as TokenPayload;
}
