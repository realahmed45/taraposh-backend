import pino from "pino";
import { env, isTest } from "../config/env.js";

/** Personal data is redacted from every log line. */
export const logger = pino({
  level: isTest ? "silent" : env.LOG_LEVEL,
  redact: {
    paths: [
      "phone",
      "*.phone",
      "*.phoneE164",
      "email",
      "*.email",
      "*.address",
      "*.landmark",
      "password",
      "*.password",
      "*.token",
      "req.headers.cookie",
      "req.headers.authorization",
      "customer",
      "*.customer",
    ],
    censor: "[hidden]",
  },
});
