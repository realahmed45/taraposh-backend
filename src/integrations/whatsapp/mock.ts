import { randomToken } from "../../lib/crypto.js";
import { mockControl } from "../mock-control.js";
import type { WhatsAppProvider } from "./types.js";

export const mockWhatsApp: WhatsAppProvider = {
  name: "mock",
  isMock: true,
  connected: true,
  async sendTemplate(msg) {
    mockControl.maybeFail("whatsapp");
    mockControl.record("whatsapp", msg.to, `${msg.template}: ${msg.bodyParams.join(" | ")}`);
    return { id: `wamid.mock_${randomToken(8)}` };
  },
  async sendText(to, text) {
    mockControl.maybeFail("whatsapp");
    mockControl.record("whatsapp", to, text);
    return { id: `wamid.mock_${randomToken(8)}` };
  },
};

/** WHATSAPP_PROVIDER=off: not connected yet. Every message becomes a one-tap wa.me link in admin. */
export const offWhatsApp: WhatsAppProvider = {
  name: "off",
  isMock: false,
  connected: false,
  async sendTemplate() {
    throw new Error("WhatsApp is not connected");
  },
  async sendText() {
    throw new Error("WhatsApp is not connected");
  },
};
