import Stripe from "stripe";
import { env, isStripeConfigured } from "../config/env.js";

export const stripe = isStripeConfigured() ? new Stripe(env.stripeSecretKey) : null;

export function requireStripe(): Stripe {
  if (!stripe) {
    throw new Error("Stripe is not configured. Add STRIPE_SECRET_KEY to the server environment.");
  }
  return stripe;
}
