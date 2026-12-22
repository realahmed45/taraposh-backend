import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { actorOf, h, requireAdmin } from "../../middleware/auth.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { normalizePkMobile } from "../../lib/phone.js";
import { slugify } from "../../lib/slug.js";
import { DAY } from "../../lib/time.js";
import {
  AdSpend,
  AdminUser,
  AuditLog,
  City,
  Coupon,
  Customer,
  FaqItem,
  Job,
  Message,
  Order,
  Page,
  Review,
  Settings,
  SystemState,
} from "../../models/index.js";
import { HOME_SECTION_TYPES } from "../../models/content.js";
import { createAdmin } from "../../services/auth.js";
import { createBackup, restoreSafely } from "../../services/backup.js";
import { shopFactsOverview } from "../../services/shop-facts.js";
import { dashboard, reports } from "../../services/reports.js";
import { retryJob } from "../../services/queue.js";
import { ALERT_KINDS, getSettings, invalidateSettings } from "../../services/settings.js";
import { sendTestEmails } from "../../services/test-emails.js";
import { getEmailProvider } from "../../integrations/email/index.js";
import { getWhatsAppProvider } from "../../integrations/whatsapp/index.js";
import { getStorage } from "../../integrations/storage/index.js";
import { getBackupStore } from "../../integrations/backup/index.js";
import { getCourier } from "../../integrations/courier/index.js";

export const adminManageRouter = Router();
adminManageRouter.use(requireAdmin());

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const rangeSchema = z.object({ from: z.string().datetime().optional(), to: z.string().datetime().optional() });
function range(q: unknown) {
  const r = rangeSchema.parse(q);
  const to = r.to ? new Date(r.to) : new Date();
  const from = r.from ? new Date(r.from) : new Date(to.getTime() - 30 * DAY);
  return { from, to };
}
const audit = (req: any, action: string, target = "", data: unknown = null) =>
  AuditLog.create({ userId: req.admin.id, actor: req.admin.name, action, target, data, ip: req.ip });

/* ----------------------------- Home & reports ----------------------------- */

adminManageRouter.get("/dashboard", h(async (req, res) => { const { from, to } = range(req.query); res.json(await dashboard(from, to)); }));
adminManageRouter.get("/reports", h(async (req, res) => { const { from, to } = range(req.query); res.json(await reports(from, to)); }));

adminManageRouter.get("/ad-spend", h(async (_req, res) => res.json({ entries: await AdSpend.find({}).sort({ date: -1 }).limit(365).lean() })));
adminManageRouter.post(
  "/ad-spend",
  h(async (req, res) => {
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), campaign: z.string().trim().min(1).max(200), amount: z.number().int().min(0) }).parse(req.body);
    await AdSpend.updateOne({ date: b.date, campaign: b.campaign }, { $set: { amount: b.amount } }, { upsert: true });
    res.json({ ok: true });
  }),
);
adminManageRouter.delete("/ad-spend/:id", h(async (req, res) => { await AdSpend.deleteOne({ _id: objectId.parse(req.params.id) }); res.json({ ok: true }); }));

/* ----------------------------- Settings ----------------------------- */

const menuItem = z.object({ label: z.string().trim().min(1).max(40), href: z.string().trim().max(200).regex(/^(\/|https:\/\/)/, "Links start with / or https://") });

const settingsSchema = z
  .object({
    business: z.object({
      name: z.string().max(80), legalName: z.string().max(120), phone: z.string().max(30), whatsapp: z.string().max(30), email: z.string().max(120),
      address: z.string().max(300), instagram: z.string().max(200), facebook: z.string().max(200), returnAddress: z.string().max(300),
    }).partial(),
    delivery: z.object({
      defaultFee: z.number().int().min(0).max(5000), freeDeliveryThreshold: z.number().int().min(0).max(1_000_000),
      defaultEtaMinDays: z.number().int().min(0).max(30), defaultEtaMaxDays: z.number().int().min(0).max(60),
      courierCostPerParcel: z.number().int().min(0).max(5000), returnCostPerParcel: z.number().int().min(0).max(5000),
    }).partial(),
    payments: z.object({
      codEnabled: z.boolean(), codMaxOrder: z.number().int().min(0), advanceDiscountPercent: z.number().min(0).max(50),
      accounts: z.array(z.object({
        method: z.enum(["bank", "easypaisa", "jazzcash"]), title: z.string().trim().min(1).max(60), accountName: z.string().max(80).default(""),
        accountNumber: z.string().max(40).default(""), iban: z.string().max(40).default(""), instructions: z.string().max(300).default(""), enabled: z.boolean().default(true),
      })).max(10),
    }).partial(),
    messaging: z.object({
      reminder1Hours: z.number().min(0.01).max(72), reminder2Hours: z.number().min(0.02).max(96), autoCancelHours: z.number().min(0.03).max(240),
      quietStartHour: z.number().int().min(0).max(23), quietEndHour: z.number().int().min(1).max(24), reviewRequestDays: z.number().min(0).max(60),
      dailySummaryHour: z.number().int().min(0).max(23), textOverrides: z.record(z.string(), z.string().max(1000)),
    }).partial(),
    alerts: z.object({
      emails: z.array(z.string().trim().email()).max(10),
      enabled: z.record(z.enum(ALERT_KINDS), z.boolean()),
    }).partial(),
    exchange: z.object({ windowDays: z.number().int().min(0).max(60) }).partial(),
    announcement: z.object({ text: z.string().max(160), link: z.string().max(200), active: z.boolean() }).partial(),
    homeSections: z.array(z.object({ type: z.enum(HOME_SECTION_TYPES), enabled: z.boolean(), title: z.string().max(80).default(""), subtitle: z.string().max(200).default(""), config: z.record(z.string(), z.any()).default({}) })).max(20),
    menu: z.array(menuItem).max(12),
    footerMenu: z.array(menuItem).max(20),
    tracking: z.object({ metaPixelId: z.string().regex(/^\d{0,20}$/, "The pixel ID is a number.") }).partial(),
    stock: z.object({ defaultLowStockLevel: z.number().int().min(0).max(1000) }).partial(),
    // The owner's own values for the info pages. Empty is allowed: an empty fact hides its sentence.
    facts: z.object({
      aboutUs: z.string().trim().max(1500), hours: z.string().trim().max(120), glueHoldSeconds: z.string().trim().max(40), soakMinutes: z.string().trim().max(40),
      wearTimeTabs: z.string().trim().max(120), wearTimeGlue: z.string().trim().max(120), deliveryMajorDays: z.string().trim().max(40), deliveryOtherDays: z.string().trim().max(40),
      returnCourierPolicy: z.string().trim().max(400), codRefundPolicy: z.string().trim().max(400), taxWording: z.string().trim().max(120),
      sizeChart: z.object({
        unit: z.string().trim().max(12),
        columns: z.array(z.string().trim().min(1, "Name every column.").max(30)).min(1, "The chart needs at least one column.").max(8),
        rows: z.array(z.object({ label: z.string().trim().min(1, "Name every row.").max(30), values: z.array(z.string().trim().max(20)).max(8) })).max(30),
      }),
    }).partial(),
    maintenanceMode: z.boolean(),
    maintenanceMessage: z.string().max(300),
  })
  .partial();

adminManageRouter.get(
  "/settings",
  h(async (_req, res) => {
    invalidateSettings();
    const s = await getSettings();
    res.json({
      settings: s,
      alertKinds: ALERT_KINDS,
      integrations: {
        email: getEmailProvider().name,
        whatsapp: getWhatsAppProvider().name,
        whatsappConnected: getWhatsAppProvider().connected,
        storage: getStorage().name,
        backup: getBackupStore().name,
        courier: getCourier().name,
        metaCapi: env.META_CAPI_PROVIDER,
        emailFrom: env.EMAIL_FROM,
        replyTo: env.EMAIL_REPLY_TO,
      },
    });
  }),
);

