import mongoose from "mongoose";
import { env } from "./env.js";

if (!env.mongoUri) {
  throw new Error("MONGODB_URI is not set. Add it to server/.env");
}

let cached: Promise<typeof mongoose> | null = null;

/**
 * Connect once and reuse the connection. If the first attempt fails the
 * cached promise is cleared so a later request (e.g. the next serverless
 * invocation) can try again instead of reusing a closed topology.
 */
export function connectDB(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (!cached) {
    cached = mongoose
      .connect(env.mongoUri, { dbName: env.mongoDb, serverSelectionTimeoutMS: 15000 })
      .then((m) => {
        console.log(`[db] connected to MongoDB (${mongoose.connection.name})`);
        return m;
      })
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}
