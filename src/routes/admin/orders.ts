import { Router } from "express";
import { z } from "zod";
import { actorOf, h, requireAdmin } from "../../middleware/auth.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { formatPkMobile, normalizePkMobile, waDigits } from "../../lib/phone.js";
import { formatPkDateTime } from "../../lib/time.js";
import { Customer, Message, Order, OrderEvent } from "../../models/index.js";
import { ORDER_STATUSES, PAYMENT_STATUSES } from "../../models/order.js";
import { getStorage } from "../../integrations/storage/index.js";
import { getCourier } from "../../integrations/courier/index.js";
import {
  ORDER_FLOW,
  STATUS_LABELS,
  addOrderNote,
  editOrderAddress,
  editOrderItems,
  inspectReturnedItem,
  placeOrder,
  recordCallOutcome,
  setItemPacked,
  transitionOrder,
} from "../../services/orders.js";
import { randomToken } from "../../lib/crypto.js";
import { enqueue } from "../../services/queue.js";

export const adminOrdersRouter = Router();
adminOrdersRouter.use(requireAdmin());

const objectId = z.string().regex(/^[a-f0-9]{24}$/);

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The filters of the orders screen. The list and the CSV export share them, so the file always matches the screen. */
const orderFilterSchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.string().max(200).optional(),
  payment: z.string().max(200).optional(),
  method: z.enum(["cod", "bank", "easypaisa", "jazzcash"]).optional(),
  callList: z.enum(["1"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

function orderFilter(q: z.infer<typeof orderFilterSchema>) {
  const filter: any = {};
  if (q.q) {
    const phone = normalizePkMobile(q.q);
    const num = q.q.toUpperCase().replace(/\s/g, "");
    if (phone) filter["customer.phone"] = phone;
    else {
      // A six-letter name can look like an order number, so try both.
      const or: any[] = [{ "customer.name": { $regex: escapeRe(q.q), $options: "i" } }];
      if (/^(DS-?)?[A-Z0-9]{1,6}$/.test(num)) or.push({ number: { $regex: `^DS-${escapeRe(num.replace(/^DS-?/, ""))}` } });
      filter.$or = or;
    }
  }
  if (q.status) {
    const st = q.status.split(",").filter((s) => (ORDER_STATUSES as readonly string[]).includes(s));
    if (st.length) filter.orderStatus = { $in: st };
  }
  if (q.payment) {
    const ps = q.payment.split(",").filter((s) => (PAYMENT_STATUSES as readonly string[]).includes(s));
    if (ps.length) filter.paymentStatus = { $in: ps };
  }
  if (q.method) filter.paymentMethod = q.method;
  if (q.callList) {
    filter["callList.added"] = true;
    filter.orderStatus = "pending_confirmation";
  }
  if (q.from || q.to) {
    filter.createdAt = {};
    if (q.from) filter.createdAt.$gte = new Date(q.from);
    if (q.to) filter.createdAt.$lte = new Date(q.to);
  }
  return filter;
}

/** Search by order number, phone or name; filter by status, payment, date, call list. */
adminOrdersRouter.get(
  "/",
  h(async (req, res) => {
    const q = orderFilterSchema
      .extend({ page: z.coerce.number().int().min(1).default(1), perPage: z.coerce.number().int().min(1).max(100).default(30) })
      .parse(req.query);
    const filter = orderFilter(q);
    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.perPage).limit(q.perPage).lean(),
      Order.countDocuments(filter),
    ]);
    res.json({
      orders: orders.map((o) => ({
        id: String(o._id),
        number: o.number,
        createdAt: o.createdAt,
        customer: { name: o.customer.name, phone: o.customer.phone, city: o.customer.city },
        itemsCount: o.items.reduce((s: any, i: any) => s + i.qty, 0),
        firstImage: o.items[0]?.image ?? "",
        total: o.total,
        orderStatus: o.orderStatus,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod,
        callList: o.callList,
        source: o.source,
        isDemo: o.isDemo,
      })),
      total,
      page: q.page,
      pages: Math.max(1, Math.ceil(total / q.perPage)),
    });
  }),
);

