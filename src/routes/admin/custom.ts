import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { h, requireAdmin } from "../../middleware/auth.js";
import { notFound } from "../../lib/errors.js";
import { formatPkMobile, waDigits } from "../../lib/phone.js";
import { getStorage } from "../../integrations/storage/index.js";
import { CUSTOM_STATUSES, CustomRequest, Message, Order, Settings } from "../../models/index.js";
import { CUSTOM_STATUS_LABELS, DECLINE_REASONS, customSettings, declineRequest, markReady, sendQuote, startMaking } from "../../services/custom.js";
import { MAX_UPLOAD_BYTES } from "../../services/images.js";
import { getSettings, invalidateSettings } from "../../services/settings.js";

/** Custom requests for the owner: queue, quote, decline, making board. Mounted at /api/admin/custom-requests. */
export const adminCustomRouter = Router();
adminCustomRouter.use(requireAdmin());

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

const row = (r: any) => ({
  id: String(r._id),
  number: r.number,
  status: r.status,
  statusLabel: CUSTOM_STATUS_LABELS[r.status as keyof typeof CUSTOM_STATUS_LABELS],
  createdAt: r.createdAt,
  customer: { name: r.customer.name, phone: r.customer.phone, city: r.customer.city },
  summary: [r.design.shape?.name, r.design.length?.name, r.design.finish?.name].filter(Boolean).join(" · "),
  description: r.design.description,
  imagesCount: r.images?.length ?? 0,
  neededBy: r.neededBy ?? "",
  price: r.quote?.price ?? null,
  expiresAt: r.status === "quoted" ? r.quote?.expiresAt : null,
  dueAt: r.dueAt ?? null,
  orderId: r.orderId ? String(r.orderId) : null,
});

/** The queue. ?status=new,quoted filters; ?board=1 is the making board (paid and making, soonest due first). */
adminCustomRouter.get(
  "/",
  h(async (req, res) => {
    const q = z.object({ status: z.string().max(200).optional(), board: z.enum(["1"]).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const filter: any = {};
    if (q.board) filter.status = { $in: ["paid", "making"] };
    else if (q.status) {
      const st = q.status.split(",").filter((s) => (CUSTOM_STATUSES as readonly string[]).includes(s));
      if (st.length) filter.status = { $in: st };
    }
    const perPage = 30;
    const [items, total, counts] = await Promise.all([
      CustomRequest.find(filter).sort(q.board ? { dueAt: 1 } : { createdAt: -1 }).skip((q.page - 1) * perPage).limit(q.board ? 200 : perPage).lean(),
      CustomRequest.countDocuments(filter),
      CustomRequest.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
    ]);
    res.json({
      requests: items.map(row),
      total,
      page: q.page,
      pages: Math.max(1, Math.ceil(total / perPage)),
      counts: Object.fromEntries(counts.map((c: any) => [c._id, c.n])),
    });
  }),
);

/** The two custom-order settings, kept beside the queue they belong to. */
adminCustomRouter.get(
  "/settings",
  h(async (_req, res) => {
    invalidateSettings();
    res.json({ settings: customSettings(await getSettings()) });
  }),
);

adminCustomRouter.put(
  "/settings",
  h(async (req, res) => {
    const b = z
      .object({
        enabled: z.boolean(),
        minMakingDays: z.number().int().min(0, "Enter a whole number of days.").max(120),
        quoteExpiryDays: z.number().int().min(1, "A quote must stay open at least one day.").max(30),
        standardSizes: z.array(z.string().trim().min(1).max(20)).min(1, "Add at least one size.").max(20),
      })
      .parse(req.body);
    await getSettings();
    await Settings.updateOne({ key: "main" }, { $set: { custom: { ...b, standardSizes: [...new Set(b.standardSizes)] } } });
    invalidateSettings();
    res.json({ settings: customSettings(await getSettings()) });
  }),
);

adminCustomRouter.get(
  "/:id",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const r = await CustomRequest.findById(id).lean();
    if (!r) throw notFound("That request doesn't exist.");
    const s = await getSettings();
    const [messages, order] = await Promise.all([
      Message.find({ requestId: id }).sort({ createdAt: 1 }).select("-html").lean(),
      r.orderId ? Order.findById(r.orderId).select("number orderStatus paymentStatus total advanceAmount codAmount payment.submittedAt").lean() : null,
    ]);
    res.json({
      request: { ...r, id: String(r._id), images: undefined, imagesCount: r.images?.length ?? 0, hasSketch: !!r.quote?.sketchKey, idempotencyKey: undefined },
      statusLabel: CUSTOM_STATUS_LABELS[r.status as keyof typeof CUSTOM_STATUS_LABELS],
      can: {
        quote: ["new", "quoted", "expired"].includes(r.status),
        decline: ["new", "quoted", "expired"].includes(r.status),
        startMaking: r.status === "paid",
        ready: r.status === "making",
      },
      defaults: { quoteExpiryDays: customSettings(s).quoteExpiryDays },
      declineReasons: DECLINE_REASONS,
      order: order
        ? { id: String(order._id), number: order.number, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus, total: order.total, advanceAmount: order.advanceAmount ?? order.total, codAmount: order.codAmount, paymentSubmitted: !!order.payment?.submittedAt }
        : null,
      messages: messages.map((m) => ({
        id: String(m._id),
        audience: m.audience,
        channel: m.channel,
        template: m.template,
        to: m.to,
        subject: m.subject,
        text: m.channel === "email" ? "" : m.text,
        status: m.status,
        error: m.error,
        waFallbackUrl: m.waFallbackUrl,
        createdAt: m.createdAt,
        sentAt: m.sentAt,
        isMock: m.isMock,
      })),
      links: { tel: `tel:${r.customer.phone}`, whatsapp: `https://wa.me/${waDigits(r.customer.phone)}`, phoneDisplay: formatPkMobile(r.customer.phone) },
    });
  }),
);

