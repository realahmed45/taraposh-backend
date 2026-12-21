import { randomToken } from "../../lib/crypto.js";
import { mockControl } from "../mock-control.js";
import type { TelegramProvider } from "./types.js";

export const mockTelegram: TelegramProvider = {
  name: "mock",
  isMock: true,
  async send(chatId, html) {
    mockControl.maybeFail("telegram");
    mockControl.record("telegram", chatId, html);
    return { id: `mock_tg_${randomToken(6)}` };
  },
};
