import mongoose, { Schema, type InferSchemaType } from "mongoose";

export const imageSchema = new Schema(
  {
    key: { type: String, required: true }, // storage id (Cloudinary public_id or local path)
    url: { type: String, required: true },
    width: Number,
    height: Number,
    alt: { type: String, default: "" },
    /** Variant ids this image belongs to. Empty = all variants. */
    variantIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  { _id: true },
);

const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true },
    parentId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    order: { type: Number, default: 0 },
    hidden: { type: Boolean, default: false },
    description: { type: String, default: "" },
    image: { type: imageSchema, default: null },
    /** Department lets "Men" be added with no code: women | men | ... */
    department: { type: String, default: "women" },
  },
  { timestamps: true },
);
export const Category: mongoose.Model<any> = mongoose.model("Category", categorySchema);
export type CategoryDoc = InferSchemaType<typeof categorySchema> & { _id: mongoose.Types.ObjectId };

/**
 * Attribute groups and their options: occasion, colour, plating, size, stone, …
 * New attributes are added from admin with no code.
 */
const attributeSchema = new Schema(
  {
    key: { type: String, required: true, unique: true }, // occasion | colour | plating | size | ...
    name: { type: String, required: true },
    /** Shown as a filter on listing pages. */
    filterable: { type: Boolean, default: true },
    /** Used to build variants (e.g. colour, ring size). */
    variantAxis: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export const Attribute: mongoose.Model<any> = mongoose.model("Attribute", attributeSchema);

const optionSchema = new Schema(
  {
    attribute: { type: String, required: true, index: true }, // Attribute.key
    name: { type: String, required: true },
    slug: { type: String, required: true },
    order: { type: Number, default: 0 },
    hidden: { type: Boolean, default: false },
    /** Optional swatch hex for colours. */
    swatch: { type: String, default: "" },
    image: { type: imageSchema, default: null },
  },
  { timestamps: true },
);
optionSchema.index({ attribute: 1, slug: 1 }, { unique: true });
export const Option: mongoose.Model<any> = mongoose.model("Option", optionSchema);

const productSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, default: "" },
    department: { type: String, default: "women", index: true },
    categoryIds: { type: [Schema.Types.ObjectId], ref: "Category", default: [], index: true },
    /** attribute key -> option slugs, e.g. { occasion: ["eid","mehndi"], plating: ["gold"], colour: ["green"] } */
    attributes: { type: Map, of: [String], default: {} },
    material: { type: String, default: "" },
    plating: { type: String, default: "" },
    stones: { type: String, default: "" },
    weight: { type: String, default: "" },
    size: { type: String, default: "" },
    boxContents: { type: String, default: "" },
    care: { type: String, default: "" },
    sizeGuide: { type: String, default: "" }, // page slug, e.g. "size-guide"
    images: { type: [imageSchema], default: [] },
    video: { type: imageSchema, default: null },
    vendor: { type: String, default: "" },
    tags: { type: [String], default: [] },
    status: { type: String, enum: ["draft", "published", "scheduled", "archived"], default: "draft", index: true },
    publishAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
    /** Demo products are clearly marked and removed with `npm run remove:demo`. */
    isDemo: { type: Boolean, default: false, index: true },
    /** Pieces suggested in "Complete the look". */
    relatedProductIds: { type: [Schema.Types.ObjectId], default: [] },
    seoTitle: { type: String, default: "" },
    seoDescription: { type: String, default: "" },
    /** Denormalised for listing: min price, availability, search. Kept in sync by catalog service. */
    priceMin: { type: Number, default: 0, index: true },
    priceMax: { type: Number, default: 0 },
    inStock: { type: Boolean, default: false, index: true },
    /**
     * in_stock: sold from counted stock. made_to_order: made after the order,
     * so stock is never checked, reserved or deducted.
     */
    fulfilment: { type: String, enum: ["in_stock", "made_to_order"], default: "in_stock" },
    /** Made to order: whole days from order to ready to ship. */
    makingDays: { type: Number, default: null, min: 1 },
    /** Made to order: most units taken in one Karachi day. null = no limit. */
    dailyCapacity: { type: Number, default: null, min: 1 },
    /** The "custom" size option asks the customer for their measurements. */
    acceptsMeasurements: { type: Boolean, default: false },
    searchText: { type: String, default: "" },
    searchTokens: { type: [String], default: [], index: true },
  },
  { timestamps: true },
);
productSchema.index({ status: 1, publishedAt: -1 });
export const Product: mongoose.Model<any> = mongoose.model("Product", productSchema);
export type ProductDoc = InferSchemaType<typeof productSchema> & { _id: mongoose.Types.ObjectId };

/**
 * Variants live in their own collection so stock can be reserved with one
 * atomic conditional update: { available: { $gte: qty } }.
 * Invariant: available = onHand - reserved, and available >= 0 (enforced by schema + conditional updates).
 */
const variantSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true, index: true },
    sku: { type: String, required: true, unique: true, trim: true },
    /** attribute key -> option slug, e.g. { colour: "green", size: "2-6" } */
    options: { type: Map, of: String, default: {} },
    label: { type: String, default: "" }, // "Green / 2.6"
    price: { type: Number, required: true, min: 0 },
    /** Only when this price was genuinely charged before. */
    compareAtPrice: { type: Number, default: null },
    unitCost: { type: Number, default: 0, min: 0 },
    vendorSku: { type: String, default: "" },
    onHand: { type: Number, default: 0, min: 0 },
    reserved: { type: Number, default: 0, min: 0 },
    available: { type: Number, default: 0, min: 0 },
    /** Returned pieces waiting for inspection: not sellable. */
    awaitingInspection: { type: Number, default: 0, min: 0 },
    lowStockLevel: { type: Number, default: 2, min: 0 },
    lowStockAlertedAt: { type: Date, default: null },
    order: { type: Number, default: 0 },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true },
);
export const Variant: mongoose.Model<any> = mongoose.model("Variant", variantSchema);
export type VariantDoc = InferSchemaType<typeof variantSchema> & { _id: mongoose.Types.ObjectId };

/**
 * Made-to-order units taken per product per Karachi day. One document per
 * (product, day), changed only by conditional updates inside the order
 * transaction, so two orders cannot both take the last slot.
 */
const makingDaySchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  day: { type: String, required: true }, // YYYY-MM-DD Karachi
  used: { type: Number, default: 0, min: 0 },
});
makingDaySchema.index({ productId: 1, day: 1 }, { unique: true });
export const MakingDay: mongoose.Model<any> = mongoose.model("MakingDay", makingDaySchema);

const stockMovementSchema = new Schema(
  {
    variantId: { type: Schema.Types.ObjectId, ref: "Variant", required: true, index: true },
    sku: String,
    /** Changes applied: positive or negative. */
    onHandDelta: { type: Number, default: 0 },
    reservedDelta: { type: Number, default: 0 },
    inspectionDelta: { type: Number, default: 0 },
    reason: {
      type: String,
      enum: [
        "order_reserved",
        "order_released",
        "order_dispatched",
        "order_edited",
        "return_received",
        "return_restocked",
        "return_written_off",
        "received_from_vendor",
        "manual_count",
        "damaged",
        "initial",
      ],
      required: true,
    },
    orderId: { type: Schema.Types.ObjectId, default: null },
    userId: { type: Schema.Types.ObjectId, default: null },
    actorName: { type: String, default: "system" },
    vendor: String,
    unitCost: Number,
    note: String,
    onHandAfter: Number,
    availableAfter: Number,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
export const StockMovement: mongoose.Model<any> = mongoose.model("StockMovement", stockMovementSchema);

const lookSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    image: { type: imageSchema, required: true },
    /** Points of light, positioned in % of the image. */
    points: {
      type: [
        new Schema({
          x: { type: Number, min: 0, max: 100, required: true },
          y: { type: Number, min: 0, max: 100, required: true },
          productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
          variantId: { type: Schema.Types.ObjectId, ref: "Variant", default: null },
        }),
      ],
      default: [],
    },
    active: { type: Boolean, default: true },
    isHome: { type: Boolean, default: false },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);
export const Look: mongoose.Model<any> = mongoose.model("Look", lookSchema);

const collectionSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, default: "" },
    image: { type: imageSchema, default: null },
    type: { type: String, enum: ["manual", "rule"], default: "manual" },
    productIds: { type: [Schema.Types.ObjectId], default: [] },
    rules: {
      categoryIds: { type: [Schema.Types.ObjectId], default: [] },
      attributes: { type: Map, of: [String], default: {} },
      minPrice: { type: Number, default: null },
      maxPrice: { type: Number, default: null },
      tags: { type: [String], default: [] },
    },
    hidden: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export const Collection: mongoose.Model<any> = mongoose.model("Collection", collectionSchema);

/** Old web addresses redirect to new ones automatically. */
const redirectSchema = new Schema(
  {
    from: { type: String, required: true, unique: true },
    to: { type: String, required: true },
  },
  { timestamps: true },
);
export const Redirect: mongoose.Model<any> = mongoose.model("Redirect", redirectSchema);

const backInStockSchema = new Schema(
  {
    variantId: { type: Schema.Types.ObjectId, ref: "Variant", required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    channel: { type: String, enum: ["email", "whatsapp"], required: true },
    contact: { type: String, required: true },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
backInStockSchema.index({ variantId: 1, channel: 1, contact: 1 }, { unique: true });
export const BackInStockRequest: mongoose.Model<any> = mongoose.model("BackInStockRequest", backInStockSchema);
