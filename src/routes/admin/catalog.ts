import { Router } from "express";
import type { RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { actorOf, h, requireAdmin } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { slugify, uniqueSlug } from "../../lib/slug.js";
import { Attribute, Category, Collection, Look, Option, Product, StockMovement, Variant } from "../../models/index.js";
import {
  addRedirect,
  bulkUpdateProducts,
  createCategory,
  createProduct,
  deleteCategory,
  duplicateProduct,
  generateVariantCombos,
  getAdminProduct,
  getPublicProduct,
  moveProducts,
  refreshProductDerived,
  reorderCategories,
  updateCategory,
  updateProduct,
} from "../../services/catalog.js";
import { processAndStoreImage, storeProductVideo, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES } from "../../services/images.js";
import { adjustStock } from "../../services/stock.js";
import { getStorage } from "../../integrations/storage/index.js";
import { importProductsCsv } from "../../services/csv-import.js";

export const adminCatalogRouter = Router();
adminCatalogRouter.use(requireAdmin());

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 20 } });
const videoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VIDEO_BYTES, files: 1 } }).single("file");
/** One video file, with its own "too large" message (the shared one talks about photos). */
const oneVideo: RequestHandler = (req, res, next) =>
  videoUpload(req, res, (err: unknown) =>
    next((err as { code?: string } | undefined)?.code === "LIMIT_FILE_SIZE" ? badRequest("too_large", "That video is over 30 MB. Trim it or choose a shorter one.") : err),
  );
const uploadLimit = rateLimit({ name: "admin_upload", windowMs: 60_000, max: 120 });

const imageSchema = z.object({
  _id: objectId.optional(),
  key: z.string().max(300),
  // Demo photographs are files on the storefront itself, so their address starts with /demo/.
  url: z.string().max(600).refine((v) => /^https?:\/\/\S+$/.test(v) || /^\/demo\/[a-z0-9-]+\.webp$/.test(v), "Not a valid image address"),
  width: z.number().int().optional().nullable(),
  height: z.number().int().optional().nullable(),
  alt: z.string().max(200).default(""),
  variantIds: z.array(objectId).default([]),
});

const variantSchema = z.object({
  _id: objectId.optional(),
  sku: z.string().trim().min(2, "Every variant needs a SKU.").max(40).regex(/^[A-Za-z0-9_-]+$/, "SKU: letters, numbers, - and _ only."),
  options: z.record(z.string(), z.string().max(60)).default({}),
  label: z.string().max(100).optional(),
  price: z.number().int("Prices are whole rupees.").min(0),
  compareAtPrice: z.number().int().min(0).nullish(),
  unitCost: z.number().int().min(0).optional(),
  vendorSku: z.string().max(60).optional(),
  lowStockLevel: z.number().int().min(0).max(1000).optional(),
  initialStock: z.number().int().min(0).max(100000).optional(),
});

const productSchema = z.object({
  title: z.string().trim().min(2, "Give the piece a name.").max(140),
  slug: z.string().trim().max(90).optional(),
  description: z.string().max(5000).optional(),
  department: z.string().trim().max(40).optional(),
  categoryIds: z.array(objectId).optional(),
  attributes: z.record(z.string().regex(/^[a-z0-9_-]{1,40}$/), z.array(z.string().max(60))).optional(),
  material: z.string().max(200).optional(),
  plating: z.string().max(100).optional(),
  stones: z.string().max(200).optional(),
  weight: z.string().max(60).optional(),
  size: z.string().max(200).optional(),
  boxContents: z.string().max(300).optional(),
  care: z.string().max(1000).optional(),
  sizeGuide: z.string().max(60).optional(),
  vendor: z.string().max(100).optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  status: z.enum(["draft", "published", "scheduled", "archived"]).optional(),
  publishAt: z.string().datetime().nullish(),
  relatedProductIds: z.array(objectId).max(8).optional(),
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(170).optional(),
  images: z.array(imageSchema).max(30).optional(),
  video: imageSchema.nullish(),
  fulfilment: z.enum(["in_stock", "made_to_order"]).optional(),
  makingDays: z.number().int("Making time is in whole days.").min(1, "Making time must be at least 1 day.").max(120).nullish(),
  dailyCapacity: z.number().int().min(1, "The daily limit must be at least 1. Leave it empty for no limit.").max(1000).nullish(),
  acceptsMeasurements: z.boolean().optional(),
  variants: z.array(variantSchema).max(100).optional(),
});

