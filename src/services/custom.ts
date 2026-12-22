/**
 * "Design your own": custom requests and quotes.
 *
 *   new ──quote──▶ quoted ──accept──▶ accepted ──payment approved──▶ paid ──▶ making ──▶ ready ──▶ dispatched
 *    └──decline──▶ declined            (an order now exists; its payment, packing and dispatch
 *   quoted ──time runs out──▶ expired   go through transitionOrder like any other order)
 *
 * The request carries its own status. From "accepted" on it is linked to a real order;
 * services/custom-sync.ts moves it to paid / dispatched / declined from inside transitionOrder.
 */
import { randomCode } from "../lib/crypto.js";
import { withTransaction } from "../db/connect.js";
import { renderEmail } from "../emails/render.js";
import { getWhatsAppProvider } from "../integrations/whatsapp/index.js";
import { getStorage } from "../integrations/storage/index.js";
import { AppError, badRequest, conflict, notFound } from "../lib/errors.js";
import { cleanMeasurements } from "../lib/measurements.js";
import { normalizePkMobile, waDigits } from "../lib/phone.js";
import { DAY, HOUR, intoQuietWindow, pkDateKey } from "../lib/time.js";
import { City, Customer, CustomRequest, MAX_REFERENCE_IMAGES, Message, Option, Order, Page } from "../models/index.js";
import type { CustomStatus } from "../models/custom.js";
import { customCustomerMessage, customOwnerAlert, type CustomEvent } from "./custom-messages.js";
import { processAndStoreImage } from "./images.js";
import { createMessage, footer, queueOwnerAlert } from "./notify.js";
import { placeCustomOrderTx } from "./orders.js";
import { enqueue } from "./queue.js";
import { getSettings } from "./settings.js";

export const CUSTOM_STATUS_LABELS: Record<CustomStatus, string> = {
  new: "To quote",
  quoted: "Quoted",
  accepted: "Accepted, waiting for payment",
  paid: "Paid, to make",
  making: "Making",
  ready: "Ready to pack",
  dispatched: "Dispatched",
  declined: "Declined",
  expired: "Quote expired",
};

/** Ready-made reasons for the Decline button. The first covers the "original designs only" rule. */
export const DECLINE_REASONS = [
  "This design uses a protected character, logo or brand. We only make original designs.",
  "We can't make this design to the standard we'd want for you.",
  "We can't make it by the date you need.",
];

export function customSettings(s: any) {
  const c = s.custom ?? {};
  return {
    enabled: c.enabled !== false,
    minMakingDays: Number.isFinite(c.minMakingDays) ? Number(c.minMakingDays) : 7,
    quoteExpiryDays: Number.isFinite(c.quoteExpiryDays) ? Number(c.quoteExpiryDays) : 3,
    standardSizes: (Array.isArray(c.standardSizes) && c.standardSizes.length ? c.standardSizes : ["XS", "S", "M", "L"]) as string[],
  };
}

/** Earliest Karachi day a set can be needed by: today plus the minimum making days. */
export function earliestNeededBy(minMakingDays: number, now = new Date()): string {
  return pkDateKey(new Date(now.getTime() + minMakingDays * DAY));
}

/* ------------------------------------------------------------------ */
/* What the form offers                                                */
/* ------------------------------------------------------------------ */

const optionsOf = async (attribute: string) =>
  (await Option.find({ attribute, hidden: false }).sort({ order: 1 }).lean()).map((o) => ({ slug: o.slug as string, name: o.name as string, swatch: (o.swatch as string) || "" }));

/** Choices come from the shop's own options (admin → Options), never a fixed list. */
export async function getCustomOptions() {
  const s = await getSettings();
  const c = customSettings(s);
  const [shapes, lengths, finishes, colours, vibeOptions, occasions, termsPage] = await Promise.all([
    optionsOf("shape"),
    optionsOf("length"),
    optionsOf("finish"),
    optionsOf("colour"),
    optionsOf("vibe"),
    optionsOf("occasion"),
    // The owner's own custom-order terms page, when there is one; otherwise the general terms.
    Page.findOne({ slug: { $in: ["custom-order-terms", "custom-orders"] }, published: true }).select("slug").lean(),
  ]);
  return {
    enabled: c.enabled,
    shapes,
    lengths,
    finishes,
    colours,
    // A "vibe" option group is used when the shop has one; otherwise its occasions.
    vibes: vibeOptions.length ? vibeOptions : occasions,
    sizes: c.standardSizes,
    minMakingDays: c.minMakingDays,
    earliestDate: earliestNeededBy(c.minMakingDays),
    maxImages: MAX_REFERENCE_IMAGES,
    termsPath: `/p/${termsPage?.slug ?? "terms"}`,
  };
}

