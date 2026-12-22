import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getSession } from "../services/auth.js";
import { AppError, forbidden, unauthorized } from "../lib/errors.js";
import { safeEqual } from "../lib/crypto.js";
import type { Actor } from "../services/stock.js";

export const ADMIN_COOKIE = "ds_admin";

declare module "express-serve-static-core" {
  interface Request {
    admin?: { id: string; name: string; email: string; role: "owner" | "staff" };
    adminSession?: { stage: string; csrfToken: string };
  }
}

export function actorOf(req: Request): Actor {
  if (!req.admin) throw unauthorized();
  return { kind: "admin", name: req.admin.name, id: req.admin.id };
}

/**
 * Checks session, second factor, role and CSRF on EVERY admin request.
 * Used inside each admin router (not only as global middleware).
 */
export function requireAdmin(opts: { role?: "owner" } = {}): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = req.cookies?.[ADMIN_COOKIE];
      const s = await getSession(token);
      if (!s || s.session.stage !== "full") throw unauthorized("Please sign in.");
      if (s.user.role === "owner" && !s.user.totpEnabled) throw new AppError(401, "totp_required", "Set up two-factor sign-in first.");
      if (opts.role === "owner" && s.user.role !== "owner") throw forbidden("Only the owner can do this.");
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        const header = String(req.headers["x-csrf-token"] ?? "");
        if (!header || !safeEqual(header, s.session.csrfToken)) throw forbidden("Your session expired. Refresh the page and try again.");
      }
      req.admin = { id: String(s.user._id), name: s.user.name, email: s.user.email, role: s.user.role as "owner" | "staff" };
      req.adminSession = { stage: s.session.stage, csrfToken: s.session.csrfToken };
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Wraps async route handlers so errors reach the error handler. */
export const h =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };
