import { env } from "../config/env.js";
import { sendCapiEvent } from "../integrations/meta/capi.js";
import { logger } from "../lib/logger.js";
import { formatRs } from "../lib/money.js";
import { HOUR, nextPkHour, pkDateKey } from "../lib/time.js";
import { BackInStockRequest, Job, Message, Order, Product, SystemState, Variant } from "../models/index.js";
import { createBackup } from "../services/backup.js";
import { refreshProductDerived } from "../services/catalog.js";
import { handleNotify, handleSendMessage, sendSimpleOwnerAlert, queueOwnerAlert } from "../services/notify.js";
import { SYSTEM, transitionOrder } from "../services/orders.js";
import { enqueue, registerHandler, setFinalFailureHook } from "../services/queue.js";
import { getSettings } from "../services/settings.js";
import { simpleAlert } from "../services/message-content.js";
import { waDigits } from "../lib/phone.js";
import { CustomRequest } from "../models/custom.js";
import { handleCustomNotify, handleDueSoon, handleQuoteStep } from "../services/custom.js";

let registered = false;

export function registerAllHandlers() {
  if (registered) return;
  registered = true;

  registerHandler("notify", handleNotify);
  registerHandler("send_message", handleSendMessage);

  // Custom requests: messages, the quote reminder and expiry, and the due-soon reminder.
  registerHandler("custom_notify", handleCustomNotify);
  registerHandler("custom_quote_step", handleQuoteStep);
  registerHandler("custom_due_soon", handleDueSoon);

  /** Reminder 1, reminder 2 (+ call list), auto-cancel at 48h. Each re-reads the order first. */
  registerHandler("confirmation_step", async ({ orderId, step }: { orderId: string; step: string }) => {
    const order = await Order.findById(orderId).lean();
    if (!order || order.orderStatus !== "pending_confirmation") return; // confirmed or cancelled: do nothing
    if (order.paymentMethod !== "cod") return;
    if (step === "reminder1") {
      await enqueue("notify", { event: "reminder1", orderId }, { uniqueKey: `notify:reminder1:${orderId}` });
    } else if (step === "reminder2") {
      await Order.updateOne(
        { _id: orderId, orderStatus: "pending_confirmation" },
        { $set: { "callList.added": true, "callList.addedAt": new Date() } },
      );
      await enqueue("notify", { event: "reminder2", orderId }, { uniqueKey: `notify:reminder2:${orderId}` });
    } else if (step === "auto_cancel") {
      try {
        await transitionOrder({
          orderId,
          to: "cancelled",
          actor: SYSTEM,
          expectFrom: "pending_confirmation",
          cancelReason: "No confirmation within 48 hours",
        });
      } catch (e: any) {
        if (e?.code === "order_changed" || e?.code === "invalid_transition" || e?.code === "already_done") return;
        throw e;
      }
    }
  });

  registerHandler("owner_alert", async (p: { kind: string; variantId?: string }) => {
    if (p.kind === "low_stock" && p.variantId) {
      const v = await Variant.findById(p.variantId).lean();
      if (!v) return;
      const prod = await Product.findById(v.productId).lean();
      await sendSimpleOwnerAlert(
        "low_stock",
        `Low stock: ${prod?.title ?? v.sku}`,
        [
          `${v.sku}${v.label ? ` (${v.label})` : ""}: ${v.available} available, ${v.reserved} reserved.`,
          prod?.vendor ? `Vendor: ${prod.vendor}${v.vendorSku ? `, vendor SKU ${v.vendorSku}` : ""}` : "No vendor saved for this piece.",
        ],
        `low_stock:${p.variantId}:${pkDateKey(new Date())}`,
        { label: "Update stock", url: `${env.PUBLIC_SITE_URL}/admin/stock?q=${encodeURIComponent(v.sku)}` },
      );
    }
  });

  /** Tell everyone who asked that a piece is back. */
  registerHandler("back_in_stock", async ({ variantId }: { variantId: string }) => {
    const v = await Variant.findById(variantId).lean();
    if (!v || v.available <= 0) return;
    const prod = await Product.findById(v.productId).lean();
    if (!prod || prod.status !== "published") return;
    const url = `${env.PUBLIC_SITE_URL}/product/${prod.slug}`;
    const reqs = await BackInStockRequest.find({ variantId, notifiedAt: null }).limit(500).lean();
    const { renderEmail } = await import("../emails/render.js");
    for (const r of reqs) {
      const key = `bis:${r._id}`;
      const title = `${prod.title}${v.label ? ` (${v.label})` : ""}`;
      if (r.channel === "email") {
        const { html, text } = await renderEmail({
          audience: "customer",
          preview: "The piece you asked about is available again.",
          heading: "It's back",
          intro: [`${title} is available again at ${formatRs(v.price)}. Pieces like this go quickly, so we wanted you to know first.`],
          button: { label: "See the piece", url },
          footer: { businessName: "Das Sitare", replyTo: env.EMAIL_REPLY_TO, siteUrl: env.PUBLIC_SITE_URL },
        });
        await upsertAndSend({ audience: "customer", channel: "email", template: "back_in_stock", to: r.contact, subject: `Back in stock: ${prod.title}`, html, text, dedupeKey: key });
      } else {
        const text = `Good news! ${title} is back at Das Sitare (${formatRs(v.price)}): ${url}`;
        const { getWhatsAppProvider } = await import("../integrations/whatsapp/index.js");
        const wa = getWhatsAppProvider();
        await upsertAndSend({
          audience: "customer",
          channel: "whatsapp",
          template: "back_in_stock",
          to: r.contact,
          subject: `Back in stock: ${prod.title}`,
          text,
          waTemplate: "ds_back_in_stock",
          waParams: [title, formatRs(v.price), `button:${prod.slug}`],
          waFallbackUrl: `https://wa.me/${waDigits(r.contact)}?text=${encodeURIComponent(text)}`,
          status: wa.connected ? "queued" : "manual_pending",
          dedupeKey: key,
        });
      }
      await BackInStockRequest.updateOne({ _id: r._id }, { $set: { notifiedAt: new Date() } });
    }
  });

  /** Server-side Meta events sharing event_id with the browser pixel. */
  registerHandler("capi", async ({ event, orderId }: { event: string; orderId: string }) => {
    const order = await Order.findById(orderId).lean();
    if (!order || order.isDemo) return;
    const t = order.tracking ?? ({} as any);
    await sendCapiEvent({
      event_name: event,
      event_time: Math.floor(Date.now() / 1000),
      event_id: event === "Purchase" ? order.purchaseEventId : `${event.toLowerCase()}_${order.number}`,
      event_source_url: t.landingPage || `${env.PUBLIC_SITE_URL}/checkout`,
      user: {
        phone: order.customer.phone,
        email: order.customer.email || undefined,
        city: order.customer.city,
        externalId: String(order.customerId ?? ""),
        ip: t.clientIp,
        userAgent: t.userAgent,
        fbp: t.fbp,
        fbc: t.fbc,
      },
      custom: {
        currency: "PKR",
        value: order.total,
        order_id: order.number,
        content_ids: order.items.map((i: any) => String(i.variantId)),
        contents: order.items.map((i: any) => ({ id: String(i.variantId), quantity: i.qty, item_price: i.unitPrice })),
      },
    });
  });

  registerHandler("daily_summary", async ({ date }: { date: string }) => {
    await sendDailySummary(date);
  });

  registerHandler("backup", async () => {
    const r = await createBackup();
    logger.info({ backup: r.name, bytes: r.bytes }, "backup done");
  });

  /** Scheduled products go live at their time. */
  registerHandler("publish_scheduled", async () => {
    const due = await Product.find({ status: "scheduled", publishAt: { $lte: new Date() } }).select("_id").lean();
    for (const p of due) {
      await Product.updateOne({ _id: p._id, status: "scheduled" }, { $set: { status: "published", publishedAt: new Date() } });
      await refreshProductDerived(String(p._id));
    }
  });

  // When a job gives up for good, tell the owner what to do.
  setFinalFailureHook(async (job) => {
    if (job.type === "send_message") {
      const msg = await Message.findById((job.payload as any)?.messageId).lean();
      if (msg?.audience === "owner" && msg.template === "system_problem") return; // avoid alert loops
    }
    const what =
      job.type === "send_message"
        ? "A message could not be sent after several tries."
        : `A background task (${job.type}) failed after several tries.`;
    await queueOwnerAlert(
      simpleAlert(
        "system_problem",
        "Something needs you",
        [what, `Error: ${job.error.slice(0, 300)}`, "Open System health and tap Retry once the cause is fixed. Customer WhatsApp messages wait there as one-tap buttons."],
        { label: "Open System health", url: `${env.PUBLIC_SITE_URL}/admin/system` },
      ),
      `system_problem:${job.id}`,
    );
  });
}

