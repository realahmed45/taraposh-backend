import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env.js";
import { h } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { AppError, badRequest, notFound } from "../lib/errors.js";
import { maskPhone, normalizePkMobile } from "../lib/phone.js";
import { verifyLink } from "../lib/signed-links.js";
import {
  BackInStockRequest,
  Category,
  City,
  Collection,
  Customer,
  FaqItem,
  Order,
  Page,
  Product,
  Redirect,
  Review,
  Variant,
} from "../models/index.js";
import { getPublicBanner } from "../services/banner.js";
import { getPublicLook, getPublicProduct, listProducts, publicCard, suggest } from "../services/catalog.js";
import { processAndStoreImage, MAX_UPLOAD_BYTES } from "../services/images.js";
import {
  STATUS_LABELS,
  customerCancel,
  customerConfirm,
  customerUpdateAddress,
  placeOrder,
  requestExchange,
  submitAdvancePayment,
} from "../services/orders.js";
import { isMadeToOrder, slotsLeftToday } from "../services/making.js";
import { buildQuote } from "../services/pricing.js";
import { getSettings } from "../services/settings.js";
import { factValues, fillFacts } from "../services/shop-facts.js";
import { trackEvent } from "../services/tracking.js";

export const publicRouter = Router();

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Invalid id");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

/* ----------------------------- Site data ----------------------------- */

/** Everything the layout needs: menu, announcement, business details, pixel, maintenance. */
publicRouter.get(
  "/site",
  h(async (_req, res) => {
    const s = await getSettings();
    const categories = await Category.find({ hidden: false }).sort({ order: 1 }).lean();
    const accounts = (s.payments?.accounts ?? []).filter((a: any) => a.enabled);
    res.json({
      business: s.business,
      announcement: s.announcement?.active ? s.announcement : null,
      menu: s.menu,
      footerMenu: s.footerMenu,
      categories: categories.map((c) => ({ id: String(c._id), name: c.name, slug: c.slug, parentId: c.parentId ? String(c.parentId) : null, image: c.image, department: c.department })),
      delivery: s.delivery,
      payments: {
        codEnabled: s.payments.codEnabled,
        codMaxOrder: s.payments.codMaxOrder,
        advanceDiscountPercent: s.payments.advanceDiscountPercent,
        methods: [...new Set(accounts.map((a: any) => a.method))],
      },
      exchangeWindowDays: s.exchange?.windowDays ?? 7,
      metaPixelId: s.tracking?.metaPixelId || env.META_PIXEL_ID || "",
      maintenanceMode: s.maintenanceMode,
      maintenanceMessage: s.maintenanceMessage,
    });
  }),
);

publicRouter.get(
  "/home",
  h(async (_req, res) => {
    const s = await getSettings();
    const sections: any[] = [];
    for (const sec of s.homeSections ?? []) {
      if (!sec.enabled) continue;
      const base = { id: String(sec._id ?? sec.type), type: sec.type, title: sec.title, subtitle: sec.subtitle };
      switch (sec.type) {
        case "hero_look":
          sections.push({ ...base, look: await getPublicLook("home") });
          break;
        case "categories": {
          const cats = await Category.find({ hidden: false, parentId: null }).sort({ order: 1 }).limit(8).lean();
          sections.push({ ...base, categories: cats.map((c) => ({ name: c.name, slug: c.slug, image: c.image })) });
          break;
        }
        case "new_arrivals": {
          const ps = await Product.find({ status: "published" }).sort({ inStock: -1, publishedAt: -1 }).limit(8).lean();
          sections.push({ ...base, products: ps.map(publicCard) });
          break;
        }
        case "occasions": {
          const { Option } = await import("../models/index.js");
          const occ = await Option.find({ attribute: "occasion", hidden: false }).sort({ order: 1 }).lean();
          sections.push({ ...base, occasions: occ.map((o) => ({ name: o.name, slug: o.slug, image: o.image })) });
          break;
        }
        case "price_collection": {
          const max = Number(sec.config?.maxPrice ?? 1500);
          const ps = await Product.find({ status: "published", priceMin: { $lte: max }, inStock: true }).sort({ priceMin: 1 }).limit(8).lean();
          sections.push({ ...base, maxPrice: max, products: ps.map(publicCard) });
          break;
        }
        case "collection": {
          const c = sec.config?.collectionSlug ? await Collection.findOne({ slug: sec.config.collectionSlug, hidden: false }).lean() : null;
          if (!c) break;
          const { collectionFilter } = await import("../services/catalog.js");
          const ps = await Product.find({ status: "published", ...collectionFilter(c) }).limit(8).lean();
          sections.push({ ...base, collection: { name: c.name, slug: c.slug }, products: ps.map(publicCard) });
          break;
        }
        case "reviews": {
          // Only real, approved reviews. The section is hidden when there are none.
          const rs = await Review.find({ status: "approved", rating: { $gte: 1 } }).sort({ createdAt: -1 }).limit(6).lean();
          if (rs.length) sections.push({ ...base, reviews: rs.map((r) => ({ id: String(r._id), name: r.name, city: r.city, rating: r.rating, body: r.body })) });
          break;
        }
        default:
          sections.push({ ...base, config: sec.config ?? {} });
      }
    }
    res.json({ sections });
  }),
);

