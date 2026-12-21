import { Router } from "express";
import { z } from "zod";
import { h } from "../middleware/auth.js";
import { Job, Message, Order } from "../models/index.js";
import { mockControl } from "../integrations/mock-control.js";
import { handleInboundWhatsApp } from "../services/inbound.js";
import { drainQueue } from "../services/queue.js";
import { customerCancel, customerConfirm } from "../services/orders.js";
import { orderLink } from "../lib/signed-links.js";
import { randomToken } from "../lib/crypto.js";

/**
 * Development only. Mounted ONLY when NODE_ENV !== "production" (see app.ts):
 * in production these routes do not exist.
 */
export const devRouter = Router();

/** Every mocked email and message. */
devRouter.get(
  "/outbox",
  h(async (_req, res) => {
    const messages = await Message.find({}).sort({ createdAt: -1 }).limit(200).lean();
    const orders = await Order.find({ _id: { $in: messages.map((m) => m.orderId).filter(Boolean) } }).select("number orderStatus customer.phone").lean();
    const jobs = await Job.find({ status: "queued" }).sort({ runAt: 1 }).limit(100).lean();
    res.json({
      messages: messages.map((m) => {
        const o = orders.find((x) => String(x._id) === String(m.orderId));
        return { id: String(m._id), audience: m.audience, channel: m.channel, template: m.template, to: m.to, subject: m.subject, text: m.text, hasHtml: !!m.html, status: m.status, error: m.error, isMock: m.isMock, createdAt: m.createdAt, orderId: m.orderId ? String(m.orderId) : null, orderNumber: o?.number, orderStatus: o?.orderStatus, orderLink: o ? orderLink(String(o._id)) : null };
      }),
      scheduled: jobs.map((j) => ({ id: String(j._id), type: j.type, runAt: j.runAt, payload: j.payload })),
    });
  }),
);

devRouter.get(
  "/outbox/:id/html",
  h(async (req, res) => {
    const m = await Message.findById(String(req.params.id)).lean();
    if (!m) return res.sendStatus(404);
    res.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:");
    res.type("html").send(m.html || `<pre style="font:14px/1.5 system-ui;white-space:pre-wrap;padding:16px">${m.text.replace(/</g, "&lt;")}</pre>`);
  }),
);

/** Simulate the customer: tap Confirm, tap Cancel, or reply on WhatsApp. */
devRouter.post(
  "/simulate",
  h(async (req, res) => {
    const b = z.object({ orderId: z.string().regex(/^[a-f0-9]{24}$/), action: z.enum(["confirm", "cancel", "whatsapp_reply"]), text: z.string().max(200).optional() }).parse(req.body);
    const order = await Order.findById(b.orderId).lean();
    if (!order) return res.sendStatus(404);
    let result: unknown;
    if (b.action === "confirm") result = await customerConfirm(b.orderId);
    else if (b.action === "cancel") result = await customerCancel(b.orderId, "Cancelled (simulated)");
    else result = await handleInboundWhatsApp({ id: `wamid.sim_${randomToken(6)}`, from: order.customer.phone.replace("+", ""), text: b.text ?? "yes" });
    await drainQueue();
    res.json({ ok: true, result });
  }),
);

/** Run due jobs now; with ?all=1 also run scheduled reminders immediately (time travel). */
devRouter.post(
  "/run-jobs",
  h(async (req, res) => {
    const all = req.query.all === "1";
    const n = await drainQueue(all ? new Date(Date.now() + 365 * 86400_000) : new Date());
    res.json({ ran: n });
  }),
);

devRouter.post(
  "/fail-next",
  h(async (req, res) => {
    const b = z.object({ channel: z.enum(["email", "whatsapp", "telegram"]), times: z.number().int().min(1).max(20).default(1) }).parse(req.body);
    mockControl.failNext(b.channel, b.times);
    res.json({ ok: true });
  }),
);
