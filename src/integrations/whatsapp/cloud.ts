import crypto from "node:crypto";
import { env } from "../../config/env.js";
import type { WhatsAppProvider } from "./types.js";

/** WhatsApp Business Cloud API: POST /{phone-number-id}/messages */
async function post(body: unknown): Promise<{ id: string }> {
  const res = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(`WhatsApp: ${json?.error?.message ?? res.status} (code ${json?.error?.code ?? "?"})`);
  const id = json?.messages?.[0]?.id;
  if (!id) throw new Error("WhatsApp: no message id returned");
  return { id };
}

export function cloudWhatsApp(): WhatsAppProvider {
  return {
    name: "cloud",
    isMock: false,
    connected: true,
    sendTemplate(msg) {
      const components: any[] = [];
      if (msg.bodyParams.length) components.push({ type: "body", parameters: msg.bodyParams.map((text) => ({ type: "text", text })) });
      if (msg.buttonUrlParam)
        components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.buttonUrlParam }] });
      return post({
        messaging_product: "whatsapp",
        to: msg.to.replace(/\D/g, ""),
        type: "template",
        template: { name: msg.template, language: { code: msg.language }, components },
      });
    },
    sendText(to, text) {
      return post({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.replace(/\D/g, ""),
        type: "text",
        text: { preview_url: false, body: text },
      });
    },
  };
}

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body). */
export function verifyWhatsAppSignature(raw: Buffer, header: string | undefined, secret = env.WHATSAPP_APP_SECRET): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}