/* ----------------------------- Products ----------------------------- */

adminCatalogRouter.get(
  "/products",
  h(async (req, res) => {
    const q = z
      .object({ q: z.string().trim().max(80).optional(), status: z.string().max(40).optional(), category: objectId.optional(), page: z.coerce.number().int().min(1).default(1), perPage: z.coerce.number().int().min(1).max(100).default(40) })
      .parse(req.query);
    const filter: any = {};
    if (q.status) filter.status = q.status;
    else filter.status = { $ne: "archived" };
    if (q.category) filter.categoryIds = q.category;
    if (q.q) {
      const skuMatch = await Variant.find({ sku: { $regex: `^${q.q.toUpperCase().replace(/[^A-Z0-9_-]/g, "")}` } }).select("productId").limit(50).lean();
      filter.$or = [{ title: { $regex: q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { _id: { $in: skuMatch.map((v) => v.productId) } }];
    }
    const [products, total] = await Promise.all([
      Product.find(filter).sort({ updatedAt: -1 }).skip((q.page - 1) * q.perPage).limit(q.perPage).lean(),
      Product.countDocuments(filter),
    ]);
    const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, archived: false }).lean();
    res.json({
      products: products.map((p) => {
        const vs = variants.filter((v) => String(v.productId) === String(p._id));
        return {
          id: String(p._id),
          title: p.title,
          slug: p.slug,
          status: p.status,
          publishAt: p.publishAt,
          image: p.images[0]?.url ?? "",
          priceMin: p.priceMin,
          priceMax: p.priceMax,
          variants: vs.length,
          available: vs.reduce((s, v) => s + v.available, 0),
          reserved: vs.reduce((s, v) => s + v.reserved, 0),
          fulfilment: p.fulfilment ?? "in_stock",
          isDemo: p.isDemo,
          updatedAt: p.updatedAt,
        };
      }),
      total,
      pages: Math.max(1, Math.ceil(total / q.perPage)),
    });
  }),
);

adminCatalogRouter.post("/products", h(async (req, res) => res.status(201).json(await createProduct(productSchema.parse(req.body) as any, actorOf(req)))));
adminCatalogRouter.get("/products/:id", h(async (req, res) => res.json(await getAdminProduct(objectId.parse(req.params.id)))));
adminCatalogRouter.put("/products/:id", h(async (req, res) => res.json(await updateProduct(objectId.parse(req.params.id), productSchema.partial().parse(req.body) as any, actorOf(req)))));
adminCatalogRouter.post("/products/:id/duplicate", h(async (req, res) => res.status(201).json(await duplicateProduct(objectId.parse(req.params.id), actorOf(req)))));

/** Live preview: the product exactly as the store will show it, even if draft. */
adminCatalogRouter.get(
  "/products/:id/preview",
  h(async (req, res) => {
    const p = await Product.findById(objectId.parse(req.params.id)).select("slug status").lean();
    if (!p) throw notFound();
    const data = await getPublicProduct(p.slug, { preview: true });
    res.json({ ...data, previewStatus: p.status });
  }),
);

