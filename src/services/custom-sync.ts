import type { ClientSession } from "mongoose";
import { CustomRequest } from "../models/custom.js";
import { DAY } from "../lib/time.js";
import { enqueue } from "./queue.js";

/**
 * Keeps a custom request in step with its order. Called only from transitionOrder,
 * inside the order's own transaction, so the two can never disagree.
 * (This file must not import services/orders.ts.)
 */

/** Payment approved: the request is paid and gets its due date. */
export async function customOrderPaid(order: any, session: ClientSession) {
  const req = await CustomRequest.findById(order.customRequestId).session(session);
  if (!req || req.status !== "accepted") return;
  const now = new Date();
  const dueAt = new Date(now.getTime() + (req.quote?.makingDays ?? 0) * DAY);
  await CustomRequest.updateOne({ _id: req._id, status: "accepted" }, { $set: { status: "paid", dueAt, "times.paidAt": now } }, { session });
  // One day before it is due, remind the owner if it still isn't ready.
  const remindAt = new Date(Math.max(now.getTime(), dueAt.getTime() - DAY));
  await enqueue("custom_due_soon", { requestId: String(req._id) }, { session, runAt: remindAt, uniqueKey: `custom_due_soon:${req._id}` });
}

export async function customOrderDispatched(order: any, session: ClientSession) {
  await CustomRequest.updateOne(
    { _id: order.customRequestId, status: { $in: ["paid", "making", "ready"] } },
    { $set: { status: "dispatched", "times.dispatchedAt": new Date() } },
    { session },
  );
}

/** The order was cancelled before dispatch: the request is closed with the reason. */
export async function customOrderCancelled(order: any, reason: string, session: ClientSession) {
  await CustomRequest.updateOne(
    { _id: order.customRequestId, status: { $in: ["accepted", "paid", "making", "ready"] } },
    { $set: { status: "declined", declineReason: `Order cancelled${reason ? `: ${reason}` : ""}`, "times.declinedAt": new Date() } },
    { session },
  );
}
