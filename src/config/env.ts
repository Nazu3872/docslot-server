import dotenv from "dotenv";

dotenv.config();

const clean = (v: string | undefined) => (v || "").trim().replace(/\/$/, "");

export const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number(process.env.PORT || 5000),
  mongoUri: (process.env.MONGODB_URI || "").trim(),
  mongoDb: (process.env.MONGODB_DB || "docslot").trim(),
  jwtSecret: (process.env.JWT_SECRET || "").trim(),
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN || "7d").trim(),
  clientUrl: clean(process.env.CLIENT_URL) || "http://localhost:3000",
  serverUrl: clean(process.env.SERVER_URL) || `http://localhost:${process.env.PORT || 5000}`,
  googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
  stripeSecretKey: (process.env.STRIPE_SECRET_KEY || "").trim(),
  stripeWebhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || "").trim(),
  admin: {
    name: (process.env.ADMIN_NAME || "DocSlot Admin").trim(),
    email: (process.env.ADMIN_EMAIL || "").trim().toLowerCase(),
    password: process.env.ADMIN_PASSWORD || "",
    phone: (process.env.ADMIN_PHONE || "").trim(),
  },
};

export const isStripeConfigured = () =>
  /^(sk|rk)_(test|live)_/.test(env.stripeSecretKey);

export const isGoogleConfigured = () => Boolean(env.googleClientId);
