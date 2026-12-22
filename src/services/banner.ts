import { z } from "zod";
import { badRequest } from "../lib/errors.js";
import { Banner, Product, Variant } from "../models/index.js";
import { publicCard } from "./catalog.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);

const imageSchema = z.object({
  _id: objectId.optional(),
  key: z.string().max(300),
  url: z.string().max(600).refine((v) => /^https?:\/\/\S+$/.test(v) || /^\/demo\/[a-z0-9-]+\.webp$/.test(v), "Not a valid image address"),
  width: z.number().int().optional().nullable(),
  height: z.number().int().optional().nullable(),
  alt: z.string().max(200).default(""),
  variantIds: z.array(objectId).default([]),
});

export const MAX_BANNER_SETS = 4;
export const MAX_BANNER_DOTS = 10;

export const bannerContentSchema = z.object({
  sky: imageSchema.nullable().default(null),
  woman: imageSchema.nullable().default(null),
  intervalSeconds: z.number().int().min(3, "Each set should stay at least 3 seconds.").max(20, "Each set can stay at most 20 seconds.").default(6),
  slides: z
    .array(
      z.object({
        hand: imageSchema,
        productId: objectId,
        variantId: objectId.nullish(),
        dots: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).max(MAX_BANNER_DOTS, "A hand has ten nails: ten dots at most."),
      }),
    )
    .max(MAX_BANNER_SETS, "The banner shows at most four sets.")
    .default([]),
});
export type BannerContent = z.infer<typeof bannerContentSchema>;

const pic = (i: any) => (i?.url ? { url: i.url, alt: i.alt || "", width: i.width ?? undefined, height: i.height ?? undefined } : null);

/** What the home page shows. With nothing published the store draws its placeholder. */
export async function getPublicBanner() {
  const doc = await Banner.findOne({ key: "home" }).lean();
  const live = doc?.live;
  if (!live) return { sky: null, woman: null, intervalSeconds: 6, slides: [] };

  const slides: any[] = live.slides ?? [];
  const products = await Product.find({ _id: { $in: slides.map((s) => s.productId) }, status: "published" }).lean();
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, archived: false }).sort({ order: 1 }).lean();

  return {
    sky: pic(live.sky),
    woman: pic(live.woman),
    intervalSeconds: live.intervalSeconds ?? 6,
    // A set that is no longer on sale leaves the banner by itself.
    slides: slides
      .map((s) => {
        const p = products.find((x) => String(x._id) === String(s.productId));
        if (!p) return null;
        const own = variants.filter((x) => String(x.productId) === String(p._id));
        const v = (s.variantId && own.find((x) => String(x._id) === String(s.variantId))) || own.find((x) => x.available > 0) || own[0];
        return {
          hand: pic(s.hand),
          dots: (s.dots ?? []).map((d: any) => ({ x: d.x, y: d.y })),
          product: publicCard(p),
          variantId: v ? String(v._id) : null,
          price: v?.price ?? p.priceMin,
          available: !!v && v.available > 0,
        };
      })
      .filter(Boolean),
  };
}

/** The saved draft for the admin editor, with each set's product name. */
export async function getAdminBanner() {
  const doc = await Banner.findOne({ key: "home" }).lean();
  const draft = doc?.draft ?? doc?.live ?? null;
  const slides: any[] = draft?.slides ?? [];
  const products = await Product.find({ _id: { $in: slides.map((s) => s.productId) } }).select("title slug images status priceMin").lean();
  return {
    draft: {
      sky: draft?.sky ?? null,
      woman: draft?.woman ?? null,
      intervalSeconds: draft?.intervalSeconds ?? 6,
      slides: slides.map((s) => {
        const p = products.find((x) => String(x._id) === String(s.productId));
        return {
          hand: s.hand,
          productId: String(s.productId),
          variantId: s.variantId ? String(s.variantId) : null,
          dots: (s.dots ?? []).map((d: any) => ({ x: d.x, y: d.y })),
          product: p ? { title: p.title, slug: p.slug, image: p.images?.[0]?.url ?? "", status: p.status, priceMin: p.priceMin ?? 0 } : null,
        };
      }),
    },
    publishedAt: doc?.publishedAt ?? null,
    hasUnpublished: !!doc?.draftSavedAt && (!doc.publishedAt || new Date(doc.draftSavedAt).getTime() > new Date(doc.publishedAt).getTime()),
  };
}

/** Save the draft; with `publish` the same content also goes live. */
export async function saveBanner(content: BannerContent, publish: boolean) {
  const ids = [...new Set(content.slides.map((s) => s.productId))];
  const found = await Product.countDocuments({ _id: { $in: ids } });
  if (found !== ids.length) throw badRequest("missing_product", "One of the sets is linked to a product that no longer exists. Choose another product for it.");
  const now = new Date();
  await Banner.findOneAndUpdate(
    { key: "home" },
    { $set: { draft: content, draftSavedAt: now, ...(publish ? { live: content, publishedAt: now } : {}) } },
    { upsert: true, runValidators: true },
  );
  return getAdminBanner();
}
