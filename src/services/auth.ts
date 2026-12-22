import { hash, verify } from "@node-rs/argon2";
import QRCode from "qrcode";
import { AdminUser, AuditLog, Session } from "../models/index.js";
import { decrypt, encrypt, randomCode, randomToken, sha256 } from "../lib/crypto.js";
import { AppError, badRequest, unauthorized } from "../lib/errors.js";
import { generateTotpSecret, totpUri, verifyTotp } from "../lib/totp.js";
import { sendSimpleOwnerAlert } from "./notify.js";
import { env } from "../config/env.js";

// Argon2id (algorithm 2), OWASP-recommended parameters.
const ARGON = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const SESSION_TTL_MS = 12 * 3600_000;
const PASSWORD_STAGE_TTL_MS = 10 * 60_000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

export async function hashPassword(pw: string) {
  return hash(pw, ARGON as any);
}

export function checkPasswordStrength(pw: string): string | null {
  if (pw.length < 12) return "Use at least 12 characters.";
  if (/^(.)\1+$/.test(pw)) return "That password is too simple.";
  if (["password1234", "123456789012", "dassitare1234"].includes(pw.toLowerCase())) return "That password is too common.";
  return null;
}

export async function createAdmin(email: string, name: string, password: string, role: "owner" | "staff" = "owner") {
  const weak = checkPasswordStrength(password);
  if (weak) throw badRequest("weak_password", weak);
  const exists = await AdminUser.exists({ email: email.toLowerCase() });
  if (exists) throw badRequest("exists", "An admin with that email already exists.");
  return AdminUser.create({ email, name, role, passwordHash: await hashPassword(password) });
}

async function newSession(userId: unknown, stage: "password" | "full", ip: string, ua: string) {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  await Session.create({
    tokenHash: sha256(token),
    userId,
    stage,
    csrfToken,
    ip,
    userAgent: ua.slice(0, 300),
    expiresAt: new Date(Date.now() + (stage === "full" ? SESSION_TTL_MS : PASSWORD_STAGE_TTL_MS)),
  });
  return { token, csrfToken };
}

const GENERIC_FAIL = "That email and password don't match. Check them and try again.";

/** Step 1: password. Always returns a "password" stage session; 2FA completes it. */
export async function loginPassword(email: string, password: string, ip: string, ua: string) {
  const user = await AdminUser.findOne({ email: email.toLowerCase().trim() });
  if (!user || user.disabled) {
    // Same work as a real check, so timing doesn't reveal which emails exist.
    await hash(password, ARGON as any);
    throw unauthorized(GENERIC_FAIL);
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw new AppError(429, "locked", `Too many tries. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`);
  }
  const ok = await verify(user.passwordHash, password);
  if (!ok) {
    const fails = user.failedLogins + 1;
    await AdminUser.updateOne(
      { _id: user._id },
      { $set: { failedLogins: fails >= MAX_FAILS ? 0 : fails, ...(fails >= MAX_FAILS ? { lockedUntil: new Date(Date.now() + LOCK_MS) } : {}) } },
    );
    await AuditLog.create({ userId: user._id, actor: user.name, action: "login_failed", ip });
    throw unauthorized(GENERIC_FAIL);
  }
  const s = await newSession(user._id, "password", ip, ua);
  return { ...s, needsTotpSetup: !user.totpEnabled };
}

/** Owner must set up 2FA on first sign-in. Returns the secret and a QR code. */
export async function beginTotpSetup(userId: unknown) {
  const user = await AdminUser.findById(userId);
  if (!user) throw unauthorized();
  if (user.totpEnabled) throw badRequest("already_enabled", "Two-factor is already on.");
  const secret = generateTotpSecret();
  user.totpSecretEnc = encrypt(secret);
  await user.save();
  const uri = totpUri(secret, user.email);
  return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 240 }) };
}