adminCatalogRouter.post(
  "/products/bulk",
  h(async (req, res) => {
    const b = z
      .object({
        ids: z.array(objectId).min(1).max(500),
        status: z.enum(["draft", "published", "archived"]).optional(),
        categoryId: objectId.optional(),
        addCategory: z.boolean().optional(),
        priceAdjust: z.object({ type: z.enum(["set", "percent", "amount"]), value: z.number() }).optional(),
      })
      .parse(req.body);
    res.json(await bulkUpdateProducts(b.ids, b));
  }),
);

adminCatalogRouter.post(
  "/products/variants/generate",
  h(async (req, res) => {
    const b = z.object({ axes: z.record(z.string(), z.array(z.string().max(60)).max(30)), skuPrefix: z.string().max(20).default("DS"), price: z.number().int().min(0).default(0) }).parse(req.body);
    const names = new Map((await Option.find({}).lean()).map((o) => [o.slug, o.name]));
    const combos = generateVariantCombos(b.axes);
    res.json({
      variants: combos.map((c) => ({
        options: c,
        label: Object.values(c).map((s) => names.get(s) ?? s).join(" / "),
        sku: `${b.skuPrefix}-${Object.values(c).map((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)).join("-")}`,
        price: b.price,
      })),
    });
  }),
);

/**
 * Upload many images at once (phone or computer). Each file is checked,
 * re-encoded and centre-cropped to 4:5; per-file results let the UI retry failures.
 */
adminCatalogRouter.post(
  "/uploads/images",
  uploadLimit,
  upload.array("files", 20),
  h(async (req, res) => {
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (!files.length) throw badRequest("no_files", "Choose at least one image.");
    const folder = z.enum(["products", "categories", "looks", "options"]).default("products").parse(req.body?.folder);
    const crop = folder === "products";
    const results = [];
    for (const f of files) {
      try {
        const stored = await processAndStoreImage(f.buffer, { folder, aspect45: crop && folder === "products" });
        results.push({ ok: true, name: f.originalname, image: { key: stored.key, url: stored.url, width: stored.width, height: stored.height, alt: "", variantIds: [] } });
      } catch (e: any) {
        results.push({ ok: false, name: f.originalname, error: e?.message ?? "Upload failed" });
      }
    }
    res.json({ results });
  }),
);

/** Re-crop an uploaded image to 4:5 from the original crop box (fractions). */
adminCatalogRouter.post(
  "/uploads/images/crop",
  uploadLimit,
  upload.single("file"),
  h(async (req, res) => {
    if (!req.file) throw badRequest("no_file", "Choose an image.");
    const crop = z
      .object({ x: z.coerce.number().min(0).max(1), y: z.coerce.number().min(0).max(1), width: z.coerce.number().min(0.05).max(1), height: z.coerce.number().min(0.05).max(1) })
      .parse(req.body);
    const stored = await processAndStoreImage(req.file.buffer, { folder: "products", crop });
    res.json({ image: { key: stored.key, url: stored.url, width: stored.width, height: stored.height, alt: "", variantIds: [] } });
  }),
);

adminCatalogRouter.delete(
  "/uploads/images",
  h(async (req, res) => {
    const { key } = z.object({ key: z.string().max(300) }).parse(req.body);
    const used = await Product.exists({ "images.key": key });
    if (!used) await getStorage().remove(key).catch(() => undefined);
    res.json({ ok: true, kept: !!used });
  }),
);

/** One short video for a product: MP4 or WebM, up to 30 MB. Saved on the product when the product is saved. */
adminCatalogRouter.post(
  "/uploads/video",
  uploadLimit,
  oneVideo,
  h(async (req, res) => {
    if (!req.file) throw badRequest("no_file", "Choose a video.");
    const stored = await storeProductVideo(req.file.buffer);
    res.json({ video: { key: stored.key, url: stored.url, width: stored.width ?? null, height: stored.height ?? null, alt: "", variantIds: [] } });
  }),
);

