import { env } from "../../config/env.js";
import { cloudWhatsApp } from "./cloud.js";
import { mockWhatsApp, offWhatsApp } from "./mock.js";
import type { WhatsAppProvider } from "./types.js";

export type { WhatsAppProvider } from "./types.js";

export function getWhatsAppProvider(): WhatsAppProvider {
  if (env.WHATSAPP_PROVIDER === "cloud") return cloudWhatsApp();
  if (env.WHATSAPP_PROVIDER === "off") return offWhatsApp;
  return mockWhatsApp;
}
