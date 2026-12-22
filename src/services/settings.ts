import { Settings } from "../models/index.js";

export const DEFAULT_HOME_SECTIONS = [
  { type: "hero_look", enabled: true, title: "", subtitle: "" },
  { type: "categories", enabled: true, title: "Shop by category", subtitle: "" },
  { type: "new_arrivals", enabled: true, title: "New arrivals", subtitle: "Just in this week" },
  { type: "occasions", enabled: true, title: "Dressed for the day", subtitle: "Everyday, Eid, mehndi, barat, office" },
  { type: "price_collection", enabled: true, title: "Under Rs 1,500", subtitle: "Small luxuries", config: { maxPrice: 1500 } },
  { type: "brand_story", enabled: true, title: "Dressed in stars", subtitle: "" },
  { type: "promises", enabled: true, title: "", subtitle: "" },
  { type: "reviews", enabled: true, title: "From our customers", subtitle: "" },
] as const;

export const ALERT_KINDS = [
  "new_order",
  "pack_this",
  "check_payment",
  "order_cancelled",
  "return_to_inspect",
  "exchange_request",
  "low_stock",
  "daily_summary",
  "system_problem",
  "admin_login",
  "custom_request",
  "quote_accepted",
  "make_this",
  "custom_due_soon",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

let cache: { at: number; value: any } | null = null;
const TTL_MS = 5_000;

/** Returns the settings document, creating it with defaults on first use. */
export async function getSettings(): Promise<any> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  let doc = await Settings.findOne({ key: "main" }).lean();
  if (!doc) {
    await Settings.updateOne(
      { key: "main" },
      {
        $setOnInsert: {
          key: "main",
          homeSections: DEFAULT_HOME_SECTIONS,
          menu: [
            { label: "Earrings", href: "/c/earrings" },
            { label: "Necklaces", href: "/c/necklaces" },
            { label: "Bangles", href: "/c/bangles" },
            { label: "Rings", href: "/c/rings" },
            { label: "Sets", href: "/c/sets" },
          ],
          footerMenu: [
            { label: "Delivery", href: "/p/delivery" },
            { label: "Exchange & returns", href: "/p/exchange-and-returns" },
            { label: "Care", href: "/p/care" },
            { label: "Size guide", href: "/p/size-guide" },
            { label: "FAQ", href: "/faq" },
            { label: "Contact", href: "/p/contact" },
          ],
        },
      },
      { upsert: true },
    );
    doc = await Settings.findOne({ key: "main" }).lean();
  }
  cache = { at: Date.now(), value: doc };
  return doc;
}

export function invalidateSettings() {
  cache = null;
}

export async function isAlertEnabled(kind: AlertKind): Promise<boolean> {
  const s = await getSettings();
  const map = s.alerts?.enabled ?? {};
  const v = map instanceof Map ? map.get(kind) : map[kind];
  return v !== false; // on by default
}