/** Delete an uploaded video, unless a saved product still shows it. */
adminCatalogRouter.delete(
  "/uploads/video",
  h(async (req, res) => {
    const { key } = z.object({ key: z.string().max(300) }).parse(req.body);
    const used = await Product.exists({ "video.key": key });
    if (!used) await getStorage().remove(key, { video: true }).catch(() => undefined);
    res.json({ ok: true, kept: !!used });
  }),
);

adminCatalogRouter.post(
  "/products/import/csv",
  upload.single("file"),
  h(async (req, res) => {
    if (!req.file) throw badRequest("no_file", "Choose a CSV file.");
    const commit = req.body?.commit === "true";
    res.json(await importProductsCsv(req.file.buffer.toString("utf8"), commit, actorOf(req)));
  }),
);

/* ----------------------------- Stock ----------------------------- */

adminCatalogRouter.get(
  "/stock",
  h(async (req, res) => {
    const q = z.object({ q: z.string().trim().max(80).optional(), low: z.enum(["1"]).optional(), stocked: z.enum(["1"]).optional() }).parse(req.query);
    // Made-to-order pieces have no stock to count: stocked=1 (the stock screen) and low=1 leave them out.
    // The piece picker for orders asks without it, so they can still be added to an order.
    const made = await Product.find({ fulfilment: "made_to_order" }).select("_id").lean();
    const filter: any = { archived: false };
    if (q.stocked || q.low) filter.productId = { $nin: made.map((p) => p._id) };
    if (q.low) filter.$expr = { $lte: ["$available", "$lowStockLevel"] };
    if (q.q) {
      const re = q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const ps = await Product.find({ title: { $regex: re, $options: "i" } }).select("_id").limit(200).lean();
      filter.$or = [{ sku: { $regex: re.toUpperCase() } }, { productId: { $in: ps.map((p) => p._id) } }];
    }
    const variants = await Variant.find(filter).sort({ available: 1 }).limit(300).lean();
    const products = await Product.find({ _id: { $in: variants.map((v) => v.productId) } }).select("title images vendor status").lean();
    res.json({
      variants: variants.map((v) => {
        const p = products.find((x) => String(x._id) === String(v.productId));
        return {
          id: String(v._id),
          productId: String(v.productId),
          title: p?.title ?? "",
          image: p?.images[0]?.url ?? "",
          vendor: p?.vendor ?? "",
          status: p?.status,
          sku: v.sku,
          label: v.label,
          onHand: v.onHand,
          reserved: v.reserved,
          available: v.available,
          awaitingInspection: v.awaitingInspection,
          lowStockLevel: v.lowStockLevel,
          unitCost: v.unitCost,
          madeToOrder: made.some((m) => String(m._id) === String(v.productId)),
          low: v.available <= v.lowStockLevel,
        };
      }),
    });
  }),
);

/**
 * Count many pieces at once. Each line goes through the stock service like a
 * single count, so every change is in the history with the reason and the person.
 * One bad line never stops the rest: the answer says what happened to each.
 * (Registered before "/stock/:variantId" so "bulk" is not read as an id.)
 */
adminCatalogRouter.post(
  "/stock/bulk",
  h(async (req, res) => {
    const b = z
      .object({
        note: z.string().trim().min(1, "Say why the counts changed.").max(300),
        items: z.array(z.object({ variantId: objectId, onHand: z.number().int().min(0).max(100000) })).min(1).max(300),
      })
      .parse(req.body);
    const ids = b.items.map((i) => i.variantId);
    const variants = await Variant.find({ _id: { $in: ids } }).select("productId archived").lean();
    const made = await Product.find({ _id: { $in: variants.map((v) => v.productId) }, fulfilment: "made_to_order" }).select("_id").lean();
    const madeIds = new Set(made.map((p) => String(p._id)));
    const touched = new Set<string>();
    const results: { variantId: string; ok: boolean; error?: string; onHand?: number; reserved?: number; available?: number }[] = [];
    for (const item of b.items) {
      const found = variants.find((v) => String(v._id) === item.variantId);
      try {
        if (!found || found.archived) throw badRequest("not_found", "This piece no longer exists.");
        if (madeIds.has(String(found.productId))) throw badRequest("made_to_order", "This piece is made to order, so it has no stock to count.");
        const v = await adjustStock(item.variantId, { type: "set", onHand: item.onHand }, actorOf(req), b.note);
        touched.add(String(v.productId));
        results.push({ variantId: item.variantId, ok: true, onHand: v.onHand, reserved: v.reserved, available: v.available });
      } catch (e: any) {
        const known = typeof e?.status === "number" && e.status < 500;
        results.push({ variantId: item.variantId, ok: false, error: known ? e.message : "This one couldn't be saved. Please try again." });
      }
    }
    for (const productId of touched) await refreshProductDerived(productId);
    res.json({ results, saved: results.filter((r) => r.ok).length });
  }),
);

