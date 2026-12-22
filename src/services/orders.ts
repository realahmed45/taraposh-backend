import { formatRs } from "../lib/money.js";
import { AdminNotice } from "../models/system.js";
import mongoose, { type ClientSession } from "mongoose";
import { withTransaction } from "../db/connect.js";
import { Customer, Order, OrderEvent, Variant } from "../models/index.js";
import type { OrderStatus, PaymentMethod, PaymentStatus } from "../models/order.js";
import { AppError, badRequest, conflict, notFound } from "../lib/errors.js";
import { newOrderNumber, randomToken } from "../lib/crypto.js";
import { normalizePkMobile } from "../lib/phone.js";
import { DAY, HOUR, intoQuietWindow } from "../lib/time.js";
import { buildQuote, consumeCoupon, releaseCoupon, type QuoteInputItem, type QuoteLine } from "./pricing.js";
import { hasMeasurements, wantsMeasurements } from "../lib/measurements.js";
import { isMadeToOrder, makingDayKey, releaseSlots, takeSlots } from "./making.js";
import { enqueue } from "./queue.js";
import { getSettings } from "./settings.js";
import { CUSTOMER, SYSTEM, deductOnDispatch, receiveReturn, release, reserve, type Actor } from "./stock.js";
import { getCourier } from "../integrations/courier/index.js";
import { customOrderCancelled, customOrderDispatched, customOrderPaid } from "./custom-sync.js";

export { SYSTEM, CUSTOMER };
export type { Actor };

/* ------------------------------------------------------------------ */
/* Allowed moves                                                       */
/* ------------------------------------------------------------------ */

export const ORDER_FLOW: Record<OrderStatus, OrderStatus[]> = {
  pending_confirmation: ["confirmed", "cancelled"],
  // "packed" is optional: the pack flow can go straight from confirmed to dispatched.
  confirmed: ["packed", "dispatched", "cancelled"],
  packed: ["dispatched", "cancelled"],
  dispatched: ["out_for_delivery", "delivered", "returning"],
  out_for_delivery: ["delivered", "returning"],
  delivered: ["returning"],
  returning: ["returned", "delivered"],
  cancelled: [],
  returned: [],
};

export const PAYMENT_FLOW: Record<PaymentStatus, PaymentStatus[]> = {
  cod_due: ["cod_collected"],
  awaiting_verification: ["paid", "cod_due"],
  paid: ["refund_due"],
  cod_collected: ["refund_due"],
  refund_due: ["refunded"],
  refunded: [],
};

const BEFORE_DISPATCH: OrderStatus[] = ["pending_confirmation", "confirmed", "packed"];
const NOT_READY = "This custom set isn't marked ready yet. Open Custom requests and tap Ready to pack first.";

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending_confirmation: "Waiting for confirmation",
  confirmed: "Confirmed",
  packed: "Packed",
  dispatched: "Dispatched",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returning: "Returning",
  returned: "Returned",
};

/* ------------------------------------------------------------------ */
/* Placing an order                                                    */
/* ------------------------------------------------------------------ */

export interface PlaceOrderInput {
  idempotencyKey: string;
  items: QuoteInputItem[];
  couponCode?: string | null;
  paymentMethod: PaymentMethod;
  customer: {
    name: string;
    phone: string;
    email?: string;
    cityId: string;
    address: string;
    landmark?: string;
    note?: string;
  };
  tracking?: Record<string, string | undefined>;
  source?: "web" | "admin" | "instagram" | "whatsapp" | "other";
  /** Admin-created orders can skip the customer confirmation step. */
  preConfirmed?: boolean;
  /** For admin-created orders: delivery fee override. */
  deliveryFeeOverride?: number | null;
}

function isDupKey(err: any, field?: string) {
  if (err?.code !== 11000) return false;
  if (!field) return true;
  return JSON.stringify(err.keyPattern ?? err.keyValue ?? {}).includes(field) || String(err.message).includes(field);
}

function slotsFullText(title: string, left: number) {
  return left > 0
    ? `${title} has only ${left} making slot${left === 1 ? "" : "s"} left today. Lower the quantity or order the rest tomorrow.`
    : `Today's making slots for ${title} are taken. Order tomorrow.`;
}

/** Why a bag line stops the order, in words the customer can act on. */
function refuseLines(problems: QuoteLine[]): never {
  const details = { lines: problems.map((l) => ({ key: l.key, variantId: l.variantId, available: l.available, problem: l.problem })) };
  const first = problems[0]!;
  const missing = problems.find((l) => l.problem === "measurements_missing");
  if (missing) throw badRequest("measurements_required", `${missing.title} needs your measurements: ten widths between 5 and 25 mm. Add them on the product page.`, details);
  const unwanted = problems.find((l) => l.problem === "measurements_unwanted");
  if (unwanted) throw badRequest("measurements_not_accepted", `${unwanted.title} doesn't take measurements in this size. Remove it from your bag and add it again.`, details);
  if (problems.every((l) => l.problem === "slots_full")) throw conflict("slots_full", slotsFullText(first.title, first.available), details);
  throw conflict(
    "stock_changed",
    problems.length === 1
      ? `${first.title} ${first.problem === "not_enough" ? `has only ${first.available} left` : "is sold out"}. Update your bag to continue.`
      : "Some pieces in your bag have sold out. Update your bag to continue.",
    details,
  );
}

