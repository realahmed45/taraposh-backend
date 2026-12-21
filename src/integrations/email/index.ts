import { env } from "../../config/env.js";
import { mockEmail } from "./mock.js";
import { resendEmail } from "./resend.js";
import type { EmailProvider } from "./types.js";

export type { EmailProvider, EmailMessage } from "./types.js";

export function getEmailProvider(): EmailProvider {
  return env.EMAIL_PROVIDER === "resend" ? resendEmail() : mockEmail;
}
