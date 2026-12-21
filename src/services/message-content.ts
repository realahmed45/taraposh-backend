/**
 * Every customer and owner message, in one place. Text is short, warm and plain
 * with the occasional Urdu word. Each customer message has an email version
 * (React Email) and a WhatsApp template version (see WHATSAPP_TEMPLATES.md).
 */
import { env } from "../config/env.js";
import type { EmailContent } from "../emails/Layout.js";
import { formatRs } from "../lib/money.js";
import { formatPkMobile } from "../lib/phone.js";
import { adminOrderLink, orderLink, reviewLink, signLink } from "../lib/signed-links.js";
import { formatPkDate } from "../lib/time.js";

export type CustomerEvent =
  | "order_placed"
  | "reminder1"
  | "reminder2"
  | "order_confirmed"
  | "payment_submitted"
  | "payment_approved"
  | "payment_rejected"
  | "order_dispatched"
  | "order_out_for_delivery"
  | "order_delivered"
  | "review_request"
  | "order_cancelled"
  | "order_returning"
  | "order_returned"
  | "order_refunded"
  | "exchange_requested";

export interface CustomerMessage {
  template: string;
  subject: string;
  email: Omit<EmailContent, "footer" | "audience">;
  /** WhatsApp template name + ordered body params + URL button suffix. */
  wa: { template: string; params: string[]; buttonParam?: string };
  /** The same message as plain text, for the wa.me one-tap fallback. */
  waText: string;
  /** Only send while the order is still in these statuses. */
  requiresOrderStatus?: string[];
}

const payLabel: Record<string, string> = {
  cod: "Cash on delivery",
  bank: "Bank transfer",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
};

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name;
}

function lines(order: any) {
  return order.items.map((i: any) => ({
    title: i.title,
    variant: i.variantLabel || undefined,
    qty: i.qty,
    amount: formatRs(i.lineTotal),
  }));
}

function totals(order: any): [string, string][] {
  const t: [string, string][] = [["Subtotal", formatRs(order.subtotal)]];
  if (order.discount) t.push([`Discount${order.coupon?.code ? ` (${order.coupon.code})` : ""}`, `− ${formatRs(order.discount)}`]);
  if (order.advanceDiscount) t.push(["Advance payment discount", `− ${formatRs(order.advanceDiscount)}`]);
  t.push(["Delivery", order.deliveryFee ? formatRs(order.deliveryFee) : "Free"]);
  t.push([order.paymentMethod === "cod" ? "To pay on delivery" : "Total", formatRs(order.total)]);
  return t;
}

function token(order: any) {
  return signLink(String(order._id), "order", 30);
}