export async function placeOrder(input: PlaceOrderInput, actor: Actor = CUSTOMER) {
  const phone = normalizePkMobile(input.customer.phone);
  if (!phone) throw badRequest("invalid_phone", "Enter a Pakistani mobile number like 0300 1234567.");
  if (!input.items.length) throw badRequest("empty_bag", "Your bag is empty.");
  for (const it of input.items) {
    if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 20)
      throw badRequest("invalid_qty", "Quantities must be between 1 and 20.");
  }

  const existing = await Order.findOne({ idempotencyKey: input.idempotencyKey }).lean();
  if (existing) return { order: existing, duplicate: true };

  const settings = await getSettings();
  const cust = await Customer.findOne({ phone }).lean();
  if (cust?.blocked && actor.kind === "customer") {
    throw new AppError(
      403,
      "cannot_order",
      "We can't take this order online. Please message us on WhatsApp and we'll help you directly.",
    );
  }
  if (input.paymentMethod === "cod" && !settings.payments.codEnabled && actor.kind === "customer")
    throw badRequest("cod_off", "Cash on delivery is paused right now. Please choose advance payment.");
  if (input.paymentMethod !== "cod") {
    const acct = (settings.payments.accounts ?? []).find((a: any) => a.method === input.paymentMethod && a.enabled);
    if (!acct && actor.kind === "customer")
      throw badRequest("method_off", "That payment method isn't available. Please choose another.");
  }

  for (let attempt = 0; ; attempt++) {
    try {
      const order = await withTransaction((session) => placeOrderTx(input, phone, actor, session));
      return { order, duplicate: false };
    } catch (err: any) {
      if (isDupKey(err, "idempotencyKey")) {
        const o = await Order.findOne({ idempotencyKey: input.idempotencyKey }).lean();
        if (o) return { order: o, duplicate: true };
      }
      // A unique-index clash (coupon usage row, order number) inside the transaction: retry cleanly.
      if (isDupKey(err) && attempt < 3) continue;
      throw err;
    }
  }
}

async function placeOrderTx(input: PlaceOrderInput, phone: string, actor: Actor, session: ClientSession) {
  const already = await Order.findOne({ idempotencyKey: input.idempotencyKey }).session(session).lean();
  if (already) return already;

  const settings = await getSettings();
  const quote = await buildQuote({
    items: input.items,
    couponCode: input.couponCode,
    cityId: input.customer.cityId,
    paymentMethod: input.paymentMethod,
    phone,
    session,
  });
  if (!quote.city) throw badRequest("invalid_city", "Choose your city from the list.");
  if (input.couponCode && quote.couponError) throw badRequest("coupon_invalid", quote.couponError);
  if (input.paymentMethod === "cod" && !quote.city.codAvailable && actor.kind === "customer")
    throw badRequest("cod_unavailable", `Cash on delivery isn't available in ${quote.city.name}. Please choose advance payment.`);
  if (input.paymentMethod === "cod" && quote.total > settings.payments.codMaxOrder && actor.kind === "customer")
    throw badRequest(
      "cod_limit",
      `For orders over Rs ${settings.payments.codMaxOrder.toLocaleString("en-US")}, please choose advance payment.`,
    );

  // An order typed in by staff may come without measurements (taken over WhatsApp):
  // the customer's saved ones are used when there are any.
  const staff = actor.kind === "admin";
  const problems = quote.lines.filter((l) => l.problem && !(staff && l.problem === "measurements_missing"));
  if (problems.length) refuseLines(problems);

  const orderId = new mongoose.Types.ObjectId();
  const makingDay = makingDayKey();

  // Reserve stock with atomic conditional updates. If two people buy the last
  // piece at the same moment, the second update matches nothing (or conflicts and retries).
  // Made-to-order pieces take a making slot for today instead of stock, the same way.
  for (const line of quote.lines) {
    if (line.madeToOrder) {
      if (!(await takeSlots(line.productId, makingDay, line.qty, line.dailyCapacity, session))) {
        throw conflict("slots_full", slotsFullText(line.title, 0), {
          lines: [{ key: line.key, variantId: line.variantId, available: 0, problem: "slots_full" }],
        });
      }
      continue;
    }
    const v = await reserve(line.variantId, line.qty, session, actor, orderId);
    if (!v) {
      throw conflict("stock_changed", `${line.title} has just sold out. Update your bag to continue.`, {
        lines: [{ variantId: line.variantId, available: 0, problem: "sold_out" }],
      });
    }
  }

  if (quote.coupon) await consumeCoupon(quote.coupon.couponId, phone, session);

  let deliveryFee = quote.deliveryFee;
  let total = quote.total;
  if (actor.kind === "admin" && input.deliveryFeeOverride != null) {
    total = total - deliveryFee + input.deliveryFeeOverride;
    deliveryFee = input.deliveryFeeOverride;
  }

  const email = (input.customer.email ?? "").trim().toLowerCase();
  // The latest measurements are kept on the customer, so they show on later orders.
  const latest = [...quote.lines].reverse().find((l) => l.measurements)?.measurements ?? null;
  const saved = latest ? null : ((await Customer.findOne({ phone }).session(session).lean())?.measurements ?? null);
  const measurementsFor = (l: QuoteLine) => l.measurements ?? (l.problem === "measurements_missing" && hasMeasurements(saved) ? saved : []);
  const customer = await Customer.findOneAndUpdate(
    { phone },
    {
      $setOnInsert: { phone },
      $set: {
        name: input.customer.name.trim(),
        city: quote.city.name,
        lastOrderAt: new Date(),
        ...(email ? { email } : {}),
        ...(latest ? { measurements: latest, measurementsAt: new Date() } : {}),
      },
      $inc: { ordersCount: 1 },
    },
    { upsert: true, returnDocument: "after", session },
  );

  let number = newOrderNumber();
  for (let i = 0; i < 5 && (await Order.exists({ number }).session(session)); i++) number = newOrderNumber();

  const isCod = input.paymentMethod === "cod";
  const preConfirmed = !!input.preConfirmed && actor.kind === "admin";
  const orderStatus: OrderStatus = preConfirmed ? "confirmed" : "pending_confirmation";
  const paymentStatus: PaymentStatus = isCod ? "cod_due" : "awaiting_verification";

  const [order] = await Order.create(
    [
      {
        _id: orderId,
        number,
        idempotencyKey: input.idempotencyKey,
        source: input.source ?? "web",
        customerId: customer!._id,
        customer: {
          name: input.customer.name.trim(),
          phone,
          email,
          cityId: quote.city.id,
          city: quote.city.name,
          address: input.customer.address.trim(),
          landmark: (input.customer.landmark ?? "").trim(),
          note: (input.customer.note ?? "").trim(),
        },
        items: quote.lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          sku: l.sku,
          title: l.title,
          variantLabel: l.variantLabel,
          image: l.image,
          slug: l.slug,
          unitPrice: l.unitPrice,
          unitCost: l.unitCost,
          qty: l.qty,
          lineTotal: l.lineTotal,
          lookId: l.lookId,
          madeToOrder: l.madeToOrder,
          makingDays: l.makingDays,
          makingDay: l.madeToOrder ? makingDay : "",
          measurements: measurementsFor(l),
        })),
        subtotal: quote.subtotal,
        discount: quote.discount,
        advanceDiscount: quote.advanceDiscount,
        deliveryFee,
        total,
        codAmount: isCod ? total : 0,
        coupon: quote.coupon
          ? { code: quote.coupon.code, couponId: quote.coupon.couponId, freeDelivery: quote.coupon.freeDelivery }
          : { code: null, couponId: null, freeDelivery: false },
        paymentMethod: input.paymentMethod,
        orderStatus,
        paymentStatus,
        statusTimes: preConfirmed ? { confirmedAt: new Date() } : {},
        tracking: input.tracking ?? {},
        purchaseEventId: `purchase_${number}_${randomToken(6)}`,
      },
    ],
    { session },
  );

  await OrderEvent.create(
    [
      {
        orderId,
        type: "created",
        toStatus: orderStatus,
        toPayment: paymentStatus,
        actor: actor.name,
        actorId: actor.id ?? null,
        note: `Order placed (${input.source ?? "web"}, ${input.paymentMethod.toUpperCase()})`,
      },
    ],
    { session },
  );

  const oid = String(orderId);
  // Backup notification: saved with the order itself, so admin shows the new order
  // even if the worker and email are both down.
  await AdminNotice.create(
    [
      {
        key: `order_placed:${oid}`,
        kind: "new_order",
        title: `New order: ${order.number}`,
        body: `${order.customer.name} · ${order.customer.city} · ${formatRs(order.total)} · ${input.paymentMethod === "cod" ? "Cash on delivery" : "Advance payment"}`,
        orderId,
        link: `/admin/orders/${oid}`,
      },
    ],
    { session },
  );
  // Outbox: messages are queued in the same transaction as the order.
  await enqueue("notify", { event: "order_placed", orderId: oid }, { session, uniqueKey: `notify:order_placed:${oid}` });
  if (preConfirmed) {
    await enqueue("notify", { event: "order_confirmed", orderId: oid }, { session, uniqueKey: `notify:order_confirmed:${oid}` });
  } else if (isCod) {
    await scheduleConfirmationReminders(oid, new Date(), session);
  }
  await enqueue("capi", { event: "Purchase", orderId: oid }, { session, uniqueKey: `capi:Purchase:${oid}` });

  return order!.toObject();
}

