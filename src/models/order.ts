import mongoose, { Schema, type InferSchemaType } from "mongoose";

export const ORDER_STATUSES = [
  "pending_confirmation",
  "confirmed",
  "packed",
  "dispatched",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "returning",
  "returned",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "cod_due",
  "awaiting_verification",
  "paid",
  "cod_collected",
  "refund_due",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["cod", "bank", "easypaisa", "jazzcash"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true },
    variantId: { type: Schema.Types.ObjectId, required: true },
    sku: { type: String, required: true },
    title: { type: String, required: true },
    variantLabel: { type: String, default: "" },
    image: { type: String, default: "" },
    slug: { type: String, default: "" },
    unitPrice: { type: Number, required: true },
    unitCost: { type: Number, default: 0 },
    qty: { type: Number, required: true, min: 1 },
    lineTotal: { type: Number, required: true },
    lookId: { type: Schema.Types.ObjectId, default: null },
    /** Snapshot: made after ordering, so this item never touched stock. */
    madeToOrder: { type: Boolean, default: false },
    makingDays: { type: Number, default: null },
    /** Karachi day (YYYY-MM-DD) whose making slots this item uses. */
    makingDay: { type: String, default: "" },
    /** Snapshot of the customer's ten measurements in mm (empty = none). See lib/measurements.ts. */
    measurements: { type: [Number], default: [] },
    /** Pack flow: ticked by the packer. */
    packed: { type: Boolean, default: false },
    /** Return inspection: pending | restocked | written_off */
    inspection: { type: String, enum: ["none", "pending", "restocked", "written_off"], default: "none" },
  },
  { _id: true },
);

const orderSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, required: true, unique: true },
    source: { type: String, enum: ["web", "admin", "instagram", "whatsapp", "other"], default: "web" },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", index: true },
    customer: {
      name: { type: String, required: true },
      phone: { type: String, required: true, index: true }, // E.164
      email: { type: String, default: "" },
      cityId: { type: Schema.Types.ObjectId, default: null },
      city: { type: String, required: true },
      address: { type: String, required: true },
      landmark: { type: String, default: "" },
      note: { type: String, default: "" },
    },
    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    advanceDiscount: { type: Number, default: 0 },
    deliveryFee: { type: Number, required: true },
    total: { type: Number, required: true },
    /** Amount the courier collects at the door. 0 for prepaid. */
    codAmount: { type: Number, required: true },
    coupon: {
      code: { type: String, default: null },
      couponId: { type: Schema.Types.ObjectId, default: null },
      freeDelivery: { type: Boolean, default: false },
    },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    orderStatus: { type: String, enum: ORDER_STATUSES, required: true, index: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true, index: true },
    payment: {
      transactionId: { type: String, default: "" },
      screenshotKey: { type: String, default: "" },
      submittedAt: { type: Date, default: null },
      reviewedAt: { type: Date, default: null },
      rejectReason: { type: String, default: "" },
      refundedAmount: { type: Number, default: 0 },
    },
    courier: {
      name: { type: String, default: "" },
      trackingNumber: { type: String, default: "" },
      trackingUrl: { type: String, default: "" },
    },
    statusTimes: {
      confirmedAt: Date,
      packedAt: Date,
      dispatchedAt: Date,
      outForDeliveryAt: Date,
      deliveredAt: Date,
      cancelledAt: Date,
      returningAt: Date,
      returnedAt: Date,
    },
    cancelReason: { type: String, default: "" },
    /** Customers to call: no reply to the confirmation. */
    callList: {
      added: { type: Boolean, default: false, index: true },
      addedAt: Date,
      outcome: { type: String, default: "" },
      attempts: { type: Number, default: 0 },
    },
    exchangeRequests: {
      type: [
        new Schema(
          {
            reason: String,
            details: String,
            status: { type: String, enum: ["requested", "approved", "declined", "completed"], default: "requested" },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: true },
        ),
      ],
      default: [],
    },
    notes: {
      type: [new Schema({ text: String, by: String, at: { type: Date, default: Date.now } }, { _id: true })],
      default: [],
    },
    tracking: {
      utmSource: String,
      utmMedium: String,
      utmCampaign: String,
      utmContent: String,
      utmTerm: String,
      fbclid: String,
      gclid: String,
      fbp: String,
      fbc: String,
      landingPage: String,
      clientIp: String,
      userAgent: String,
    },
    /** Set on the order made from an accepted custom request (see models/custom.ts). */
    customRequestId: { type: Schema.Types.ObjectId, default: null, index: true },
    /** Custom orders only: the set is made and can be packed. */
    customReady: { type: Boolean, default: false },
    /** Custom orders only: the part paid in advance. The rest (codAmount) is collected on delivery. */
    advanceAmount: { type: Number, default: null },
    /** Shared by the browser pixel and the Conversions API, so Purchase is counted once. */
    purchaseEventId: { type: String, required: true },
    /** Increments on every write: used for optimistic concurrency in transitionOrder. */
    version: { type: Number, default: 0 },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);
