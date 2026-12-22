import mongoose from "mongoose";
import { env } from "../config/env.js";
import { renderEmail } from "../emails/render.js";
import { getEmailProvider } from "../integrations/email/index.js";
import { randomToken } from "../lib/crypto.js";
import { customerMessage, ownerAlertForEvent, simpleAlert, type CustomerEvent } from "./message-content.js";
import { customCustomerMessage, customOwnerAlert, type CustomEvent } from "./custom-messages.js";
import { getSettings } from "./settings.js";

export const CUSTOMER_EVENTS: CustomerEvent[] = [
  "order_placed", "reminder1", "reminder2", "order_confirmed", "payment_submitted", "payment_approved", "payment_rejected",
  "order_dispatched", "order_out_for_delivery", "order_delivered", "review_request", "order_cancelled", "order_returning",
  "order_returned", "order_refunded", "exchange_requested",
];

/** A made-up order used only to render test emails. Never saved. */
export function sampleOrder(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    number: "DS-TEST01",
    version: 1,
    customer: { name: "Ayesha Khan", phone: "+923001234567", email: "", city: "Lahore", address: "House 12, Street 4, Model Town", landmark: "Central Park" },
    items: [
      { title: "Sample jhumka earrings", variantLabel: "Gold", qty: 1, unitPrice: 1450, lineTotal: 1450, variantId: new mongoose.Types.ObjectId() },
      { title: "Sample bangle set", variantLabel: "2.6", qty: 2, unitPrice: 900, lineTotal: 1800, variantId: new mongoose.Types.ObjectId() },
    ],
    subtotal: 3250, discount: 0, advanceDiscount: 0, deliveryFee: 0, total: 3250, codAmount: 3250,
    coupon: { code: null },
    paymentMethod: "cod", orderStatus: "pending_confirmation", paymentStatus: "cod_due",
    payment: { transactionId: "T123456", rejectReason: "Amount didn't match", refundedAmount: 3250 },
    courier: { name: "TCS", trackingNumber: "779900112233", trackingUrl: "" },
    statusTimes: { deliveredAt: new Date() },
    exchangeRequests: [{ reason: "Wrong size", details: "Bangles are too small" }],
    cancelReason: "",
    ...overrides,
  };
}

/** A made-up custom request used only to render test emails. Never saved. */
export function sampleRequest() {
  return {
    _id: new mongoose.Types.ObjectId(),
    number: "CR-TEST01",
    status: "quoted",
    design: { shape: { name: "Almond" }, length: { name: "Medium" }, finish: { name: "Chrome" }, description: "Sample request: deep maroon with fine gold stars near the tips.", colours: ["Maroon", "Gold"], vibe: "Mehndi" },
    images: ["sample-1", "sample-2"],
    size: { kind: "measurements", standard: "", measurements: [14, 11, 12, 11, 9, 14, 11, 12, 11, 9] },
    neededBy: "",
    customer: { name: "Ayesha Khan", phone: "+923001234567", email: "", city: "Lahore", address: "House 12, Street 4, Model Town" },
    quote: { price: 4500, deliveryFee: 0, deposit: 2000, makingDays: 5, expiresAt: new Date(Date.now() + 3 * 86400_000), sketchKey: "", note: "", round: 1 },
    declineReason: "This design uses a protected character, logo or brand. We only make original designs.",
    dueAt: new Date(Date.now() + 86400_000),
  };
}