/**
 * The order made when a customer accepts a custom quote: one line at the quoted price,
 * always advance payment (never COD), waiting for the payment like any advance order.
 * Runs inside the caller's transaction, which also marks the request accepted.
 * A deposit smaller than the total leaves the rest to be collected on delivery.
 */
export async function placeCustomOrderTx(req: any, paymentMethod: Exclude<PaymentMethod, "cod">, session: ClientSession) {
  const q = req.quote;
  const orderId = new mongoose.Types.ObjectId();
  const total = q.price + q.deliveryFee;
  const advance = Math.min(total, Math.max(1, q.deposit ?? total));
  const measurements = hasMeasurements(req.size?.measurements) ? req.size.measurements : [];
  const customer = await Customer.findOneAndUpdate(
    { phone: req.customer.phone },
    {
      $setOnInsert: { phone: req.customer.phone },
      $set: {
        name: req.customer.name,
        city: req.customer.city,
        lastOrderAt: new Date(),
        ...(req.customer.email ? { email: req.customer.email } : {}),
        ...(measurements.length ? { measurements, measurementsAt: new Date() } : {}),
      },
      $inc: { ordersCount: 1 },
    },
    { upsert: true, returnDocument: "after", session },
  );
  let number = newOrderNumber();
  for (let i = 0; i < 5 && (await Order.exists({ number }).session(session)); i++) number = newOrderNumber();
  const d = req.design;
  const label = [d.shape?.name, d.length?.name, d.finish?.name, req.size.kind === "standard" ? `Size ${req.size.standard}` : "Made to your measurements"].filter(Boolean).join(" · ");
  const [order] = await Order.create(
    [
      {
        _id: orderId,
        number,
        idempotencyKey: `custom_${req._id}_${q.round}`,
        source: "web",
        customerId: customer!._id,
        customer: { name: req.customer.name, phone: req.customer.phone, email: req.customer.email, cityId: req.customer.cityId, city: req.customer.city, address: req.customer.address },
        items: [
          {
            // A custom set is not a catalogue product: these ids only fill the required fields.
            productId: req._id,
            variantId: req._id,
            sku: `CUSTOM-${req.number}`,
            title: `Custom set ${req.number}`,
            variantLabel: label,
            unitPrice: q.price,
            qty: 1,
            lineTotal: q.price,
            madeToOrder: true,
            makingDays: q.makingDays,
            measurements,
          },
        ],
        subtotal: q.price,
        deliveryFee: q.deliveryFee,
        total,
        codAmount: total - advance,
        advanceAmount: advance,
        paymentMethod,
        orderStatus: "pending_confirmation",
        paymentStatus: "awaiting_verification",
        customRequestId: req._id,
        purchaseEventId: `purchase_${number}_${randomToken(6)}`,
      },
    ],
    { session },
  );
  await OrderEvent.create(
    [{ orderId, type: "created", toStatus: "pending_confirmation", toPayment: "awaiting_verification", actor: CUSTOMER.name, note: `Custom quote ${req.number} accepted (${paymentMethod.toUpperCase()})` }],
    { session },
  );
  const oid = String(orderId);
  await AdminNotice.create(
    [
      {
        key: `order_placed:${oid}`,
        kind: "quote_accepted",
        title: `Quote accepted: ${req.number}`,
        body: `${req.customer.name} · ${req.customer.city} · ${formatRs(total)} · order ${number}, waiting for payment`,
        orderId,
        link: `/admin/orders/${oid}`,
      },
    ],
    { session },
  );
  await enqueue("notify", { event: "order_placed", orderId: oid }, { session, uniqueKey: `notify:order_placed:${oid}` });
  await enqueue("capi", { event: "Purchase", orderId: oid }, { session, uniqueKey: `capi:Purchase:${oid}` });
  return order!.toObject();
}

