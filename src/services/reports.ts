import { AdSpend, CustomRequest, Job, Message, Order, Product, StockMovement, Variant } from "../models/index.js";
import { pkDateKey } from "../lib/time.js";
import { getSettings } from "./settings.js";

/** "What needs you now" + headline numbers for the admin home. */
export async function dashboard(from: Date, to: Date) {
  // Made-to-order pieces have no stock, so they are never "low".
  const madeToOrder = (await Product.find({ fulfilment: "made_to_order" }).select("_id").lean()).map((p) => p._id);
  const [toPack, paymentsToCheck, toCall, returnsToInspect, lowStock, failedJobs, manualMessages, refundsDue, exchangeRequests, customToQuote, customToMakeList] = await Promise.all([
    // A custom set that is still being made is on the making board, not in "to pack".
    Order.countDocuments({ orderStatus: { $in: ["confirmed", "packed"] }, $or: [{ customRequestId: null }, { customReady: true }] }),
    Order.countDocuments({ paymentStatus: "awaiting_verification", orderStatus: "pending_confirmation", "payment.submittedAt": { $ne: null } }),
    Order.countDocuments({ orderStatus: "pending_confirmation", "callList.added": true }),
    Order.countDocuments({ orderStatus: "returned", "items.inspection": "pending" }),
    Variant.countDocuments({ archived: false, productId: { $nin: madeToOrder }, $expr: { $lte: ["$available", "$lowStockLevel"] } }),
    Job.countDocuments({ status: "failed" }),
    Message.countDocuments({ status: "manual_pending" }),
    Order.countDocuments({ paymentStatus: "refund_due" }),
    Order.countDocuments({ "exchangeRequests.status": "requested" }),
    CustomRequest.countDocuments({ status: "new" }),
    CustomRequest.find({ status: { $in: ["paid", "making"] } }).sort({ dueAt: 1 }).select("dueAt").lean(),
  ]);
  const customToMake = customToMakeList.length;
  const customNextDue = customToMakeList[0]?.dueAt ?? null;

  const range = { $gte: from, $lte: to };
  const placed = await Order.find({ createdAt: range, isDemo: { $ne: true } }).select("total orderStatus paymentMethod statusTimes createdAt").lean();
  const delivered = await Order.find({ "statusTimes.deliveredAt": range, isDemo: { $ne: true } }).select("total").lean();
  const sales = delivered.reduce((s, o) => s + o.total, 0);
  const decided = placed.filter((o) => o.orderStatus !== "pending_confirmation");
  const confirmed = decided.filter((o) => o.statusTimes?.confirmedAt).length;
  const shipped = placed.filter((o) => o.statusTimes?.dispatchedAt);
  const finished = shipped.filter((o) => ["delivered", "returned", "returning"].includes(o.orderStatus));
  const deliveredOfShipped = finished.filter((o) => o.orderStatus === "delivered").length;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

  // Orders per day for the chart.
  const byDay = new Map<string, { orders: number; sales: number }>();
  for (const o of placed) {
    const k = pkDateKey(new Date(o.createdAt));
    const d = byDay.get(k) ?? { orders: 0, sales: 0 };
    d.orders++;
    byDay.set(k, d);
  }

  return {
    needsYou: { toPack, paymentsToCheck, toCall, returnsToInspect, lowStock, failedJobs, manualMessages, refundsDue, exchangeRequests, customToQuote, customToMake, customNextDue },
    stats: {
      sales, // counted when delivered
      orders: placed.length,
      deliveredOrders: delivered.length,
      averageOrder: placed.length ? Math.round(placed.reduce((s, o) => s + o.total, 0) / placed.length) : 0,
      confirmationRate: pct(confirmed, decided.length),
      deliveryRate: pct(deliveredOfShipped, finished.length),
      returnRate: pct(finished.length - deliveredOfShipped, finished.length),
    },
    byDay: [...byDay.entries()].sort().map(([date, v]) => ({ date, ...v })),
  };
}

