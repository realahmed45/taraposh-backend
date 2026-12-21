import mongoose from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

mongoose.set("strictQuery", true);
// NoSQL injection is blocked at the edge: every input is parsed by Zod into plain
// strings/numbers, and middleware/sanitize.ts drops any "$" or "." keys from bodies.

export async function connectDb(uri = env.MONGODB_URI): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  logger.info("MongoDB connected");
  return mongoose;
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

/**
 * Run fn in a transaction, retrying on transient errors (write conflicts).
 * Concurrent orders for the same last piece conflict here: one wins, the
 * other re-runs and then sees there's no stock left.
 */
export async function withTransaction<T>(fn: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
    return result as T;
  } finally {
    await session.endSession();
  }
}