/** Sends one test of every email to `to`. Subjects are prefixed [TEST]. */
export async function sendTestEmails(to: string) {
  const settings = await getSettings();
  const footer = { businessName: settings.business?.name ?? "Das Sitare", replyTo: env.EMAIL_REPLY_TO, siteUrl: env.PUBLIC_SITE_URL };
  const provider = getEmailProvider();
  const batch = randomToken(4);
  const results: { template: string; ok: boolean; error?: string }[] = [];
  const send = async (template: string, subject: string, content: Parameters<typeof renderEmail>[0]) => {
    try {
      const { html, text } = await renderEmail(content);
      await provider.send({ to, subject: `[TEST] ${subject}`, html, text, idempotencyKey: `test:${batch}:${template}` });
      results.push({ template, ok: true });
    } catch (e: any) {
      results.push({ template, ok: false, error: e?.message ?? "failed" });
    }
  };

  for (const ev of CUSTOMER_EVENTS) {
    const variants = ev === "order_placed" ? [sampleOrder(), sampleOrder({ paymentMethod: "bank", paymentStatus: "awaiting_verification", codAmount: 0 })] : [sampleOrder(ev === "payment_approved" || ev === "payment_submitted" || ev === "payment_rejected" ? { paymentMethod: "bank", codAmount: 0 } : {})];
    for (const o of variants) {
      const m = customerMessage(ev, o, settings);
      if (m) await send(m.template, m.subject, { ...m.email, audience: "customer", footer });
    }
  }
  for (const ev of ["order_placed", "order_confirmed", "payment_submitted", "order_cancelled", "order_returned", "exchange_requested"]) {
    const a = ownerAlertForEvent(ev, sampleOrder({ cancelReason: "Customer changed mind" }));
    if (a) await send(`owner_${a.kind}`, a.subject, { audience: "owner", preview: a.intro[0] ?? a.heading, heading: a.heading, intro: a.intro, details: a.details, lines: a.lines, button: a.button, orderNumber: a.orderNumber, footer });
  }
  // Custom requests and quotes, then the custom order's own messages.
  const sample = sampleRequest();
  for (const ev of ["request_received", "quote_sent", "quote_reminder", "quote_expired", "request_declined"] as CustomEvent[]) {
    const m = customCustomerMessage(ev, sample, settings);
    if (m) await send(m.template, m.subject, { ...m.email, audience: "customer", footer });
  }
  for (const ev of ["request_received", "custom_due_soon"] as CustomEvent[]) {
    const a = customOwnerAlert(ev, sample);
    if (a) await send(`owner_${a.kind}`, a.subject, { audience: "owner", preview: a.intro[0] ?? a.heading, heading: a.heading, intro: a.intro, details: a.details, button: a.button, footer });
  }
  const customOrder = sampleOrder({
    customRequestId: sample._id, paymentMethod: "bank", paymentStatus: "paid", orderStatus: "confirmed", subtotal: 4500, total: 4500, advanceAmount: 2000, codAmount: 2500,
    items: [{ title: "Custom set CR-TEST01", variantLabel: "Almond · Medium · Chrome · Made to your measurements", qty: 1, unitPrice: 4500, lineTotal: 4500, madeToOrder: true, makingDays: 5, measurements: sample.size.measurements, variantId: sample._id }],
    payment: { transactionId: "T123456", reviewedAt: new Date() },
  });
  for (const ev of ["payment_approved", "custom_ready"] as CustomerEvent[]) {
    const m = customerMessage(ev, customOrder, settings);
    if (m) await send(m.template, m.subject, { ...m.email, audience: "customer", footer });
  }
  for (const ev of ["order_placed", "order_confirmed"]) {
    const a = ownerAlertForEvent(ev, customOrder);
    if (a) await send(`owner_${a.kind}`, a.subject, { audience: "owner", preview: a.intro[0] ?? a.heading, heading: a.heading, intro: a.intro, details: a.details, lines: a.lines, button: a.button, orderNumber: a.orderNumber, footer });
  }

  const simple = [
    simpleAlert("low_stock", "Low stock: Sample jhumka earrings", ["DS-JHUMKA-GOLD (Gold): 2 available, 1 reserved.", "Vendor: Sample vendor"]),
    simpleAlert("daily_summary", "Daily summary · sample", ["New orders: 6", "To pack: 3", "To call: 1", "Dispatched: 4", "Delivered: 5 (sales Rs 14,200)", "Returned: 0", "Problems: none"]),
    simpleAlert("system_problem", "Something needs you", ["A message could not be sent after several tries.", "Open System health and tap Retry."]),
    simpleAlert("admin_login", "New admin sign-in", ["Owner signed in.", "IP 203.0.113.10"]),
  ];
  for (const a of simple) await send(`owner_${a.kind}`, a.subject, { audience: "owner", preview: a.intro[0] ?? "", heading: a.heading, intro: a.intro, button: a.button, footer });
  // Back in stock
  await send("back_in_stock", "Back in stock: Sample jhumka earrings", { audience: "customer", preview: "The piece you asked about is available again.", heading: "It's back", intro: ["Sample jhumka earrings (Gold) is available again at Rs 1,450."], button: { label: "See the piece", url: env.PUBLIC_SITE_URL }, footer });
  return { to, provider: provider.name, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
