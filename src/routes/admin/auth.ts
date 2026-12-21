import { Router, type Response } from "express";
import { z } from "zod";
import { isProd } from "../../config/env.js";
import { ADMIN_COOKIE, h, requireAdmin } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { unauthorized } from "../../lib/errors.js";
import {
  SESSION_TTL_MS,
  beginTotpSetup,
  changePassword,
  finishTotpSetup,
  getSession,
  loginPassword,
  loginSecondFactor,
  logout,
  logoutAll,
} from "../../services/auth.js";

export const adminAuthRouter = Router();

function setCookie(res: Response, token: string, maxAge: number) {
  res.cookie(ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

const loginLimit = rateLimit({ name: "login", windowMs: 15 * 60_000, max: 10, message: "Too many sign-in attempts. Wait 15 minutes and try again." });

adminAuthRouter.post(
  "/login",
  loginLimit,
  h(async (req, res) => {
    const body = z.object({ email: z.string().trim().email("Enter your email.").max(120), password: z.string().min(1, "Enter your password.").max(200) }).parse(req.body);
    const r = await loginPassword(body.email, body.password, req.ip ?? "", String(req.headers["user-agent"] ?? ""));
    setCookie(res, r.token, 10 * 60_000);
    res.json({ next: r.needsTotpSetup ? "totp_setup" : "totp" });
  }),
);

/** First sign-in: set up the authenticator app (only with a password-stage session). */
adminAuthRouter.post(
  "/totp/setup",
  loginLimit,
  h(async (req, res) => {
    const s = await getSession(req.cookies?.[ADMIN_COOKIE]);
    if (!s || s.session.stage !== "password") throw unauthorized("Your sign-in timed out. Start again.");
    res.json(await beginTotpSetup(s.user._id));
  }),
);

adminAuthRouter.post(
  "/totp/setup/confirm",
  loginLimit,
  h(async (req, res) => {
    const s = await getSession(req.cookies?.[ADMIN_COOKIE]);
    if (!s || s.session.stage !== "password") throw unauthorized("Your sign-in timed out. Start again.");
    const { code } = z.object({ code: z.string().trim().length(6, "Enter the 6-digit code.") }).parse(req.body);
    const recoveryCodes = await finishTotpSetup(s.user._id, code);
    const r = await loginSecondFactor(req.cookies[ADMIN_COOKIE], code, req.ip ?? "", String(req.headers["user-agent"] ?? "")).catch(() => null);
    if (r) setCookie(res, r.token, SESSION_TTL_MS);
    res.json({ recoveryCodes, signedIn: !!r, csrfToken: r?.csrfToken });
  }),
);

adminAuthRouter.post(
  "/totp",
  loginLimit,
  h(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().min(6).max(12) }).parse(req.body);
    const r = await loginSecondFactor(req.cookies?.[ADMIN_COOKIE] ?? "", code, req.ip ?? "", String(req.headers["user-agent"] ?? ""));
    setCookie(res, r.token, SESSION_TTL_MS);
    res.json({ user: r.user, csrfToken: r.csrfToken, recoveryCodesLeft: r.recoveryCodesLeft });
  }),
);

adminAuthRouter.get(
  "/me",
  requireAdmin(),
  h(async (req, res) => {
    res.set("cache-control", "no-store");
    res.json({ user: req.admin, csrfToken: req.adminSession!.csrfToken });
  }),
);

adminAuthRouter.post(
  "/logout",
  h(async (req, res) => {
    const t = req.cookies?.[ADMIN_COOKIE];
    if (t) await logout(t);
    res.clearCookie(ADMIN_COOKIE, { path: "/" });
    res.json({ ok: true });
  }),
);

adminAuthRouter.post(
  "/logout-all",
  requireAdmin(),
  h(async (req, res) => {
    await logoutAll(req.admin!.id);
    res.clearCookie(ADMIN_COOKIE, { path: "/" });
    res.json({ ok: true });
  }),
);

adminAuthRouter.post(
  "/password",
  requireAdmin(),
  loginLimit,
  h(async (req, res) => {
    const b = z.object({ current: z.string().min(1).max(200), next: z.string().min(12, "Use at least 12 characters.").max(200) }).parse(req.body);
    await changePassword(req.admin!.id, b.current, b.next);
    res.clearCookie(ADMIN_COOKIE, { path: "/" });
    res.json({ ok: true, message: "Password changed. Please sign in again." });
  }),
);
