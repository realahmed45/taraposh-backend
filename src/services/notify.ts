import { AdminNotice } from "../models/system.js";
import { env } from "../config/env.js";
import { renderEmail } from "../emails/render.js";
import { getEmailProvider } from "../integrations/email/index.js";
import { getTelegramProvider } from "../integrations/telegram/index.js";
import { getWhatsAppProvider } from "../integrations/whatsapp/index.js";
import { logger } from "../lib/logger.js";
import { waDigits } from "../lib/phone.js";
import { Message, Order } from "../models/index.js";
import {
  customerMessage,
  ownerAlertForEvent,
  simpleAlert,
  type CustomerEvent,
  type OwnerAlert,
} from "./message-content.js";
import { PermanentJobError, enqueue } from "./queue.js";
import { getSettings, isAlertEnabled, type AlertKind } from "./settings.js";

const footer = async () => {
  const s = await getSettings();
  return { businessName: s.business?.name ?? "Taraposh", replyTo: env.EMAIL_REPLY_TO, siteUrl: env.PUBLIC_SITE_URL };
};

async function createMessage(doc: Record<string, unknown> & { dedupeKey: string }) {
  // Upsert on dedupeKey: running the same notify job twice never creates two messages.
  const res = await Message.findOneAndUpdate(
    { dedupeKey: doc.dedupeKey },
    { $setOnInsert: doc },
    { upsert: true, returnDocument: "after", includeResultMetadata: true },
  );
  const msg = res.value!;
  const created = !res.lastErrorObject?.updatedExisting;
  if (created && msg.status === "queued") {
    await enqueue("send_message", { messageId: String(msg._id) }, { uniqueKey: `send:${doc.dedupeKey}` });
  }
  return msg;
}

/** Queue customer messages (email + WhatsApp) and owner alerts for an order event. */
export async function handleNotify({ event, orderId }: { event: string; orderId: string }) {
  const order = await Order.findById(orderId).lean();
  if (!order) return;
  const settings = await getSettings();
  const ft = await footer();

  const cm = customerMessage(event as CustomerEvent, order, settings);
  if (cm) {
    // A cancelled or confirmed order never gets a reminder: checked here and again at send time.
    if (cm.requiresOrderStatus?.length && !cm.requiresOrderStatus.includes(order.orderStatus)) {
      logger.info({ event, orderId }, "notify skipped: order moved on");
    } else {
      const base = { orderId: order._id, audience: "customer", template: cm.template, requiresOrderStatus: cm.requiresOrderStatus ?? [] };
      if (order.customer.email) {
        const { html, text } = await renderEmail({ ...cm.email, audience: "customer", footer: ft });
        await createMessage({
          ...base,
          channel: "email",
          to: order.customer.email,
          subject: cm.subject,
          html,
          text,
          dedupeKey: `${event}:${orderId}:email${eventSuffix(event, order)}`,
        });
      }
      const wa = getWhatsAppProvider();
      const fallback = `https://wa.me/${waDigits(order.customer.phone)}?text=${encodeURIComponent(cm.waText)}`;
      await createMessage({
        ...base,
        channel: "whatsapp",
        to: order.customer.phone,
        subject: cm.subject,
        text: cm.waText,
        waTemplate: cm.wa.template,
        waParams: [...cm.wa.params, ...(cm.wa.buttonParam ? [`button:${cm.wa.buttonParam}`] : [])],
        waFallbackUrl: fallback,
        // Not connected yet: the message waits in admin as a one-tap WhatsApp button.
        status: wa.connected ? "queued" : "manual_pending",
        provider: wa.name,
        dedupeKey: `${event}:${orderId}:whatsapp${eventSuffix(event, order)}`,
      });
    }
  }

  const alert = ownerAlertForEvent(event, order);
  if (alert) await queueOwnerAlert(alert, `${event}:${orderId}${eventSuffix(event, order)}`, String(order._id));
}

/** Events that can legitimately happen more than once per order get a suffix. */
function eventSuffix(event: string, order: any): string {
  if (event === "payment_rejected" || event === "payment_submitted") return `:${order.version}`;
  if (event === "exchange_requested") return `:${order.exchangeRequests?.length ?? 0}`;
  return "";
}

/** Owner alerts: email + Telegram to every recipient, if that alert is switched on. */
export async function queueOwnerAlert(alert: OwnerAlert, key: string, orderId?: string) {
  // Backup channel first: a notice inside admin is saved whatever happens to email and
  // Telegram, and even when that alert is switched off for those channels.
  // (A new order's notice was already saved with the order, under the same key.)
  await AdminNotice.updateOne(
    { key },
    {
      $setOnInsert: {
        key,
        kind: alert.kind,
        title: alert.heading,
        body: alert.intro.filter(Boolean).join(" "),
        orderId: orderId ?? null,
        link: orderId ? `/admin/orders/${orderId}` : (alert.button?.url ?? "").replace(/^https?:\/\/[^/]+/, ""),
      },
    },
    { upsert: true },
  ).catch((e: any) => {
    if (e?.code !== 11000) throw e;
  });
  if (!(await isAlertEnabled(alert.kind as AlertKind))) return;
  const s = await getSettings();
  const ft = await footer();
  const emails: string[] = s.alerts?.emails ?? [];
  const chats: string[] = s.alerts?.telegramChatIds ?? [];
  if (emails.length) {
    const { html, text } = await renderEmail({
      audience: "owner",
      preview: alert.intro[0] ?? alert.heading,
      heading: alert.heading,
      intro: alert.intro,
      details: alert.details,
      lines: alert.lines,
      button: alert.button,
      orderNumber: alert.orderNumber,
      footer: ft,
    });
    for (const to of emails) {
      await createMessage({
        orderId: orderId ?? null,
        audience: "owner",
        channel: "email",
        template: alert.kind,
        to,
        subject: alert.subject,
        html,
        text,
        dedupeKey: `owner:${key}:email:${to}`,
      });
    }
  }
  for (const chat of chats) {
    await createMessage({
      orderId: orderId ?? null,
      audience: "owner",
      channel: "telegram",
      template: alert.kind,
      to: chat,
      subject: alert.subject,
      text: alert.telegram,
      dedupeKey: `owner:${key}:telegram:${chat}`,
    });
  }
}

