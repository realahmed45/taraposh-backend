export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** Provider-level idempotency so a retried job never sends twice. */
  idempotencyKey: string;
  tags?: { name: string; value: string }[];
}

export interface EmailProvider {
  name: string;
  isMock: boolean;
  send(msg: EmailMessage): Promise<{ id: string }>;
}
