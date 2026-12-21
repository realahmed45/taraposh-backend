import { env } from "../../config/env.js";
import type { TelegramProvider } from "./types.js";

/** Telegram Bot API sendMessage: https://core.telegram.org/bots/api#sendmessage */
export function liveTelegram(): TelegramProvider {
  return {
    name: "telegram",
    isMock: false,
    async send(chatId, html) {
      const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !body.ok) throw new Error(`Telegram: ${body.description ?? res.status}`);
      return { id: String(body.result?.message_id ?? "") };
    },
  };
}
