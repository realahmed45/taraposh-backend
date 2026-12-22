import type { ClientSession } from "mongoose";
import { City, Coupon, CouponUsage, Product, Variant } from "../models/index.js";
import { badRequest } from "../lib/errors.js";
import { getSettings } from "./settings.js";
import type { PaymentMethod } from "../models/order.js";
import { cleanMeasurements, lineKey, wantsMeasurements } from "../lib/measurements.js";
import { isMadeToOrder, slotsLeftToday } from "./making.js";

export interface QuoteInputItem {
  variantId: string;
  qty: number;
  lookId?: string | null;
  /** Ten widths in mm, only for the "custom" size of a product that accepts measurements. */
  measurements?: number[] | null;
}

export type QuoteProblem = null | "sold_out" | "not_enough" | "unavailable" | "slots_full" | "measurements_missing" | "measurements_unwanted";

export interface QuoteLine {
  /** Identity of the line in the bag: variant, plus measurements when there are any. */
  key: string;
  productId: string;
  variantId: string;
  sku: string;
  title: string;
  variantLabel: string;
  slug: string;
  image: string;
  unitPrice: number;
  unitCost: number;
  qty: number;
  lineTotal: number;
  available: number;
  lookId: string | null;
  measurements: number[] | null;
  madeToOrder: boolean;
  makingDays: number | null;
  /** Made to order only: the most units one day takes. null = no limit. */
  dailyCapacity: number | null;
  problem: QuoteProblem;
}

export interface Quote {
  lines: QuoteLine[];
  subtotal: number;
  discount: number;
  advanceDiscount: number;
  deliveryFee: number;
  freeDelivery: boolean;
  freeDeliveryThreshold: number;
  amountToFreeDelivery: number;
  total: number;
  coupon: { code: string; couponId: string; freeDelivery: boolean; message: string } | null;
  couponError: string | null;
  city: { id: string; name: string; etaMinDays: number; etaMaxDays: number; codAvailable: boolean } | null;
  advanceDiscountPercent: number;
  hasProblems: boolean;
}

export interface CouponCheck {
  coupon: any;
  discount: number;
  freeDelivery: boolean;
}

/** Validates a coupon against the current subtotal. Does not use it up. */
export async function checkCoupon(
  code: string,
  subtotal: number,
  phone: string | null,
  session?: ClientSession,
): Promise<CouponCheck> {
  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() }).session(session ?? null).lean();
  const now = new Date();
  if (!coupon || !coupon.active) throw badRequest("coupon_invalid", "That code isn't valid. Check the spelling and try again.");
  if (coupon.startsAt && coupon.startsAt > now) throw badRequest("coupon_not_started", "That code isn't active yet.");
  if (coupon.endsAt && coupon.endsAt < now) throw badRequest("coupon_expired", "That code has expired.");
  if (coupon.totalLimit != null && coupon.usedCount >= coupon.totalLimit)
    throw badRequest("coupon_used_up", "That code has been fully used.");
  if (subtotal < (coupon.minSpend ?? 0))
    throw badRequest("coupon_min_spend", `Spend Rs ${coupon.minSpend.toLocaleString("en-US")} or more to use this code.`);
  if (phone && coupon.perPhoneLimit != null) {
    const usage = await CouponUsage.findOne({ couponId: coupon._id, phone }).session(session ?? null).lean();
    if (usage && usage.count >= coupon.perPhoneLimit)
      throw badRequest("coupon_phone_limit", "You've already used this code the maximum number of times.");
  }
  let discount = 0;
  if (coupon.type === "percent") {
    discount = Math.floor((subtotal * coupon.value) / 100);
    if (coupon.maxDiscount != null) discount = Math.min(discount, coupon.maxDiscount);
  } else if (coupon.type === "fixed") {
    discount = Math.min(coupon.value, subtotal);
  }
  return { coupon, discount, freeDelivery: coupon.type === "free_delivery" };
}

/**
 * Use up a coupon atomically inside the order transaction.
 * Both the total limit and the per-phone limit are conditional updates, so two
 * orders using the last coupon at the same moment cannot both succeed.
 */
