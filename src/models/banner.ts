import mongoose, { Schema } from "mongoose";
import { imageSchema } from "./catalog.js";

/**
 * What the home banner shows: three picture layers and up to four featured sets.
 * All layers are drawn on the same 4:5 canvas, so dots are in % of that canvas.
 */
const bannerContentSchema = new Schema(
  {
    sky: { type: imageSchema, default: null },
    woman: { type: imageSchema, default: null },
    /** Seconds each set stays before the next one. */
    intervalSeconds: { type: Number, default: 6, min: 3, max: 20 },
    slides: {
      type: [
        new Schema(
          {
            hand: { type: imageSchema, required: true },
            productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
            variantId: { type: Schema.Types.ObjectId, ref: "Variant", default: null },
            /** One point of light per nail, in % of the hand image. */
            dots: {
              type: [new Schema({ x: { type: Number, min: 0, max: 100, required: true }, y: { type: Number, min: 0, max: 100, required: true } }, { _id: false })],
              default: [],
            },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { _id: false },
);

/** One document (key "home"): the saved draft and what is live on the site. */
const bannerSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "home" },
    draft: { type: bannerContentSchema, default: null },
    live: { type: bannerContentSchema, default: null },
    draftSavedAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const Banner: mongoose.Model<any> = mongoose.model("Banner", bannerSchema);