async function upsertAndSend(doc: Record<string, unknown> & { dedupeKey: string }) {
  const res = await Message.findOneAndUpdate(
    { dedupeKey: doc.dedupeKey },
    { $setOnInsert: { status: "queued", ...doc } },
    { upsert: true, returnDocument: "after", includeResultMetadata: true },
  );
  if (!res.lastErrorObject?.updatedExisting && res.value?.status === "queued") {
    await enqueue("send_message", { messageId: String(res.value._id) }, { uniqueKey: `send:${doc.dedupeKey}` });
  }
}

export async function buildDailySummary(now = new Date()) {
  const since = new Date(now.getTime() - 24 * HOUR);
  const [placed, toPack, toCall, dispatched, delivered, returned, autoCancelled, failedJobs, manualWa, deliveredOrders, customToQuote, customToMake, quotesExpired] =
    await Promise.all([
      Order.countDocuments({ createdAt: { $gte: since } }),
      Order.countDocuments({ orderStatus: { $in: ["confirmed", "packed"] } }),
      Order.countDocuments({ orderStatus: "pending_confirmation", "callList.added": true }),
      Order.countDocuments({ "statusTimes.dispatchedAt": { $gte: since } }),
      Order.countDocuments({ "statusTimes.deliveredAt": { $gte: since } }),
      Order.countDocuments({ "statusTimes.returnedAt": { $gte: since } }),
      Order.countDocuments({ "statusTimes.cancelledAt": { $gte: since }, cancelReason: /^No confirmation/ }),
      Job.countDocuments({ status: "failed", finishedAt: { $gte: since } }),
      Message.countDocuments({ status: "manual_pending" }),
      Order.find({ "statusTimes.deliveredAt": { $gte: since } }).select("total").lean(),
      CustomRequest.countDocuments({ status: "new" }),
      CustomRequest.countDocuments({ status: { $in: ["paid", "making"] } }),
      CustomRequest.countDocuments({ status: "expired", "times.expiredAt": { $gte: since } }),
    ]);
  const sales = deliveredOrders.reduce((s, o) => s + o.total, 0);
  return { placed, toPack, toCall, dispatched, delivered, returned, autoCancelled, failedJobs, manualWa, sales, customToQuote, customToMake, quotesExpired };
}