publicRouter.get(
  "/cities",
  h(async (_req, res) => {
    const cities = await City.find({ active: true }).sort({ order: 1, name: 1 }).lean();
    res.json({
      cities: cities.map((c) => ({ id: String(c._id), name: c.name, province: c.province, deliveryFee: c.deliveryFee, etaMinDays: c.etaMinDays, etaMaxDays: c.etaMaxDays, codAvailable: c.codAvailable })),
    });
  }),
);

publicRouter.get(
  "/pages/:slug",
  h(async (req, res) => {
    const p = await Page.findOne({ slug: String(req.params.slug), published: true }).lean();
    if (!p) throw notFound("That page doesn't exist.");
    // The owner's shop facts are filled in here; anything that needs an empty fact is left out.
    const body = fillFacts(p.body ?? "", factValues(await getSettings()));
    res.json({ slug: p.slug, title: p.title, body, seoDescription: p.seoDescription, updatedAt: p.updatedAt });
  }),
);

publicRouter.get(
  "/faq",
  h(async (_req, res) => {
    const items = await FaqItem.find({ published: true }).sort({ group: 1, order: 1 }).lean();
    const values = factValues(await getSettings());
    res.json({
      items: items
        .map((i) => ({ id: String(i._id), question: i.question, answer: fillFacts(i.answer ?? "", values), group: i.group }))
        .filter((i) => i.answer),
    });
  }),
);

/** Old addresses (renamed categories/products) → new ones. */
publicRouter.get(
  "/redirects",
  h(async (_req, res) => {
    const r = await Redirect.find({}).select("from to").lean();
    res.set("cache-control", "public, max-age=60");
    res.json({ redirects: r.map((x) => ({ from: x.from, to: x.to })) });
  }),
);

publicRouter.get(
  "/redirects/resolve",
  h(async (req, res) => {
    const path = String(req.query.path ?? "");
    const r = await Redirect.findOne({ from: path }).lean();
    res.json({ to: r?.to ?? null });
  }),
);

/* ----------------------------- Catalogue ----------------------------- */

const listingSchema = z.object({
  category: z.string().max(100).optional(),
  collection: z.string().max(100).optional(),
  department: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
  min: z.coerce.number().int().min(0).optional(),
  max: z.coerce.number().int().min(0).optional(),
  availability: z.enum(["in_stock", "all"]).optional(),
  sort: z.enum(["new", "price_asc", "price_desc", "relevance"]).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
  perPage: z.coerce.number().int().min(1).max(60).optional(),
});

publicRouter.get(
  "/products",
  h(async (req, res) => {
    const q = listingSchema.parse(req.query);
    // Any other query key is an attribute filter: ?colour=green,red&plating=gold
    const attrs: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (k in listingSchema.shape) continue;
      if (!/^[a-z0-9_-]{1,40}$/.test(k) || typeof v !== "string") continue;
      attrs[k] = v.split(",").map((s) => s.trim()).filter((s) => /^[a-z0-9-]{1,60}$/.test(s)).slice(0, 20);
    }
    const result = await listProducts({ ...q, minPrice: q.min, maxPrice: q.max, attrs });
    if (!result) throw notFound("That category doesn't exist.");
    res.json(result);
  }),
);

