/**
 * Test and dev controls for mock providers: make the next N calls fail,
 * and keep an in-memory record of what was "sent" (the Message collection
 * is the durable outbox; this is only for assertions).
 */
type Channel = "email" | "whatsapp" | "telegram" | "capi";

const failures = new Map<Channel, number>();
const sent: { channel: Channel; to: string; idempotencyKey?: string; body: string }[] = [];
const seenKeys = new Set<string>();

export const mockControl = {
  failNext(channel: Channel, times = 1) {
    failures.set(channel, (failures.get(channel) ?? 0) + times);
  },
  /** Throws if a failure was requested for this channel. */
  maybeFail(channel: Channel) {
    const n = failures.get(channel) ?? 0;
    if (n > 0) {
      failures.set(channel, n - 1);
      throw new Error(`Mock ${channel} provider failure (simulated)`);
    }
  },
  /**
   * Record a send. Like real providers that accept an idempotency key,
   * a repeated key is accepted but not delivered twice.
   */
  record(channel: Channel, to: string, body: string, idempotencyKey?: string) {
    if (idempotencyKey) {
      const k = `${channel}:${idempotencyKey}`;
      if (seenKeys.has(k)) return false;
      seenKeys.add(k);
    }
    sent.push({ channel, to, body, idempotencyKey });
    return true;
  },
  sent() {
    return sent;
  },
  reset() {
    failures.clear();
    sent.length = 0;
    seenKeys.clear();
  },
};