export async function sendDailySummary(date: string) {
  const s = await buildDailySummary();
  const problems: string[] = [];
  if (s.failedJobs) problems.push(`${s.failedJobs} failed task(s) in System health`);
  if (s.manualWa) problems.push(`${s.manualWa} WhatsApp message(s) waiting for a tap`);
  await queueOwnerAlert(
    simpleAlert(
      "daily_summary",
      `Daily summary · ${date}`,
      [
        `New orders: ${s.placed}`,
        `To pack: ${s.toPack}`,
        `To call: ${s.toCall}`,
        `Dispatched: ${s.dispatched}`,
        `Delivered: ${s.delivered} (sales ${formatRs(s.sales)})`,
        `Returned: ${s.returned}`,
        `Cancelled (no reply): ${s.autoCancelled}`,
        ...(s.customToQuote || s.customToMake || s.quotesExpired ? [`Custom: ${s.customToQuote} to quote, ${s.customToMake} to make, ${s.quotesExpired} quote(s) expired`] : []),
        problems.length ? `Problems: ${problems.join("; ")}` : "Problems: none",
      ],
      { label: "Open admin", url: `${env.PUBLIC_SITE_URL}/admin` },
    ),
    `daily_summary:${date}`,
  );
  await SystemState.updateOne({ key: "lastDailySummary" }, { $set: { value: { date, at: new Date() } } }, { upsert: true });
}

/**
 * Keeps recurring jobs scheduled: daily summary at 9am Karachi, daily backup
 * at 3am, scheduled publishing every minute. Unique keys make this repeat-safe.
 */
export async function ensureRecurringJobs(now = new Date()) {
  const s = await getSettings();
  const summaryAt = nextPkHour(now, s.messaging?.dailySummaryHour ?? 9);
  await enqueue("daily_summary", { date: pkDateKey(summaryAt) }, { runAt: summaryAt, uniqueKey: `daily_summary:${pkDateKey(summaryAt)}` });
  const backupAt = nextPkHour(now, 3);
  await enqueue("backup", {}, { runAt: backupAt, uniqueKey: `backup:${pkDateKey(backupAt)}`, maxAttempts: 4 });
  const minute = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  await enqueue("publish_scheduled", {}, { runAt: minute, uniqueKey: `publish:${minute.toISOString()}`, maxAttempts: 2 });
}