publicRouter.get(
  "/search/suggest",
  rateLimit({ name: "suggest", windowMs: 60_000, max: 120 }),
  h(async (req, res) => {
    const q = z.string().max(80).parse(req.query.q ?? "");
    res.json(await suggest(q));
  }),
);

publicRouter.get(
  "/products/:slug",
  h(async (req, res) => {
    const p = await getPublicProduct(String(req.params.slug));
    if (!p) {
      const r = await Redirect.findOne({ from: `/product/${req.params.slug}` }).lean();
      if (r) return res.status(301).json({ redirect: r.to });
      throw notFound("That piece doesn't exist or isn't available any more.");
    }
    res.json(p);
  }),
);

/** The home banner: picture layers and up to four featured sets. */
publicRouter.get(
  "/banner",
  h(async (_req, res) => {
    res.set("cache-control", "public, max-age=60");
    res.json(await getPublicBanner());
  }),
);

/** Live making slots for a made-to-order piece (product pages are saved ahead of time, this is not). */
publicRouter.get(
  "/products/:slug/making",
  h(async (req, res) => {
    const p = await Product.findOne({ slug: String(req.params.slug), status: "published" }).select("fulfilment makingDays dailyCapacity").lean();
    if (!p) throw notFound("That piece doesn't exist or isn't available any more.");
    res.set("cache-control", "no-store");
    res.json({ madeToOrder: isMadeToOrder(p), makingDays: p.makingDays ?? null, slotsLeftToday: await slotsLeftToday(p) });
  }),
);

publicRouter.get(
  "/looks/:slug",
  h(async (req, res) => {
    const look = await getPublicLook(String(req.params.slug));
    if (!look) throw notFound("That look doesn't exist.");
    res.json(look);
  }),
);

publicRouter.get(
  "/sitemap-data",
  h(async (_req, res) => {
    const [products, categories, pages, collections] = await Promise.all([
      Product.find({ status: "published" }).select("slug updatedAt").lean(),
      Category.find({ hidden: false }).select("slug updatedAt").lean(),
      Page.find({ published: true }).select("slug updatedAt").lean(),
      Collection.find({ hidden: false }).select("slug updatedAt").lean(),
    ]);
    res.json({
      products: products.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })),
      categories: categories.map((c) => ({ slug: c.slug, updatedAt: c.updatedAt })),
      pages: pages.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })),
      collections: collections.map((c) => ({ slug: c.slug, updatedAt: c.updatedAt })),
    });
  }),
);