export async function scheduleConfirmationReminders(orderId: string, from: Date, session?: ClientSession) {
  const s = await getSettings();
  const m = s.messaging;
  const r1 = intoQuietWindow(new Date(from.getTime() + m.reminder1Hours * HOUR), m.quietStartHour, m.quietEndHour);
  const r2 = intoQuietWindow(new Date(from.getTime() + m.reminder2Hours * HOUR), m.quietStartHour, m.quietEndHour);
  const cancelAt = new Date(from.getTime() + m.autoCancelHours * HOUR);
  await enqueue("confirmation_step", { orderId, step: "reminder1" }, { session, runAt: r1, uniqueKey: `confirm:reminder1:${orderId}` });
  await enqueue("confirmation_step", { orderId, step: "reminder2" }, { session, runAt: r2, uniqueKey: `confirm:reminder2:${orderId}` });
  await enqueue("confirmation_step", { orderId, step: "auto_cancel" }, { session, runAt: cancelAt, uniqueKey: `confirm:auto_cancel:${orderId}` });
}

/* ------------------------------------------------------------------ */
/* transitionOrder: the ONLY code that changes orderStatus/paymentStatus */
/* ------------------------------------------------------------------ */

export interface TransitionInput {
  orderId: string;
  to?: OrderStatus;
  payment?: PaymentStatus;
  actor: Actor;
  note?: string;
  /** Status the caller saw. If the order has moved on, the change is refused. */
  expectFrom?: OrderStatus;
  courier?: { name: string; trackingNumber: string };
  cancelReason?: string;
  rejectReason?: string;
  refundAmount?: number;
  /** Don't queue customer messages (e.g. admin fixing a mistake). */
  silent?: boolean;
}

export async function transitionOrder(input: TransitionInput, outerSession?: ClientSession) {
  if (outerSession) return transitionOrderTx(input, outerSession);
  return withTransaction((session) => transitionOrderTx(input, session));
}

