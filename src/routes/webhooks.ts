import express, { Router } from "express";
import { env } from "../config/env.js";
import { h } from "../middleware/auth.js";
import { verifyWhatsAppSignature } from "../integrations/whatsapp/cloud.js";
import { verifyResendWebhook } from "../integrations/email/resend.js";
import { handleEmailEvent, handleInboundWhatsApp, handleWhatsAppStatus } from "../services/inbound.js";
import { logger } from "../lib/logger.js";

/** Webhooks read the RAW body so signatures can be checked exactly. */
export const webhookRouter = Router();
const raw = express.raw({ type: "*/*", limit: "1mb" });

webhookRouter.get("/whatsapp", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).type("text/plain").send(String(challenge ?? ""));
  }
  res.sendStatus(403);
});

webhookRouter.post(
  "/whatsapp",
  raw,
  h(async (req, res) => {
    const body = req.body as Buffer;
    if (!verifyWhatsAppSignature(body, req.headers["x-hub-signature-256"] as string | undefined)) {
      logger.warn("whatsapp webhook: bad signature");
      return res.sendStatus(401);
    }
    const payload = JSON.parse(body.toString("utf8"));
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value ?? {};
        for (const m of v.messages ?? []) {
          await handleInboundWhatsApp({
            id: m.id,
            from: m.from,
            text: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title,
            buttonPayload: m.button?.payload ?? m.interactive?.button_reply?.id,
          });
        }
        for (const s of v.statuses ?? []) {
          await handleWhatsAppStatus({ id: s.id, status: s.status, error: s.errors?.[0]?.message ?? s.errors?.[0]?.title });
        }
      }
    }
    res.sendStatus(200);
  }),
);

webhookRouter.post(
  "/resend",
  raw,
  h(async (req, res) => {
    const rawBody = (req.body as Buffer).toString("utf8");
    let ev: { type: string; data: { email_id: string; bounce?: { message?: string } } };
    try {
      ev = verifyResendWebhook(rawBody, req.headers);
    } catch {
      return res.sendStatus(401);
    }
    await handleEmailEvent({
      id: String(req.headers["svix-id"] ?? `${ev.type}:${ev.data.email_id}`),
      type: ev.type,
      emailId: ev.data.email_id,
      detail: ev.data.bounce?.message,
    });
    res.sendStatus(200);
  }),
);
