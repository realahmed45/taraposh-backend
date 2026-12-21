import { randomToken } from "../../lib/crypto.js";
import { mockControl } from "../mock-control.js";
import type { EmailProvider } from "./types.js";

/** Mock email: nothing leaves the machine. Messages are visible on the dev outbox page. */
export const mockEmail: EmailProvider = {
  name: "mock",
  isMock: true,
  async send(msg) {
    mockControl.maybeFail("email");
    mockControl.record("email", msg.to, msg.subject, msg.idempotencyKey);
    return { id: `mock_email_${randomToken(8)}` };
  },
};