export async function consumeCoupon(couponId: unknown, phone: string, session: ClientSession) {
  const coupon = await Coupon.findOneAndUpdate(
    {
      _id: couponId,
      active: true,
      $or: [{ totalLimit: null }, { $expr: { $lt: ["$usedCount", "$totalLimit"] } }],
    },
    { $inc: { usedCount: 1 } },
    { session, returnDocument: "after" },
  );
  if (!coupon) throw badRequest("coupon_used_up", "That code has just been fully used. Remove it to continue.");
  if (coupon.perPhoneLimit != null) {
    const existing = await CouponUsage.findOne({ couponId, phone }).session(session);
    if (existing) {
      const res = await CouponUsage.updateOne(
        { _id: existing._id, count: { $lt: coupon.perPhoneLimit } },
        { $inc: { count: 1 } },
        { session },
      );
      if (res.modifiedCount !== 1)
        throw badRequest("coupon_phone_limit", "You've already used this code the maximum number of times.");
    } else {
      await CouponUsage.create([{ couponId, phone, count: 1 }], { session });
    }
  } else {
    await CouponUsage.updateOne({ couponId, phone }, { $inc: { count: 1 } }, { upsert: true, session });
  }
}

export async function releaseCoupon(couponId: unknown, phone: string, session: ClientSession) {
  await Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });
  await CouponUsage.updateOne({ couponId, phone, count: { $gt: 0 } }, { $inc: { count: -1 } }, { session });
}

/**
 * Works out every rupee on the server from database prices. The browser sends
 * only variant ids, quantities, coupon code and city: never prices.
 */