/* ------------------------------------------------------------------ */
/* Creating a request                                                  */
/* ------------------------------------------------------------------ */

export interface CustomRequestInput {
  idempotencyKey: string;
  shape?: string;
  length?: string;
  finish?: string;
  description: string;
  colours: string[];
  vibe?: string;
  size: { kind: "standard" | "measurements"; standard?: string; measurements?: number[] | null };
  neededBy?: string;
  customer: { name: string; phone: string; email?: string; cityId: string; address: string };
  termsAccepted: boolean;
}

async function newRequestNumber() {
  let number = `CR-${randomCode(6)}`;
  for (let i = 0; i < 5 && (await CustomRequest.exists({ number })); i++) number = `CR-${randomCode(6)}`;
  return number;
}

export async function createCustomRequest(input: CustomRequestInput, files: Buffer[]) {
  const existing = await CustomRequest.findOne({ idempotencyKey: input.idempotencyKey }).lean();
  if (existing) return { request: existing, duplicate: true };

  // Everything is checked before any image is stored.
  if (input.termsAccepted !== true) throw badRequest("terms_required", "Please tick the box to accept the custom-order terms.");
  const opts = await getCustomOptions();
  if (!opts.enabled) throw new AppError(403, "custom_off", "We aren't taking custom orders right now. Please check back soon.");
  const phone = normalizePkMobile(input.customer.phone);
  if (!phone) throw badRequest("invalid_phone", "Enter a Pakistani mobile number like 0300 1234567.");
  const blocked = await Customer.findOne({ phone, blocked: true }).select("_id").lean();
  if (blocked) throw new AppError(403, "cannot_order", "We can't take this request online. Please message us on WhatsApp and we'll help you directly.");
  const city = /^[a-f0-9]{24}$/.test(input.customer.cityId) ? await City.findOne({ _id: input.customer.cityId, active: true }).lean() : null;
  if (!city) throw badRequest("invalid_city", "Choose your city from the list.");

  // A choice is needed only where the shop offers choices.
  const pick = (label: string, list: { slug: string; name: string }[], slug?: string) => {
    if (!list.length) return { slug: "", name: "" };
    const o = list.find((x) => x.slug === slug);
    if (!o) throw badRequest("invalid_choice", `Choose a ${label} from the list.`);
    return { slug: o.slug, name: o.name };
  };
  const shape = pick("shape", opts.shapes, input.shape);
  const length = pick("length", opts.lengths, input.length);
  const finish = pick("finish", opts.finishes, input.finish);
  const colours = [...new Set(input.colours)].map((slug) => {
    const o = opts.colours.find((x) => x.slug === slug);
    if (!o) throw badRequest("invalid_choice", "Choose colours from the list.");
    return o.name;
  });
  if (colours.length > 3) throw badRequest("too_many_colours", "Choose up to three colours.");
  const vibe = input.vibe ? opts.vibes.find((x) => x.slug === input.vibe)?.name : "";
  if (input.vibe && !vibe) throw badRequest("invalid_choice", "Choose a vibe from the list.");

  let size: { kind: "standard" | "measurements"; standard: string; measurements: number[] };
  if (input.size.kind === "measurements") {
    const m = cleanMeasurements(input.size.measurements);
    if (!m) throw badRequest("measurements_required", "Fill in all ten measurements: each a width between 5 and 25 mm.");
    size = { kind: "measurements", standard: "", measurements: m };
  } else {
    if (!input.size.standard || !opts.sizes.includes(input.size.standard)) throw badRequest("invalid_choice", "Choose a size from the list.");
    size = { kind: "standard", standard: input.size.standard, measurements: [] };
  }

  const neededBy = input.neededBy ?? "";
  if (neededBy) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(neededBy) || Number.isNaN(Date.parse(neededBy))) throw badRequest("invalid_date", "Choose a date from the calendar.");
    if (neededBy < opts.earliestDate) throw badRequest("too_soon", `A custom set takes at least ${opts.minMakingDays} days to make. Choose a later date, or leave the date empty.`);
  }
  if (files.length > MAX_REFERENCE_IMAGES) throw badRequest("too_many_images", `Add up to ${MAX_REFERENCE_IMAGES} reference images.`);

  // Real file type and size are checked and each image is re-encoded; stored privately.
  const images: string[] = [];
  for (const buf of files) images.push((await processAndStoreImage(buf, { folder: "custom", private: true })).key);

  try {
    const request = await CustomRequest.create({
      number: await newRequestNumber(),
      idempotencyKey: input.idempotencyKey,
      status: "new",
      design: { shape, length, finish, description: input.description.trim(), colours, vibe: vibe ?? "" },
      images,
      size,
      neededBy,
      customer: {
        name: input.customer.name.trim(),
        phone,
        email: (input.customer.email ?? "").trim().toLowerCase(),
        cityId: city._id,
        city: city.name,
        address: input.customer.address.trim(),
      },
      termsAcceptedAt: new Date(),
    });
    await notifyCustom("request_received", String(request._id));
    return { request: request.toObject(), duplicate: false };
  } catch (e: any) {
    if (e?.code === 11000) {
      const again = await CustomRequest.findOne({ idempotencyKey: input.idempotencyKey }).lean();
      if (again) return { request: again, duplicate: true };
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

/** Queue the messages for a request event. The round keeps a re-sent quote from being swallowed as a repeat. */
export async function notifyCustom(event: CustomEvent, requestId: string, round = 0) {
  await enqueue("custom_notify", { event, requestId, round }, { uniqueKey: `custom_notify:${event}:${requestId}:${round}` });
}

/** What a message needs the request to still be, checked again when the job runs. */
const NEEDS_STATUS: Partial<Record<CustomEvent, CustomStatus[]>> = {
  quote_sent: ["quoted"],
  quote_reminder: ["quoted"],
  quote_expired: ["expired"],
  request_declined: ["declined"],
  custom_due_soon: ["paid", "making"],
};

export async function handleCustomNotify({ event, requestId, round = 0 }: { event: CustomEvent; requestId: string; round?: number }) {
  const req = await CustomRequest.findById(requestId).lean();
  if (!req) return;
  // Re-read first: nothing goes out about a quote that has since been accepted, declined, expired or replaced.
  const needs = NEEDS_STATUS[event];
  if (needs && !needs.includes(req.status)) return;
  if ((event === "quote_sent" || event === "quote_reminder") && req.quote?.round !== round) return;

  const settings = await getSettings();
  const key = `custom:${event}:${requestId}:${round}`;
  const cm = customCustomerMessage(event, req, settings);
  if (cm) {
    const base = { requestId: req._id, audience: "customer", template: cm.template };
    if (req.customer.email) {
      const { html, text } = await renderEmail({ ...cm.email, audience: "customer", footer: await footer() });
      await createMessage({ ...base, channel: "email", to: req.customer.email, subject: cm.subject, html, text, dedupeKey: `${key}:email` });
    }
    const wa = getWhatsAppProvider();
    await createMessage({
      ...base,
      channel: "whatsapp",
      to: req.customer.phone,
      subject: cm.subject,
      text: cm.waText,
      waTemplate: cm.wa.template,
      waParams: [...cm.wa.params, ...(cm.wa.buttonParam ? [`button:${cm.wa.buttonParam}`] : [])],
      waFallbackUrl: `https://wa.me/${waDigits(req.customer.phone)}?text=${encodeURIComponent(cm.waText)}`,
      // Not connected yet: the message waits in admin as a one-tap WhatsApp button.
      status: wa.connected ? "queued" : "manual_pending",
      provider: wa.name,
      dedupeKey: `${key}:whatsapp`,
    });
  }
  const alert = customOwnerAlert(event, req);
  if (alert) await queueOwnerAlert(alert, key);
}

/* ------------------------------------------------------------------ */
/* Quote, decline                                                      */
/* ------------------------------------------------------------------ */

export interface QuoteInput {
  price: number;
  /** Paid in advance. Empty = the full total. */
  deposit?: number | null;
  makingDays: number;
  /** Days the quote stays open. Empty = the setting. */
  expiryDays?: number | null;
  note?: string;
  removeSketch?: boolean;
}

/** Set the price and send it. Also used to change a quote that is still open, or to quote again after one expired. */
export async function sendQuote(requestId: string, input: QuoteInput, sketch: Buffer | null) {
  const req = await CustomRequest.findById(requestId).lean();
  if (!req) throw notFound("That request doesn't exist.");
  if (!["new", "quoted", "expired"].includes(req.status))
    throw conflict("cannot_quote", `This request is ${CUSTOM_STATUS_LABELS[req.status as CustomStatus].toLowerCase()}, so its quote can't be changed.`);
  const s = await getSettings();
  const city = await City.findById(req.customer.cityId).lean();
  const threshold = s.delivery?.freeDeliveryThreshold ?? 0;
  const deliveryFee = threshold > 0 && input.price >= threshold ? 0 : (city?.deliveryFee ?? s.delivery?.defaultFee ?? 0);
  const total = input.price + deliveryFee;
  const deposit = input.deposit == null ? total : input.deposit;
  if (deposit < 1 || deposit > total) throw badRequest("invalid_deposit", `The deposit must be between Rs 1 and the total of Rs ${total.toLocaleString("en-US")} (price plus delivery).`);
  const expiryDays = input.expiryDays ?? customSettings(s).quoteExpiryDays;

  let sketchKey: string = req.quote?.sketchKey ?? "";
  if (sketch) sketchKey = (await processAndStoreImage(sketch, { folder: "custom", private: true })).key;
  else if (input.removeSketch) sketchKey = "";

  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiryDays * DAY);
  const round = (req.quote?.round ?? 0) + 1;
  const res = await CustomRequest.updateOne(
    { _id: req._id, status: req.status, "quote.round": req.quote?.round ?? 0 },
    {
      $set: {
        status: "quoted",
        quote: { price: input.price, deliveryFee, deposit, makingDays: input.makingDays, expiresAt, sketchKey, note: (input.note ?? "").trim(), sentAt: now, round },
        "times.quotedAt": now,
      },
    },
  );
  if (res.modifiedCount !== 1) throw conflict("request_changed", "This request was just changed. Refresh and try again.");
  if (req.quote?.sketchKey && req.quote.sketchKey !== sketchKey) await getStorage().remove(req.quote.sketchKey, { private: true }).catch(() => undefined);

  const id = String(req._id);
  await notifyCustom("quote_sent", id, round);
  // Reminder after 24 hours (in messaging hours) if it would still be open; then the expiry itself.
  const remindAt = intoQuietWindow(new Date(now.getTime() + 24 * HOUR), s.messaging?.quietStartHour, s.messaging?.quietEndHour);
  if (remindAt.getTime() < expiresAt.getTime())
    await enqueue("custom_quote_step", { requestId: id, step: "reminder", round }, { runAt: remindAt, uniqueKey: `custom_quote:reminder:${id}:${round}` });
  await enqueue("custom_quote_step", { requestId: id, step: "expire", round }, { runAt: expiresAt, uniqueKey: `custom_quote:expire:${id}:${round}` });
  return CustomRequest.findById(id).lean();
}

/** Reminder and expiry of one quote round. Each re-reads the request first, so running twice does nothing. */
export async function handleQuoteStep({ requestId, step, round }: { requestId: string; step: "reminder" | "expire"; round: number }) {
  const req = await CustomRequest.findById(requestId).lean();
  if (!req || req.status !== "quoted" || req.quote?.round !== round) return; // accepted, declined, expired or quoted again
  if (step === "reminder") {
    if (new Date(req.quote.expiresAt).getTime() > Date.now()) await notifyCustom("quote_reminder", requestId, round);
    return;
  }
  const res = await CustomRequest.updateOne(
    { _id: req._id, status: "quoted", "quote.round": round, "quote.expiresAt": { $lte: new Date() } },
    { $set: { status: "expired", "times.expiredAt": new Date() } },
  );
  if (res.modifiedCount === 1) await notifyCustom("quote_expired", requestId, round);
}

export async function declineRequest(requestId: string, reason: string) {
  const res = await CustomRequest.findOneAndUpdate(
    { _id: requestId, status: { $in: ["new", "quoted", "expired"] } },
    { $set: { status: "declined", declineReason: reason.trim(), "times.declinedAt": new Date() } },
    { returnDocument: "after" },
  ).lean();
  if (!res) {
    const cur = await CustomRequest.findById(requestId).select("status").lean();
    if (!cur) throw notFound("That request doesn't exist.");
    throw conflict("cannot_decline", cur.status === "declined" ? "This request is already declined." : "The customer has accepted this quote, so there is an order now. Cancel the order instead.");
  }
  await notifyCustom("request_declined", requestId);
  return res;
}

/* ------------------------------------------------------------------ */
/* Accept and pay                                                      */
/* ------------------------------------------------------------------ */

/** Advance-payment methods the shop has switched on. A custom order is never cash on delivery. */
export async function advanceMethods(): Promise<("bank" | "easypaisa" | "jazzcash")[]> {
  const s = await getSettings();
  return [...new Set<"bank" | "easypaisa" | "jazzcash">((s.payments?.accounts ?? []).filter((a: any) => a.enabled).map((a: any) => a.method))];
}

/**
 * The customer accepts the quote: a real order is created, waiting for the advance payment.
 * Refused once the quote has expired or the request was declined. A double tap returns the same order.
 */
export async function acceptQuote(requestId: string, paymentMethod: "bank" | "easypaisa" | "jazzcash") {
  if (!(await advanceMethods()).includes(paymentMethod)) throw badRequest("method_off", "That payment method isn't available. Please choose another.");
  return withTransaction(async (session) => {
    const req = await CustomRequest.findById(requestId).session(session);
    if (!req) throw notFound("That request doesn't exist.");
    if (req.orderId && !["declined", "expired"].includes(req.status)) {
      const order = await Order.findById(req.orderId).session(session).lean();
      if (order) return { order, duplicate: true };
    }
    if (req.status === "expired" || (req.status === "quoted" && new Date(req.quote.expiresAt).getTime() <= Date.now()))
      throw conflict("quote_expired", "This quote has expired. Send your request again and we'll quote it afresh.");
    if (req.status === "declined") throw conflict("request_declined", "This request was declined, so there is nothing to accept.");
    if (req.status !== "quoted") throw conflict("no_quote", "There is no quote to accept yet. We'll message you as soon as it's ready.");
    const blocked = await Customer.findOne({ phone: req.customer.phone, blocked: true }).select("_id").session(session).lean();
    if (blocked) throw new AppError(403, "cannot_order", "We can't take this order online. Please message us on WhatsApp and we'll help you directly.");

    const order = await placeCustomOrderTx(req.toObject(), paymentMethod, session);
    const res = await CustomRequest.updateOne(
      { _id: req._id, status: "quoted", "quote.round": req.quote.round },
      { $set: { status: "accepted", orderId: order._id, "times.acceptedAt": new Date() } },
      { session },
    );
    if (res.modifiedCount !== 1) throw conflict("request_changed", "This quote was just changed. Refresh and try again.");
    return { order, duplicate: false };
  });
}

/* ------------------------------------------------------------------ */
/* Making board                                                        */
/* ------------------------------------------------------------------ */

/** Start making. Refused until the payment has been approved (the request is "paid"). */
export async function startMaking(requestId: string) {
  const req = await CustomRequest.findById(requestId).lean();
  if (!req) throw notFound("That request doesn't exist.");
  const order = req.orderId ? await Order.findById(req.orderId).select("paymentStatus orderStatus").lean() : null;
  if (req.status !== "paid" || order?.paymentStatus !== "paid" || order.orderStatus !== "confirmed") {
    if (["new", "quoted", "accepted"].includes(req.status)) throw conflict("payment_not_approved", "Making can't start until the payment is approved. Open the order and approve the payment first.");
    throw conflict("cannot_start", `This request is ${CUSTOM_STATUS_LABELS[req.status as CustomStatus].toLowerCase()}.`);
  }
  const res = await CustomRequest.updateOne({ _id: req._id, status: "paid" }, { $set: { status: "making", "times.makingAt": new Date() } });
  if (res.modifiedCount !== 1) throw conflict("request_changed", "This request was just changed. Refresh and try again.");
  return CustomRequest.findById(requestId).lean();
}

/** The set is made: the order can now be packed and dispatched like any other. */
export async function markReady(requestId: string) {
  return withTransaction(async (session) => {
    const req = await CustomRequest.findById(requestId).session(session);
    if (!req) throw notFound("That request doesn't exist.");
    if (req.status !== "making")
      throw conflict("not_making", req.status === "paid" ? "Tap Start making first." : `This request is ${CUSTOM_STATUS_LABELS[req.status as CustomStatus].toLowerCase()}.`);
    await CustomRequest.updateOne({ _id: req._id, status: "making" }, { $set: { status: "ready", "times.readyAt": new Date() } }, { session });
    const res = await Order.updateOne({ _id: req.orderId, orderStatus: "confirmed", paymentStatus: "paid" }, { $set: { customReady: true }, $inc: { version: 1 } }, { session });
    if (res.modifiedCount !== 1) throw conflict("order_changed", "The order for this set has changed. Open the order to see it.");
    const oid = String(req.orderId);
    await enqueue("notify", { event: "custom_ready", orderId: oid }, { session, uniqueKey: `notify:custom_ready:${oid}` });
    return CustomRequest.findById(requestId).session(session).lean();
  });
}

/** One day before a paid set is due and it still isn't ready: remind the owner. */
export async function handleDueSoon({ requestId }: { requestId: string }) {
  const req = await CustomRequest.findById(requestId).select("status").lean();
  if (!req || !["paid", "making"].includes(req.status)) return;
  await handleCustomNotify({ event: "custom_due_soon", requestId });
}

/* ------------------------------------------------------------------ */
/* What the customer sees through the signed link                      */
/* ------------------------------------------------------------------ */

export function publicRequestView(req: any) {
  const q = req.quote ?? {};
  const hasQuote = q.price != null && !["new", "declined"].includes(req.status);
  const total = hasQuote ? q.price + q.deliveryFee : 0;
  return {
    number: req.number,
    status: req.status as CustomStatus,
    createdAt: req.createdAt,
    design: { shape: req.design.shape?.name ?? "", length: req.design.length?.name ?? "", finish: req.design.finish?.name ?? "", description: req.design.description, colours: req.design.colours ?? [], vibe: req.design.vibe ?? "" },
    imagesCount: req.images?.length ?? 0,
    size: { kind: req.size.kind, standard: req.size.standard, measurements: req.size.kind === "measurements" ? req.size.measurements : [] },
    neededBy: req.neededBy ?? "",
    customer: { name: req.customer.name.split(" ")[0], city: req.customer.city },
    declineReason: req.status === "declined" ? req.declineReason : "",
    dueAt: req.dueAt ?? null,
    quote: hasQuote
      ? {
          price: q.price,
          deliveryFee: q.deliveryFee,
          total,
          deposit: Math.min(total, q.deposit ?? total),
          makingDays: q.makingDays,
          expiresAt: q.expiresAt,
          note: q.note ?? "",
          hasSketch: !!q.sketchKey,
        }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Customer data: export and delete on request                         */
/* ------------------------------------------------------------------ */

/** A customer's custom requests, for their data export (image keys left out). */
export async function customRequestsOf(phone: string) {
  return CustomRequest.find({ "customer.phone": phone }).select("-images -quote.sketchKey -idempotencyKey").lean();
}

/** Delete on request: personal details, reference images and messages are erased; the request row stays for the accounts. */
export async function eraseCustomRequestsOf(phone: string, anonPhone: string) {
  const list = await CustomRequest.find({ "customer.phone": phone }).select("images quote.sketchKey").lean();
  const storage = getStorage();
  for (const r of list) {
    for (const key of [...(r.images ?? []), r.quote?.sketchKey].filter(Boolean)) await storage.remove(key, { private: true }).catch(() => undefined);
  }
  const ids = list.map((r) => r._id);
  await CustomRequest.updateMany(
    { _id: { $in: ids } },
    { $set: { "customer.name": "Deleted customer", "customer.phone": anonPhone, "customer.email": "", "customer.address": "Deleted", images: [], "quote.sketchKey": "", "design.description": "Deleted", "size.measurements": [] } },
  );
  // Requests still waiting on the customer are closed, so nothing more is sent.
  await CustomRequest.updateMany({ _id: { $in: ids }, status: { $in: ["new", "quoted"] } }, { $set: { status: "declined", declineReason: "Customer data deleted on request", "times.declinedAt": new Date() } });
  await Message.deleteMany({ requestId: { $in: ids }, audience: "customer" });
}
