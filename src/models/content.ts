import mongoose, { Schema } from "mongoose";

export const HOME_SECTION_TYPES = [
  "hero_look",
  "categories",
  "new_arrivals",
  "occasions",
  "price_collection",
  "collection",
  "brand_story",
  "promises",
  "reviews",
] as const;

/** Single settings document (key = "main"). Everything the owner tunes without code. */
const settingsSchema = new Schema(
  {
    key: { type: String, default: "main", unique: true },
    business: {
      name: { type: String, default: "Das Sitare" },
      legalName: { type: String, default: "" },
      phone: { type: String, default: "" },
      whatsapp: { type: String, default: "" }, // E.164
      email: { type: String, default: "hello@dassitare.com" },
      address: { type: String, default: "" },
      instagram: { type: String, default: "" },
      facebook: { type: String, default: "" },
      returnAddress: { type: String, default: "" },
    },
    delivery: {
      defaultFee: { type: Number, default: 250 },
      freeDeliveryThreshold: { type: Number, default: 3000 },
      defaultEtaMinDays: { type: Number, default: 2 },
      defaultEtaMaxDays: { type: Number, default: 5 },
      /** What the courier charges YOU per parcel (for profit reports). */
      courierCostPerParcel: { type: Number, default: 0 },
      /** What a returned parcel costs you in courier charges. */
      returnCostPerParcel: { type: Number, default: 0 },
    },
    payments: {
      codEnabled: { type: Boolean, default: true },
      codMaxOrder: { type: Number, default: 25000 },
      advanceDiscountPercent: { type: Number, default: 5, min: 0, max: 50 },
      accounts: {
        type: [
          new Schema(
            {
              method: { type: String, enum: ["bank", "easypaisa", "jazzcash"], required: true },
              title: { type: String, required: true },
              accountName: { type: String, default: "" },
              accountNumber: { type: String, default: "" },
              iban: { type: String, default: "" },
              instructions: { type: String, default: "" },
              enabled: { type: Boolean, default: true },
            },
            { _id: true },
          ),
        ],
        default: [],
      },
    },
    messaging: {
      reminder1Hours: { type: Number, default: 3 },
      reminder2Hours: { type: Number, default: 20 },
      autoCancelHours: { type: Number, default: 48 },
      quietStartHour: { type: Number, default: 9 },
      quietEndHour: { type: Number, default: 21 },
      reviewRequestDays: { type: Number, default: 5 },
      dailySummaryHour: { type: Number, default: 9 },
      /** Optional overrides of message text, keyed by template name. */
      textOverrides: { type: Map, of: String, default: {} },
    },
    alerts: {
      emails: { type: [String], default: [] },
      /** alert name -> enabled */
      enabled: {
        type: Map,
        of: Boolean,
        default: {},
      },
    },
    exchange: {
      windowDays: { type: Number, default: 7 },
    },
    announcement: {
      text: { type: String, default: "" },
      link: { type: String, default: "" },
      active: { type: Boolean, default: false },
    },
    homeSections: {
      type: [
        new Schema(
          {
            type: { type: String, enum: HOME_SECTION_TYPES, required: true },
            enabled: { type: Boolean, default: true },
            title: { type: String, default: "" },
            subtitle: { type: String, default: "" },
            /** Section-specific config, e.g. { maxPrice: 1500 } or { collectionSlug: "..." }. */
            config: { type: Schema.Types.Mixed, default: {} },
          },
          { _id: true },
        ),
      ],
      default: [],
    },
    menu: {
      type: [new Schema({ label: String, href: String }, { _id: true })],
      default: [],
    },
    footerMenu: {
      type: [new Schema({ label: String, href: String }, { _id: true })],
      default: [],
    },
    tracking: {
      metaPixelId: { type: String, default: "" },
    },
    stock: {
      defaultLowStockLevel: { type: Number, default: 2 },
    },
    /**
     * The owner's own values for the info pages (see services/shop-facts.ts).
     * Empty by default: a page line that needs an empty fact is left out.
     */
    facts: {
      aboutUs: { type: String, default: "" },
      hours: { type: String, default: "" },
      glueHoldSeconds: { type: String, default: "" },
      soakMinutes: { type: String, default: "" },
      wearTimeTabs: { type: String, default: "" },
      wearTimeGlue: { type: String, default: "" },
      deliveryMajorDays: { type: String, default: "" },
      deliveryOtherDays: { type: String, default: "" },
      returnCourierPolicy: { type: String, default: "" },
      codRefundPolicy: { type: String, default: "" },
      taxWording: { type: String, default: "" },
      sizeChart: {
        unit: { type: String, default: "mm" },
        columns: { type: [String], default: ["Thumb", "Index", "Middle", "Ring", "Little"] },
        rows: {
          type: [new Schema({ label: { type: String, default: "" }, values: { type: [String], default: [] } }, { _id: false })],
          default: () => ["XS", "S", "M", "L"].map((label) => ({ label, values: [] })),
        },
      },
    },
    /** "Design your own" custom orders. */
    custom: {
      enabled: { type: Boolean, default: true },
      /** Fewest days between a request and the date it can be needed by. */
      minMakingDays: { type: Number, default: 7 },
      /** How long a quote stays open, unless changed on the quote itself. */
      quoteExpiryDays: { type: Number, default: 3 },
      standardSizes: { type: [String], default: ["XS", "S", "M", "L"] },
    },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, default: "We're polishing a few things. Back very soon." },
  },
  { timestamps: true, minimize: false },
);
export const Settings: mongoose.Model<any> = mongoose.model("Settings", settingsSchema);

/** Policy and info pages, editable in admin. Body is Markdown. */
const pageSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    seoDescription: { type: String, default: "" },
    /** Drafted by the system: the owner must review before launch. */
    needsReview: { type: Boolean, default: true },
    published: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const Page: mongoose.Model<any> = mongoose.model("Page", pageSchema);

const faqSchema = new Schema(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
    group: { type: String, default: "General" },
    order: { type: Number, default: 0 },
    published: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const FaqItem: mongoose.Model<any> = mongoose.model("FaqItem", faqSchema);