/** Product feed for Meta catalogue: live price and stock, ids = variant ids (same as the pixel). */
publicRouter.get(
  "/feeds/meta.xml",
  h(async (_req, res) => {
    const s = await getSettings();
    const products = await Product.find({ status: "published", isDemo: false }).lean();
    const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, archived: false }).lean();
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const items: string[] = [];
    for (const v of variants) {
      const p = products.find((x) => String(x._id) === String(v.productId));
      if (!p || !p.images[0]) continue;
      const img = p.images.find((im: any) => (im.variantIds ?? []).some((id: any) => String(id) === String(v._id))) ?? p.images[0];
      const extra = p.images.filter((im: any) => im.url !== img.url).slice(0, 9);
      const title = `${p.title}${v.label ? ` - ${v.label}` : ""}`.slice(0, 150);
      const desc = (p.description || `${p.title}. By Das Sitare.`).replace(/\s+/g, " ").slice(0, 5000);
      items.push(
        [
          "<item>",
          `<g:id>${v._id}</g:id>`,
          `<g:item_group_id>${p._id}</g:item_group_id>`,
          `<g:title>${esc(title)}</g:title>`,
          `<g:description>${esc(desc)}</g:description>`,
          // Made-to-order pieces are made after the order, so stock never makes them unavailable.
          `<g:availability>${p.fulfilment === "made_to_order" || v.available > 0 ? "in stock" : "out of stock"}</g:availability>`,
          `<g:condition>new</g:condition>`,
          v.compareAtPrice
            ? `<g:price>${v.compareAtPrice}.00 PKR</g:price><g:sale_price>${v.price}.00 PKR</g:sale_price>`
            : `<g:price>${v.price}.00 PKR</g:price>`,
          `<g:link>${esc(`${env.PUBLIC_SITE_URL}/product/${p.slug}?v=${v._id}`)}</g:link>`,
          `<g:image_link>${esc(img.url)}</g:image_link>`,
          ...extra.map((im: any) => `<g:additional_image_link>${esc(im.url)}</g:additional_image_link>`),
          `<g:brand>${esc(s.business?.name ?? "Das Sitare")}</g:brand>`,
          `<g:identifier_exists>no</g:identifier_exists>`,
          `<g:google_product_category>Apparel &amp; Accessories &gt; Jewelry</g:google_product_category>`,
          p.plating ? `<g:color>${esc(p.plating)}</g:color>` : "",
          "</item>",
        ].join(""),
      );
    }
    res.set("content-type", "application/xml; charset=utf-8");
    res.set("cache-control", "public, max-age=900");
    res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>Das Sitare</title><link>${env.PUBLIC_SITE_URL}</link><description>Das Sitare product feed</description>${items.join("\n")}</channel></rss>`,
    );
  }),
);

/* ----------------------------- Bag & checkout ----------------------------- */

/** measurements: ten widths in mm. The values are checked by the quote, against the product. */
const itemSchema = z.object({
  variantId: objectId,
  qty: z.number().int().min(1).max(20),
  lookId: objectId.nullish(),
  measurements: z.array(z.number(), "Measurements must be ten numbers.").length(10, "Measurements must be ten numbers.").nullish(),
});
const itemsSchema = z.array(itemSchema).min(1).max(30);

/** Re-checks price and stock on the server. The bag never trusts the browser's numbers. */
publicRouter.post(
  "/cart/quote",
  rateLimit({ name: "quote", windowMs: 60_000, max: 90 }),
  h(async (req, res) => {
    const body = z
      .object({
        items: z.array(itemSchema).max(30),
        couponCode: z.string().trim().max(40).nullish(),
        cityId: objectId.nullish(),
        paymentMethod: z.enum(["cod", "bank", "easypaisa", "jazzcash"]).nullish(),
        phone: z.string().max(20).nullish(),
      })
      .parse(req.body);
    const phone = body.phone ? normalizePkMobile(body.phone) : null;
    if (!body.items.length) {
      const s = await getSettings();
      return res.json({ lines: [], subtotal: 0, total: 0, deliveryFee: 0, discount: 0, advanceDiscount: 0, freeDeliveryThreshold: s.delivery.freeDeliveryThreshold, amountToFreeDelivery: s.delivery.freeDeliveryThreshold, coupon: null, couponError: null, hasProblems: false });
    }
    const q = await buildQuote({ items: body.items, couponCode: body.couponCode, cityId: body.cityId, paymentMethod: body.paymentMethod, phone });
    res.json({ ...q, lines: q.lines.map(({ unitCost: _c, ...l }) => l) });
  }),
);

publicRouter.post(
  "/coupons/check",
  rateLimit({ name: "coupon", windowMs: 10 * 60_000, max: 20, message: "Too many code attempts. Please wait a few minutes." }),
  h(async (req, res) => {
    const body = z.object({ code: z.string().trim().min(1).max(40), items: itemsSchema, phone: z.string().max(20).nullish() }).parse(req.body);
    const q = await buildQuote({ items: body.items, couponCode: body.code, phone: body.phone ? normalizePkMobile(body.phone) : null });
    if (q.couponError) throw badRequest("coupon_invalid", q.couponError);
    res.json({ coupon: q.coupon, discount: q.discount, freeDelivery: q.freeDelivery });
  }),
);

const checkoutSchema = z.object({
  idempotencyKey: z.string().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
  items: itemsSchema,
  couponCode: z.string().trim().max(40).nullish(),
  paymentMethod: z.enum(["cod", "bank", "easypaisa", "jazzcash"]),
  customer: z.object({
    name: z.string().trim().min(2, "Enter your full name.").max(80),
    phone: z.string().trim().min(10, "Enter your mobile number.").max(20),
    email: z.union([z.literal(""), z.string().trim().email("That email doesn't look right.").max(120)]).optional(),
    cityId: objectId,
    address: z.string().trim().min(8, "Add house number, street and area.").max(300),
    landmark: z.string().trim().max(120).optional(),
    note: z.string().trim().max(300).optional(),
  }),
  marketingOptIn: z.object({ email: z.boolean().optional(), whatsapp: z.boolean().optional() }).optional(),
  tracking: z
    .object({
      utmSource: z.string().max(200).optional(),
      utmMedium: z.string().max(200).optional(),
      utmCampaign: z.string().max(200).optional(),
      utmContent: z.string().max(200).optional(),
      utmTerm: z.string().max(200).optional(),
      fbclid: z.string().max(500).optional(),
      gclid: z.string().max(500).optional(),
      fbp: z.string().max(200).optional(),
      fbc: z.string().max(500).optional(),
      landingPage: z.string().max(500).optional(),
    })
    .optional(),
});

publicRouter.post(
  "/checkout",
  rateLimit({ name: "checkout", windowMs: 10 * 60_000, max: 10, message: "Too many orders from this connection. Please wait a few minutes or message us on WhatsApp." }),
  h(async (req, res) => {
    const body = checkoutSchema.parse(req.body);
    const phone = normalizePkMobile(body.customer.phone);
    if (!phone) throw new AppError(400, "invalid_input", "Please check the highlighted fields.", undefined);
    const { order, duplicate } = await placeOrder({
      idempotencyKey: body.idempotencyKey,
      items: body.items,
      couponCode: body.couponCode,
      paymentMethod: body.paymentMethod,
      customer: { ...body.customer, phone },
      tracking: { ...body.tracking, clientIp: req.ip, userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) },
      source: "web",
    });
    if (body.marketingOptIn && !duplicate) {
      await Customer.updateOne(
        { phone },
        { $set: { "marketingOptIn.email": !!body.marketingOptIn.email, "marketingOptIn.whatsapp": !!body.marketingOptIn.whatsapp } },
      );
    }
    const { signLink } = await import("../lib/signed-links.js");
    res.status(duplicate ? 200 : 201).json({
      orderNumber: order.number,
      orderToken: signLink(String(order._id), "order", 30),
      total: order.total,
      paymentMethod: order.paymentMethod,
      purchaseEventId: order.purchaseEventId,
      items: order.items.map((i: any) => ({ variantId: String(i.variantId), qty: i.qty, unitPrice: i.unitPrice, title: i.title, madeToOrder: !!i.madeToOrder, makingDays: i.makingDays ?? null })),
      duplicate,
    });
  }),
);

/* ----------------------------- Tracking ----------------------------- */

const TRACK_FAIL = "We couldn't find an order with those details. Check the order number and the mobile number you ordered with.";

/** Order number + phone. Never reveals whether an order exists; masks phone and address. */
publicRouter.post(
  "/track",
  rateLimit({ name: "track", windowMs: 10 * 60_000, max: 15 }),
  h(async (req, res) => {
    const body = z.object({ orderNumber: z.string().trim().max(20), phone: z.string().trim().max(20) }).parse(req.body);
    const phone = normalizePkMobile(body.phone);
    const number = body.orderNumber.toUpperCase().replace(/\s/g, "").replace(/^(DS)?-?/, "DS-");
    const started = Date.now();
    const order = phone ? await Order.findOne({ number, "customer.phone": phone }).lean() : null;
    // Even out timing between found and not found.
    const wait = 250 - (Date.now() - started);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (!order) throw new AppError(404, "not_found", TRACK_FAIL);
    res.json(publicOrderView(order, false));
  }),
);

export function publicOrderView(order: any, full: boolean) {
  const addr = order.customer.address as string;
  return {
    number: order.number,
    orderStatus: order.orderStatus,
    statusLabel: STATUS_LABELS[order.orderStatus as keyof typeof STATUS_LABELS],
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    createdAt: order.createdAt,
    statusTimes: order.statusTimes ?? {},
    courier: order.courier?.trackingNumber ? order.courier : null,
    items: order.items.map((i: any) => ({ id: String(i._id), title: i.title, variantLabel: i.variantLabel, qty: i.qty, image: i.image, slug: i.slug, lineTotal: i.lineTotal, variantId: String(i.variantId), madeToOrder: !!i.madeToOrder, makingDays: i.makingDays ?? null, measurements: full && i.measurements?.length ? i.measurements : undefined })),
    subtotal: order.subtotal,
    discount: order.discount,
    advanceDiscount: order.advanceDiscount,
    deliveryFee: order.deliveryFee,
    total: order.total,
    codAmount: order.codAmount,
    /** Custom orders (made from an accepted quote): what is paid in advance, and whether the set is made yet. */
    isCustom: !!order.customRequestId,
    customReady: !!order.customReady,
    payNow: order.advanceAmount ?? order.total,
    customer: full
      ? { name: order.customer.name, phone: maskPhone(order.customer.phone), city: order.customer.city, cityId: String(order.customer.cityId ?? ""), address: order.customer.address, landmark: order.customer.landmark, email: order.customer.email ? order.customer.email.replace(/^(.).*(@.*)$/, "$1•••$2") : "" }
      : { name: order.customer.name.split(" ")[0], phone: maskPhone(order.customer.phone), city: order.customer.city, address: `${addr.slice(0, 4)}${"•".repeat(Math.max(0, Math.min(addr.length - 4, 12)))}` },
    payment: full ? { submittedAt: order.payment?.submittedAt, rejectReason: order.payment?.rejectReason, transactionId: order.payment?.transactionId ? "submitted" : "" } : undefined,
    exchangeRequests: full ? (order.exchangeRequests ?? []).map((r: any) => ({ reason: r.reason, status: r.status, createdAt: r.createdAt })) : undefined,
  };
}

/* ----------------------------- Signed customer links ----------------------------- */

function orderFromToken(token: string, scope: "order" | "review" = "order") {
  const p = verifyLink(token);
  if (!p || (p.scope !== scope && !(scope === "order" && p.scope === "payment"))) {
    throw new AppError(410, "link_expired", "This link has expired or isn't valid. Track your order with your order number and mobile number instead.");
  }
  return p.orderId;
}

publicRouter.get(
  "/o/:token",
  rateLimit({ name: "olink", windowMs: 60_000, max: 60 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const order = await Order.findById(id).lean();
    if (!order) throw new AppError(410, "link_expired", "This link isn't valid any more.");
    const s = await getSettings();
    const deliveredAt = order.statusTimes?.deliveredAt ? new Date(order.statusTimes.deliveredAt).getTime() : 0;
    const accounts = order.paymentMethod !== "cod" ? (s.payments.accounts ?? []).filter((a: any) => a.enabled && a.method === order.paymentMethod) : [];
    res.json({
      order: publicOrderView(order, true),
      can: {
        confirm: order.orderStatus === "pending_confirmation" && order.paymentMethod === "cod",
        // A custom set can be cancelled here only until its payment is approved (then making has started).
        cancel: order.customRequestId ? order.orderStatus === "pending_confirmation" : ["pending_confirmation", "confirmed"].includes(order.orderStatus),
        editAddress: ["pending_confirmation", "confirmed"].includes(order.orderStatus),
        submitPayment: order.paymentStatus === "awaiting_verification" && order.orderStatus === "pending_confirmation",
        requestExchange:
          order.orderStatus === "delivered" &&
          !order.customRequestId &&
          Date.now() - deliveredAt <= (s.exchange?.windowDays ?? 7) * 86400_000 &&
          !(order.exchangeRequests ?? []).some((r: any) => r.status === "requested"),
      },
      paymentAccounts: accounts.map((a: any) => ({ method: a.method, title: a.title, accountName: a.accountName, accountNumber: a.accountNumber, iban: a.iban, instructions: a.instructions })),
      exchangeWindowDays: s.exchange?.windowDays ?? 7,
    });
  }),
);

publicRouter.post(
  "/o/:token/confirm",
  rateLimit({ name: "oaction", windowMs: 60_000, max: 20 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    try {
      const order = await customerConfirm(id);
      res.json({ ok: true, order: publicOrderView(order, true) });
    } catch (e: any) {
      // Already confirmed (double tap) is a success from the customer's view.
      if (e?.code === "already_done" || (e?.code === "order_changed" && e?.details?.orderStatus === "confirmed")) {
        const order = await Order.findById(id).lean();
        return res.json({ ok: true, order: publicOrderView(order, true) });
      }
      throw e;
    }
  }),
);

publicRouter.post(
  "/o/:token/cancel",
  rateLimit({ name: "oaction", windowMs: 60_000, max: 20 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const { reason } = z.object({ reason: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    const order = await customerCancel(id, reason ?? "");
    res.json({ ok: true, order: publicOrderView(order, true) });
  }),
);

publicRouter.post(
  "/o/:token/address",
  rateLimit({ name: "oaction", windowMs: 60_000, max: 20 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const body = z
      .object({ address: z.string().trim().min(8, "Add house number, street and area.").max(300), landmark: z.string().trim().max(120).optional(), cityId: objectId.optional() })
      .parse(req.body);
    const order = await customerUpdateAddress(id, body);
    res.json({ ok: true, order: publicOrderView(order, true) });
  }),
);

publicRouter.post(
  "/o/:token/payment",
  rateLimit({ name: "upload", windowMs: 10 * 60_000, max: 10 }),
  upload.single("screenshot"),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const { transactionId } = z.object({ transactionId: z.string().trim().min(4, "Enter the transaction ID from your receipt.").max(60) }).parse(req.body);
    if (!req.file) throw badRequest("screenshot_required", "Add a screenshot of the payment.");
    const stored = await processAndStoreImage(req.file.buffer, { folder: "payments", private: true });
    const order = await submitAdvancePayment(id, { transactionId, screenshotKey: stored.key });
    res.json({ ok: true, order: publicOrderView(order, true) });
  }),
);

publicRouter.post(
  "/o/:token/exchange",
  rateLimit({ name: "oaction", windowMs: 60_000, max: 10 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const body = z
      .object({ reason: z.enum(["Wrong size", "Damaged", "Not as pictured", "Wrong item", "Other"]), details: z.string().trim().min(5, "Tell us a little more.").max(600) })
      .parse(req.body);
    const order = await requestExchange(id, body);
    res.json({ ok: true, order: publicOrderView(order, true) });
  }),
);

/** Reorder: the items of a cancelled order, to put back in the bag. */
publicRouter.get(
  "/reorder/:token",
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token));
    const order = await Order.findById(id).lean();
    if (!order) throw notFound();
    res.json({ items: order.items.map((i: any) => ({ variantId: String(i.variantId), qty: i.qty, ...(i.measurements?.length ? { measurements: i.measurements } : {}) })) });
  }),
);

/* ----------------------------- Reviews ----------------------------- */

publicRouter.get(
  "/review/:token",
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token), "review");
    const order = await Order.findById(id).lean();
    if (!order || order.orderStatus !== "delivered") throw new AppError(410, "link_expired", "This review link isn't valid any more.");
    const existing = await Review.find({ orderId: id }).select("productId").lean();
    const seen = new Set<string>();
    res.json({
      orderNumber: order.number,
      name: order.customer.name.split(" ")[0],
      items: order.items
        .filter((i: any) => !seen.has(String(i.productId)) && seen.add(String(i.productId)))
        .map((i: any) => ({ productId: String(i.productId), title: i.title, image: i.image, reviewed: existing.some((r) => String(r.productId) === String(i.productId)) })),
    });
  }),
);

publicRouter.post(
  "/review/:token",
  rateLimit({ name: "review", windowMs: 10 * 60_000, max: 10 }),
  h(async (req, res) => {
    const id = orderFromToken(String(req.params.token), "review");
    const body = z
      .object({ productId: objectId, rating: z.number().int().min(1).max(5), body: z.string().trim().max(1500).default(""), name: z.string().trim().min(1).max(40) })
      .parse(req.body);
    const order = await Order.findById(id).lean();
    if (!order || order.orderStatus !== "delivered") throw new AppError(410, "link_expired", "This review link isn't valid any more.");
    if (!order.items.some((i: any) => String(i.productId) === body.productId)) throw badRequest("not_in_order", "That piece wasn't in your order.");
    try {
      await Review.create({ ...body, orderId: id, city: order.customer.city });
    } catch (e: any) {
      if (e?.code === 11000) throw badRequest("already_reviewed", "You've already reviewed this piece. Thank you!");
      throw e;
    }
    res.status(201).json({ ok: true, message: "Thank you! Your review will appear once we've checked it." });
  }),
);

/* ----------------------------- Back in stock ----------------------------- */

publicRouter.post(
  "/back-in-stock",
  rateLimit({ name: "bis", windowMs: 10 * 60_000, max: 10 }),
  h(async (req, res) => {
    const body = z
      .object({ variantId: objectId, channel: z.enum(["email", "whatsapp"]), contact: z.string().trim().min(5).max(120) })
      .parse(req.body);
    let contact = body.contact;
    if (body.channel === "whatsapp") {
      const p = normalizePkMobile(contact);
      if (!p) throw badRequest("invalid_phone", "Enter a Pakistani mobile number like 0300 1234567.");
      contact = p;
    } else if (!z.string().email().safeParse(contact).success) {
      throw badRequest("invalid_email", "That email doesn't look right.");
    } else contact = contact.toLowerCase();
    const v = await Variant.findById(body.variantId).lean();
    if (!v) throw notFound();
    await BackInStockRequest.updateOne(
      { variantId: v._id, channel: body.channel, contact },
      { $setOnInsert: { productId: v.productId }, $set: { notifiedAt: null } },
      { upsert: true },
    );
    res.json({ ok: true, message: body.channel === "email" ? "Done. We'll email you when it's back." : "Done. We'll WhatsApp you when it's back." });
  }),
);

/* ----------------------------- Pixel events ----------------------------- */

/** Browser events mirrored to the Conversions API with the same event_id. */
publicRouter.post(
  "/events",
  rateLimit({ name: "events", windowMs: 60_000, max: 120 }),
  h(async (req, res) => {
    const body = z
      .object({
        eventName: z.enum(["ViewContent", "Search", "AddToCart", "InitiateCheckout"]),
        eventId: z.string().min(8).max(80),
        url: z.string().max(500).optional(),
        fbp: z.string().max(200).optional(),
        fbc: z.string().max(500).optional(),
        value: z.number().min(0).max(10_000_000).optional(),
        contentIds: z.array(z.string().max(40)).max(30).optional(),
        searchString: z.string().max(100).optional(),
      })
      .parse(req.body);
    await trackEvent(body, req.ip ?? "", String(req.headers["user-agent"] ?? ""));
    res.status(202).json({ ok: true });
  }),
);

/** Marketing unsubscribe (email/WhatsApp marketing only; order messages aren't marketing). */
publicRouter.post(
  "/unsubscribe",
  rateLimit({ name: "unsub", windowMs: 60_000, max: 10 }),
  h(async (req, res) => {
    const { token } = z.object({ token: z.string().max(200) }).parse(req.body);
    const { hmac, safeEqual } = await import("../lib/crypto.js");
    const [phoneB64, sig] = token.split(".");
    if (!phoneB64 || !sig || !safeEqual(sig, hmac(`unsub:${phoneB64}`))) throw badRequest("bad_link", "This unsubscribe link isn't valid.");
    const phone = Buffer.from(phoneB64, "base64url").toString();
    await Customer.updateOne({ phone }, { $set: { "marketingOptIn.email": false, "marketingOptIn.whatsapp": false } });
    res.json({ ok: true });
  }),
);