/** "Call these": no reply after the second reminder. Tap-to-call / tap-to-WhatsApp. */
adminOrdersRouter.get(
  "/call-list",
  h(async (_req, res) => {
    const orders = await Order.find({ orderStatus: "pending_confirmation", "callList.added": true }).sort({ "callList.addedAt": 1 }).lean();
    res.json({
      orders: orders.map((o) => ({
        id: String(o._id),
        number: o.number,
        name: o.customer.name,
        phone: o.customer.phone,
        phoneDisplay: formatPkMobile(o.customer.phone),
        city: o.customer.city,
        total: o.total,
        createdAt: o.createdAt,
        outcome: o.callList?.outcome ?? "",
        attempts: o.callList?.attempts ?? 0,
        telUrl: `tel:${o.customer.phone}`,
        waUrl: `https://wa.me/${waDigits(o.customer.phone)}?text=${encodeURIComponent(`Assalam o alaikum ${o.customer.name.split(" ")[0]}! This is Das Sitare about your order ${o.number} (Rs ${o.total.toLocaleString("en-US")}). Shall we send it?`)}`,
      })),
    });
  }),
);

adminOrdersRouter.get(
  "/export.csv",
  h(async (req, res) => {
    // Exactly the filters on screen (search, status, payment, dates), not the page.
    const filter = orderFilter(orderFilterSchema.parse(req.query));
    const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(20000).lean();
    const cell = (v: unknown) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
      return `"${s.replace(/"/g, '""')}"`;
    };
    const head = ["Order", "Date", "Status", "Payment", "Method", "Name", "Phone", "City", "Address", "Items", "Subtotal", "Discount", "Delivery", "Total", "COD", "Courier", "Tracking", "UTM source", "UTM campaign"];
    const rows = orders.map((o) =>
      [
        o.number,
        formatPkDateTime(new Date(o.createdAt)),
        o.orderStatus,
        o.paymentStatus,
        o.paymentMethod,
        o.customer.name,
        o.customer.phone,
        o.customer.city,
        `${o.customer.address}${o.customer.landmark ? `, near ${o.customer.landmark}` : ""}`,
        o.items.map((i: any) => `${i.sku} x${i.qty}`).join("; "),
        o.subtotal,
        o.discount + o.advanceDiscount,
        o.deliveryFee,
        o.total,
        o.codAmount,
        o.courier?.name,
        o.courier?.trackingNumber,
        o.tracking?.utmSource,
        o.tracking?.utmCampaign,
      ]
        .map(cell)
        .join(","),
    );
    res.set("content-type", "text/csv; charset=utf-8");
    res.set("content-disposition", `attachment; filename="dassitare-orders-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`\uFEFF${head.map(cell).join(",")}\n${rows.join("\n")}`);
  }),
);

adminOrdersRouter.get(
  "/:id",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const order = await Order.findById(id).lean();
    if (!order) throw notFound("That order doesn't exist.");
    const [events, messages, customer] = await Promise.all([
      OrderEvent.find({ orderId: id }).sort({ createdAt: 1 }).lean(),
      Message.find({ orderId: id }).sort({ createdAt: 1 }).select("-html").lean(),
      Customer.findById(order.customerId).lean(),
    ]);
    res.json({
      order: { ...order, id: String(order._id) },
      statusLabel: STATUS_LABELS[order.orderStatus as keyof typeof STATUS_LABELS],
      nextStatuses: ORDER_FLOW[order.orderStatus as keyof typeof ORDER_FLOW],
      courierIsManual: !getCourier().automaticTracking,
      events,
      messages: messages.map((m) => ({
        id: String(m._id),
        audience: m.audience,
        channel: m.channel,
        template: m.template,
        to: m.to,
        subject: m.subject,
        text: m.channel === "email" ? "" : m.text,
        status: m.status,
        error: m.error,
        waFallbackUrl: m.waFallbackUrl,
        createdAt: m.createdAt,
        sentAt: m.sentAt,
        isMock: m.isMock,
      })),
      customer: customer
        ? {
            id: String(customer._id),
            ordersCount: customer.ordersCount,
            deliveredCount: customer.deliveredCount,
            returnedCount: customer.returnedCount,
            cancelledCount: customer.cancelledCount,
            blocked: customer.blocked,
            notes: customer.notes,
            measurements: customer.measurements ?? [],
            measurementsAt: customer.measurementsAt ?? null,
          }
        : null,
      links: {
        tel: `tel:${order.customer.phone}`,
        whatsapp: `https://wa.me/${waDigits(order.customer.phone)}`,
      },
    });
  }),
);

const transitionSchema = z.object({
  to: z.enum(ORDER_STATUSES).optional(),
  payment: z.enum(PAYMENT_STATUSES).optional(),
  expectFrom: z.enum(ORDER_STATUSES).optional(),
  note: z.string().max(500).optional(),
  courier: z.object({ name: z.string().trim().min(1, "Enter the courier.").max(60), trackingNumber: z.string().trim().min(3, "Enter the tracking number.").max(60) }).optional(),
  cancelReason: z.string().max(300).optional(),
  refundAmount: z.number().int().min(0).optional(),
  silent: z.boolean().optional(),
});

