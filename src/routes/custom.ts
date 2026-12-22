import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { h } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { AppError, badRequest, notFound } from "../lib/errors.js";
import { requestToken, signLink, verifyLink } from "../lib/signed-links.js";
import { getStorage } from "../integrations/storage/index.js";
import { CustomRequest, MAX_REFERENCE_IMAGES } from "../models/index.js";
import { acceptQuote, advanceMethods, createCustomRequest, getCustomOptions, publicRequestView } from "../services/custom.js";
import { MAX_UPLOAD_BYTES } from "../services/images.js";

/** "Design your own" for customers. Mounted at /api/custom. */
export const customRouter = Router();

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Invalid id");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_REFERENCE_IMAGES } });
const slug = z.string().trim().max(60).optional();

/** The choices for the form: the shop's own options, sizes and the earliest date. */
customRouter.get(
  "/options",
  h(async (_req, res) => {
    res.set("cache-control", "no-store");
    res.json(await getCustomOptions());
  }),
);

const requestSchema = z.object({
  idempotencyKey: z.string().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
  shape: slug,
  length: slug,
  finish: slug,
  description: z.string().trim().min(10, "Tell us a little more about your idea (at least 10 characters).").max(1000),
  colours: z.array(z.string().trim().max(60)).max(3, "Choose up to three colours.").default([]),
  vibe: slug,
  size: z.object({
    kind: z.enum(["standard", "measurements"]),
    standard: z.string().trim().max(20).optional(),
    measurements: z.array(z.number(), "Measurements must be ten numbers.").length(10, "Measurements must be ten numbers.").nullish(),
  }),
  neededBy: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date from the calendar.")]).optional(),
  customer: z.object({
    name: z.string().trim().min(2, "Enter your full name.").max(80),
    phone: z.string().trim().min(10, "Enter your mobile number.").max(20),
    email: z.union([z.literal(""), z.string().trim().email("That email doesn't look right.").max(120)]).optional(),
    cityId: objectId,
    address: z.string().trim().min(8, "Add house number, street and area.").max(300),
  }),
  // The terms box must be ticked: original designs only, advance payment, no refunds once making starts.
  termsAccepted: z.literal(true, "Please tick the box to accept the custom-order terms."),
});

/**
 * Creates a custom request (not an order). Sent as a form: the details as JSON in
 * "data", and up to five reference images in "images".
 */
customRouter.post(
  "/requests",
  rateLimit({ name: "custom", windowMs: 10 * 60_000, max: 10, message: "Too many requests from this connection. Please wait a few minutes or message us on WhatsApp." }),
  upload.array("images", MAX_REFERENCE_IMAGES),
  h(async (req, res) => {
    let data: unknown;
    try {
      data = JSON.parse(String(req.body?.data ?? ""));
    } catch {
      throw badRequest("bad_json", "The request wasn't valid. Please try again.");
    }
    const body = requestSchema.parse(data);
    const files = ((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => f.buffer);
    const { request, duplicate } = await createCustomRequest(body, files);
    res.status(duplicate ? 200 : 201).json({ number: request.number, token: requestToken(String(request._id)), duplicate });
  }),
);

function requestFromToken(token: string): string {
  const p = verifyLink(token);
  if (!p || p.scope !== "request") throw new AppError(410, "link_expired", "This link has expired or isn't valid. Message us and we'll send you a new one.");
  return p.orderId;
}

/** The customer's private page for one request: its status and, once sent, the quote. */
customRouter.get(
  "/:token",
  rateLimit({ name: "qlink", windowMs: 60_000, max: 60 }),
  h(async (req, res) => {
    const id = requestFromToken(String(req.params.token));
    const r = await CustomRequest.findById(id).lean();
    if (!r) throw new AppError(410, "link_expired", "This link isn't valid any more.");
    const open = r.status === "quoted" && new Date(r.quote.expiresAt).getTime() > Date.now();
    res.set("cache-control", "no-store");
    res.json({
      request: publicRequestView(r),
      canAccept: open,
      // Shown as expired from the moment the time runs out, even before the tidy-up job has run.
      expired: r.status === "expired" || (r.status === "quoted" && !open),
      paymentMethods: open ? await advanceMethods() : [],
      orderToken: r.orderId && !["declined", "expired"].includes(r.status) ? signLink(String(r.orderId), "order", 30) : null,
    });
  }),
);

/** The owner's sketch for this quote. Private: only this signed link (or a signed-in admin) can read it. */
customRouter.get(
  "/:token/sketch",
  rateLimit({ name: "qlink", windowMs: 60_000, max: 60 }),
  h(async (req, res) => {
    const id = requestFromToken(String(req.params.token));
    const r = await CustomRequest.findById(id).select("quote.sketchKey status").lean();
    if (!r?.quote?.sketchKey || r.status === "new" || r.status === "declined") throw notFound("There is no sketch for this request.");
    const f = await getStorage().getPrivate(r.quote.sketchKey);
    if (!f) throw notFound("There is no sketch for this request.");
    res.set("content-type", f.contentType);
    res.set("cache-control", "private, no-store");
    res.set("x-content-type-options", "nosniff");
    res.send(f.buf);
  }),
);

/** Accept and pay: makes the order. The customer then pays through the normal order link. */
customRouter.post(
  "/:token/accept",
  rateLimit({ name: "qaction", windowMs: 60_000, max: 20 }),
  h(async (req, res) => {
    const id = requestFromToken(String(req.params.token));
    const { paymentMethod } = z.object({ paymentMethod: z.enum(["bank", "easypaisa", "jazzcash"], "Choose how you'd like to pay.") }).parse(req.body);
    const { order, duplicate } = await acceptQuote(id, paymentMethod);
    res.status(duplicate ? 200 : 201).json({ orderNumber: order.number, orderToken: signLink(String(order._id), "order", 30), payNow: order.advanceAmount ?? order.total });
  }),
);