/** Sales, best sellers, returns, cities, coupons, campaigns and profit. Revenue is counted when delivered. */
export async function reports(from: Date, to: Date) {
  const s = await getSettings();
  const range = { $gte: from, $lte: to };
  const delivered = await Order.find({ "statusTimes.deliveredAt": range, orderStatus: "delivered", isDemo: { $ne: true } }).lean();
  const returned = await Order.find({ "statusTimes.returnedAt": range, isDemo: { $ne: true } }).lean();
  const placed = await Order.find({ createdAt: range, isDemo: { $ne: true } }).select("customer.city orderStatus total coupon tracking").lean();

  const revenue = delivered.reduce((a, o) => a + o.total, 0);
  const productCost = delivered.reduce((a, o) => a + o.items.reduce((b: any, i: any) => b + (i.unitCost ?? 0) * i.qty, 0), 0);
  const deliveryCost = delivered.length * (s.delivery.courierCostPerParcel ?? 0);
  const writeOffs = await StockMovement.find({ reason: "return_written_off", createdAt: range }).lean();
  const variants = await Variant.find({ _id: { $in: writeOffs.map((w) => w.variantId) } }).select("unitCost").lean();
  const writeOffCost = writeOffs.reduce((a, w) => a + Math.abs(w.inspectionDelta) * (variants.find((v) => String(v._id) === String(w.variantId))?.unitCost ?? 0), 0);
  const returnCost = returned.length * ((s.delivery.courierCostPerParcel ?? 0) + (s.delivery.returnCostPerParcel ?? 0)) + writeOffCost;
  const fromKey = pkDateKey(from);
  const toKey = pkDateKey(to);
  const spend = await AdSpend.find({ date: { $gte: fromKey, $lte: toKey } }).lean();
  const adSpend = spend.reduce((a, x) => a + x.amount, 0);

  const best = new Map<string, { title: string; sku: string; qty: number; revenue: number }>();
  for (const o of delivered)
    for (const i of o.items) {
      const k = i.sku;
      const b = best.get(k) ?? { title: i.title + (i.variantLabel ? ` (${i.variantLabel})` : ""), sku: i.sku, qty: 0, revenue: 0 };
      b.qty += i.qty;
      b.revenue += i.lineTotal;
      best.set(k, b);
    }

  const cities = new Map<string, { city: string; orders: number; delivered: number; returned: number }>();
  for (const o of placed) {
    const c = cities.get(o.customer.city) ?? { city: o.customer.city, orders: 0, delivered: 0, returned: 0 };
    c.orders++;
    if (o.orderStatus === "delivered") c.delivered++;
    if (o.orderStatus === "returned" || o.orderStatus === "returning") c.returned++;
    cities.set(o.customer.city, c);
  }

  const coupons = new Map<string, { code: string; orders: number; delivered: number; revenue: number }>();
  for (const o of placed) {
    if (!o.coupon?.code) continue;
    const c = coupons.get(o.coupon.code) ?? { code: o.coupon.code, orders: 0, delivered: 0, revenue: 0 };
    c.orders++;
    if (o.orderStatus === "delivered") {
      c.delivered++;
      c.revenue += o.total;
    }
    coupons.set(o.coupon.code, c);
  }

  // Delivered orders by campaign (UTM), with ad spend and what's left.
  const campaigns = new Map<string, { campaign: string; source: string; orders: number; delivered: number; revenue: number; spend: number }>();
  for (const o of placed) {
    const name = o.tracking?.utmCampaign || (o.tracking?.fbclid ? "(Meta, no campaign tag)" : "(direct / untagged)");
    const c = campaigns.get(name) ?? { campaign: name, source: o.tracking?.utmSource ?? "", orders: 0, delivered: 0, revenue: 0, spend: 0 };
    c.orders++;
    if (o.orderStatus === "delivered") {
      c.delivered++;
      c.revenue += o.total;
    }
    campaigns.set(name, c);
  }
  for (const sp of spend) {
    const c = campaigns.get(sp.campaign) ?? { campaign: sp.campaign, source: "", orders: 0, delivered: 0, revenue: 0, spend: 0 };
    c.spend += sp.amount;
    campaigns.set(sp.campaign, c);
  }

  return {
    profit: {
      revenue,
      productCost,
      deliveryCost,
      returnCost,
      adSpend,
      profit: revenue - productCost - deliveryCost - returnCost - adSpend,
      deliveredOrders: delivered.length,
      returnedOrders: returned.length,
    },
    bestSellers: [...best.values()].sort((a, b) => b.qty - a.qty).slice(0, 20),
    cities: [...cities.values()].sort((a, b) => b.orders - a.orders).slice(0, 30),
    coupons: [...coupons.values()].sort((a, b) => b.orders - a.orders),
    campaigns: [...campaigns.values()].sort((a, b) => b.revenue - a.revenue),
    returns: returned.map((o) => ({ id: String(o._id), number: o.number, city: o.customer.city, total: o.total, returnedAt: o.statusTimes?.returnedAt })),
  };
}
