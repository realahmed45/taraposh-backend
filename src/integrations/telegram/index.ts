import { env } from "../../config/env.js";
import { liveTelegram } from "./live.js";
import { mockTelegram } from "./mock.js";
import type { TelegramProvider } from "./types.js";

export function getTelegramProvider(): TelegramProvider {
  return env.TELEGRAM_PROVIDER === "live" ? liveTelegram() : mockTelegram;
}