export async function buildQuote(input: {
  items: QuoteInputItem[];
  couponCode?: string | null;
  cityId?: string | null;
  paymentMethod?: PaymentMethod | null;
  phone?: string | null;
  session?: ClientSession;
}): Promise<Quote> {
  const settings = await getSettings();
  const session = input.session ?? null;

  // Merge duplicate lines of the same variant. Different measurements stay separate lines.
  const merged = new Map<string, QuoteInputItem>();
  for (const it of input.items) {
    const key = lineKey(it.variantId, it.measurements);
    const prev = merged.get(key);
    if (prev) prev.qty += it.qty;
    else merged.set(key, { ...it });
  }

  const variantIds = [...new Set([...merged.values()].map((it) => it.variantId))];
  const variants = await Variant.find({ _id: { $in: variantIds } }).session(session).lean();
  const productIds = [...new Set(variants.map((v) => String(v.productId)))];
  const products = await Product.find({ _id: { $in: productIds } }).session(session).lean();
  const pmap = new Map(products.map((p) => [String(p._id), p]));
  const vmap = new Map(variants.map((v) => [String(v._id), v]));

  // Stock is shared by every line of a variant; making slots by every line of a product.
  const qtyByVariant = new Map<string, number>();
  const qtyByProduct = new Map<string, number>();
  for (const it of merged.values()) {
    qtyByVariant.set(it.variantId, (qtyByVariant.get(it.variantId) ?? 0) + it.qty);
    const v = vmap.get(it.variantId);
    if (v) qtyByProduct.set(String(v.productId), (qtyByProduct.get(String(v.productId)) ?? 0) + it.qty);
  }
  const slotsLeft = new Map<string, number | null>();
  for (const p of products) if (isMadeToOrder(p)) slotsLeft.set(String(p._id), await slotsLeftToday(p, session));

  const lines: QuoteLine[] = [];
  for (const [key, it] of merged) {
    const v = vmap.get(it.variantId);
    const p = v ? pmap.get(String(v.productId)) : undefined;
    if (!v || !p) {
      lines.push({
        key,
        productId: "",
        variantId: it.variantId,
        sku: "",
        title: "This piece is no longer available",
        variantLabel: "",
        slug: "",
        image: "",
        unitPrice: 0,
        unitCost: 0,
        qty: it.qty,
        lineTotal: 0,
        available: 0,
        lookId: it.lookId ?? null,
        measurements: null,
        madeToOrder: false,
        makingDays: null,
        dailyCapacity: null,
        problem: "unavailable",
      });
      continue;
    }
    const visible = p.status === "published" && !v.archived;
    const img =
      p.images.find((im: any) => (im.variantIds ?? []).some((id: any) => String(id) === String(v._id))) ?? p.images[0];
    const madeToOrder = isMadeToOrder(p);
    const left = madeToOrder ? (slotsLeft.get(String(p._id)) ?? null) : null;
    // What this line could be raised to: stock, or today's making slots (20 = the per-line limit).
    const available = madeToOrder ? (left ?? 20) : v.available;
    const wanted = madeToOrder ? (qtyByProduct.get(String(p._id)) ?? it.qty) : (qtyByVariant.get(it.variantId) ?? it.qty);
    const needsMeasurements = wantsMeasurements(p, v);
    const measurements = it.measurements == null ? null : cleanMeasurements(it.measurements);
    let problem: QuoteProblem = null;
    if (!visible) problem = "unavailable";
    else if (madeToOrder && left !== null && left < wanted) problem = "slots_full";
    else if (!madeToOrder && v.available <= 0) problem = "sold_out";
    else if (!madeToOrder && v.available < wanted) problem = "not_enough";
    else if (needsMeasurements && !measurements) problem = "measurements_missing";
    else if (!needsMeasurements && it.measurements != null) problem = "measurements_unwanted";
    lines.push({
      key,
      productId: String(p._id),
      variantId: String(v._id),
      sku: v.sku,
      title: p.title,
      variantLabel: v.label ?? "",
      slug: p.slug,
      image: img?.url ?? "",
      unitPrice: v.price,
      unitCost: v.unitCost ?? 0,
      qty: it.qty,
      lineTotal: problem === "unavailable" ? 0 : v.price * it.qty,
      available: visible ? available : 0,
      lookId: it.lookId ?? null,
      measurements: needsMeasurements ? measurements : null,
      madeToOrder,
      makingDays: madeToOrder ? (p.makingDays ?? null) : null,
      dailyCapacity: madeToOrder ? (p.dailyCapacity ?? null) : null,
      problem,
    });
  }

  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  let discount = 0;
  let couponFree = false;
  let coupon: Quote["coupon"] = null;
  let couponError: string | null = null;
  if (input.couponCode) {
    try {
      const c = await checkCoupon(input.couponCode, subtotal, input.phone ?? null, input.session);
      discount = c.discount;
      couponFree = c.freeDelivery;
      coupon = {
        code: c.coupon.code,
        couponId: String(c.coupon._id),
        freeDelivery: c.freeDelivery,
        message: c.freeDelivery ? "Free delivery applied" : `You save Rs ${discount.toLocaleString("en-US")}`,
      };
    } catch (e: any) {
      couponError = e.message ?? "That code isn't valid.";
    }
  }

  let city: Quote["city"] = null;
  let cityFee = settings.delivery.defaultFee as number;
  if (input.cityId) {
    const c = await City.findOne({ _id: input.cityId, active: true }).session(session).lean();
    if (c) {
      city = {
        id: String(c._id),
        name: c.name,
        etaMinDays: c.etaMinDays,
        etaMaxDays: c.etaMaxDays,
        codAvailable: c.codAvailable,
      };
      cityFee = c.deliveryFee;
    }
  }

  const afterDiscount = subtotal - discount;
  const threshold = settings.delivery.freeDeliveryThreshold as number;
  const freeByThreshold = threshold > 0 && afterDiscount >= threshold;
  const freeDelivery = couponFree || freeByThreshold;
  const deliveryFee = subtotal === 0 || freeDelivery ? 0 : cityFee;

  const advancePercent = settings.payments.advanceDiscountPercent as number;
  const isAdvance = input.paymentMethod != null && input.paymentMethod !== "cod";
  const advanceDiscount = isAdvance ? Math.floor((afterDiscount * advancePercent) / 100) : 0;

  const total = Math.max(0, afterDiscount - advanceDiscount + deliveryFee);

  return {
    lines,
    subtotal,
    discount,
    advanceDiscount,
    deliveryFee,
    freeDelivery,
    freeDeliveryThreshold: threshold,
    amountToFreeDelivery: freeDelivery || threshold <= 0 ? 0 : Math.max(0, threshold - afterDiscount),
    total,
    coupon,
    couponError,
    city,
    advanceDiscountPercent: advancePercent,
    hasProblems: lines.some((l) => l.problem !== null),
  };
}
