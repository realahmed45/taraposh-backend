import type { ClientSession } from "mongoose";
import { MakingDay } from "../models/index.js";
import { pkDateKey } from "../lib/time.js";

/** Today's Karachi calendar day, the unit daily capacity is counted in. */
export const makingDayKey = (d = new Date()) => pkDateKey(d);

export const isMadeToOrder = (product: any): boolean => product?.fulfilment === "made_to_order";

/** Slots left today for a made-to-order product. null = no daily limit. */
export async function slotsLeftToday(product: any, session?: ClientSession | null): Promise<number | null> {
  if (!isMadeToOrder(product) || product.dailyCapacity == null) return null;
  const row = await MakingDay.findOne({ productId: product._id, day: makingDayKey() }).session(session ?? null).lean();
  return Math.max(0, product.dailyCapacity - (row?.used ?? 0));
}

/**
 * Take making slots inside the order transaction. With a capacity the update is
 * conditional, so two orders for the last slot cannot both succeed: the second
 * either matches nothing or conflicts, re-runs and then matches nothing.
 * Returns false when the day is full.
 */
export async function takeSlots(productId: unknown, day: string, qty: number, capacity: number | null, session: ClientSession): Promise<boolean> {
  if (capacity == null) {
    await MakingDay.updateOne({ productId, day }, { $inc: { used: qty } }, { upsert: true, session });
    return true;
  }
  if (qty > capacity) return false;
  const res = await MakingDay.updateOne({ productId, day, used: { $lte: capacity - qty } }, { $inc: { used: qty } }, { session });
  if (res.modifiedCount === 1) return true;
  if (await MakingDay.exists({ productId, day }).session(session)) return false;
  // First order of the day. If another order creates the row at the same moment,
  // the unique index refuses this one and the whole order re-runs.
  await MakingDay.create([{ productId, day, used: qty }], { session });
  return true;
}

/** Give slots back (order cancelled, or item removed before dispatch). */
export async function releaseSlots(productId: unknown, day: string, qty: number, session: ClientSession) {
  if (!day) return;
  const res = await MakingDay.updateOne({ productId, day, used: { $gte: qty } }, { $inc: { used: -qty } }, { session });
  if (res.modifiedCount !== 1) await MakingDay.updateOne({ productId, day }, { $set: { used: 0 } }, { session });
}