/** Every status change goes through transitionOrder. */
adminOrdersRouter.post(
  "/:id/transition",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const b = transitionSchema.parse(req.body);
    const order = await transitionOrder({ orderId: id, actor: actorOf(req), ...b });
    res.json({ order });
  }),
);

/** Pack flow: Dispatched = courier + tracking number. Can't be repeated by accident. */
adminOrdersRouter.post(
  "/:id/dispatch",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const b = z
      .object({ courier: z.string().trim().min(1, "Enter the courier.").max(60), trackingNumber: z.string().trim().min(3, "Enter the tracking number.").max(60), expectFrom: z.enum(["confirmed", "packed"]).optional() })
      .parse(req.body);
    const cur = await Order.findById(id).select("orderStatus").lean();
    if (!cur) throw notFound();
    const order = await transitionOrder({
      orderId: id,
      to: "dispatched",
      actor: actorOf(req),
      expectFrom: b.expectFrom ?? (cur.orderStatus as any),
      courier: { name: b.courier, trackingNumber: b.trackingNumber },
    });
    res.json({ order });
  }),
);

adminOrdersRouter.post(
  "/:id/payment/approve",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const order = await transitionOrder({ orderId: id, to: "confirmed", payment: "paid", actor: actorOf(req), expectFrom: "pending_confirmation" });
    res.json({ order });
  }),
);

adminOrdersRouter.post(
  "/:id/payment/reject",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const { reason } = z.object({ reason: z.string().trim().min(3, "Say what the customer should fix.").max(300) }).parse(req.body);
    const order = await transitionOrder({ orderId: id, actor: actorOf(req), rejectReason: reason });
    res.json({ order });
  }),
);

/** Private payment screenshot, admin only. */
adminOrdersRouter.get(
  "/:id/payment/screenshot",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const order = await Order.findById(id).select("payment").lean();
    if (!order?.payment?.screenshotKey) throw notFound("No screenshot for this order.");
    const f = await getStorage().getPrivate(order.payment.screenshotKey);
    if (!f) throw notFound("Screenshot not found.");
    res.set("content-type", f.contentType);
    res.set("cache-control", "private, no-store");
    res.set("x-content-type-options", "nosniff");
    res.send(f.buf);
  }),
);

adminOrdersRouter.put(
  "/:id/items",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const b = z.object({ items: z.array(z.object({ variantId: objectId, qty: z.number().int().min(1).max(50), itemId: objectId.optional() })).min(1).max(30), version: z.number().int().optional() }).parse(req.body);
    res.json({ order: await editOrderItems(id, b.items, actorOf(req), b.version) });
  }),
);

adminOrdersRouter.put(
  "/:id/customer",
  h(async (req, res) => {
    const id = objectId.parse(req.params.id);
    const b = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        phone: z.string().trim().max(20).optional(),
        email: z.union([z.literal(""), z.string().trim().email()]).optional(),
        address: z.string().trim().min(5).max(300).optional(),
        landmark: z.string().trim().max(120).optional(),
        cityId: objectId.optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    res.json({ order: await editOrderAddress(id, b, actorOf(req)) });
  }),
);

adminOrdersRouter.post(
  "/:id/items/:itemId/packed",
  h(async (req, res) => {
    const { packed } = z.object({ packed: z.boolean() }).parse(req.body);
    res.json({ order: await setItemPacked(objectId.parse(req.params.id), objectId.parse(req.params.itemId), packed) });
  }),
);

adminOrdersRouter.post(
  "/:id/items/:itemId/inspect",
  h(async (req, res) => {
    const { outcome } = z.object({ outcome: z.enum(["restocked", "written_off"]) }).parse(req.body);
    res.json({ order: await inspectReturnedItem(objectId.parse(req.params.id), objectId.parse(req.params.itemId), outcome, actorOf(req)) });
  }),
);

adminOrdersRouter.post(
  "/:id/notes",
  h(async (req, res) => {
    const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(req.body);
    res.json({ order: await addOrderNote(objectId.parse(req.params.id), text, actorOf(req)) });
  }),
);