adminCatalogRouter.post(
  "/stock/:variantId",
  h(async (req, res) => {
    const id = objectId.parse(req.params.variantId);
    const b = z
      .discriminatedUnion("type", [
        z.object({ type: z.literal("set"), onHand: z.number().int().min(0).max(100000), note: z.string().max(300).default("Stock count") }),
        z.object({ type: z.literal("receive"), qty: z.number().int().min(1).max(100000), unitCost: z.number().int().min(0).optional(), vendor: z.string().max(100).optional(), note: z.string().max(300).default("Received from vendor") }),
        z.object({ type: z.literal("damaged"), qty: z.number().int().min(1).max(100000), note: z.string().max(300).default("Damaged") }),
      ])
      .parse(req.body);
    const v = await adjustStock(id, b as any, actorOf(req), b.note);
    await refreshProductDerived(String(v.productId));
    res.json({ variant: { id: String(v._id), onHand: v.onHand, reserved: v.reserved, available: v.available } });
  }),
);

adminCatalogRouter.put(
  "/stock/:variantId/low-level",
  h(async (req, res) => {
    const { lowStockLevel } = z.object({ lowStockLevel: z.number().int().min(0).max(1000) }).parse(req.body);
    await Variant.updateOne({ _id: objectId.parse(req.params.variantId) }, { $set: { lowStockLevel, lowStockAlertedAt: null } });
    res.json({ ok: true });
  }),
);

adminCatalogRouter.get(
  "/stock/:variantId/history",
  h(async (req, res) => {
    const moves = await StockMovement.find({ variantId: objectId.parse(req.params.variantId) }).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ movements: moves });
  }),
);

/* ----------------------------- Categories ----------------------------- */

const categorySchema = z.object({
  name: z.string().trim().min(1, "Give the category a name.").max(60),
  slug: z.string().trim().max(80).optional(),
  parentId: objectId.nullish(),
  hidden: z.boolean().optional(),
  description: z.string().max(1000).optional(),
  department: z.string().trim().max(40).optional(),
  image: imageSchema.nullish(),
});

adminCatalogRouter.get(
  "/categories",
  h(async (_req, res) => {
    const cats = await Category.find({}).sort({ order: 1 }).lean();
    const counts = await Product.aggregate([{ $match: { status: { $ne: "archived" } } }, { $unwind: "$categoryIds" }, { $group: { _id: "$categoryIds", n: { $sum: 1 } } }]);
    res.json({ categories: cats.map((c) => ({ ...c, id: String(c._id), productCount: counts.find((x) => String(x._id) === String(c._id))?.n ?? 0 })) });
  }),
);
adminCatalogRouter.post("/categories", h(async (req, res) => res.status(201).json(await createCategory(categorySchema.parse(req.body)))));
adminCatalogRouter.put("/categories/:id", h(async (req, res) => res.json(await updateCategory(objectId.parse(req.params.id), categorySchema.partial().parse(req.body)))));
adminCatalogRouter.delete("/categories/:id", h(async (req, res) => res.json(await deleteCategory(objectId.parse(req.params.id)))));
adminCatalogRouter.post("/categories/reorder", h(async (req, res) => { await reorderCategories(z.object({ ids: z.array(objectId) }).parse(req.body).ids); res.json({ ok: true }); }));
adminCatalogRouter.post(
  "/categories/:id/move-products",
  h(async (req, res) => {
    const { toCategoryId } = z.object({ toCategoryId: objectId }).parse(req.body);
    await moveProducts(objectId.parse(req.params.id), toCategoryId);
    res.json({ ok: true });
  }),
);