async function transitionOrderTx(input: TransitionInput, session: ClientSession) {
  const order = await Order.findById(input.orderId).session(session);
  if (!order) throw notFound("That order doesn't exist.");
  const from = order.orderStatus as OrderStatus;
  const fromPay = order.paymentStatus as PaymentStatus;
  const to = input.to;
  const pay = input.payment;
  const oid = String(order._id);

  if (input.expectFrom && input.expectFrom !== from) {
    throw conflict(
      "order_changed",
      `This order is already ${STATUS_LABELS[from].toLowerCase()}. Refresh to see the latest.`,
      { orderStatus: from },
    );
  }
  if (to && to === from) {
    throw conflict("already_done", `This order is already ${STATUS_LABELS[from].toLowerCase()}.`, { orderStatus: from });
  }
  if (to && !ORDER_FLOW[from].includes(to)) {
    throw conflict(
      "invalid_transition",
      `An order that is ${STATUS_LABELS[from].toLowerCase()} can't be marked ${STATUS_LABELS[to].toLowerCase()}.`,
      { orderStatus: from },
    );
  }
  if (pay && pay !== fromPay && !PAYMENT_FLOW[fromPay].includes(pay)) {
    throw conflict("invalid_payment_transition", `Payment can't move from ${fromPay} to ${pay}.`, { paymentStatus: fromPay });
  }

  const set: Record<string, unknown> = {};
  const jobs: { type: string; payload: Record<string, unknown>; key: string; runAt?: Date }[] = [];
  const notify = (event: string, extraKey = "") => {
    if (!input.silent) jobs.push({ type: "notify", payload: { event, orderId: oid }, key: `notify:${event}:${oid}${extraKey}` });
  };
  let newPay: PaymentStatus | undefined = pay && pay !== fromPay ? pay : undefined;

  if (to) {
    set.orderStatus = to;
    const now = new Date();
    switch (to) {
      case "confirmed": {
        // Advance-payment orders are confirmed by approving the payment.
        if (order.paymentMethod !== "cod" && (newPay ?? fromPay) !== "paid") {
          throw conflict("payment_not_verified", "Approve the payment first: this order was paid in advance.");
        }
        set["statusTimes.confirmedAt"] = now;
        set["callList.added"] = false;
        notify("order_confirmed");
        jobs.push({ type: "capi", payload: { event: "OrderConfirmed", orderId: oid }, key: `capi:OrderConfirmed:${oid}` });
        break;
      }
      case "packed":
        if (order.customRequestId && !order.customReady) throw conflict("not_ready", NOT_READY);
        set["statusTimes.packedAt"] = now;
        break;
      case "dispatched": {
        if (order.customRequestId && !order.customReady) throw conflict("not_ready", NOT_READY);
        const name = input.courier?.name?.trim();
        const tracking = input.courier?.trackingNumber?.trim();
        if (!name || !tracking) throw badRequest("tracking_required", "Enter the courier and tracking number to dispatch.");
        const shipment = await getCourier().create({
          orderNumber: order.number,
          customerName: order.customer.name,
          phone: order.customer.phone,
          city: order.customer.city,
          address: order.customer.address,
          codAmount: order.codAmount,
          items: order.items.map((i: any) => ({ title: i.title, qty: i.qty })),
          courierName: name,
          trackingNumber: tracking,
        });
        set["courier.name"] = shipment.courierName;
        set["courier.trackingNumber"] = shipment.trackingNumber;
        set["courier.trackingUrl"] = shipment.trackingUrl;
        set["statusTimes.dispatchedAt"] = now;
        if (!order.statusTimes?.packedAt) set["statusTimes.packedAt"] = now;
        // Made-to-order pieces were never in stock, so there is nothing to deduct.
        for (const it of order.items) if (!it.madeToOrder) await deductOnDispatch(it.variantId, it.qty, session, input.actor, order._id);
        if (order.customRequestId) await customOrderDispatched(order, session);
        notify("order_dispatched");
        break;
      }
      case "out_for_delivery":
        set["statusTimes.outForDeliveryAt"] = now;
        notify("order_out_for_delivery");
        break;
      case "delivered": {
        set["statusTimes.deliveredAt"] = now;
        if (fromPay === "cod_due" && !newPay) newPay = "cod_collected";
        await Customer.updateOne(
          { _id: order.customerId },
          { $inc: { deliveredCount: 1, totalSpent: order.total } },
          { session },
        );
        notify("order_delivered");
        const s = await getSettings();
        // A one-off custom set has no product page to review.
        if (!order.customRequestId) jobs.push({
          type: "notify",
          payload: { event: "review_request", orderId: oid },
          key: `notify:review_request:${oid}`,
          runAt: intoQuietWindow(new Date(now.getTime() + s.messaging.reviewRequestDays * DAY)),
        });
        jobs.push({ type: "capi", payload: { event: "OrderDelivered", orderId: oid }, key: `capi:OrderDelivered:${oid}` });
        break;
      }
      case "cancelled": {
        set["statusTimes.cancelledAt"] = now;
        set.cancelReason = input.cancelReason ?? "";
        set["callList.added"] = false;
        if (BEFORE_DISPATCH.includes(from)) {
          for (const it of order.items) {
            // Made to order: the making slot goes back to its day. In stock: the piece goes back on sale.
            if (it.madeToOrder) await releaseSlots(it.productId, it.makingDay, it.qty, session);
            else await release(it.variantId, it.qty, session, input.actor, order._id);
          }
        }
        if (order.coupon?.couponId) await releaseCoupon(order.coupon.couponId, order.customer.phone, session);
        if (fromPay === "paid" && !newPay) newPay = "refund_due";
        await Customer.updateOne({ _id: order.customerId }, { $inc: { cancelledCount: 1 } }, { session });
        if (order.customRequestId) await customOrderCancelled(order, input.cancelReason ?? "", session);
        notify("order_cancelled");
        break;
      }
      case "returning":
        set["statusTimes.returningAt"] = now;
        notify("order_returning");
        break;
      case "returned": {
        set["statusTimes.returnedAt"] = now;
        for (let i = 0; i < order.items.length; i++) {
          const it = order.items[i]!;
          // Made to order: not a stocked piece, so nothing waits to go back on sale.
          if (it.madeToOrder) continue;
          set[`items.${i}.inspection`] = "pending";
          await receiveReturn(it.variantId, it.qty, session, input.actor, order._id);
        }
        if ((fromPay === "paid" || fromPay === "cod_collected") && !newPay) newPay = "refund_due";
        await Customer.updateOne({ _id: order.customerId }, { $inc: { returnedCount: 1 } }, { session });
        notify("order_returned");
        break;
      }
      default:
        break;
    }
  }

  if (newPay) {
    if (!PAYMENT_FLOW[fromPay].includes(newPay))
      throw conflict("invalid_payment_transition", `Payment can't move from ${fromPay} to ${newPay}.`);
    set.paymentStatus = newPay;
    if (newPay === "paid") {
      set["payment.reviewedAt"] = new Date();
      set["payment.rejectReason"] = "";
    }
    if (newPay === "refunded") set["payment.refundedAmount"] = input.refundAmount ?? order.total;
  }

  // Payment rejection keeps status, records reason, tells the customer how to fix it.
  if (input.rejectReason && fromPay === "awaiting_verification" && !newPay) {
    set["payment.rejectReason"] = input.rejectReason;
    set["payment.reviewedAt"] = new Date();
    notify("payment_rejected", `:${order.version}`);
  }
  if (newPay === "paid" && fromPay === "awaiting_verification") {
    if (order.customRequestId) await customOrderPaid(order, session);
    notify("payment_approved");
  }
  if (newPay === "refunded") notify("order_refunded");

  if (!Object.keys(set).length) throw badRequest("nothing_to_change", "Nothing to change.");

  // Optimistic concurrency: if another change landed first, this matches nothing.
  const res = await Order.updateOne(
    { _id: order._id, version: order.version, orderStatus: from },
    { $set: set, $inc: { version: 1 } },
    { session },
  );
  if (res.modifiedCount !== 1) {
    throw conflict("order_changed", "This order was just changed by someone else. Refresh and try again.");
  }

  await OrderEvent.create(
    [
      {
        orderId: order._id,
        type: to ? "status_change" : "payment_change",
        fromStatus: from,
        toStatus: to ?? from,
        fromPayment: fromPay,
        toPayment: newPay ?? fromPay,
        actor: input.actor.name,
        actorId: input.actor.id ?? null,
        note: input.note ?? input.cancelReason ?? input.rejectReason ?? "",
        data: input.courier ? { courier: input.courier } : null,
      },
    ],
    { session },
  );

  for (const j of jobs) await enqueue(j.type, j.payload, { session, uniqueKey: j.key, runAt: j.runAt });

  return Order.findById(order._id).session(session).lean();
}

