import { formatPkMobile, waDigits } from "../lib/phone.js";
import { FaqItem, Page } from "../models/index.js";
import { getSettings, invalidateSettings } from "./settings.js";

/**
 * Shop facts: the owner's own values (exchange period, size chart, wear time…)
 * typed once in Admin → Settings → Shop facts and used by the info pages and FAQ.
 *
 * Page text holds placeholders such as {{exchange_days}} or, alone on a line,
 * {{size_chart}}. They are filled here, when a page is served, and nowhere else.
 *
 * Rule for a fact the owner has not filled in: customers never see a placeholder,
 * a bracket or a made-up value. The sentence, list item, table row or section
 * that needs it is left out.
 */

export interface SizeChart {
  unit: string;
  columns: string[];
  rows: { label: string; values: string[] }[];
}

export interface ShopFacts {
  aboutUs: string;
  hours: string;
  glueHoldSeconds: string;
  soakMinutes: string;
  wearTimeTabs: string;
  wearTimeGlue: string;
  deliveryMajorDays: string;
  deliveryOtherDays: string;
  returnCourierPolicy: string;
  codRefundPolicy: string;
  taxWording: string;
  sizeChart: SizeChart;
}

const TEXT_FACTS = [
  "aboutUs",
  "hours",
  "glueHoldSeconds",
  "soakMinutes",
  "wearTimeTabs",
  "wearTimeGlue",
  "deliveryMajorDays",
  "deliveryOtherDays",
  "returnCourierPolicy",
  "codRefundPolicy",
  "taxWording",
] as const;

const DEFAULT_COLUMNS = ["Thumb", "Index", "Middle", "Ring", "Little"];
const DEFAULT_ROWS = ["XS", "S", "M", "L"];

/** Every placeholder, what it is called in admin, and the settings tab where it is typed. */
export const FACT_LIST: { key: string; label: string; tab: "facts" | "business" | "shop" | "delivery" }[] = [
  { key: "about_us", label: "Who we are", tab: "facts" },
  { key: "hours", label: "Opening hours", tab: "facts" },
  { key: "size_chart", label: "Size chart", tab: "facts" },
  { key: "glue_hold_seconds", label: "Seconds to hold each nail", tab: "facts" },
  { key: "soak_minutes", label: "Minutes to soak before removing", tab: "facts" },
  { key: "wear_time_tabs", label: "Wear time with adhesive tabs", tab: "facts" },
  { key: "wear_time_glue", label: "Wear time with glue", tab: "facts" },
  { key: "delivery_major_days", label: "Delivery days, major cities", tab: "facts" },
  { key: "delivery_other_days", label: "Delivery days, other cities", tab: "facts" },
  { key: "return_courier_policy", label: "Who pays the return courier", tab: "facts" },
  { key: "cod_refund_policy", label: "How cash on delivery orders are refunded", tab: "facts" },
  { key: "tax_wording", label: "Tax wording", tab: "facts" },
  { key: "exchange_days", label: "Exchange window (days)", tab: "shop" },
  { key: "delivery_days", label: "Shortest and longest delivery time", tab: "delivery" },
  { key: "whatsapp", label: "WhatsApp number", tab: "business" },
  { key: "email", label: "Email", tab: "business" },
  { key: "instagram", label: "Instagram link", tab: "business" },
  { key: "return_address", label: "Return address", tab: "business" },
  { key: "business_contact", label: "Business name, address, email and phone", tab: "business" },
];

const one = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The facts with every field present, whatever is (or is not) stored. */
export function normalizeFacts(raw: any): ShopFacts {
  const r = raw && typeof raw === "object" ? raw : {};
  const c = r.sizeChart && typeof r.sizeChart === "object" ? r.sizeChart : {};
  const columns: string[] = Array.isArray(c.columns) ? c.columns.map(str) : DEFAULT_COLUMNS;
  const rows: { label: string; values: string[] }[] = Array.isArray(c.rows)
    ? c.rows.map((row: any) => ({ label: str(row?.label), values: Array.isArray(row?.values) ? row.values.map(str) : [] }))
    : DEFAULT_ROWS.map((label) => ({ label, values: [] }));
  const out = { sizeChart: { unit: typeof c.unit === "string" ? c.unit : "mm", columns, rows: rows.map((row) => ({ label: row.label, values: columns.map((_, i) => row.values[i] ?? "") })) } } as ShopFacts;
  for (const k of TEXT_FACTS) out[k] = str(r[k]);
  return out;
}

