import type { ClientSession } from "mongoose";
import { Product, StockMovement, Variant } from "../models/index.js";
import { conflict } from "../lib/errors.js";
import { enqueue } from "./queue.js";

export interface Actor {
  name: string;
  id?: string | null;
  kind: "system" | "customer" | "admin";
}
export const SYSTEM: Actor = { name: "system", kind: "system" };
export const CUSTOMER: Actor = { name: "customer", kind: "customer" };

type Reason =
  | "order_reserved"
  | "order_released"
  | "order_dispatched"
  | "order_edited"
  | "return_received"
  | "return_restocked"
  | "return_written_off"
  | "received_from_vendor"
  | "manual_count"
  | "damaged"
  | "initial";

async function log(
  session: ClientSession | undefined,
  v: any,
  reason: Reason,
  deltas: { onHand?: number; reserved?: number; inspection?: number },
  actor: Actor,
  extra: { orderId?: unknown; note?: string; vendor?: string; unitCost?: number } = {},
) {
  await StockMovement.create(
    [
      {
        variantId: v._id,
        sku: v.sku,
        onHandDelta: deltas.onHand ?? 0,
        reservedDelta: deltas.reserved ?? 0,
        inspectionDelta: deltas.inspection ?? 0,
        reason,
        orderId: extra.orderId ?? null,
        userId: actor.id ?? null,
        actorName: actor.name,
        vendor: extra.vendor,
        unitCost: extra.unitCost,
        note: extra.note,
        onHandAfter: v.onHand,
        availableAfter: v.available,
      },
    ],
    { session },
  );
}

/**
 * Keeps the product's listing flag ("in stock") true to its variants, in the
 * same transaction as the stock change, so listings never show a sold-out
 * piece as available (or the reverse).
 */
async function syncInStock(v: any, session?: ClientSession) {
  const any = v.available > 0 || !!(await Variant.exists({ productId: v.productId, archived: false, available: { $gt: 0 } }).session(session ?? null));
  // Made-to-order products are always available: stock never switches them off.
  const filter = any ? { _id: v.productId, inStock: false } : { _id: v.productId, inStock: true, fulfilment: { $ne: "made_to_order" } };
  await Product.updateOne(filter, { $set: { inStock: any } }, { session });
}

/** Reserve stock for an order. Atomic: fails if fewer than qty are available. */
export async function reserve(variantId: unknown, qty: number, session: ClientSession, actor: Actor, orderId?: unknown) {
  const v = await Variant.findOneAndUpdate(
    { _id: variantId, archived: false, available: { $gte: qty } },
    { $inc: { available: -qty, reserved: qty } },
    { session, returnDocument: "after" },
  );
  if (!v) return null;
  await log(session, v, "order_reserved", { reserved: qty }, actor, { orderId });
  if (v.available === 0) await syncInStock(v, session);
  await maybeLowStock(v, session);
  return v;
}

/** Put reserved stock back on sale (order cancelled or item removed before dispatch). */
export async function release(variantId: unknown, qty: number, session: ClientSession, actor: Actor, orderId?: unknown, reason: Reason = "order_released") {
  const v = await Variant.findOneAndUpdate(
    { _id: variantId, reserved: { $gte: qty } },
    { $inc: { available: qty, reserved: -qty } },
    { session, returnDocument: "after" },
  );
  if (!v) throw conflict("stock_mismatch", "Stock records don't match this order. Check the stock history for this piece.");
  await log(session, v, reason, { reserved: -qty }, actor, { orderId });
  await syncInStock(v, session);
  if (v.available > 0 && v.available - qty <= 0) await queueBackInStock(v._id, session);
  return v;
}

/** Parcel left: reserved pieces leave the shelf. */
export async function deductOnDispatch(variantId: unknown, qty: number, session: ClientSession, actor: Actor, orderId: unknown) {
  const v = await Variant.findOneAndUpdate(
    { _id: variantId, reserved: { $gte: qty }, onHand: { $gte: qty } },
    { $inc: { onHand: -qty, reserved: -qty } },
    { session, returnDocument: "after" },
  );
  if (!v) throw conflict("stock_mismatch", "Stock records don't match this order. Check the stock history for this piece.");
  await log(session, v, "order_dispatched", { onHand: -qty, reserved: -qty }, actor, { orderId });
  return v;
}

