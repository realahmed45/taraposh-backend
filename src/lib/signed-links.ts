import { env } from "../config/env.js";
import { hmac, safeEqual } from "./crypto.js";

/**
 * Customer links in messages: /o/<token>. The token names the order and an
 * expiry and is signed with HMAC, so it cannot be forged or edited.
 * Scope "order" lets the customer confirm, fix address, cancel (before packing),
 * submit payment and request an exchange; the server decides which actions are
 * allowed for the order's current state. Scope "review" opens the review form.
 */
export type LinkScope = "order" | "review" | "payment" | "request";

export interface LinkPayload {
  orderId: string;
  scope: LinkScope;
  exp: number; // unix seconds
}

export function signLink(orderId: string, scope: LinkScope, ttlDays: number): string {
  const exp = Math.floor(Date.now() / 1000) + Math.round(ttlDays * 86400);
  const body = `${orderId}.${scope}.${exp.toString(36)}`;
  return `${body}.${hmac(body)}`;
}

export function verifyLink(token: string): LinkPayload | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [orderId, scope, expS, sig] = parts as [string, string, string, string];
  if (!/^[a-f0-9]{24}$/.test(orderId)) return null;
  if (scope !== "order" && scope !== "review" && scope !== "payment" && scope !== "request") return null;
  const body = `${orderId}.${scope}.${expS}`;
  if (!safeEqual(sig, hmac(body))) return null;
  const exp = parseInt(expS, 36);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return null;
  return { orderId, scope, exp };
}

export function orderLink(orderId: string, ttlDays = 30): string {
  return `${env.PUBLIC_SITE_URL}/o/${signLink(orderId, "order", ttlDays)}`;
}

export function reviewLink(orderId: string): string {
  return `${env.PUBLIC_SITE_URL}/review/${signLink(orderId, "review", 45)}`;
}

/**
 * Custom requests: /q/<token>. Scope "request" names a custom request (not an order),
 * so it can never open an order, and an order link can never open a request.
 */
export function requestToken(requestId: string, ttlDays = 60): string {
  return signLink(requestId, "request", ttlDays);
}

export function requestLink(requestId: string): string {
  return `${env.PUBLIC_SITE_URL}/q/${requestToken(requestId)}`;
}

export function adminRequestLink(requestId: string): string {
  return `${env.PUBLIC_SITE_URL}/admin/custom/${requestId}`;
}

/** Owner links open the admin order page (admin login is still required). */
export function adminOrderLink(orderId: string): string {
  return `${env.PUBLIC_SITE_URL}/admin/orders/${orderId}`;
}
