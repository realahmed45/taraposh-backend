/**
 * Messages about a custom request before it becomes an order: request received,
 * quote, reminder, expired, declined; and the owner's alerts. Once a quote is
 * accepted there is an order, and its messages live in message-content.ts.
 */
import { env } from "../config/env.js";
import { formatMeasurements } from "../lib/measurements.js";
import { formatRs } from "../lib/money.js";
import { formatPkMobile } from "../lib/phone.js";
import { adminRequestLink, requestLink, requestToken } from "../lib/signed-links.js";
import { formatPkDate, formatPkDateTime } from "../lib/time.js";
import type { CustomerMessage, OwnerAlert } from "./message-content.js";

export type CustomEvent = "request_received" | "quote_sent" | "quote_reminder" | "quote_expired" | "request_declined" | "custom_due_soon";

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const designAgain = () => `${env.PUBLIC_SITE_URL}/design-your-own`;

/** "2026-01-14" -> "14 Jan 2026" */
export function formatDay(day: string): string {
  return day ? formatPkDate(new Date(`${day}T12:00:00+05:00`)) : "";
}

export function sizeText(req: any): string {
  return req.size?.kind === "measurements" ? formatMeasurements(req.size.measurements) : `Size ${req.size?.standard ?? ""}`;
}

/** The request in rows: what the customer picked. */
export function requestDetails(req: any): [string, string][] {
  const d = req.design ?? {};
  const rows: [string, string][] = [];
  if (d.shape?.name) rows.push(["Shape", d.shape.name]);
  if (d.length?.name) rows.push(["Length", d.length.name]);
  if (d.finish?.name) rows.push(["Finish", d.finish.name]);
  if (d.colours?.length) rows.push(["Colours", d.colours.join(", ")]);
  if (d.vibe) rows.push(["Vibe", d.vibe]);
  rows.push(["Size", sizeText(req)]);
  if (req.neededBy) rows.push(["Needed by", formatDay(req.neededBy)]);
  return rows;
}

/** The quote in rows: what it costs, when it is paid and how long it takes. */
export function quoteDetails(req: any): [string, string][] {
  const q = req.quote;
  const total = q.price + q.deliveryFee;
  const deposit = Math.min(total, q.deposit ?? total);
  const rows: [string, string][] = [
    ["Price", formatRs(q.price)],
    ["Delivery", q.deliveryFee ? formatRs(q.deliveryFee) : "Free"],
    ["Total", formatRs(total)],
    ["To pay now", formatRs(deposit)],
  ];
  if (deposit < total) rows.push(["To pay on delivery", formatRs(total - deposit)]);
  rows.push(["Making time", `${days(q.makingDays)} after your payment is checked`]);
  rows.push(["Quote open until", formatPkDateTime(new Date(q.expiresAt))]);
  return rows;
}