/** Returned parcel arrived: pieces wait for inspection and are NOT sellable. */
export async function receiveReturn(variantId: unknown, qty: number, session: ClientSession, actor: Actor, orderId: unknown) {
  const v = await Variant.findOneAndUpdate({ _id: variantId }, { $inc: { awaitingInspection: qty } }, { session, returnDocument: "after" });
  if (v) await log(session, v, "return_received", { inspection: qty }, actor, { orderId });
}

/** Inspection outcome: back on sale, or written off. */
export async function inspectReturn(
  variantId: unknown,
  qty: number,
  outcome: "restocked" | "written_off",
  session: ClientSession,
  actor: Actor,
  orderId: unknown,
) {
  const inc =
    outcome === "restocked"
      ? { awaitingInspection: -qty, onHand: qty, available: qty }
      : { awaitingInspection: -qty };
  const v = await Variant.findOneAndUpdate({ _id: variantId, awaitingInspection: { $gte: qty } }, { $inc: inc }, { session, returnDocument: "after" });
  if (!v) throw conflict("stock_mismatch", "This piece isn't waiting for inspection.");
  await log(
    session,
    v,
    outcome === "restocked" ? "return_restocked" : "return_written_off",
    outcome === "restocked" ? { onHand: qty, inspection: -qty } : { inspection: -qty },
    actor,
    { orderId },
  );
  if (outcome === "restocked") await syncInStock(v, session);
  if (outcome === "restocked" && v.available === qty) await queueBackInStock(v._id, session);
}

/**
 * Manual stock change from admin: set a new on-hand count, receive from vendor, or mark damaged.
 * Available can never go below zero: on-hand can't be set below what's reserved.
 */
export async function adjustStock(
  variantId: string,
  change: { type: "set"; onHand: number } | { type: "receive"; qty: number; unitCost?: number; vendor?: string } | { type: "damaged"; qty: number },
  actor: Actor,
  note: string,
  session?: ClientSession,
) {
  const cur = await Variant.findById(variantId).session(session ?? null);
  if (!cur) throw conflict("not_found", "That variant no longer exists.");
  let delta: number;
  let reason: Reason;
  if (change.type === "set") {
    if (change.onHand < cur.reserved)
      throw conflict(
        "below_reserved",
        `${cur.reserved} of these are reserved for open orders. On hand can't be less than ${cur.reserved}.`,
      );
    delta = change.onHand - cur.onHand;
    reason = "manual_count";
  } else if (change.type === "receive") {
    delta = change.qty;
    reason = "received_from_vendor";
  } else {
    delta = -change.qty;
    reason = "damaged";
  }
  if (delta === 0) return cur;
  const filter: any = { _id: variantId };
  if (delta < 0) filter.available = { $gte: -delta };
  const set: any = {};
  if (change.type === "receive" && change.unitCost != null) set.unitCost = change.unitCost;
  if (delta > 0) set.lowStockAlertedAt = null;
  const v = await Variant.findOneAndUpdate(
    filter,
    { $inc: { onHand: delta, available: delta }, ...(Object.keys(set).length ? { $set: set } : {}) },
    { returnDocument: "after", session },
  );
  if (!v) throw conflict("not_enough_available", "Not enough available stock to remove that many.");
  await log(session, v, reason, { onHand: delta }, actor, {
    note,
    vendor: change.type === "receive" ? change.vendor : undefined,
    unitCost: change.type === "receive" ? change.unitCost : undefined,
  });
  await syncInStock(v, session);
  if (cur.available <= 0 && v.available > 0) await queueBackInStock(v._id, session);
  if (delta < 0) await maybeLowStock(v, session);
  return v;
}

async function maybeLowStock(v: any, session?: ClientSession) {
  if (v.available <= v.lowStockLevel && !v.lowStockAlertedAt) {
    await Variant.updateOne({ _id: v._id }, { $set: { lowStockAlertedAt: new Date() } }, { session });
    await enqueue(
      "owner_alert",
      { kind: "low_stock", variantId: String(v._id) },
      { session, uniqueKey: `low_stock:${v._id}:${Date.now()}` },
    );
  }
}

async function queueBackInStock(variantId: unknown, session?: ClientSession) {
  await enqueue("back_in_stock", { variantId: String(variantId) }, { session, uniqueKey: `bis:${variantId}:${Date.now()}` });
}