/** Confirms setup with a code, returns one-time recovery codes. */
export async function finishTotpSetup(userId: unknown, code: string) {
  const user = await AdminUser.findById(userId);
  if (!user?.totpSecretEnc) throw badRequest("no_setup", "Start two-factor setup first.");
  const step = verifyTotp(decrypt(user.totpSecretEnc), code.trim());
  if (step === null) throw badRequest("bad_code", "That code didn't match. Check the time on your phone and try the newest code.");
  const codes = Array.from({ length: 10 }, () => `${randomCode(4)}-${randomCode(4)}`);
  user.recoveryCodeHashes = codes.map((c) => sha256(c));
  user.totpEnabled = true;
  // lastTotpStep is left alone so this same code can complete the first sign-in.
  await user.save();
  return codes;
}

/** Step 2: TOTP code or a recovery code. Upgrades to a full session (new token). */
export async function loginSecondFactor(sessionToken: string, code: string, ip: string, ua: string) {
  const sess = await Session.findOne({ tokenHash: sha256(sessionToken), stage: "password", expiresAt: { $gt: new Date() } });
  if (!sess) throw unauthorized("Your sign-in timed out. Start again.");
  const user = await AdminUser.findById(sess.userId);
  if (!user || !user.totpEnabled || !user.totpSecretEnc) throw unauthorized();
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError(429, "locked", "Too many tries. Try again later.");
  const clean = code.trim().toUpperCase();
  let ok = false;
  if (/^\d{6}$/.test(clean)) {
    const step = verifyTotp(decrypt(user.totpSecretEnc), clean);
    // Each code works once.
    if (step !== null && step > user.lastTotpStep) {
      ok = true;
      user.lastTotpStep = step;
    }
  } else {
    const h = sha256(clean);
    if (user.recoveryCodeHashes.includes(h)) {
      ok = true;
      user.recoveryCodeHashes = user.recoveryCodeHashes.filter((x: any) => x !== h);
    }
  }
  if (!ok) {
    user.failedLogins += 1;
    if (user.failedLogins >= MAX_FAILS) {
      user.lockedUntil = new Date(Date.now() + LOCK_MS);
      user.failedLogins = 0;
    }
    await user.save();
    throw unauthorized("That code didn't work. Use the newest code from your app, or a recovery code.");
  }
  user.failedLogins = 0;
  user.lockedUntil = undefined;
  user.lastLoginAt = new Date();
  await user.save();
  await Session.deleteOne({ _id: sess._id });
  const s = await newSession(user._id, "full", ip, ua);
  await AuditLog.create({ userId: user._id, actor: user.name, action: "login", ip });
  await sendSimpleOwnerAlert(
    "admin_login",
    "New admin sign-in",
    [`${user.name} signed in.`, `IP ${ip}`, `Device: ${ua.slice(0, 120)}`, "If this wasn't you, change your password and sign out all sessions in Admin → Settings → Security."],
    `admin_login:${s.csrfToken}`,
    { label: "Open admin", url: `${env.PUBLIC_SITE_URL}/admin/settings` },
  );
  return { ...s, user: { id: String(user._id), name: user.name, email: user.email, role: user.role }, recoveryCodesLeft: user.recoveryCodeHashes.length };
}

export async function getSession(token: string | undefined) {
  if (!token) return null;
  const sess = await Session.findOne({ tokenHash: sha256(token), expiresAt: { $gt: new Date() } }).lean();
  if (!sess) return null;
  const user = await AdminUser.findById(sess.userId).lean();
  if (!user || user.disabled) return null;
  // Sliding expiry for full sessions, at most once a minute.
  if (sess.stage === "full" && Date.now() - new Date(sess.lastSeenAt).getTime() > 60_000) {
    await Session.updateOne({ _id: sess._id }, { $set: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_TTL_MS) } });
  }
  return { session: sess, user };
}

export async function logout(token: string) {
  await Session.deleteOne({ tokenHash: sha256(token) });
}

export async function logoutAll(userId: unknown) {
  await Session.deleteMany({ userId });
}

export async function changePassword(userId: unknown, current: string, next: string) {
  const user = await AdminUser.findById(userId);
  if (!user) throw unauthorized();
  if (!(await verify(user.passwordHash, current))) throw badRequest("bad_password", "Your current password isn't right.");
  const weak = checkPasswordStrength(next);
  if (weak) throw badRequest("weak_password", weak);
  user.passwordHash = await hashPassword(next);
  await user.save();
  await logoutAll(user._id);
}