/** The order link with the token; the WhatsApp URL button uses only the token suffix. */
export function customerMessage(event: CustomerEvent, order: any, settings: any): CustomerMessage | null {
  const name = firstName(order.customer.name);
  const num = order.number;
  const link = orderLink(String(order._id));
  const total = formatRs(order.total);
  const cod = order.paymentMethod === "cod";
  const t = token(order);
  const whatsapp = settings.business?.whatsapp ? formatPkMobile(settings.business.whatsapp) : "";
  const helpLine = whatsapp ? `Questions? WhatsApp us on ${whatsapp}.` : "Questions? Just reply to this message.";

  switch (event) {
    case "order_placed": {
      if (cod) {
        return {
          template: "order_received_cod",
          subject: `Please confirm your order ${num}`,
          email: {
            preview: `Tap once to confirm. We pack it as soon as you do.`,
            heading: `Shukriya, ${name}. One tap to confirm.`,
            intro: [
              `We've received your order ${num}. Please confirm it so we can pack it for you.`,
              `You'll pay ${total} in cash when it arrives.`,
            ],
            button: { label: "Confirm my order", url: link },
            secondaryLink: { label: "Change address or cancel", url: link },
            stage: 0,
            orderNumber: num,
            lines: lines(order),
            totals: totals(order),
            details: [
              ["Deliver to", `${order.customer.name}\n${order.customer.address}${order.customer.landmark ? `\nNear ${order.customer.landmark}` : ""}\n${order.customer.city}`],
              ["Mobile", formatPkMobile(order.customer.phone)],
            ],
            after: [helpLine],
          },
          wa: { template: "tp_order_received", params: [name, num, total], buttonParam: t },
          waText: `Assalam o alaikum ${name}! Shukriya for your Taraposh order ${num} (${total}, cash on delivery).\n\nPlease confirm so we can pack it: ${link}`,
        };
      }
      return {
        template: "order_received_advance",
        subject: `Order ${num} received: payment details inside`,
        email: {
          preview: `Send ${total} and share the transaction ID to confirm.`,
          heading: `Shukriya, ${name}. Your order is saved.`,
          intro: [
            `We've received your order ${num}. ${order.payment?.submittedAt ? "We're checking your payment now." : `Please send ${total} by ${payLabel[order.paymentMethod]} and share the transaction ID.`}`,
          ],
          button: order.payment?.submittedAt ? undefined : { label: "Share payment details", url: link },
          stage: 0,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
          after: [helpLine],
        },
        wa: { template: "tp_order_received_advance", params: [name, num, total], buttonParam: t },
        waText: `Assalam o alaikum ${name}! Shukriya for your Taraposh order ${num} (${total}). Payment details and status: ${link}`,
      };
    }
    case "reminder1":
      return {
        template: "confirm_reminder",
        subject: `Your order ${num} is waiting for you`,
        requiresOrderStatus: ["pending_confirmation"],
        email: {
          preview: "Confirm in one tap and we'll pack it today.",
          heading: `${name}, your pieces are set aside`,
          intro: [`Your order ${num} (${total}) is waiting for your confirmation. Tap below and we'll pack it.`],
          button: { label: "Confirm my order", url: link },
          stage: 0,
          orderNumber: num,
          lines: lines(order),
          after: ["Changed your mind? You can cancel from the same page."],
        },
        wa: { template: "tp_confirm_reminder", params: [name, num, total], buttonParam: t },
        waText: `${name}, your Taraposh order ${num} (${total}) is waiting for your confirmation. Confirm here: ${link}`,
      };
    case "reminder2":
      return {
        template: "final_reminder",
        subject: `Last reminder: confirm order ${num}`,
        requiresOrderStatus: ["pending_confirmation"],
        email: {
          preview: "We'll release these pieces tomorrow if we don't hear from you.",
          heading: "Still want these?",
          intro: [
            `We haven't heard back about order ${num}. If it isn't confirmed soon we'll cancel it and put the pieces back on sale.`,
          ],
          button: { label: "Confirm my order", url: link },
          stage: 0,
          orderNumber: num,
          after: [helpLine],
        },
        wa: { template: "tp_final_reminder", params: [name, num], buttonParam: t },
        waText: `${name}, last reminder for your Taraposh order ${num}. If it isn't confirmed soon, we'll release the pieces. Confirm: ${link}`,
      };
    case "order_confirmed":
      // Advance orders get "payment received" instead (it says what happens next).
      if (!cod) return null;
      return {
        template: "order_confirmed",
        subject: `Confirmed: order ${num}`,
        email: {
          preview: "We're packing it now.",
          heading: "Confirmed. We're packing it now.",
          intro: [
            `Thank you, ${name}. Order ${num} is confirmed.`,
            `Next: we pack it with care and hand it to the courier. You'll get the tracking number the moment it leaves. Please keep ${total} ready for the rider.`,
          ],
          button: { label: "Track my order", url: link },
          stage: 1,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
        },
        wa: { template: "tp_order_confirmed", params: [name, num, total], buttonParam: t },
        waText: `Shukriya ${name}! Order ${num} is confirmed and being packed. Please keep ${total} ready for the rider. Track: ${link}`,
      };
    case "payment_submitted":
      return {
        template: "payment_checking",
        subject: `We're checking your payment for ${num}`,
        email: {
          preview: "Usually within a few hours.",
          heading: "Payment received for checking",
          intro: [`Thanks, ${name}. We're checking your payment for order ${num}. We'll message you as soon as it's done, usually within a few hours.`],
          stage: 0,
          orderNumber: num,
        },
        wa: { template: "tp_payment_checking", params: [name, num], buttonParam: t },
        waText: `Thanks ${name}! We're checking your payment for Taraposh order ${num} and will update you soon.`,
      };
    case "payment_approved":
      return {
        template: "payment_received",
        subject: `Payment received: order ${num} is confirmed`,
        email: {
          preview: "Confirmed and being packed.",
          heading: "Payment received. Confirmed.",
          intro: [
            `Thank you, ${name}. We've received ${total} for order ${num}.`,
            "Next: we pack it and hand it to the courier. You'll get the tracking number the moment it leaves. Nothing to pay at the door.",
          ],
          button: { label: "Track my order", url: link },
          stage: 1,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
        },
        wa: { template: "tp_payment_received", params: [name, total, num], buttonParam: t },
        waText: `Shukriya ${name}! We've received ${total} for order ${num}. It's confirmed and being packed. Track: ${link}`,
      };
    case "payment_rejected":
      return {
        template: "payment_problem",
        subject: `Order ${num}: we couldn't match your payment`,
        email: {
          preview: "Here's how to fix it.",
          heading: "We couldn't match your payment",
          intro: [
            `We couldn't verify the payment for order ${num}.`,
            order.payment?.rejectReason ? `Reason: ${order.payment.rejectReason}` : "",
            "Please check the transaction ID and screenshot, then share them again from the link below.",
          ].filter(Boolean),
          button: { label: "Share payment details", url: link },
          stage: 0,
          orderNumber: num,
          after: [helpLine],
        },
        wa: { template: "tp_payment_problem", params: [name, num, order.payment?.rejectReason || "details didn't match"], buttonParam: t },
        waText: `${name}, we couldn't verify the payment for Taraposh order ${num}${order.payment?.rejectReason ? ` (${order.payment.rejectReason})` : ""}. Please share the details again: ${link}`,
      };
    case "order_dispatched": {
      const tr = order.courier?.trackingNumber ?? "";
      const courier = order.courier?.name ?? "";
      return {
        template: "dispatched",
        subject: `On its way: order ${num}`,
        email: {
          preview: cod ? `Keep ${formatRs(order.codAmount)} ready for the rider.` : "Tracking number inside.",
          heading: "Your parcel is on its way",
          intro: [
            `Order ${num} has left us with ${courier}. Tracking number: ${tr}.`,
            cod ? `Please keep ${formatRs(order.codAmount)} in cash ready for the rider.` : "It's already paid, so there's nothing to pay at the door.",
            "Delivery usually takes 2 to 5 working days.",
          ],
          button: order.courier?.trackingUrl ? { label: "Track with courier", url: order.courier.trackingUrl } : { label: "Track my order", url: link },
          secondaryLink: order.courier?.trackingUrl ? { label: "See order details", url: link } : undefined,
          stage: 2,
          orderNumber: num,
        },
        wa: { template: "tp_dispatched", params: [name, num, courier, tr, cod ? formatRs(order.codAmount) : "Rs 0 (paid)"], buttonParam: t },
        waText: `${name}, your Taraposh order ${num} is on its way with ${courier}. Tracking: ${tr}.${cod ? ` Please keep ${formatRs(order.codAmount)} ready for the rider.` : ""}`,
      };
    }
    case "order_out_for_delivery":
      return {
        template: "out_for_delivery",
        subject: `Arriving today: order ${num}`,
        email: {
          preview: cod ? `Keep ${formatRs(order.codAmount)} ready.` : "Arriving today.",
          heading: "Arriving today",
          intro: [
            `The rider has your order ${num} today.`,
            cod ? `Please keep ${formatRs(order.codAmount)} in cash ready.` : "It's already paid.",
          ],
          stage: 3,
          orderNumber: num,
        },
        wa: { template: "tp_out_for_delivery", params: [name, num, cod ? formatRs(order.codAmount) : "Rs 0 (paid)"], buttonParam: t },
        waText: `${name}, your Taraposh order ${num} arrives today.${cod ? ` Please keep ${formatRs(order.codAmount)} ready.` : ""}`,
      };
    case "order_delivered":
      return {
        template: "delivered",
        subject: `Delivered: wear them well, ${name}`,
        email: {
          preview: "A few tips to keep the shine.",
          heading: "Delivered. Wear them well.",
          intro: [
            `Your order ${num} has arrived. We hope you love every piece.`,
            "To keep the shine: put jewellery on after perfume and makeup, keep it away from water, and store each piece in its pouch.",
            `Something not right? You can ask for an exchange within ${settings.exchange?.windowDays ?? 7} days.`,
          ],
          button: { label: "Request an exchange", url: link },
          stage: 4,
          orderNumber: num,
        },
        wa: { template: "tp_delivered", params: [name, num], buttonParam: t },
        waText: `${name}, your Taraposh order ${num} has been delivered. Wear them well! Tip: perfume first, jewellery last, and keep pieces dry.`,
      };
    case "review_request": {
      const rl = reviewLink(String(order._id));
      return {
        template: "review_request",
        subject: `How are your pieces, ${name}?`,
        requiresOrderStatus: ["delivered"],
        email: {
          preview: "Two minutes, honest words.",
          heading: "How are they?",
          intro: [`It's been a few days with your order ${num}. Would you tell other women what you think? Good or bad, honest words help.`],
          button: { label: "Write a review", url: rl },
          orderNumber: num,
        },
        wa: { template: "tp_review_request", params: [name, num], buttonParam: rl.split("/review/")[1] },
        waText: `${name}, how are your Taraposh pieces? We'd love an honest review: ${rl}`,
      };
    }
    case "order_cancelled": {
      const auto = (order.cancelReason ?? "").startsWith("No confirmation");
      return {
        template: "cancelled",
        subject: `Order ${num} cancelled`,
        email: {
          preview: auto ? "We didn't hear back, so we released the pieces." : "Here's what happens next.",
          heading: "Your order is cancelled",
          intro: [
            auto
              ? `We didn't hear back about order ${num}, so we've cancelled it and put the pieces back on sale.`
              : `Order ${num} has been cancelled.`,
            order.paymentStatus === "refund_due" ? "Your advance payment will be refunded to the same account. We'll message you when it's sent." : "",
            "Still want them? You can order again in a minute.",
          ].filter(Boolean),
          button: { label: "Order again", url: `${env.PUBLIC_SITE_URL}/reorder/${t}` },
          orderNumber: num,
        },
        wa: { template: "tp_order_cancelled", params: [name, num], buttonParam: t },
        waText: `${name}, your Taraposh order ${num} has been cancelled.${order.paymentStatus === "refund_due" ? " Your advance payment will be refunded." : ""} You can order again anytime: ${env.PUBLIC_SITE_URL}/reorder/${t}`,
      };
    }
    case "order_returning":
      return {
        template: "return_update",
        subject: `Order ${num} is coming back to us`,
        email: {
          preview: "What happens next.",
          heading: "Your parcel is coming back to us",
          intro: [
            `The courier is returning order ${num} to us.`,
            "If this is a mistake and you still want it, message us and we'll send it again.",
          ],
          orderNumber: num,
          after: [helpLine],
        },
        wa: { template: "tp_return_update", params: [name, num], buttonParam: t },
        waText: `${name}, the courier is returning your Taraposh order ${num} to us. If you still want it, reply here and we'll resend it.`,
      };
    case "order_returned":
      return {
        template: "return_received",
        subject: `We've received order ${num} back`,
        email: {
          preview: order.paymentStatus === "refund_due" ? "Your refund is being prepared." : "Return received.",
          heading: "Return received",
          intro: [
            `Order ${num} has come back to us.`,
            order.paymentStatus === "refund_due"
              ? "We're inspecting it and will send your refund to the same account. We'll message you when it's done."
              : "Nothing more is needed from you.",
          ],
          orderNumber: num,
          after: [helpLine],
        },
        wa: { template: "tp_return_received", params: [name, num], buttonParam: t },
        waText: `${name}, we've received your Taraposh order ${num} back.${order.paymentStatus === "refund_due" ? " Your refund is being prepared." : ""}`,
      };
    case "order_refunded":
      return {
        template: "refund_sent",
        subject: `Refund sent for order ${num}`,
        email: {
          preview: `${formatRs(order.payment?.refundedAmount ?? order.total)} sent.`,
          heading: "Refund sent",
          intro: [
            `We've sent ${formatRs(order.payment?.refundedAmount ?? order.total)} for order ${num} to the account you paid from. Banks can take 1 to 3 working days to show it.`,
          ],
          orderNumber: num,
        },
        wa: { template: "tp_refund_sent", params: [name, formatRs(order.payment?.refundedAmount ?? order.total), num], buttonParam: t },
        waText: `${name}, we've sent your refund of ${formatRs(order.payment?.refundedAmount ?? order.total)} for Taraposh order ${num}.`,
      };
    case "exchange_requested":
      return {
        template: "exchange_received",
        subject: `Exchange request received: ${num}`,
        email: {
          preview: "We'll be in touch within a day.",
          heading: "We've got your exchange request",
          intro: [`Thanks, ${name}. We've received your exchange request for order ${num} and will message you within a day with the next steps.`],
          orderNumber: num,
        },
        wa: { template: "tp_exchange_received", params: [name, num], buttonParam: t },
        waText: `${name}, we've received your exchange request for Taraposh order ${num}. We'll be in touch within a day.`,
      };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Owner alerts                                                        */
/* ------------------------------------------------------------------ */

export interface OwnerAlert {
  kind: string;
  subject: string;
  heading: string;
  telegram: string;
  intro: string[];
  details?: [string, string][];
  lines?: { title: string; variant?: string; qty: number; amount: string }[];
  button?: { label: string; url: string };
  orderNumber?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function orderAlert(kind: string, title: string, order: any, extra: string[] = []): OwnerAlert {
  const url = adminOrderLink(String(order._id));
  const items = order.items.map((i: any) => `• ${i.title}${i.variantLabel ? ` (${i.variantLabel})` : ""} × ${i.qty}`);
  const pay = payLabel[order.paymentMethod] ?? order.paymentMethod;
  const tg = [
    `<b>${esc(title)}</b> · ${esc(order.number)}`,
    `${esc(order.customer.name)} · ${esc(order.customer.city)}`,
    ...items.map(esc),
    `<b>${formatRs(order.total)}</b> · ${esc(pay)}`,
    ...extra.map(esc),
    `<a href="${url}">Open order</a>`,
  ].join("\n");
  return {
    kind,
    subject: `${title}: ${order.number} · ${order.customer.name} · ${formatRs(order.total)}`,
    heading: `${title}: ${order.number}`,
    telegram: tg,
    intro: extra,
    details: [
      ["Customer", order.customer.name],
      ["City", order.customer.city],
      ["Total", formatRs(order.total)],
      ["Payment", pay],
    ],
    lines: lines(order),
    button: { label: "Open order", url },
    orderNumber: order.number,
  };
}

export function ownerAlertForEvent(event: string, order: any): OwnerAlert | null {
  switch (event) {
    case "order_placed":
      return orderAlert(
        "new_order",
        "New order",
        order,
        order.paymentMethod === "cod" ? ["Waiting for customer to confirm."] : ["Advance payment: check when the customer shares it."],
      );
    case "order_confirmed": {
      const addr = `${order.customer.address}${order.customer.landmark ? `, near ${order.customer.landmark}` : ""}, ${order.customer.city}`;
      const a = orderAlert("pack_this", "Pack this", order, [`Ship to: ${addr}`, `Mobile: ${formatPkMobile(order.customer.phone)}`]);
      a.details!.push(["Address", addr]);
      return a;
    }
    case "payment_submitted":
      return orderAlert("check_payment", "Check payment", order, [`Transaction ID: ${order.payment?.transactionId ?? "-"}`]);
    case "order_cancelled":
      // Auto-cancellations go in the daily summary instead of an instant alert.
      if ((order.cancelReason ?? "").startsWith("No confirmation")) return null;
      return orderAlert("order_cancelled", "Order cancelled", order, [order.cancelReason ? `Reason: ${order.cancelReason}` : ""].filter(Boolean));
    case "order_returned":
      return orderAlert("return_to_inspect", "Return to inspect", order, ["Inspect each piece in admin before it goes back on sale."]);
    case "order_returning":
      return orderAlert("order_cancelled", "Parcel returning", order, ["The courier is bringing this parcel back."]);
    case "exchange_requested": {
      const r = order.exchangeRequests?.[order.exchangeRequests.length - 1];
      return orderAlert("exchange_request", "Exchange request", order, [r ? `${r.reason}: ${r.details}` : ""].filter(Boolean));
    }
    default:
      return null;
  }
}

export function simpleAlert(kind: string, title: string, body: string[], link?: { label: string; url: string }): OwnerAlert {
  return {
    kind,
    subject: title,
    heading: title,
    telegram: [`<b>${esc(title)}</b>`, ...body.map(esc), link ? `<a href="${link.url}">${esc(link.label)}</a>` : ""].filter(Boolean).join("\n"),
    intro: body,
    button: link,
  };
}

export function deliveredDateLine(order: any) {
  return order.statusTimes?.deliveredAt ? formatPkDate(new Date(order.statusTimes.deliveredAt)) : "";
}