/* ----------------------------- Attributes & options ----------------------------- */

adminCatalogRouter.get(
  "/attributes",
  h(async (_req, res) => {
    const [attributes, options] = await Promise.all([Attribute.find({}).sort({ order: 1 }).lean(), Option.find({}).sort({ order: 1 }).lean()]);
    res.json({ attributes: attributes.map((a) => ({ ...a, id: String(a._id), options: options.filter((o) => o.attribute === a.key).map((o) => ({ ...o, id: String(o._id) })) })) });
  }),
);

adminCatalogRouter.post(
  "/attributes",
  h(async (req, res) => {
    const b = z.object({ name: z.string().trim().min(1).max(40), filterable: z.boolean().default(true), variantAxis: z.boolean().default(false) }).parse(req.body);
    const key = await uniqueSlug(b.name, async (s) => !!(await Attribute.exists({ key: s })));
    const order = await Attribute.countDocuments();
    res.status(201).json(await Attribute.create({ ...b, key: key.replace(/-/g, "_"), order }));
  }),
);

adminCatalogRouter.put(
  "/attributes/:id",
  h(async (req, res) => {
    const b = z.object({ name: z.string().trim().min(1).max(40).optional(), filterable: z.boolean().optional(), variantAxis: z.boolean().optional(), order: z.number().int().optional() }).parse(req.body);
    res.json(await Attribute.findByIdAndUpdate(objectId.parse(req.params.id), { $set: b }, { returnDocument: "after" }));
  }),
);

adminCatalogRouter.post(
  "/options",
  h(async (req, res) => {
    const b = z.object({ attribute: z.string().max(40), name: z.string().trim().min(1).max(60), swatch: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).default(""), image: imageSchema.nullish() }).parse(req.body);
    if (!(await Attribute.exists({ key: b.attribute }))) throw badRequest("no_attribute", "That attribute doesn't exist.");
    const slug = await uniqueSlug(b.name, async (s) => !!(await Option.exists({ attribute: b.attribute, slug: s })));
    const order = await Option.countDocuments({ attribute: b.attribute });
    res.status(201).json(await Option.create({ ...b, slug, order }));
  }),
);

adminCatalogRouter.put(
  "/options/:id",
  h(async (req, res) => {
    const b = z.object({ name: z.string().trim().min(1).max(60).optional(), swatch: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional(), hidden: z.boolean().optional(), order: z.number().int().optional(), image: imageSchema.nullish() }).parse(req.body);
    res.json(await Option.findByIdAndUpdate(objectId.parse(req.params.id), { $set: b }, { returnDocument: "after" }));
  }),
);

adminCatalogRouter.delete(
  "/options/:id",
  h(async (req, res) => {
    const o = await Option.findById(objectId.parse(req.params.id));
    if (!o) throw notFound();
    const used = await Product.countDocuments({ [`attributes.${o.attribute}`]: o.slug });
    const usedV = await Variant.countDocuments({ [`options.${o.attribute}`]: o.slug, archived: false });
    if (used || usedV) throw badRequest("in_use", `${used + usedV} product(s) use "${o.name}". Hide it instead, or remove it from those products first.`);
    await o.deleteOne();
    res.json({ ok: true });
  }),
);

/* ----------------------------- Looks ----------------------------- */