adminOrdersRouter.post(
  "/:id/call-outcome",
  h(async (req, res) => {
    const { outcome } = z.object({ outcome: z.enum(["Confirmed on call", "No answer", "Call back later", "Wrong number", "Wants to cancel"]) }).parse(req.body);
    const id = objectId.parse(req.params.id);
    const actor = actorOf(req);
    await recordCallOutcome(id, outcome, actor);
    // One-tap outcomes that change the order go through transitionOrder.
    if (outcome === "Confirmed on call") await transitionOrder({ orderId: id, to: "confirmed", actor, expectFrom: "pending_confirmation", note: "Confirmed on call" });
    if (outcome === "Wants to cancel") await transitionOrder({ orderId: id, to: "cancelled", actor, expectFrom: "pending_confirmation", cancelReason: "Customer cancelled on call" });
    if (outcome === "Wrong number") await transitionOrder({ orderId: id, to: "cancelled", actor, expectFrom: "pending_confirmation", cancelReason: "Wrong number", silent: true });
    res.json({ order: await Order.findById(id).lean() });
  }),
);

adminOrdersRouter.post(
  "/:id/exchange/:reqId",
  h(async (req, res) => {
    const { status } = z.object({ status: z.enum(["approved", "declined", "completed"]) }).parse(req.body);
    const id = objectId.parse(req.params.id);
    const r = await Order.updateOne({ _id: id, "exchangeRequests._id": req.params.reqId }, { $set: { "exchangeRequests.$.status": status }, $inc: { version: 1 } });
    if (!r.matchedCount) throw notFound();
    await OrderEvent.create({ orderId: id, type: "exchange_update", actor: actorOf(req).name, note: `Exchange ${status}` });
    res.json({ order: await Order.findById(id).lean() });
  }),
);

/** WhatsApp fallback: owner tapped the one-tap button and sent it by hand. */
adminOrdersRouter.post(
  "/messages/:messageId/manual-sent",
  h(async (req, res) => {
    const r = await Message.updateOne({ _id: objectId.parse(req.params.messageId), status: { $in: ["manual_pending", "failed"] } }, { $set: { status: "manual_done", sentAt: new Date() } });
    res.json({ ok: r.modifiedCount === 1 });
  }),
);

adminOrdersRouter.post(
  "/messages/:messageId/resend",
  h(async (req, res) => {
    const id = objectId.parse(req.params.messageId);
    const m = await Message.findOneAndUpdate({ _id: id, status: { $in: ["failed", "bounced", "manual_pending"] } }, { $set: { status: "queued", error: "" } }, { returnDocument: "after" });
    if (!m) throw badRequest("not_resendable", "Only failed messages can be resent.");
    await enqueue("send_message", { messageId: id }, { uniqueKey: `send:${m.dedupeKey}:retry:${Date.now()}` });
    res.json({ ok: true });
  }),
);

/** Create an order by hand (Instagram / WhatsApp sales). */
adminOrdersRouter.post(
  "/",
  h(async (req, res) => {
    const b = z
      .object({
        items: z.array(z.object({ variantId: objectId, qty: z.number().int().min(1).max(50), measurements: z.array(z.number()).length(10).nullish() })).min(1).max(30),
        paymentMethod: z.enum(["cod", "bank", "easypaisa", "jazzcash"]),
        couponCode: z.string().trim().max(40).nullish(),
        source: z.enum(["admin", "instagram", "whatsapp", "other"]).default("admin"),
        preConfirmed: z.boolean().default(true),
        deliveryFeeOverride: z.number().int().min(0).max(5000).nullish(),
        customer: z.object({
          name: z.string().trim().min(2).max(80),
          phone: z.string().trim().max(20),
          email: z.union([z.literal(""), z.string().trim().email()]).optional(),
          cityId: objectId,
          address: z.string().trim().min(5).max(300),
          landmark: z.string().trim().max(120).optional(),
          note: z.string().trim().max(300).optional(),
        }),
      })
      .parse(req.body);
    const { order } = await placeOrder({ ...b, idempotencyKey: `admin_${randomToken(16)}` }, actorOf(req));
    res.status(201).json({ order });
  }),
);

/** Bulk: mark many orders at once (e.g. "Out for delivery" for today's batch). */
adminOrdersRouter.post(
  "/bulk",
  h(async (req, res) => {
    const b = z.object({ ids: z.array(objectId).min(1).max(100), to: z.enum(["packed", "out_for_delivery", "delivered", "returning", "returned", "cancelled"]) }).parse(req.body);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of b.ids) {
      try {
        await transitionOrder({ orderId: id, to: b.to, actor: actorOf(req) });
        results.push({ id, ok: true });
      } catch (e: any) {
        results.push({ id, ok: false, error: e?.message ?? "Failed" });
      }
    }
    res.json({ results });
  }),
);