/** The size chart as a Markdown table: only rows the owner has filled in completely. Empty when there are none. */
export function sizeChartMarkdown(chart: SizeChart): string {
  const cell = (v: unknown) => one(v).replace(/\|/g, "/");
  const cols = chart.columns.map((name, i) => ({ name: cell(name), i })).filter((c) => c.name);
  if (!cols.length) return "";
  const unit = cell(chart.unit);
  const withUnit = (v: string) => (unit && /^\d+(?:[.,]\d+)?(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?$/.test(v) ? `${v} ${unit}` : v);
  const rows = chart.rows
    .map((r) => ({ label: cell(r.label), values: cols.map((c) => cell(r.values[c.i])) }))
    .filter((r) => r.label && r.values.every(Boolean));
  if (!rows.length) return "";
  return [
    `| Size | ${cols.map((c) => c.name).join(" | ")} |`,
    `| --- |${cols.map(() => " --- |").join("")}`,
    ...rows.map((r) => `| ${r.label} | ${r.values.map(withUnit).join(" | ")} |`),
  ].join("\n");
}

/** Placeholder name → the text that replaces it. An empty string means "not filled in". */
export function factValues(settings: any): Record<string, string> {
  const f = normalizeFacts(settings?.facts);
  const b = settings?.business ?? {};

  const days = Number(settings?.exchange?.windowDays ?? 7);
  const min = Number(settings?.delivery?.defaultEtaMinDays);
  const max = Number(settings?.delivery?.defaultEtaMaxDays);

  const email = one(b.email);
  const emailLink = /^[^\s@()[\]]+@[^\s@()[\]]+$/.test(email) ? `[${email}](mailto:${email})` : "";

  const wa = one(b.whatsapp);
  const whatsapp = /^\+92\d{10}$/.test(wa) ? `[${formatPkMobile(wa)}](https://wa.me/${waDigits(wa)})` : wa;

  const ig = one(b.instagram);
  const igUrl = /^https:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9._]+)\/?(?:\?\S*)?$/.exec(ig);
  const igHandle = /^@?([A-Za-z0-9._]+)$/.exec(ig);
  const handle = igUrl?.[1] ?? igHandle?.[1];
  const instagram = handle ? `[@${handle}](https://instagram.com/${handle})` : /^https:\/\/[^\s()]+$/.test(ig) ? `[Instagram](${ig})` : ig;

  const contact = [one(b.legalName) || one(b.name), one(b.address), emailLink, one(b.phone)].filter(Boolean);

  return {
    about_us: f.aboutUs.trim(),
    hours: one(f.hours),
    size_chart: sizeChartMarkdown(f.sizeChart),
    glue_hold_seconds: one(f.glueHoldSeconds),
    soak_minutes: one(f.soakMinutes),
    wear_time_tabs: one(f.wearTimeTabs),
    wear_time_glue: one(f.wearTimeGlue),
    delivery_major_days: one(f.deliveryMajorDays),
    delivery_other_days: one(f.deliveryOtherDays),
    return_courier_policy: one(f.returnCourierPolicy),
    cod_refund_policy: one(f.codRefundPolicy),
    tax_wording: one(f.taxWording),
    exchange_days: Number.isFinite(days) && days > 0 ? String(days) : "",
    delivery_days: Number.isFinite(min) && Number.isFinite(max) && max > 0 ? (min >= max ? String(max) : `${min} to ${max}`) : "",
    whatsapp,
    email: emailLink,
    instagram,
    return_address: one(b.returnAddress),
    business_contact: contact.map((l) => `- ${l}`).join("\n"),
  };
}