const FINAL = new Set(["sent", "delivered", "read", "skipped", "manual_done", "bounced", "complained"]);

/**
 * Sends one message. Repeat-safe: a message already sent is never sent again,
 * and email uses a provider idempotency key so a crash between "sent" and
 * "saved" can't produce a duplicate.
 */
export async function handleSendMessage({ messageId }: { messageId: string }, ctx?: { attempt: number }) {
  const msg = await Message.findById(messageId);
  if (!msg || FINAL.has(msg.status) || msg.status === "manual_pending") return;

  if (msg.orderId && msg.requiresOrderStatus?.length) {
    const order = await Order.findById(msg.orderId).select("orderStatus").lean();
    if (!order || !msg.requiresOrderStatus.includes(order.orderStatus)) {
      await Message.updateOne({ _id: msg._id }, { $set: { status: "skipped", error: "Order moved on; not needed" } });
      return;
    }
  }

  await Message.updateOne({ _id: msg._id }, { $set: { status: "sending" }, $inc: { attempts: 1 } });
  try {
    let providerId = "";
    let isMock = false;
    let provider = "";
    if (msg.channel === "email") {
      const p = getEmailProvider();
      const r = await p.send({
        to: msg.to,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        idempotencyKey: msg.dedupeKey,
        tags: [{ name: "template", value: msg.template }],
      });
      providerId = r.id;
      isMock = p.isMock;
      provider = p.name;
    } else if (msg.channel === "telegram") {
      const p = getTelegramProvider();
      const r = await p.send(msg.to, msg.text);
      providerId = r.id;
      isMock = p.isMock;
      provider = p.name;
    } else {
      const p = getWhatsAppProvider();
      if (!p.connected) {
        await Message.updateOne({ _id: msg._id }, { $set: { status: "manual_pending" } });
        return;
      }
      const params = msg.waParams.filter((x: any) => !x.startsWith("button:"));
      const button = msg.waParams.find((x: any) => x.startsWith("button:"))?.slice(7);
      const r = await p.sendTemplate({
        to: msg.to,
        template: msg.waTemplate,
        language: env.WHATSAPP_TEMPLATE_LANG,
        bodyParams: params,
        buttonUrlParam: button,
      });
      providerId = r.id;
      isMock = p.isMock;
      provider = p.name;
    }
    await Message.updateOne(
      { _id: msg._id },
      { $set: { status: "sent", providerId, provider, isMock, sentAt: new Date(), error: "" } },
    );
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const attempt = ctx?.attempt ?? 1;
    const willRetry = attempt < 5;
    // WhatsApp customer messages that fail fall back to the one-tap button in admin: never lost.
    const fallback = msg.channel === "whatsapp" && !willRetry && msg.waFallbackUrl;
    await Message.updateOne(
      { _id: msg._id },
      { $set: { status: willRetry ? "queued" : fallback ? "manual_pending" : "failed", error } },
    );
    if (!willRetry) throw new PermanentJobError(`${msg.channel} to ${msg.audience} failed: ${error}`);
    throw err;
  }
}

/** Generic alert job (low stock, system problems, admin login…). */
export async function sendSimpleOwnerAlert(kind: AlertKind, title: string, body: string[], key: string, link?: { label: string; url: string }) {
  await queueOwnerAlert(simpleAlert(kind, title, body, link), key);
}

/** Customer-facing reply in an open WhatsApp conversation (within the 24-hour window). */
export async function sendWhatsAppReply(to: string, text: string, key: string, orderId?: string) {
  const wa = getWhatsAppProvider();
  const msg = await Message.findOneAndUpdate(
    { dedupeKey: key },
    {
      $setOnInsert: {
        orderId: orderId ?? null,
        audience: "customer",
        channel: "whatsapp",
        template: "reply",
        to,
        text,
        status: wa.connected ? "sending" : "manual_pending",
        waFallbackUrl: `https://wa.me/${waDigits(to)}?text=${encodeURIComponent(text)}`,
        dedupeKey: key,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!wa.connected || msg.status !== "sending") return;
  try {
    const r = await wa.sendText(to, text);
    await Message.updateOne({ _id: msg._id }, { $set: { status: "sent", providerId: r.id, isMock: wa.isMock, sentAt: new Date() } });
  } catch (e) {
    await Message.updateOne({ _id: msg._id }, { $set: { status: "manual_pending", error: String(e) } });
  }
}