const lookSchema = z.object({
  name: z.string().trim().min(1).max(80),
  image: imageSchema,
  points: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), productId: objectId, variantId: objectId.nullish() })).max(12),
  active: z.boolean().default(true),
  isHome: z.boolean().default(false),
});

adminCatalogRouter.get(
  "/looks",
  h(async (_req, res) => {
    const looks = await Look.find({}).sort({ updatedAt: -1 }).lean();
    const ps = await Product.find({ _id: { $in: looks.flatMap((l) => l.points.map((p: any) => p.productId)) } }).select("title images").lean();
    res.json({
      looks: looks.map((l) => ({
        ...l,
        id: String(l._id),
        points: l.points.map((pt: any) => ({ ...pt, product: ps.find((p) => String(p._id) === String(pt.productId)) ? { title: ps.find((p) => String(p._id) === String(pt.productId))!.title, image: ps.find((p) => String(p._id) === String(pt.productId))!.images[0]?.url } : null })),
      })),
    });
  }),
);

adminCatalogRouter.post(
  "/looks",
  h(async (req, res) => {
    const b = lookSchema.parse(req.body);
    const slug = await uniqueSlug(b.name, async (s) => !!(await Look.exists({ slug: s })));
    if (b.isHome) await Look.updateMany({}, { $set: { isHome: false } });
    res.status(201).json(await Look.create({ ...b, slug }));
  }),
);

adminCatalogRouter.put(
  "/looks/:id",
  h(async (req, res) => {
    const b = lookSchema.partial().parse(req.body);
    if (b.isHome) await Look.updateMany({}, { $set: { isHome: false } });
    res.json(await Look.findByIdAndUpdate(objectId.parse(req.params.id), { $set: b }, { returnDocument: "after" }));
  }),
);

adminCatalogRouter.delete(
  "/looks/:id",
  h(async (req, res) => {
    await Look.deleteOne({ _id: objectId.parse(req.params.id) });
    res.json({ ok: true });
  }),
);

/* ----------------------------- Collections ----------------------------- */

const collectionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().max(80).optional(),
  description: z.string().max(1000).optional(),
  image: imageSchema.nullish(),
  type: z.enum(["manual", "rule"]),
  productIds: z.array(objectId).max(500).default([]),
  rules: z
    .object({
      categoryIds: z.array(objectId).default([]),
      attributes: z.record(z.string(), z.array(z.string())).default({}),
      minPrice: z.number().int().min(0).nullish(),
      maxPrice: z.number().int().min(0).nullish(),
      tags: z.array(z.string()).default([]),
    })
    .optional(),
  hidden: z.boolean().default(false),
});

adminCatalogRouter.get("/collections", h(async (_req, res) => res.json({ collections: (await Collection.find({}).sort({ order: 1 }).lean()).map((c) => ({ ...c, id: String(c._id) })) })));
adminCatalogRouter.post(
  "/collections",
  h(async (req, res) => {
    const b = collectionSchema.parse(req.body);
    const slug = await uniqueSlug(b.slug || b.name, async (s) => !!(await Collection.exists({ slug: s })));
    res.status(201).json(await Collection.create({ ...b, slug }));
  }),
);
adminCatalogRouter.put(
  "/collections/:id",
  h(async (req, res) => {
    const b = collectionSchema.partial().parse(req.body);
    const c = await Collection.findById(objectId.parse(req.params.id));
    if (!c) throw notFound();
    const old = c.slug;
    if (b.slug && slugify(b.slug) !== old) {
      b.slug = await uniqueSlug(b.slug, async (s) => !!(await Collection.exists({ slug: s })));
      await addRedirect(`/collections/${old}`, `/collections/${b.slug}`);
    }
    c.set(b);
    await c.save();
    res.json(c);
  }),
);
adminCatalogRouter.delete("/collections/:id", h(async (req, res) => { await Collection.deleteOne({ _id: objectId.parse(req.params.id) }); res.json({ ok: true }); }));