const TOKEN = /\{\{([^{}]*)\}\}/g;
const ALONE = /^\s*\{\{([^{}]*)\}\}\s*$/;
const HEADING = /^(#{1,4})\s+/;
const TABLE_RULE = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;
/** The note the first drafts carried. It was for the owner and must never reach a customer. */
const DRAFT_NOTE = /^>\s*\*\*Draft for you to review\.\*\*/;
const keyOf = (inner: string) => inner.trim().toLowerCase();

/** The placeholder names used in a text. */
export function factKeysIn(source: string): string[] {
  return [...new Set([...String(source ?? "").matchAll(TOKEN)].map((m) => keyOf(m[1] ?? "")))];
}

/**
 * Fills the placeholders in owner-written Markdown.
 * - A placeholder alone on its line is a block (size chart, about text): the line becomes the value.
 * - Elsewhere it is replaced inside its sentence.
 * - When the value is empty (or the name is unknown) the sentence goes; a list item, table row,
 *   table or section left with nothing in it goes too.
 */
export function fillFacts(source: string, values: Record<string, string>): string {
  const lines = String(source ?? "").replace(/\r\n/g, "\n").split("\n");
  const get = (inner: string) => values[keyOf(inner)] ?? "";
  const out: string[] = [];
  let dropped = false;

  for (const line of lines) {
    if (DRAFT_NOTE.test(line.trim())) continue;
    if (!line.includes("{{")) {
      out.push(line);
      continue;
    }
    const alone = ALONE.exec(line);
    if (alone) {
      const v = get(alone[1] ?? "").trim();
      if (v) out.push(...v.split("\n"));
      else dropped = true;
      continue;
    }
    const filled = fillLine(line, get);
    if (filled === null) dropped = true;
    else out.push(filled);
  }
  return (dropped ? tidy(out) : out).join("\n").trim();
}

/** One line with its placeholders filled, or null when nothing of it is left. */
function fillLine(line: string, get: (inner: string) => string): string | null {
  const ready = (text: string) => [...text.matchAll(TOKEN)].every((m) => one(get(m[1] ?? "")) !== "");
  const fill = (text: string) => text.replace(TOKEN, (_m, inner: string) => one(get(inner)));

  // A table row is all or nothing.
  if (line.trim().startsWith("|")) return ready(line) ? fill(line) : null;

  const prefix = /^\s*(?:[-*]\s+|\d+[.)]\s+|#{1,4}\s+|>\s?)?/.exec(line)?.[0] ?? "";
  const sentences = line.slice(prefix.length).split(/(?<=[.!?][*_"”')\]]*)\s+/);
  const kept = sentences.filter(ready).map(fill);
  return kept.length ? prefix + kept.join(" ") : null;
}

/** After lines were removed: drop tables without rows and headings without anything under them. */
function tidy(input: string[]): string[] {
  let lines = [...input];

  for (let i = lines.length - 1; i >= 1; i--) {
    if (!TABLE_RULE.test(lines[i] ?? "") || !(lines[i - 1] ?? "").includes("|")) continue;
    const next = lines[i + 1];
    if (next === undefined || !next.trim() || !next.includes("|")) lines.splice(i - 1, 2);
  }

  // Bottom up, so a section whose sub-sections all went is seen as empty too.
  for (let i = lines.length - 1; i >= 0; i--) {
    const h = HEADING.exec(lines[i] ?? "");
    if (!h) continue;
    let j = i + 1;
    while (j < lines.length && !(lines[j] ?? "").trim()) j++;
    const after = j < lines.length ? HEADING.exec(lines[j] ?? "") : null;
    if (j >= lines.length || (after && (after[1] ?? "").length <= (h[1] ?? "").length)) lines.splice(i, 1);
  }

  lines = lines.filter((l, i) => l.trim() || (i > 0 && (lines[i - 1] ?? "").trim()));
  return lines;
}

/** Text in [square brackets] that is not a link: left over from the first drafts. */
const OLD_BRACKET = /\[[^\]\n]+\](?!\()/;

/**
 * For Admin → Settings → Shop facts: the stored facts, which placeholders are
 * still empty, and which pages each one feeds.
 */
export async function shopFactsOverview() {
  invalidateSettings();
  const settings = await getSettings();
  const values = factValues(settings);
  const [pages, faq] = await Promise.all([Page.find({}).select("title slug body").sort({ title: 1 }).lean(), FaqItem.find({}).select("answer").lean()]);
  const usedOn = new Map<string, string[]>();
  const add = (key: string, where: string) => {
    const list = usedOn.get(key) ?? [];
    if (!list.includes(where)) list.push(where);
    usedOn.set(key, list);
  };
  for (const p of pages) for (const k of factKeysIn(p.body ?? "")) add(k, p.title);
  for (const item of faq) for (const k of factKeysIn(item.answer ?? "")) add(k, "Questions and answers");

  const known = new Set(FACT_LIST.map((f) => f.key));
  return {
    facts: normalizeFacts(settings?.facts),
    items: FACT_LIST.map((f) => ({ ...f, filled: !!values[f.key], usedOn: usedOn.get(f.key) ?? [] })),
    /** Placeholders typed into a page that don't exist (a typo): their sentences are hidden. */
    unknown: [...usedOn.entries()].filter(([k]) => !known.has(k)).map(([key, where]) => ({ key, usedOn: where })),
    /** Pages saved with the old [bracket] notes still in them. */
    bracketPages: pages.filter((p) => OLD_BRACKET.test(p.body ?? "") || DRAFT_NOTE.test(String(p.body ?? "").trim())).map((p) => p.title),
  };
}
