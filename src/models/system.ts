import mongoose, { Schema } from "mongoose";

/**
 * MongoDB-backed job queue. Jobs are created inside the same transaction as the
 * change that caused them (outbox pattern), so a change and its messages are
 * saved together or not at all.
 */
const jobSchema = new Schema(
  {
    type: { type: String, required: true, index: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    runAt: { type: Date, required: true, default: Date.now },
    status: { type: String, enum: ["queued", "running", "done", "failed", "cancelled"], default: "queued" },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 6 },
    lockedBy: { type: String, default: null },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: "" },
    /** Unique key makes enqueueing repeat-safe: the same job is never created twice. */
    uniqueKey: { type: String, default: undefined },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
jobSchema.index({ status: 1, runAt: 1 });
jobSchema.index({ uniqueKey: 1 }, { unique: true, partialFilterExpression: { uniqueKey: { $type: "string" } } });
export const Job: mongoose.Model<any> = mongoose.model("Job", jobSchema);

/** Every message sent or attempted, to customers and to the owner. */
const messageSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, default: null, index: true },
    /** Custom request this message belongs to (messages sent before there is an order). */
    requestId: { type: Schema.Types.ObjectId, default: null, index: true },
    audience: { type: String, enum: ["customer", "owner"], required: true },
    channel: { type: String, enum: ["email", "whatsapp"], required: true },
    template: { type: String, required: true },
    to: { type: String, required: true },
    subject: { type: String, default: "" },
    text: { type: String, default: "" },
    html: { type: String, default: "" },
    /** For WhatsApp: template name + params, or free text inside 24h window. */
    waTemplate: { type: String, default: "" },
    waParams: { type: [String], default: [] },
    /** wa.me link with the message pre-written, used when WhatsApp isn't connected or failed. */
    waFallbackUrl: { type: String, default: "" },
    status: {
      type: String,
      enum: ["queued", "sending", "sent", "delivered", "read", "failed", "bounced", "complained", "skipped", "manual_pending", "manual_done"],
      default: "queued",
      index: true,
    },
    provider: { type: String, default: "" },
    providerId: { type: String, default: "", index: true },
    error: { type: String, default: "" },
    attempts: { type: Number, default: 0 },
    dedupeKey: { type: String, required: true, unique: true },
    /** Only send while the order is still in one of these statuses (e.g. reminders). */
    requiresOrderStatus: { type: [String], default: [] },
    sentAt: Date,
    isMock: { type: Boolean, default: false },
  },
  { timestamps: true },
);
export const Message: mongoose.Model<any> = mongoose.model("Message", messageSchema);

/** Webhook ids we've already processed, so repeated deliveries are ignored. */
const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true },
    eventId: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
export const WebhookEvent: mongoose.Model<any> = mongoose.model("WebhookEvent", webhookEventSchema);

/** Simple key-value state: last backup, last daily summary, etc. */
const systemStateSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);
export const SystemState: mongoose.Model<any> = mongoose.model("SystemState", systemStateSchema);

/** Rate limit counters shared between web instances. */
const rateLimitSchema = new Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  resetAt: { type: Date, required: true },
});
rateLimitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });
export const RateLimitHit: mongoose.Model<any> = mongoose.model("RateLimitHit", rateLimitSchema);

/** Audit log of admin actions. */
const auditSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, default: null },
    actor: { type: String, default: "system" },
    action: { type: String, required: true },
    target: { type: String, default: "" },
    data: { type: Schema.Types.Mixed, default: null },
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ createdAt: -1 });
export const AuditLog: mongoose.Model<any> = mongoose.model("AuditLog", auditSchema);

/**
 * In-admin notices: the backup channel for owner alerts. A notice is saved in the
 * database itself (for a new order, in the same transaction as the order), so the
 * admin always shows it even if the alert email fails or is switched off.
 */
const adminNoticeSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    kind: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    orderId: { type: Schema.Types.ObjectId, default: null },
    link: { type: String, default: "" },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
adminNoticeSchema.index({ readAt: 1, createdAt: -1 });
adminNoticeSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });
export const AdminNotice: mongoose.Model<any> = mongoose.model("AdminNotice", adminNoticeSchema);
