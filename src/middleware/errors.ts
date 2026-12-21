import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "not_found", message: "We couldn't find that." } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const i of err.issues) fields[i.path.join(".")] ??= i.message;
    return res.status(400).json({ error: { code: "invalid_input", message: "Please check the highlighted fields.", fields } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: { code: "too_large", message: "That's too large to upload." } });
  }
  if (err?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: { code: "too_large", message: "That file is over 15 MB. Choose a smaller one." } });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "bad_json", message: "The request wasn't valid." } });
  }
  logger.error({ err: { message: err?.message, stack: err?.stack }, path: req.path }, "unhandled error");
  res.status(500).json({ error: { code: "server_error", message: "Something went wrong on our side. Please try again in a moment." } });
};