async function sendPrivate(res: any, key: string | undefined) {
  const f = key ? await getStorage().getPrivate(key) : null;
  if (!f) throw notFound("That image doesn't exist.");
  res.set("content-type", f.contentType);
  res.set("cache-control", "private, no-store");
  res.set("x-content-type-options", "nosniff");
  res.send(f.buf);
}

/** A reference image. Private: served only here, to a signed-in admin. */
adminCustomRouter.get(
  "/:id/images/:index",
  h(async (req, res) => {
    const r = await CustomRequest.findById(objectId.parse(req.params.id)).select("images").lean();
    const i = z.coerce.number().int().min(0).max(9).parse(req.params.index);
    await sendPrivate(res, r?.images?.[i]);
  }),
);

adminCustomRouter.get(
  "/:id/sketch",
  h(async (req, res) => {
    const r = await CustomRequest.findById(objectId.parse(req.params.id)).select("quote.sketchKey").lean();
    await sendPrivate(res, r?.quote?.sketchKey);
  }),
);

const whole = (msg: string) => z.coerce.number(msg).int(msg);
const optionalWhole = (msg: string) => z.preprocess((v) => (v === "" || v == null ? null : v), whole(msg).nullable());

/** Send (or change) the quote. A form, so one sketch image can come with it. */
adminCustomRouter.post(
  "/:id/quote",
  upload.single("sketch"),
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const b = z
      .object({
        price: whole("Enter the price in whole rupees.").min(1, "Enter the price in whole rupees.").max(1_000_000),
        deposit: optionalWhole("Enter the deposit in whole rupees, or leave it empty for full payment.").optional(),
        makingDays: whole("Enter the making time in days.").min(1, "Enter the making time in days.").max(120),
        expiryDays: optionalWhole("Enter how many days the quote stays open.").optional(),
        note: z.string().trim().max(500).optional(),
        removeSketch: z.enum(["1"]).optional(),
      })
      .parse(req.body ?? {});
    if (b.expiryDays != null && (b.expiryDays < 1 || b.expiryDays > 30)) throw new z.ZodError([{ code: "custom", path: ["expiryDays"], message: "A quote can stay open 1 to 30 days.", input: b.expiryDays }]);
    const request = await sendQuote(id, { price: b.price, deposit: b.deposit ?? null, makingDays: b.makingDays, expiryDays: b.expiryDays ?? null, note: b.note, removeSketch: b.removeSketch === "1" }, req.file?.buffer ?? null);
    res.json({ ok: true, status: request?.status });
  }),
);

adminCustomRouter.post(
  "/:id/decline",
  h(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(3, "Say why, so the customer knows.").max(300) }).parse(req.body);
    const request = await declineRequest(objectId.parse(req.params.id), reason);
    res.json({ ok: true, status: request.status });
  }),
);

/** Making board. Start making is refused until the payment has been approved. */
adminCustomRouter.post(
  "/:id/start-making",
  h(async (req, res) => {
    const request = await startMaking(objectId.parse(req.params.id));
    res.json({ ok: true, status: request?.status });
  }),
);

adminCustomRouter.post(
  "/:id/ready",
  h(async (req, res) => {
    const request = await markReady(objectId.parse(req.params.id));
    res.json({ ok: true, status: request?.status });
  }),
);