orderSchema.index({ createdAt: -1 });
orderSchema.index({ "customer.name": "text", number: "text" });

export const Order: mongoose.Model<any> = mongoose.model("Order", orderSchema);
export type OrderDoc = InferSchemaType<typeof orderSchema> & { _id: mongoose.Types.ObjectId };

/** Permanent history: written by transitionOrder and other order changes. Never edited. */
const orderEventSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, required: true, index: true },
    type: { type: String, required: true }, // status_change | payment_change | edited | note | message | ...
    fromStatus: String,
    toStatus: String,
    fromPayment: String,
    toPayment: String,
    actor: { type: String, default: "system" }, // "system" | "customer" | admin name
    actorId: { type: Schema.Types.ObjectId, default: null },
    note: { type: String, default: "" },
    data: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
export const OrderEvent: mongoose.Model<any> = mongoose.model("OrderEvent", orderEventSchema);

const customerSchema = new Schema(
  {
    phone: { type: String, required: true, unique: true },
    name: { type: String, default: "" },
    email: { type: String, default: "" },
    city: { type: String, default: "" },
    ordersCount: { type: Number, default: 0 },
    deliveredCount: { type: Number, default: 0 },
    returnedCount: { type: Number, default: 0 },
    cancelledCount: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    blocked: { type: Boolean, default: false },
    blockedReason: { type: String, default: "" },
    marketingOptIn: {
      email: { type: Boolean, default: false },
      whatsapp: { type: Boolean, default: false },
    },
    lastOrderAt: Date,
    /** Latest measurements this customer sent with an order (empty = none). */
    measurements: { type: [Number], default: [] },
    measurementsAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const Customer: mongoose.Model<any> = mongoose.model("Customer", customerSchema);

const couponSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    type: { type: String, enum: ["percent", "fixed", "free_delivery"], required: true },
    value: { type: Number, default: 0, min: 0 },
    minSpend: { type: Number, default: 0 },
    maxDiscount: { type: Number, default: null },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    totalLimit: { type: Number, default: null },
    perPhoneLimit: { type: Number, default: null },
    usedCount: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
    note: { type: String, default: "" },
  },
  { timestamps: true },
);
export const Coupon: mongoose.Model<any> = mongoose.model("Coupon", couponSchema);

/** One doc per (coupon, phone): conditional increments enforce per-phone limits under concurrency. */
const couponUsageSchema = new Schema({
  couponId: { type: Schema.Types.ObjectId, required: true },
  phone: { type: String, required: true },
  count: { type: Number, default: 0 },
});
couponUsageSchema.index({ couponId: 1, phone: 1 }, { unique: true });
export const CouponUsage: mongoose.Model<any> = mongoose.model("CouponUsage", couponUsageSchema);

const reviewSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true },
    city: { type: String, default: "" },
    rating: { type: Number, min: 1, max: 5, required: true },
    body: { type: String, default: "" },
    status: { type: String, enum: ["pending", "approved", "removed"], default: "pending", index: true },
    removedReason: { type: String, default: "" },
  },
  { timestamps: true },
);
reviewSchema.index({ orderId: 1, productId: 1 }, { unique: true });
export const Review: mongoose.Model<any> = mongoose.model("Review", reviewSchema);

const citySchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    province: { type: String, default: "" },
    deliveryFee: { type: Number, required: true, min: 0 },
    etaMinDays: { type: Number, default: 2 },
    etaMaxDays: { type: Number, default: 5 },
    codAvailable: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 100 },
  },
  { timestamps: true },
);
export const City: mongoose.Model<any> = mongoose.model("City", citySchema);

/** Ad spend entered by the owner, for profit by campaign. */
const adSpendSchema = new Schema(
  {
    date: { type: String, required: true }, // YYYY-MM-DD Karachi
    campaign: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);
adSpendSchema.index({ date: 1, campaign: 1 }, { unique: true });
export const AdSpend: mongoose.Model<any> = mongoose.model("AdSpend", adSpendSchema);
