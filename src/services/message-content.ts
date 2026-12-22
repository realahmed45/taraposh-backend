/**
 * Every customer and owner message, in one place. Text is short, warm and plain
 * with the occasional Urdu word. Each customer message has an email version
 * (React Email) and a WhatsApp template version (see WHATSAPP_TEMPLATES.md).
 */
import { env } from "../config/env.js";
import type { EmailContent } from "../emails/Layout.js";
import { formatMeasurements } from "../lib/measurements.js";
import { formatRs } from "../lib/money.js";
import { formatPkMobile } from "../lib/phone.js";
import { adminOrderLink, adminRequestLink, orderLink, reviewLink, signLink } from "../lib/signed-links.js";
import { DAY, formatPkDate } from "../lib/time.js";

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
  | "exchange_requested"
  /** Custom orders only: the owner marked the set ready to pack. */
  | "custom_ready";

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

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** Longest making time among the made-to-order items of an order. 0 = everything is ready stock. */
function makingDaysOf(order: any): number {
  return Math.max(0, ...order.items.filter((i: any) => i.madeToOrder).map((i: any) => i.makingDays ?? 0));
}

function lines(order: any) {
  return order.items.map((i: any) => ({
    title: i.title,
    variant: [i.variantLabel, i.madeToOrder && i.makingDays ? `Made to order, ready to ship in ${days(i.makingDays)}` : ""].filter(Boolean).join(" · ") || undefined,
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
  // Money still due at the door: the whole total for COD, or what is left after a custom order's deposit.
  const collect = order.codAmount > 0;
  // Custom orders (made from an accepted quote) pay a deposit or the full amount in advance.
  const custom = !!order.customRequestId;
  const payNow = formatRs(order.advanceAmount ?? order.total);
  const t = token(order);
  const whatsapp = settings.business?.whatsapp ? formatPkMobile(settings.business.whatsapp) : "";
  // Made-to-order pieces are made first: never promise "packing now" for them.
  const making = makingDaysOf(order);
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
          wa: { template: "ds_order_received", params: [name, num, total], buttonParam: t },
          waText: `Assalam o alaikum ${name}! Shukriya for your Das Sitare order ${num} (${total}, cash on delivery).\n\nPlease confirm so we can pack it: ${link}`,
        };
      }
      return {
        template: "order_received_advance",
        subject: `Order ${num} received: payment details inside`,
        email: {
          preview: `Send ${payNow} and share the transaction ID to confirm.`,
          heading: `Shukriya, ${name}. Your order is saved.`,
          intro: [
            `We've received your order ${num}. ${order.payment?.submittedAt ? "We're checking your payment now." : `Please send ${payNow} by ${payLabel[order.paymentMethod]} and share the transaction ID.`}`,
            custom ? `We start making your set as soon as the payment is checked.${collect ? ` The remaining ${formatRs(order.codAmount)} is paid in cash on delivery.` : ""}` : "",
          ].filter(Boolean),
          button: order.payment?.submittedAt ? undefined : { label: "Share payment details", url: link },
          stage: 0,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
          after: [helpLine],
        },
        wa: { template: "ds_order_received_advance", params: [name, num, payNow], buttonParam: t },
        waText: `Assalam o alaikum ${name}! Shukriya for your Das Sitare order ${num} (${custom ? `${payNow} to pay now` : total}). Payment details and status: ${link}`,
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
        wa: { template: "ds_confirm_reminder", params: [name, num, total], buttonParam: t },
        waText: `${name}, your Das Sitare order ${num} (${total}) is waiting for your confirmation. Confirm here: ${link}`,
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
        wa: { template: "ds_final_reminder", params: [name, num], buttonParam: t },
        waText: `${name}, last reminder for your Das Sitare order ${num}. If it isn't confirmed soon, we'll release the pieces. Confirm: ${link}`,
      };
    case "order_confirmed":
      // Advance orders get "payment received" instead (it says what happens next).
      if (!cod) return null;
      return {
        template: "order_confirmed",
        subject: `Confirmed: order ${num}`,
        email: {
          preview: making ? "We're making it now." : "We're packing it now.",
          heading: making ? "Confirmed. We're making it now." : "Confirmed. We're packing it now.",
          intro: [
            `Thank you, ${name}. Order ${num} is confirmed.`,
            making
              ? `Next: we make your order (ready to ship in ${days(making)}), then hand it to the courier. You'll get the tracking number the moment it leaves. Please keep ${total} ready for the rider.`
              : `Next: we pack it with care and hand it to the courier. You'll get the tracking number the moment it leaves. Please keep ${total} ready for the rider.`,
          ],
          button: { label: "Track my order", url: link },
          stage: 1,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
        },
        wa: { template: "ds_order_confirmed", params: [name, num, total], buttonParam: t },
        waText: `Shukriya ${name}! Order ${num} is confirmed and ${making ? `being made (ready to ship in ${days(making)})` : "being packed"}. Please keep ${total} ready for the rider. Track: ${link}`,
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
        wa: { template: "ds_payment_checking", params: [name, num], buttonParam: t },
        waText: `Thanks ${name}! We're checking your payment for Das Sitare order ${num} and will update you soon.`,
      };
    case "payment_approved": {
      if (custom) {
        // Custom set: the payment starts the making, so this message carries the ready date.
        const ready = formatPkDate(new Date(new Date(order.payment?.reviewedAt ?? Date.now()).getTime() + making * DAY));
        return {
          template: "custom_making_started",
          subject: `Payment received: we're making your custom set (${num})`,
          email: {
            preview: `Ready by ${ready}.`,
            heading: "Payment received. Making has started.",
            intro: [
              `Thank you, ${name}. We've received ${payNow} for order ${num}.`,
              `We're making your set now. It should be ready by ${ready}, and then it goes to the courier. You'll get the tracking number the moment it leaves.`,
              collect ? `The remaining ${formatRs(order.codAmount)} is paid in cash on delivery.` : "Nothing to pay at the door.",
            ],
            button: { label: "Track my order", url: link },
            orderNumber: num,
            lines: lines(order),
            totals: totals(order),
          },
          wa: { template: "ds_custom_making", params: [name, num, ready], buttonParam: t },
          waText: `Shukriya ${name}! We've received ${payNow} for order ${num} and started making your custom set. It should be ready by ${ready}. Track: ${link}`,
        };
      }
      return {
        template: "payment_received",
        subject: `Payment received: order ${num} is confirmed`,
        email: {
          preview: making ? "Confirmed and being made." : "Confirmed and being packed.",
          heading: "Payment received. Confirmed.",
          intro: [
            `Thank you, ${name}. We've received ${total} for order ${num}.`,
            making
              ? `Next: we make your order (ready to ship in ${days(making)}), then hand it to the courier. You'll get the tracking number the moment it leaves. Nothing to pay at the door.`
              : "Next: we pack it and hand it to the courier. You'll get the tracking number the moment it leaves. Nothing to pay at the door.",
          ],
          button: { label: "Track my order", url: link },
          stage: 1,
          orderNumber: num,
          lines: lines(order),
          totals: totals(order),
        },
        wa: { template: "ds_payment_received", params: [name, total, num], buttonParam: t },
        waText: `Shukriya ${name}! We've received ${total} for order ${num}. It's confirmed and ${making ? `being made (ready to ship in ${days(making)})` : "being packed"}. Track: ${link}`,
      };
    }
    case "custom_ready":
      if (!custom) return null;
      return {
        template: "custom_ready",
        subject: `Your custom set is ready (${num})`,
        requiresOrderStatus: ["confirmed", "packed"],
        email: {
          preview: "It goes to the courier soon.",
          heading: "Your set is ready",
          intro: [
            `${name}, your custom set (order ${num}) is finished. We're packing it now and it will be on its way soon. You'll get the tracking number the moment it leaves.`,
            collect ? `Please keep ${formatRs(order.codAmount)} ready for the rider.` : "",
          ].filter(Boolean),
          button: { label: "Track my order", url: link },
          orderNumber: num,
        },
        wa: { template: "ds_custom_ready", params: [name, num], buttonParam: t },
        waText: `${name}, your Das Sitare custom set (order ${num}) is ready and will be on its way soon. Track: ${link}`,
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
        wa: { template: "ds_payment_problem", params: [name, num, order.payment?.rejectReason || "details didn't match"], buttonParam: t },
        waText: `${name}, we couldn't verify the payment for Das Sitare order ${num}${order.payment?.rejectReason ? ` (${order.payment.rejectReason})` : ""}. Please share the details again: ${link}`,
      };
    case "order_dispatched": {
      const tr = order.courier?.trackingNumber ?? "";
      const courier = order.courier?.name ?? "";
      return {
        template: "dispatched",
        subject: `On its way: order ${num}`,
        email: {
          preview: collect ? `Keep ${formatRs(order.codAmount)} ready for the rider.` : "Tracking number inside.",
          heading: "Your parcel is on its way",
          intro: [
            `Order ${num} has left us with ${courier}. Tracking number: ${tr}.`,
            collect ? `Please keep ${formatRs(order.codAmount)} in cash ready for the rider.` : "It's already paid, so there's nothing to pay at the door.",
            "Delivery usually takes 2 to 5 working days.",
          ],
          button: order.courier?.trackingUrl ? { label: "Track with courier", url: order.courier.trackingUrl } : { label: "Track my order", url: link },
          secondaryLink: order.courier?.trackingUrl ? { label: "See order details", url: link } : undefined,
          stage: 2,
          orderNumber: num,
        },
        wa: { template: "ds_dispatched", params: [name, num, courier, tr, collect ? formatRs(order.codAmount) : "Rs 0 (paid)"], buttonParam: t },
        waText: `${name}, your Das Sitare order ${num} is on its way with ${courier}. Tracking: ${tr}.${collect ? ` Please keep ${formatRs(order.codAmount)} ready for the rider.` : ""}`,
      };
    }
    case "order_out_for_delivery":
      return {
        template: "out_for_delivery",
        subject: `Arriving today: order ${num}`,
        email: {
          preview: collect ? `Keep ${formatRs(order.codAmount)} ready.` : "Arriving today.",
          heading: "Arriving today",
          intro: [
            `The rider has your order ${num} today.`,
            collect ? `Please keep ${formatRs(order.codAmount)} in cash ready.` : "It's already paid.",
          ],
          stage: 3,
          orderNumber: num,
        },
        wa: { template: "ds_out_for_delivery", params: [name, num, collect ? formatRs(order.codAmount) : "Rs 0 (paid)"], buttonParam: t },
        waText: `${name}, your Das Sitare order ${num} arrives today.${collect ? ` Please keep ${formatRs(order.codAmount)} ready.` : ""}`,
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
            "To make them last: keep them dry for the first hour, be gentle with your hands, and store each piece in its box.",
            custom
              ? "A custom set is made only for you, so it can't be exchanged unless something is faulty. If anything is wrong, message us."
              : `Something not right? You can ask for an exchange within ${settings.exchange?.windowDays ?? 7} days.`,
          ],
          button: { label: custom ? "See my order" : "Request an exchange", url: link },
          stage: 4,
          orderNumber: num,
        },
        wa: { template: "ds_delivered", params: [name, num], buttonParam: t },
        waText: `${name}, your Das Sitare order ${num} has been delivered. Wear them well! Tip: keep them dry for the first hour and store them in the box.`,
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
        wa: { template: "ds_review_request", params: [name, num], buttonParam: rl.split("/review/")[1] },
        waText: `${name}, how are your Das Sitare pieces? We'd love an honest review: ${rl}`,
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
            custom ? "Still want a custom set? You can send us a new request any time." : "Still want them? You can order again in a minute.",
          ].filter(Boolean),
          button: custom ? { label: "Design your own", url: `${env.PUBLIC_SITE_URL}/design-your-own` } : { label: "Order again", url: `${env.PUBLIC_SITE_URL}/reorder/${t}` },
          orderNumber: num,
        },
        wa: { template: "ds_order_cancelled", params: [name, num], buttonParam: t },
        waText: `${name}, your Das Sitare order ${num} has been cancelled.${order.paymentStatus === "refund_due" ? " Your advance payment will be refunded." : ""} You can order again anytime: ${custom ? `${env.PUBLIC_SITE_URL}/design-your-own` : `${env.PUBLIC_SITE_URL}/reorder/${t}`}`,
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
        wa: { template: "ds_return_update", params: [name, num], buttonParam: t },
        waText: `${name}, the courier is returning your Das Sitare order ${num} to us. If you still want it, reply here and we'll resend it.`,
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
        wa: { template: "ds_return_received", params: [name, num], buttonParam: t },
        waText: `${name}, we've received your Das Sitare order ${num} back.${order.paymentStatus === "refund_due" ? " Your refund is being prepared." : ""}`,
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
        wa: { template: "ds_refund_sent", params: [name, formatRs(order.payment?.refundedAmount ?? order.total), num], buttonParam: t },
        waText: `${name}, we've sent your refund of ${formatRs(order.payment?.refundedAmount ?? order.total)} for Das Sitare order ${num}.`,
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
        wa: { template: "ds_exchange_received", params: [name, num], buttonParam: t },
        waText: `${name}, we've received your exchange request for Das Sitare order ${num}. We'll be in touch within a day.`,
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
  intro: string[];
  details?: [string, string][];
  lines?: { title: string; variant?: string; qty: number; amount: string }[];
  button?: { label: string; url: string };
  orderNumber?: string;
}

