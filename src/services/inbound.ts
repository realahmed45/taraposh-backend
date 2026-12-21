import { Message, Order, WebhookEvent } from "../models/index.js";
import { logger } from "../lib/logger.js";
import { customerConfirm } from "./orders.js";
import { sendWhatsAppReply } from "./notify.js";
import { orderLink } from "../lib/signed-links.js";

const YES = /^(yes|y|ok|okay|haan|han|ha|ji|jee|g|confirm|confirmed|confirm my order|1|👍)[.! ]*$/i;

/** Records a webhook id; returns false if we've seen it before (repeated delivery). */
export async function firstTime(provider: string, eventId: string): Promise<boolean> {
  try {
    await WebhookEvent.create({ provider, eventId });
    return true;
  } catch (e: any) {
    if (e?.code === 11000) return false;
    throw e;
  }
}

/**
 * A customer wrote to us on WhatsApp (or tapped a quick-reply button).
 * "Yes"/"Haan"/"Confirm" confirms their newest order that's waiting.
 */
export async function handleInboundWhatsApp(msg: { id: string; from: string; text?: string; buttonPayload?: string }) {
  if (!(await firstTime("whatsapp", msg.id))) return { duplicate: true };
  const phone = `+${msg.from.replace(/\D/g, "")}`;
  const said = (msg.buttonPayload || msg.text || "").trim();
  const order = await Order.findOne({ "customer.phone": phone, orderStatus: "pending_confirmation", paymentMethod: "cod" })
    .sort({ createdAt: -1 })
    .lean();

  if (order && (YES.test(said) || /^CONFIRM/i.test(msg.buttonPayload ?? ""))) {
    try {
      await customerConfirm(String(order._id));
      await sendWhatsAppReply(phone, `Shukriya! Order ${order.number} is confirmed. We'll send the tracking number as soon as it leaves.`, `reply:${msg.id}`, String(order._id));
      return { confirmed: order.number };
    } catch (e: any) {
      logger.warn({ err: e?.message }, "inbound confirm failed");
    }
  }
  if (order) {
    await sendWhatsAppReply(
      phone,
      `Thanks for your message! To confirm order ${order.number}, reply YES or tap: ${orderLink(String(order._id))}\nTo change or cancel, use the same link. We'll read anything else and reply soon.`,
      `reply:${msg.id}`,
      String(order._id),
    );
  }
  return { handled: false };
}

/** Delivery status from WhatsApp: sent / delivered / read / failed. */
export async function handleWhatsAppStatus(st: { id: string; status: string; error?: string }) {
  if (!(await firstTime("whatsapp_status", `${st.id}:${st.status}`))) return;
  const map: Record<string, string> = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
  const status = map[st.status];
  if (!status) return;
  const msg = await Message.findOne({ providerId: st.id });
  if (!msg) return;
  // Failed WhatsApp customer messages become a one-tap button in admin.
  const next = status === "failed" && msg.audience === "customer" && msg.waFallbackUrl ? "manual_pending" : status;
  await Message.updateOne({ _id: msg._id }, { $set: { status: next, ...(st.error ? { error: st.error } : {}) } });
}

/** Email events from Resend: delivered, bounced, complained. */
export async function handleEmailEvent(ev: { id: string; type: string; emailId: string; detail?: string }) {
  if (!(await firstTime("resend", ev.id))) return;
  const map: Record<string, string> = { "email.delivered": "delivered", "email.bounced": "bounced", "email.complained": "complained", "email.failed": "failed" };
  const status = map[ev.type];
  if (!status) return;
  await Message.updateOne({ providerId: ev.emailId }, { $set: { status, ...(ev.detail ? { error: ev.detail } : {}) } });
  if (status === "bounced" || status === "complained") {
    // Stop emailing an address that bounces or complains.
    const msg = await Message.findOne({ providerId: ev.emailId }).lean();
    if (msg?.audience === "customer") {
      const { Customer } = await import("../models/index.js");
      await Customer.updateMany({ email: msg.to }, { $set: { email: "", "marketingOptIn.email": false } });
    }
  }
}
