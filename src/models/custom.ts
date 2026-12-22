import mongoose, { Schema } from "mongoose";

/**
 * "Design your own": a custom request is NOT an order. The owner quotes it; when the
 * customer accepts, a real order is created and linked here (orderId). The request
 * keeps its own simple status, kept in step with that order by services/custom.ts.
 */
export const CUSTOM_STATUSES = ["new", "quoted", "accepted", "paid", "making", "ready", "dispatched", "declined", "expired"] as const;
export type CustomStatus = (typeof CUSTOM_STATUSES)[number];

export const MAX_REFERENCE_IMAGES = 5;

const choice = { slug: { type: String, default: "" }, name: { type: String, default: "" } };

const customRequestSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    status: { type: String, enum: CUSTOM_STATUSES, default: "new", index: true },
    /** What the customer asked for. Option names are saved as they were on the day. */
    design: {
      shape: choice,
      length: choice,
      finish: choice,
      description: { type: String, required: true },
      colours: { type: [String], default: [] },
      vibe: { type: String, default: "" },
    },
    /** Private storage keys. Shown only to a signed-in admin. */
    images: { type: [String], default: [] },
    size: {
      kind: { type: String, enum: ["standard", "measurements"], required: true },
      standard: { type: String, default: "" },
      /** Ten widths in mm (see lib/measurements.ts). Empty for a standard size. */
      measurements: { type: [Number], default: [] },
    },
    /** Karachi day (YYYY-MM-DD) the customer needs it by. Empty = no date. */
    neededBy: { type: String, default: "" },
    customer: {
      name: { type: String, required: true },
      phone: { type: String, required: true, index: true }, // E.164
      email: { type: String, default: "" },
      cityId: { type: Schema.Types.ObjectId, required: true },
      city: { type: String, required: true },
      address: { type: String, required: true },
    },
    termsAcceptedAt: { type: Date, required: true },
    quote: {
      /** Price of the set, without delivery. */
      price: { type: Number, default: null },
      deliveryFee: { type: Number, default: 0 },
      /** Paid in advance. Equal to price + delivery unless the owner sets a smaller deposit. */
      deposit: { type: Number, default: null },
      makingDays: { type: Number, default: null },
      expiresAt: { type: Date, default: null },
      /** Private storage key of an optional sketch. The customer sees it through their signed link. */
      sketchKey: { type: String, default: "" },
      note: { type: String, default: "" },
      sentAt: { type: Date, default: null },
      /** Goes up each time a quote is sent, so reminders of an older quote do nothing. */
      round: { type: Number, default: 0 },
    },
    declineReason: { type: String, default: "" },
    orderId: { type: Schema.Types.ObjectId, default: null, index: true },
    /** Set when the payment is approved: that moment plus the making days. */
    dueAt: { type: Date, default: null },
    times: {
      quotedAt: Date,
      acceptedAt: Date,
      paidAt: Date,
      makingAt: Date,
      readyAt: Date,
      dispatchedAt: Date,
      declinedAt: Date,
      expiredAt: Date,
    },
  },
  { timestamps: true },
);
customRequestSchema.index({ createdAt: -1 });

export const CustomRequest: mongoose.Model<any> = mongoose.model("CustomRequest", customRequestSchema);