function orderAlert(kind: string, title: string, order: any, extra: string[] = []): OwnerAlert {
  const url = adminOrderLink(String(order._id));
  const pay = payLabel[order.paymentMethod] ?? order.paymentMethod;
  return {
    kind,
    subject: `${title}: ${order.number} · ${order.customer.name} · ${formatRs(order.total)}`,
    heading: `${title}: ${order.number}`,
    intro: extra,
    details: [
      ["Customer", order.customer.name],
      ["City", order.customer.city],
      ["Total", formatRs(order.total)],
      ["Payment", pay],
    ],
    // The owner's copy carries what is needed to make and pack: measurements and making time.
    lines: order.items.map((i: any) => ({
      title: i.title,
      variant: [i.variantLabel, i.madeToOrder ? `Made to order${i.makingDays ? `, ${days(i.makingDays)}` : ""}` : "", formatMeasurements(i.measurements)].filter(Boolean).join(" · ") || undefined,
      qty: i.qty,
      amount: formatRs(i.lineTotal),
    })),
    button: { label: "Open order", url },
    orderNumber: order.number,
  };
}

export function ownerAlertForEvent(event: string, order: any): OwnerAlert | null {
  switch (event) {
    case "order_placed":
      if (order.customRequestId) {
        const pay = formatRs(order.advanceAmount ?? order.total);
        return orderAlert("quote_accepted", "Quote accepted", order, [`The customer accepted your quote. Waiting for their payment of ${pay}; you'll get "Check payment" when they share it.`]);
      }
      return orderAlert(
        "new_order",
        "New order",
        order,
        order.paymentMethod === "cod" ? ["Waiting for customer to confirm."] : ["Advance payment: check when the customer shares it."],
      );
    case "custom_ready": {
      if (!order.customRequestId) return null;
      const addr = `${order.customer.address}, ${order.customer.city}`;
      const a = orderAlert("pack_this", "Pack this", order, ["The custom set is ready.", `Ship to: ${addr}`, `Mobile: ${formatPkMobile(order.customer.phone)}`]);
      a.details!.push(["Address", addr]);
      return a;
    }
    case "order_confirmed": {
      if (order.customRequestId) {
        // Paid custom set: it has to be made before it can be packed.
        const makingDays = makingDaysOf(order);
        const due = formatPkDate(new Date(new Date(order.payment?.reviewedAt ?? Date.now()).getTime() + makingDays * DAY));
        const a = orderAlert("make_this", "Make this", order, [`Payment approved. Due ${due} (${days(makingDays)} to make).`, "Open Custom requests for the design, colours, sizes and reference images."]);
        a.details!.push(["Due", due]);
        a.button = { label: "Open the request", url: adminRequestLink(String(order.customRequestId)) };
        return a;
      }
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
    intro: body,
    button: link,
  };
}

export function deliveredDateLine(order: any) {
  return order.statusTimes?.deliveredAt ? formatPkDate(new Date(order.statusTimes.deliveredAt)) : "";
}
