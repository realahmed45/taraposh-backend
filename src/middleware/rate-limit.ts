import type { Request, RequestHandler } from "express";
import { RateLimitHit } from "../models/index.js";
import { AppError } from "../lib/errors.js";
import { isTest } from "../config/env.js";

/**
 * Fixed-window rate limit stored in MongoDB, so limits hold across restarts and instances.
 * key(): what to count by (IP by default, or phone/order for finer limits).
 */
export function rateLimit(opts: { name: string; windowMs: number; max: number; key?: (req: Request) => string; message?: string }): RequestHandler {
  return async (req, _res, next) => {
    if (isTest && !process.env.RATE_LIMIT_IN_TESTS) return next();
    try {
      const id = opts.key ? opts.key(req) : req.ip ?? "unknown";
      const window = Math.floor(Date.now() / opts.windowMs);
      const key = `${opts.name}:${id}:${window}`;
      const doc = await RateLimitHit.findOneAndUpdate(
        { key },
        { $inc: { count: 1 }, $setOnInsert: { resetAt: new Date((window + 1) * opts.windowMs) } },
        { upsert: true, returnDocument: "after" },
      );
      if (doc.count > opts.max) {
        const secs = Math.ceil(((window + 1) * opts.windowMs - Date.now()) / 1000);
        throw new AppError(
          429,
          "rate_limited",
          opts.message ?? `Too many tries. Please wait ${secs > 90 ? `${Math.ceil(secs / 60)} minutes` : `${secs} seconds`} and try again.`,
          { retryAfter: secs },
        );
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}