/* ------------------------------------------------------------------ */
/* Customer actions (signed links)                                     */
/* ------------------------------------------------------------------ */

export async function customerConfirm(orderId: string) {
  return transitionOrder({ orderId, to: "confirmed", actor: CUSTOMER, expectFrom: "pending_confirmation" });
}

export async function customerCancel(orderId: string, reason: string) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw notFound();
  // Custom sets: once the payment is approved the set is being made, so no cancelling from the link.
  if (order.customRequestId && order.orderStatus !== "pending_confirmation") {
    throw conflict("too_late_to_cancel", "We've already started on your custom set, so it can't be cancelled here. Message us on WhatsApp and we'll help.");
  }
  if (!["pending_confirmation", "confirmed"].includes(order.orderStatus)) {
    throw conflict(
      "too_late_to_cancel",
      "Your order is already packed, so it can't be cancelled here. Message us on WhatsApp and we'll help.",
    );
  }
  return transitionOrder({ orderId, to: "cancelled", actor: CUSTOMER, cancelReason: reason || "Cancelled by customer" });
}

/** Customer corrects their address before packing. Not a status change. */
export async function customerUpdateAddress(
  orderId: string,
  data: { address: string; landmark?: string; cityId?: string },
) {
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    if (!["pending_confirmation", "confirmed"].includes(order.orderStatus))
      throw conflict("too_late", "Your order is already packed. Message us on WhatsApp to change the address.");
    const before = { address: order.customer.address, landmark: order.customer.landmark, city: order.customer.city };
    const set: Record<string, unknown> = {
      "customer.address": data.address.trim(),
      "customer.landmark": (data.landmark ?? "").trim(),
    };
    if (data.cityId && data.cityId !== String(order.customer.cityId)) {
      // City change can change the delivery fee: recalculate.
      await recalcOrderTotals(order, { cityId: data.cityId }, session, set);
    }
    await Order.updateOne({ _id: order._id, version: order.version }, { $set: set, $inc: { version: 1 } }, { session });
    await OrderEvent.create(
      [{ orderId: order._id, type: "address_changed", actor: "customer", data: { before, after: data } }],
      { session },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

export async function submitAdvancePayment(orderId: string, data: { transactionId: string; screenshotKey: string }) {
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    if (order.paymentStatus !== "awaiting_verification" || order.orderStatus !== "pending_confirmation")
      throw conflict("payment_not_needed", "This order doesn't need a payment right now.");
    await Order.updateOne(
      { _id: order._id, version: order.version },
      {
        $set: {
          "payment.transactionId": data.transactionId.trim(),
          "payment.screenshotKey": data.screenshotKey,
          "payment.submittedAt": new Date(),
          "payment.rejectReason": "",
        },
        $inc: { version: 1 },
      },
      { session },
    );
    await OrderEvent.create(
      [{ orderId: order._id, type: "payment_submitted", actor: "customer", note: `Transaction ID ${data.transactionId}` }],
      { session },
    );
    await enqueue(
      "notify",
      { event: "payment_submitted", orderId },
      { session, uniqueKey: `notify:payment_submitted:${orderId}:${order.version}` },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

export async function requestExchange(orderId: string, data: { reason: string; details: string }) {
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    if (order.orderStatus !== "delivered") throw conflict("not_delivered", "You can request an exchange once your order is delivered.");
    const s = await getSettings();
    const deliveredAt = order.statusTimes?.deliveredAt?.getTime() ?? 0;
    if (Date.now() - deliveredAt > s.exchange.windowDays * DAY)
      throw conflict(
        "exchange_window_closed",
        `Exchanges are accepted within ${s.exchange.windowDays} days of delivery. Message us on WhatsApp if something is wrong.`,
      );
    if (order.exchangeRequests.some((r: any) => r.status === "requested"))
      throw conflict("exchange_open", "We already have your exchange request and will be in touch soon.");
    await Order.updateOne(
      { _id: order._id },
      { $push: { exchangeRequests: { reason: data.reason, details: data.details } }, $inc: { version: 1 } },
      { session },
    );
    await OrderEvent.create(
      [{ orderId: order._id, type: "exchange_requested", actor: "customer", note: `${data.reason}: ${data.details}` }],
      { session },
    );
    await enqueue(
      "notify",
      { event: "exchange_requested", orderId },
      { session, uniqueKey: `notify:exchange_requested:${orderId}:${order.exchangeRequests.length}` },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

/* ------------------------------------------------------------------ */
/* Admin edits                                                         */
/* ------------------------------------------------------------------ */

async function recalcOrderTotals(
  order: any,
  changes: { cityId?: string; items?: { variantId: string; qty: number }[] },
  session: ClientSession,
  set: Record<string, unknown>,
) {
  const settings = await getSettings();
  const { City } = await import("../models/index.js");
  const cityId = changes.cityId ?? String(order.customer.cityId);
  const city = await City.findById(cityId).session(session).lean();
  if (!city) throw badRequest("invalid_city", "Choose a city from the list.");
  const items = (set.items as any[] | undefined) ?? order.items;
  const subtotal = items.reduce((s: number, i: any) => s + i.unitPrice * i.qty, 0);
  // Coupon: re-apply the same rule to the new subtotal (fixed/percent keep their meaning).
  let discount = 0;
  let freeDelivery = false;
  if (order.coupon?.couponId) {
    const { Coupon } = await import("../models/index.js");
    const c = await Coupon.findById(order.coupon.couponId).session(session).lean();
    if (c) {
      if (c.type === "percent") {
        discount = Math.floor((subtotal * c.value) / 100);
        if (c.maxDiscount != null) discount = Math.min(discount, c.maxDiscount);
      } else if (c.type === "fixed") discount = Math.min(c.value, subtotal);
      else freeDelivery = true;
    }
  }
  const after = subtotal - discount;
  const threshold = settings.delivery.freeDeliveryThreshold;
  const deliveryFee = freeDelivery || (threshold > 0 && after >= threshold) ? 0 : city.deliveryFee;
  // A custom order's price was quoted: no advance discount on top.
  const advanceDiscount =
    order.paymentMethod === "cod" || order.customRequestId ? 0 : Math.floor((after * settings.payments.advanceDiscountPercent) / 100);
  const total = Math.max(0, after - advanceDiscount + deliveryFee);
  set.subtotal = subtotal;
  set.discount = discount;
  set.advanceDiscount = advanceDiscount;
  set.deliveryFee = deliveryFee;
  set.total = total;
  // A custom order paid by deposit keeps the rest for the door.
  set.codAmount = order.paymentMethod === "cod" ? total : order.customRequestId ? Math.max(0, total - (order.advanceAmount ?? total)) : 0;
  set["customer.cityId"] = city._id;
  set["customer.city"] = city.name;
}

/**
 * Edit items before dispatch. Stock reservations and totals (including the COD
 * amount) are corrected in the same transaction.
 */
export async function editOrderItems(
  orderId: string,
  items: { variantId: string; qty: number; itemId?: string }[],
  actor: Actor,
  expectVersion?: number,
) {
  if (!items.length) throw badRequest("empty", "An order needs at least one item. Cancel the order instead.");
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    if (!BEFORE_DISPATCH.includes(order.orderStatus as OrderStatus))
      throw conflict("too_late", "Items can only be changed before the parcel is dispatched.");
    if (expectVersion != null && expectVersion !== order.version)
      throw conflict("order_changed", "This order was just changed. Refresh and try again.");
    if (order.customRequestId) throw conflict("custom_order", "A custom order has one quoted set, so its items can't be changed. Cancel it and send a new quote instead.");

    // Each new line is matched to an existing item: by item id when given (needed when
    // two items share a variant but carry different measurements), else by variant.
    const { Product } = await import("../models/index.js");
    const used = new Set<string>();
    const kept: { prev: any; qty: number }[] = [];
    const added = new Map<string, number>();
    for (const it of items) {
      if (!Number.isInteger(it.qty) || it.qty < 1) throw badRequest("invalid_qty", "Quantities must be at least 1.");
      const prev =
        order.items.find((i: any) => it.itemId && String(i._id) === it.itemId && String(i.variantId) === it.variantId) ??
        (it.itemId ? undefined : order.items.find((i: any) => String(i.variantId) === it.variantId && !used.has(String(i._id))));
      if (prev && !used.has(String(prev._id))) {
        used.add(String(prev._id));
        kept.push({ prev, qty: it.qty });
      } else {
        const same = kept.find((k) => String(k.prev.variantId) === it.variantId);
        if (same) same.qty += it.qty;
        else added.set(it.variantId, (added.get(it.variantId) ?? 0) + it.qty);
      }
    }

    // Stocked pieces: adjust reservations by the difference only.
    // Made-to-order pieces: adjust the making slots of the item's own day instead.
    const stockDiff = new Map<string, number>();
    const bump = (vid: string, n: number) => stockDiff.set(vid, (stockDiff.get(vid) ?? 0) + n);
    for (const i of order.items) {
      const k = kept.find((x) => x.prev === i);
      const diff = (k?.qty ?? 0) - i.qty;
      if (!i.madeToOrder) bump(String(i.variantId), diff);
      else if (diff > 0) await takeSlots(i.productId, i.makingDay || makingDayKey(), diff, null, session);
      else if (diff < 0) await releaseSlots(i.productId, i.makingDay, -diff, session);
    }

    // Keep existing snapshots (price at time of order) for unchanged items; snapshot new ones now.
    const newItems: any[] = kept.map(({ prev, qty }) => ({ ...prev.toObject(), qty, lineTotal: prev.unitPrice * qty }));
    const today = makingDayKey();
    for (const [vid, qty] of added) {
      const v = await Variant.findById(vid).session(session).lean();
      const p = v ? await Product.findById(v.productId).session(session).lean() : null;
      if (!v || !p) throw badRequest("invalid_item", "One of those pieces no longer exists.");
      const madeToOrder = isMadeToOrder(p);
      if (!madeToOrder) bump(vid, qty);
      else if (!(await takeSlots(p._id, today, qty, p.dailyCapacity ?? null, session)))
        throw conflict("slots_full", `Today's making slots for ${p.title} are taken. Raise its daily limit or add it tomorrow.`);
      const saved = wantsMeasurements(p, v) ? (await Customer.findById(order.customerId).session(session).lean())?.measurements : null;
      newItems.push({
        productId: p._id,
        variantId: v._id,
        sku: v.sku,
        title: p.title,
        variantLabel: v.label,
        image: p.images[0]?.url ?? "",
        slug: p.slug,
        unitPrice: v.price,
        unitCost: v.unitCost ?? 0,
        qty,
        lineTotal: v.price * qty,
        madeToOrder,
        makingDays: madeToOrder ? (p.makingDays ?? null) : null,
        makingDay: madeToOrder ? today : "",
        measurements: hasMeasurements(saved) ? saved : [],
      });
    }
    for (const [vid, diff] of stockDiff) {
      if (diff > 0) {
        const v = await reserve(vid, diff, session, actor, order._id);
        if (!v) throw conflict("not_enough_stock", "Not enough stock for that change.");
      } else if (diff < 0) {
        await release(vid, -diff, session, actor, order._id, "order_edited");
      }
    }
    const set: Record<string, unknown> = { items: newItems };
    await recalcOrderTotals(order, {}, session, set);
    const res = await Order.updateOne(
      { _id: order._id, version: order.version },
      { $set: set, $inc: { version: 1 } },
      { session },
    );
    if (res.modifiedCount !== 1) throw conflict("order_changed", "This order was just changed. Refresh and try again.");
    await OrderEvent.create(
      [
        {
          orderId: order._id,
          type: "items_edited",
          actor: actor.name,
          actorId: actor.id ?? null,
          data: {
            before: order.items.map((i: any) => ({ sku: i.sku, qty: i.qty })),
            after: newItems.map((i) => ({ sku: i.sku, qty: i.qty })),
            totalBefore: order.total,
            totalAfter: set.total,
          },
        },
      ],
      { session },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

export async function editOrderAddress(
  orderId: string,
  data: { name?: string; phone?: string; email?: string; address?: string; landmark?: string; cityId?: string; note?: string },
  actor: Actor,
) {
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    if (!BEFORE_DISPATCH.includes(order.orderStatus as OrderStatus))
      throw conflict("too_late", "The address can only be changed before dispatch.");
    const set: Record<string, unknown> = {};
    if (data.name) set["customer.name"] = data.name.trim();
    if (data.phone) {
      const p = normalizePkMobile(data.phone);
      if (!p) throw badRequest("invalid_phone", "Enter a Pakistani mobile number like 0300 1234567.");
      set["customer.phone"] = p;
    }
    if (data.email !== undefined) set["customer.email"] = data.email.trim().toLowerCase();
    if (data.address) set["customer.address"] = data.address.trim();
    if (data.landmark !== undefined) set["customer.landmark"] = data.landmark.trim();
    if (data.note !== undefined) set["customer.note"] = data.note.trim();
    if (data.cityId && data.cityId !== String(order.customer.cityId)) {
      await recalcOrderTotals(order, { cityId: data.cityId }, session, set);
    }
    await Order.updateOne({ _id: order._id, version: order.version }, { $set: set, $inc: { version: 1 } }, { session });
    await OrderEvent.create(
      [{ orderId: order._id, type: "details_edited", actor: actor.name, actorId: actor.id ?? null, data: set }],
      { session },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

/** Pack flow: tick items as they go into the parcel. */
export async function setItemPacked(orderId: string, itemId: string, packed: boolean) {
  const res = await Order.updateOne(
    { _id: orderId, "items._id": itemId, orderStatus: { $in: ["confirmed", "packed"] } },
    { $set: { "items.$.packed": packed }, $inc: { version: 1 } },
  );
  if (res.matchedCount !== 1) throw conflict("cannot_pack", "Only confirmed orders can be packed.");
  return Order.findById(orderId).lean();
}

/** Return inspection for one item. Not a status change. */
export async function inspectReturnedItem(
  orderId: string,
  itemId: string,
  outcome: "restocked" | "written_off",
  actor: Actor,
) {
  const { inspectReturn } = await import("./stock.js");
  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound();
    const idx = order.items.findIndex((i: any) => String(i._id) === itemId);
    const item = order.items[idx];
    if (!item || item.inspection !== "pending") throw conflict("not_pending", "This piece isn't waiting for inspection.");
    await inspectReturn(item.variantId, item.qty, outcome, session, actor, order._id);
    await Order.updateOne(
      { _id: order._id, [`items.${idx}.inspection`]: "pending" },
      { $set: { [`items.${idx}.inspection`]: outcome }, $inc: { version: 1 } },
      { session },
    );
    await OrderEvent.create(
      [
        {
          orderId: order._id,
          type: "return_inspected",
          actor: actor.name,
          actorId: actor.id ?? null,
          note: `${item.sku} × ${item.qty}: ${outcome === "restocked" ? "back on sale" : "written off"}`,
        },
      ],
      { session },
    );
    return Order.findById(order._id).session(session).lean();
  });
}

export async function addOrderNote(orderId: string, text: string, actor: Actor) {
  await Order.updateOne({ _id: orderId }, { $push: { notes: { text, by: actor.name } } });
  await OrderEvent.create({ orderId, type: "note", actor: actor.name, actorId: actor.id ?? null, note: text });
  return Order.findById(orderId).lean();
}

export async function recordCallOutcome(orderId: string, outcome: string, actor: Actor) {
  await Order.updateOne(
    { _id: orderId },
    { $set: { "callList.outcome": outcome }, $inc: { "callList.attempts": 1 } },
  );
  await OrderEvent.create({ orderId, type: "call", actor: actor.name, actorId: actor.id ?? null, note: outcome });
  return Order.findById(orderId).lean();
}
