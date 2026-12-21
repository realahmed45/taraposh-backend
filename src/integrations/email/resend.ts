import { Resend } from "resend";
import { env } from "../../config/env.js";
import type { EmailProvider } from "./types.js";

let client: Resend | null = null;

/** Resend: https://resend.com/docs/api-reference/emails/send-email */
export function resendEmail(): EmailProvider {
  client ??= new Resend(env.RESEND_API_KEY);
  return {
    name: "resend",
    isMock: false,
    async send(msg) {
      const { data, error } = await client!.emails.send(
        {
          from: env.EMAIL_FROM,
          to: msg.to,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          replyTo: msg.replyTo ?? env.EMAIL_REPLY_TO,
          tags: msg.tags?.map((t) => ({ name: t.name.replace(/[^A-Za-z0-9_-]/g, "_"), value: t.value.replace(/[^A-Za-z0-9_-]/g, "_") })),
        },
        // Retries with the same key within 24h are not sent twice.
        { idempotencyKey: msg.idempotencyKey.slice(0, 256) },
      );
      if (error || !data) throw new Error(`Resend: ${error?.message ?? "no response"}`);
      return { id: data.id };
    },
  };
}

/** Verifies a Resend (Svix-signed) webhook on the raw body. Throws if invalid. */
export function verifyResendWebhook(raw: string, headers: Record<string, string | string[] | undefined>) {
  if (!env.RESEND_WEBHOOK_SECRET) throw new Error("RESEND_WEBHOOK_SECRET not set");
  client ??= new Resend(env.RESEND_API_KEY);
  const h = (k: string) => String(headers[k] ?? "");
  return client.webhooks.verify({
    payload: raw,
    headers: { id: h("svix-id"), timestamp: h("svix-timestamp"), signature: h("svix-signature") },
    webhookSecret: env.RESEND_WEBHOOK_SECRET,
  }) as unknown as { type: string; data: { email_id: string; bounce?: { message?: string } } };
}