adminManageRouter.put(
  "/settings",
  h(async (req, res) => {
    const b = settingsSchema.parse(req.body);
    const set: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) {
      if (v && typeof v === "object" && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) set[`${k}.${k2}`] = v2;
      else set[k] = v;
    }
    if (typeof set["business.whatsapp"] === "string" && set["business.whatsapp"]) {
      const p = normalizePkMobile(set["business.whatsapp"] as string);
      if (!p) throw badRequest("invalid_phone", "WhatsApp number: use a Pakistani mobile like 0300 1234567.");
      set["business.whatsapp"] = p;
    }
    await getSettings();
    await Settings.updateOne({ key: "main" }, { $set: set });
    invalidateSettings();
    await audit(req, "settings_updated", "", Object.keys(set));
    res.json({ settings: await getSettings() });
  }),
);

/** Shop facts: the stored values, which are still empty, and the pages each one feeds. */
adminManageRouter.get("/shop-facts", h(async (_req, res) => res.json(await shopFactsOverview())));

/* ----------------------------- Cities ----------------------------- */

const citySchema = z.object({
  name: z.string().trim().min(2).max(60), province: z.string().max(40).default(""), deliveryFee: z.number().int().min(0).max(5000),
  etaMinDays: z.number().int().min(0).max(30).default(2), etaMaxDays: z.number().int().min(0).max(60).default(5), codAvailable: z.boolean().default(true), active: z.boolean().default(true), order: z.number().int().default(100),
});
adminManageRouter.get("/cities", h(async (_req, res) => res.json({ cities: (await City.find({}).sort({ order: 1, name: 1 }).lean()).map((c) => ({ ...c, id: String(c._id) })) })));
adminManageRouter.post("/cities", h(async (req, res) => {
  const b = citySchema.parse(req.body);
  if (await City.exists({ name: new RegExp(`^${b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") })) throw badRequest("exists", `${b.name} is already in the list.`);
  res.status(201).json(await City.create(b));
}));
adminManageRouter.put("/cities/:id", h(async (req, res) => res.json(await City.findByIdAndUpdate(objectId.parse(req.params.id), { $set: citySchema.partial().parse(req.body) }, { returnDocument: "after" }))));
adminManageRouter.post("/cities/bulk-fee", h(async (req, res) => {
  const b = z.object({ deliveryFee: z.number().int().min(0).max(5000) }).parse(req.body);
  const r = await City.updateMany({}, { $set: { deliveryFee: b.deliveryFee } });
  res.json({ updated: r.modifiedCount });
}));

/* ----------------------------- Pages & FAQ ----------------------------- */

const pageSchema = z.object({ title: z.string().trim().min(1).max(120), slug: z.string().trim().max(80).optional(), body: z.string().max(60_000), seoDescription: z.string().max(170).default(""), published: z.boolean().default(true), needsReview: z.boolean().optional() });
adminManageRouter.get("/pages", h(async (_req, res) => res.json({ pages: (await Page.find({}).sort({ title: 1 }).lean()).map((p) => ({ ...p, id: String(p._id) })) })));
adminManageRouter.post("/pages", h(async (req, res) => {
  const b = pageSchema.parse(req.body);
  const slug = slugify(b.slug || b.title);
  if (await Page.exists({ slug })) throw badRequest("exists", "A page with that address already exists.");
  res.status(201).json(await Page.create({ ...b, slug, needsReview: false }));
}));
adminManageRouter.put("/pages/:id", h(async (req, res) => {
  const b = pageSchema.partial().omit({ slug: true }).parse(req.body);
  // Saving a page means the owner has looked at it.
  const p = await Page.findByIdAndUpdate(objectId.parse(req.params.id), { $set: { ...b, needsReview: b.needsReview ?? false } }, { returnDocument: "after" });
  if (!p) throw notFound();
  res.json(p);
}));
adminManageRouter.delete("/pages/:id", h(async (req, res) => { await Page.deleteOne({ _id: objectId.parse(req.params.id) }); res.json({ ok: true }); }));

const faqSchema = z.object({ question: z.string().trim().min(3).max(200), answer: z.string().trim().min(1).max(3000), group: z.string().trim().max(40).default("General"), order: z.number().int().default(0), published: z.boolean().default(true) });
adminManageRouter.get("/faq", h(async (_req, res) => res.json({ items: (await FaqItem.find({}).sort({ group: 1, order: 1 }).lean()).map((f) => ({ ...f, id: String(f._id) })) })));
adminManageRouter.post("/faq", h(async (req, res) => res.status(201).json(await FaqItem.create(faqSchema.parse(req.body)))));
adminManageRouter.put("/faq/:id", h(async (req, res) => res.json(await FaqItem.findByIdAndUpdate(objectId.parse(req.params.id), { $set: faqSchema.partial().parse(req.body) }, { returnDocument: "after" }))));
adminManageRouter.delete("/faq/:id", h(async (req, res) => { await FaqItem.deleteOne({ _id: objectId.parse(req.params.id) }); res.json({ ok: true }); }));

/* ----------------------------- Coupons ----------------------------- */

const couponSchema = z
  .object({
    code: z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9_-]+$/, "Codes use letters and numbers only."),
    type: z.enum(["percent", "fixed", "free_delivery"]),
    value: z.number().int().min(0).default(0),
    minSpend: z.number().int().min(0).default(0),
    maxDiscount: z.number().int().min(0).nullish(),
    startsAt: z.string().datetime().nullish(),
    endsAt: z.string().datetime().nullish(),
    totalLimit: z.number().int().min(1).nullish(),
    perPhoneLimit: z.number().int().min(1).nullish(),
    active: z.boolean().default(true),
    note: z.string().max(200).default(""),
  })
  .refine((c) => c.type !== "percent" || (c.value >= 1 && c.value <= 90), { message: "Percentage must be between 1 and 90.", path: ["value"] })
  .refine((c) => c.type !== "fixed" || c.value >= 1, { message: "Enter the discount in rupees.", path: ["value"] });

adminManageRouter.get("/coupons", h(async (_req, res) => res.json({ coupons: (await Coupon.find({}).sort({ createdAt: -1 }).lean()).map((c) => ({ ...c, id: String(c._id) })) })));
adminManageRouter.post("/coupons", h(async (req, res) => {
  const b = couponSchema.parse(req.body);
  if (await Coupon.exists({ code: b.code.toUpperCase() })) throw badRequest("exists", "That code already exists.");
  res.status(201).json(await Coupon.create(b));
}));
adminManageRouter.put("/coupons/:id", h(async (req, res) => {
  const b = couponSchema.parse(req.body);
  const { code: _code, ...rest } = b;
  const c = await Coupon.findByIdAndUpdate(objectId.parse(req.params.id), { $set: rest }, { returnDocument: "after" });
  if (!c) throw notFound();
  res.json(c);
}));
adminManageRouter.delete("/coupons/:id", h(async (req, res) => {
  const c = await Coupon.findById(objectId.parse(req.params.id));
  if (!c) throw notFound();
  if (c.usedCount > 0) {
    c.active = false; // keep history of used codes
    await c.save();
    return res.json({ ok: true, deactivated: true });
  }
  await c.deleteOne();
  res.json({ ok: true });
}));

/* ----------------------------- Reviews ----------------------------- */

adminManageRouter.get("/reviews", h(async (req, res) => {
  const status = z.enum(["pending", "approved", "removed"]).default("pending").parse(req.query.status);
  const reviews = await Review.find({ status }).sort({ createdAt: -1 }).limit(200).lean();
  const { Product } = await import("../../models/index.js");
  const ps = await Product.find({ _id: { $in: reviews.map((r) => r.productId) } }).select("title slug").lean();
  res.json({ reviews: reviews.map((r) => ({ ...r, id: String(r._id), product: ps.find((p) => String(p._id) === String(r.productId)) })) });
}));

/**
 * Approve, or remove ONLY for spam or abuse. A genuine negative review must stay:
 * removal requires choosing "spam" or "abuse" as the reason, and is logged.
 */
adminManageRouter.post("/reviews/:id", h(async (req, res) => {
  const b = z.discriminatedUnion("action", [
    z.object({ action: z.literal("approve") }),
    z.object({ action: z.literal("remove"), reason: z.enum(["spam", "abuse"]) }),
  ]).parse(req.body);
  const r = await Review.findByIdAndUpdate(
    objectId.parse(req.params.id),
    { $set: b.action === "approve" ? { status: "approved", removedReason: "" } : { status: "removed", removedReason: b.reason } },
    { returnDocument: "after" },
  );
  if (!r) throw notFound();
  await audit(req, `review_${b.action}`, String(r._id), b);
  res.json(r);
}));

/* ----------------------------- Customers ----------------------------- */

adminManageRouter.get("/customers", h(async (req, res) => {
  const q = z.object({ q: z.string().trim().max(80).optional(), blocked: z.enum(["1"]).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const filter: any = {};
  if (q.blocked) filter.blocked = true;
  if (q.q) {
    const phone = normalizePkMobile(q.q);
    if (phone) filter.phone = phone;
    else filter.name = { $regex: q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
  }
  const [customers, total] = await Promise.all([Customer.find(filter).sort({ lastOrderAt: -1 }).skip((q.page - 1) * 40).limit(40).lean(), Customer.countDocuments(filter)]);
  res.json({ customers: customers.map((c) => ({ ...c, id: String(c._id) })), total, pages: Math.max(1, Math.ceil(total / 40)) });
}));

adminManageRouter.get("/customers/export.csv", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const customers = await Customer.find({}).sort({ lastOrderAt: -1 }).limit(50000).lean();
  const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const rows = customers.map((c) => [c.name, c.phone, c.email, c.city, c.ordersCount, c.deliveredCount, c.returnedCount, c.totalSpent, c.blocked ? "blocked" : ""].map(cell).join(","));
  await audit(req, "customers_exported");
  res.set("content-type", "text/csv; charset=utf-8");
  res.set("content-disposition", 'attachment; filename="dassitare-customers.csv"');
  res.send(`\uFEFF"Name","Phone","Email","City","Orders","Delivered","Returned","Spent","Blocked"\n${rows.join("\n")}`);
}));

adminManageRouter.get("/customers/:id", h(async (req, res) => {
  const c = await Customer.findById(objectId.parse(req.params.id)).lean();
  if (!c) throw notFound();
  const orders = await Order.find({ customerId: c._id }).sort({ createdAt: -1 }).limit(100).select("number total orderStatus paymentStatus createdAt").lean();
  const done = c.deliveredCount + c.returnedCount;
  res.json({ customer: { ...c, id: String(c._id), deliverySuccess: done ? Math.round((c.deliveredCount / done) * 100) : null }, orders: orders.map((o) => ({ ...o, id: String(o._id) })) });
}));

adminManageRouter.put("/customers/:id", h(async (req, res) => {
  const b = z.object({ notes: z.string().max(2000).optional(), blocked: z.boolean().optional(), blockedReason: z.string().max(200).optional() }).parse(req.body);
  const c = await Customer.findByIdAndUpdate(objectId.parse(req.params.id), { $set: b }, { returnDocument: "after" });
  if (!c) throw notFound();
  if (b.blocked !== undefined) await audit(req, b.blocked ? "customer_blocked" : "customer_unblocked", String(c._id));
  res.json(c);
}));

/** Export one customer's data on request. */
adminManageRouter.get("/customers/:id/export", h(async (req, res) => {
  const c = await Customer.findById(objectId.parse(req.params.id)).lean();
  if (!c) throw notFound();
  const orders = await Order.find({ customerId: c._id }).select("-tracking.clientIp -idempotencyKey").lean();
  await audit(req, "customer_data_exported", String(c._id));
  res.set("content-disposition", `attachment; filename="customer-${c._id}.json"`);
  const { customRequestsOf } = await import("../../services/custom.js");
  res.json({ customer: c, orders, customRequests: await customRequestsOf(c.phone) });
}));

/**
 * Delete on request: personal details are erased from the customer and their
 * finished orders. Order totals stay (anonymised) so accounts still add up.
 */
adminManageRouter.delete("/customers/:id", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const c = await Customer.findById(objectId.parse(req.params.id));
  if (!c) throw notFound();
  const open = await Order.countDocuments({ customerId: c._id, orderStatus: { $in: ["pending_confirmation", "confirmed", "packed", "dispatched", "out_for_delivery", "returning"] } });
  if (open) throw badRequest("open_orders", `This customer has ${open} open order(s). Finish or cancel them first.`);
  const anon = `+00${String(c._id).slice(-10)}`;
  await Order.updateMany(
    { customerId: c._id },
    { $set: { "customer.name": "Deleted customer", "customer.phone": anon, "customer.email": "", "customer.address": "Deleted", "customer.landmark": "", "customer.note": "", tracking: {} } },
  );
  await Message.deleteMany({ orderId: { $in: (await Order.find({ customerId: c._id }).select("_id").lean()).map((o) => o._id) }, audience: "customer" });
  const { eraseCustomRequestsOf } = await import("../../services/custom.js");
  await eraseCustomRequestsOf(c.phone, anon);
  await c.deleteOne();
  await audit(req, "customer_deleted", String(c._id));
  res.json({ ok: true });
}));

/* ----------------------------- System health ----------------------------- */

adminManageRouter.get("/system", h(async (_req, res) => {
  const since = new Date(Date.now() - 7 * DAY);
  const [failedJobs, queued, running, msgAgg, manual, failedMsgs, lastBackup, lastSummary, backups] = await Promise.all([
    Job.find({ status: "failed" }).sort({ finishedAt: -1 }).limit(100).lean(),
    Job.countDocuments({ status: "queued", runAt: { $lte: new Date() } }),
    Job.countDocuments({ status: "running" }),
    Message.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { channel: "$channel", status: "$status" }, n: { $sum: 1 } } }]),
    Message.find({ status: "manual_pending" }).sort({ createdAt: -1 }).limit(100).select("-html").lean(),
    Message.find({ status: { $in: ["failed", "bounced", "complained"] }, createdAt: { $gte: since } }).sort({ createdAt: -1 }).limit(100).select("-html").lean(),
    SystemState.findOne({ key: "lastBackup" }).lean(),
    SystemState.findOne({ key: "lastDailySummary" }).lean(),
    getBackupStore().list().catch(() => []),
  ]);
  const heartbeat = await SystemState.findOne({ key: "workerHeartbeat" }).lean();
  res.json({
    worker: { lastSeen: (heartbeat?.value as any)?.at ?? null, ok: !!heartbeat && Date.now() - new Date((heartbeat.value as any).at).getTime() < 120_000 },
    queue: { dueNow: queued, running },
    failedJobs: failedJobs.map((j) => ({ id: String(j._id), type: j.type, error: j.lastError, attempts: j.attempts, finishedAt: j.finishedAt, payload: j.payload })),
    messages: msgAgg.map((m) => ({ channel: m._id.channel, status: m._id.status, count: m.n })),
    manualMessages: manual.map((m) => ({ id: String(m._id), orderId: m.orderId ? String(m.orderId) : null, to: m.to, template: m.template, text: m.text, waFallbackUrl: m.waFallbackUrl, createdAt: m.createdAt })),
    failedMessages: failedMsgs.map((m) => ({ id: String(m._id), orderId: m.orderId ? String(m.orderId) : null, channel: m.channel, audience: m.audience, to: m.to, template: m.template, status: m.status, error: m.error, createdAt: m.createdAt })),
    lastBackup: lastBackup?.value ?? null,
    lastDailySummary: lastSummary?.value ?? null,
    backups: backups.sort((a, b) => +(b.at ?? 0) - +(a.at ?? 0)).slice(0, 14),
    integrations: {
      email: getEmailProvider().name, whatsapp: getWhatsAppProvider().name,
      storage: getStorage().name, backup: getBackupStore().name, metaCapi: env.META_CAPI_PROVIDER,
    },
  });
}));

adminManageRouter.post("/system/jobs/:id/retry", h(async (req, res) => {
  const r = await retryJob(objectId.parse(req.params.id));
  // Retrying a send job also re-queues its message.
  const job = await Job.findById(req.params.id).lean();
  if (job?.type === "send_message") await Message.updateOne({ _id: (job.payload as any).messageId, status: "failed" }, { $set: { status: "queued", error: "" } });
  res.json({ ok: r.modifiedCount === 1 });
}));

adminManageRouter.post("/system/jobs/retry-all", h(async (_req, res) => {
  const jobs = await Job.find({ status: "failed" }).limit(500).lean();
  for (const j of jobs) {
    await retryJob(String(j._id));
    if (j.type === "send_message") await Message.updateOne({ _id: (j.payload as any).messageId, status: "failed" }, { $set: { status: "queued", error: "" } });
  }
  res.json({ retried: jobs.length });
}));

adminManageRouter.delete("/system/jobs/:id", h(async (req, res) => { await Job.deleteOne({ _id: objectId.parse(req.params.id), status: "failed" }); res.json({ ok: true }); }));

adminManageRouter.post("/system/backup", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const r = await createBackup();
  await audit(req, "backup_created", r.name);
  res.json(r);
}));

/**
 * Replace the shop's data with a backup. Owner only, and only with RESTORE typed out.
 * A fresh backup of the current data is saved first, so this can be undone.
 */
adminManageRouter.post("/system/restore", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const b = z.object({ name: z.string().min(1).max(200), confirm: z.string().max(20).default("") }).parse(req.body);
  if (b.confirm !== "RESTORE") throw badRequest("not_confirmed", "Type RESTORE in capital letters to confirm. Nothing was changed.");
  const r = await restoreSafely(b.name);
  invalidateSettings();
  await audit(req, "backup_restored", b.name, { safetyBackup: r.safetyBackup, documents: r.documents });
  res.json(r);
}));

/** Sends a test of every email (customer + owner) to the signed-in admin. */
adminManageRouter.post("/system/test-emails", h(async (req, res) => {
  const to = z.object({ to: z.string().email().optional() }).parse(req.body ?? {}).to ?? req.admin!.email;
  res.json(await sendTestEmails(to));
}));

adminManageRouter.get("/audit", requireAdmin({ role: "owner" }), h(async (_req, res) => res.json({ entries: await AuditLog.find({}).sort({ createdAt: -1 }).limit(200).lean() })));

/* ----------------------------- Team (owner only) ----------------------------- */

adminManageRouter.get("/team", requireAdmin({ role: "owner" }), h(async (_req, res) => {
  const users = await AdminUser.find({}).select("email name role totpEnabled lastLoginAt disabled").lean();
  res.json({ users: users.map((u) => ({ ...u, id: String(u._id) })) });
}));

adminManageRouter.post("/team", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const b = z.object({ email: z.string().trim().email(), name: z.string().trim().min(2).max(60), password: z.string().min(12, "Use at least 12 characters.").max(200) }).parse(req.body);
  const u = await createAdmin(b.email, b.name, b.password, "staff");
  await audit(req, "staff_created", b.email);
  res.status(201).json({ id: String(u._id) });
}));

adminManageRouter.put("/team/:id", requireAdmin({ role: "owner" }), h(async (req, res) => {
  const b = z.object({ disabled: z.boolean() }).parse(req.body);
  const id = objectId.parse(req.params.id);
  if (id === req.admin!.id) throw badRequest("self", "You can't disable your own account.");
  await AdminUser.updateOne({ _id: id, role: "staff" }, { $set: b });
  if (b.disabled) { const { Session } = await import("../../models/index.js"); await Session.deleteMany({ userId: id }); }
  res.json({ ok: true });
}));

void actorOf;

/* ----------------------------- Notices (backup alerts inside admin) ----------------------------- */

adminManageRouter.get(
  "/notices",
  h(async (req, res) => {
    const { AdminNotice } = await import("../../models/system.js");
    const since = typeof req.query.since === "string" && !Number.isNaN(Date.parse(req.query.since)) ? new Date(req.query.since) : null;
    const [unread, items] = await Promise.all([
      AdminNotice.countDocuments({ readAt: null }),
      AdminNotice.find(since ? { createdAt: { $gt: since } } : {}).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    res.json({
      unread,
      items: items.map((n: any) => ({ id: String(n._id), kind: n.kind, title: n.title, body: n.body, link: n.link, orderId: n.orderId ? String(n.orderId) : null, read: !!n.readAt, createdAt: n.createdAt })),
    });
  }),
);

adminManageRouter.post(
  "/notices/read",
  h(async (req, res) => {
    const { AdminNotice } = await import("../../models/system.js");
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => typeof x === "string" && /^[a-f0-9]{24}$/.test(x)).slice(0, 200) : null;
    await AdminNotice.updateMany({ readAt: null, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { readAt: new Date() } });
    res.json({ ok: true, unread: await AdminNotice.countDocuments({ readAt: null }) });
  }),
);