export function customCustomerMessage(event: CustomEvent, req: any, settings: any): CustomerMessage | null {
  const name = firstName(req.customer.name);
  const num = req.number;
  const link = requestLink(String(req._id));
  const t = requestToken(String(req._id));
  const whatsapp = settings.business?.whatsapp ? formatPkMobile(settings.business.whatsapp) : "";
  const helpLine = whatsapp ? `Questions? WhatsApp us on ${whatsapp}.` : "Questions? Just reply to this message.";

  switch (event) {
    case "request_received":
      return {
        template: "custom_request_received",
        subject: `We've got your design request ${num}`,
        email: {
          preview: "Next: we send you a quote.",
          heading: `Shukriya, ${name}. Request received.`,
          intro: [
            `We've received your custom request ${num}.`,
            "Next: we look at your idea and send you a quote with the price and the making time. There is nothing to pay until you accept it.",
          ],
          button: { label: "See my request", url: link },
          details: requestDetails(req),
          after: [helpLine],
        },
        wa: { template: "ds_custom_received", params: [name, num], buttonParam: t },
        waText: `Assalam o alaikum ${name}! We've received your Das Sitare custom request ${num}. We'll send you a quote with the price and making time. Follow it here: ${link}`,
      };
    case "quote_sent":
    case "quote_reminder": {
      const q = req.quote;
      const total = q.price + q.deliveryFee;
      const deposit = formatRs(Math.min(total, q.deposit ?? total));
      const until = formatPkDateTime(new Date(q.expiresAt));
      const reminder = event === "quote_reminder";
      return {
        template: reminder ? "custom_quote_reminder" : "custom_quote",
        subject: reminder ? `Your quote for ${num} is waiting` : `Your quote for custom set ${num}: ${formatRs(total)}`,
        email: {
          preview: reminder ? `Open until ${until}.` : `${formatRs(total)}, made in ${days(q.makingDays)}.`,
          heading: reminder ? "Still want your custom set?" : "Your quote is ready",
          intro: [
            reminder ? `${name}, your quote for custom set ${num} is still open until ${until}.` : `${name}, here is our quote for your custom set ${num}.`,
            q.note ? `A note from us: ${q.note}` : "",
            q.sketchKey ? "We've added a sketch for you. You'll see it when you open the quote." : "",
            `Tap below to accept. You then pay ${deposit} in advance, and we start making once the payment is checked.`,
          ].filter(Boolean),
          button: { label: "Accept and pay", url: link },
          details: quoteDetails(req),
          after: ["Custom sets are made only for you: once making starts they can't be cancelled or refunded.", helpLine],
        },
        wa: { template: reminder ? "ds_custom_quote_reminder" : "ds_custom_quote", params: [name, num, formatRs(total), days(q.makingDays), until], buttonParam: t },
        waText: reminder
          ? `${name}, your Das Sitare quote for custom set ${num} (${formatRs(total)}) is open until ${until}. Accept and pay here: ${link}`
          : `${name}, your Das Sitare quote for custom set ${num} is ready: ${formatRs(total)}, made in ${days(q.makingDays)}. Open until ${until}. Accept and pay here: ${link}`,
      };
    }
    case "quote_expired":
      return {
        template: "custom_quote_expired",
        subject: `Your quote for ${num} has expired`,
        email: {
          preview: "Still want it? Ask again.",
          heading: "Your quote has expired",
          intro: [`${name}, the quote for your custom set ${num} has run out, so nothing was charged.`, "Still want it? Send the request again and we'll quote it afresh."],
          button: { label: "Ask again", url: designAgain() },
          after: [helpLine],
        },
        wa: { template: "ds_custom_quote_expired", params: [name, num], buttonParam: "" },
        waText: `${name}, the Das Sitare quote for your custom set ${num} has expired. Still want it? Ask again here: ${designAgain()}`,
      };
    case "request_declined":
      return {
        template: "custom_request_declined",
        subject: `About your custom request ${num}`,
        email: {
          preview: "We can't make this one.",
          heading: "We can't make this one",
          intro: [`${name}, thank you for your custom request ${num}. We're sorry, we aren't able to make it.`, req.declineReason ? `Reason: ${req.declineReason}` : "", "You're welcome to send a different idea any time."].filter(Boolean),
          button: { label: "Design another", url: designAgain() },
          after: [helpLine],
        },
        wa: { template: "ds_custom_declined", params: [name, num, req.declineReason || "we can't make this design"], buttonParam: "" },
        waText: `${name}, thank you for your Das Sitare custom request ${num}. We're sorry, we can't make this one${req.declineReason ? `: ${req.declineReason}` : "."} You're welcome to send a different idea: ${designAgain()}`,
      };
    default:
      return null;
  }
}

export function customOwnerAlert(event: CustomEvent, req: any): OwnerAlert | null {
  const url = adminRequestLink(String(req._id));
  const who: [string, string][] = [
    ["Customer", req.customer.name],
    ["Mobile", formatPkMobile(req.customer.phone)],
    ["City", req.customer.city],
  ];
  switch (event) {
    case "request_received":
      return {
        kind: "custom_request",
        subject: `New custom request: ${req.number} · ${req.customer.name}`,
        heading: `New custom request: ${req.number}`,
        intro: [req.design.description, req.images?.length ? `${req.images.length} reference image${req.images.length === 1 ? "" : "s"}: open the request in admin to see ${req.images.length === 1 ? "it" : "them"}.` : "No reference images."],
        details: [...who, ...requestDetails(req)],
        button: { label: "Quote it", url },
      };
    case "custom_due_soon":
      return {
        kind: "custom_due_soon",
        subject: `Custom set due tomorrow: ${req.number} · ${req.customer.name}`,
        heading: `Due tomorrow: ${req.number}`,
        intro: [`This custom set is due ${req.dueAt ? formatPkDate(new Date(req.dueAt)) : "soon"} and isn't marked ready yet.`],
        details: [...who, ...requestDetails(req)],
        button: { label: "Open the request", url },
      };
    default:
      return null;
  }
}
