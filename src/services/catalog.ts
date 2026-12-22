import mongoose from "mongoose";
import { Attribute, Category, Collection, Look, Option, Product, Redirect, Review, Variant } from "../models/index.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { scoreTokens, searchTokensFor } from "../lib/search.js";
import { uniqueSlug } from "../lib/slug.js";
import { adjustStock, type Actor } from "./stock.js";
import { getSettings } from "./settings.js";
import { isMadeToOrder, slotsLeftToday } from "./making.js";

const toMapObj = (m: any): Record<string, any> => (m instanceof Map ? Object.fromEntries(m) : m ?? {});

/* ------------------------------------------------------------------ */
/* Derived fields                                                      */
/* ------------------------------------------------------------------ */

/** Keeps listing fields (price range, in stock, search tokens) in sync with variants. */
export async function refreshProductDerived(productId: string) {
  const p = await Product.findById(productId);
  if (!p) return;
  const variants = await Variant.find({ productId, archived: false }).lean();
  const prices = variants.map((v) => v.price);
  const cats = await Category.find({ _id: { $in: p.categoryIds } }).select("name").lean();
  const attrs = toMapObj(p.attributes);
  const text = [
    p.title,
    p.description.slice(0, 400),
    p.material,
    p.plating,
    p.stones,
    p.tags.join(" "),
    cats.map((c) => c.name).join(" "),
    Object.values(attrs).flat().join(" "),
    variants.map((v) => `${v.label} ${v.sku}`).join(" "),
  ].join(" ");
  p.priceMin = prices.length ? Math.min(...prices) : 0;
  p.priceMax = prices.length ? Math.max(...prices) : 0;
  // Made to order: available as long as there is something to order, whatever the stock says.
  p.inStock = isMadeToOrder(p) ? variants.length > 0 : variants.some((v) => v.available > 0);
  p.searchText = text.slice(0, 2000);
  p.searchTokens = searchTokensFor(`${p.title} ${p.material} ${p.plating} ${p.stones} ${p.tags.join(" ")} ${cats.map((c) => c.name).join(" ")} ${Object.values(attrs).flat().join(" ")} ${variants.map((v) => v.sku).join(" ")}`);
  await p.save();
  searchCache = null;
}

/* ------------------------------------------------------------------ */
/* Products (admin)                                                    */
/* ------------------------------------------------------------------ */

export interface VariantInput {
  _id?: string;
  sku: string;
  options?: Record<string, string>;
  label?: string;
  price: number;
  compareAtPrice?: number | null;
  unitCost?: number;
  vendorSku?: string;
  lowStockLevel?: number;
  /** Only for new variants: opening stock. Existing stock changes go through the stock screen. */
  initialStock?: number;
}

export interface ProductInput {
  title: string;
  slug?: string;
  description?: string;
  department?: string;
  categoryIds?: string[];
  attributes?: Record<string, string[]>;
  material?: string;
  plating?: string;
  stones?: string;
  weight?: string;
  size?: string;
  boxContents?: string;
  care?: string;
  sizeGuide?: string;
  vendor?: string;
  tags?: string[];
  status?: "draft" | "published" | "scheduled" | "archived";
  publishAt?: string | null;
  relatedProductIds?: string[];
  seoTitle?: string;
  seoDescription?: string;
  fulfilment?: "in_stock" | "made_to_order";
  makingDays?: number | null;
  dailyCapacity?: number | null;
  acceptsMeasurements?: boolean;
  variants?: VariantInput[];
  images?: any[];
  video?: any;
}

function variantLabel(options: Record<string, string>, optionNames: Map<string, string>) {
  return Object.values(options)
    .map((slug) => optionNames.get(slug) ?? slug)
    .join(" / ");
}

async function optionNameMap() {
  const opts = await Option.find({}).select("slug name").lean();
  return new Map(opts.map((o) => [o.slug, o.name]));
}

export async function createProduct(input: ProductInput, actor: Actor) {
  const slug = await uniqueSlug(input.slug || input.title, async (s) => !!(await Product.exists({ slug: s })));
  const status = input.status ?? "draft";
  checkFulfilment(input.fulfilment ?? "in_stock", input.makingDays);
  const product = await Product.create({
    ...input,
    variants: undefined,
    slug,
    status,
    publishAt: input.publishAt ? new Date(input.publishAt) : null,
    publishedAt: status === "published" ? new Date() : null,
  });
  await upsertVariants(String(product._id), input.variants ?? [], actor);
  await refreshProductDerived(String(product._id));
  return getAdminProduct(String(product._id));
}

export async function updateProduct(id: string, input: Partial<ProductInput>, actor: Actor) {
  const p = await Product.findById(id);
  if (!p) throw notFound("That product doesn't exist.");
  const oldSlug = p.slug;
  const { variants, ...rest } = input;
  if (rest.slug && rest.slug !== p.slug) {
    rest.slug = await uniqueSlug(rest.slug, async (s) => s !== p.slug && !!(await Product.exists({ slug: s })));
  }
  if (rest.status === "published" && p.status !== "published") (rest as any).publishedAt = new Date();
  if (rest.publishAt !== undefined) (rest as any).publishAt = rest.publishAt ? new Date(rest.publishAt) : null;
  checkFulfilment(rest.fulfilment ?? p.fulfilment, rest.makingDays === undefined ? p.makingDays : rest.makingDays);
  p.set(rest);
  await p.save();
  if (rest.slug && rest.slug !== oldSlug) await addRedirect(`/product/${oldSlug}`, `/product/${rest.slug}`);
  if (variants) await upsertVariants(id, variants, actor);
  await refreshProductDerived(id);
  return getAdminProduct(id);
}

function checkFulfilment(fulfilment: string, makingDays: number | null | undefined) {
  if (fulfilment === "made_to_order" && !makingDays)
    throw badRequest("making_days", "Made-to-order pieces need a making time: how many days until it is ready to ship.");
}

async function upsertVariants(productId: string, variants: VariantInput[], actor: Actor) {
  const names = await optionNameMap();
  const existing = await Variant.find({ productId }).lean();
  const keep = new Set<string>();
  for (const [i, v] of variants.entries()) {
    if (v.compareAtPrice != null && v.compareAtPrice <= v.price) {
      throw badRequest("compare_at", `Compare-at price for ${v.sku} must be higher than the price (only use it if you really charged it before).`);
    }
    const options = v.options ?? {};
    const doc = {
      sku: v.sku.trim().toUpperCase(),
      options,
      label: v.label || variantLabel(options, names),
      price: Math.round(v.price),
      compareAtPrice: v.compareAtPrice ?? null,
      unitCost: Math.round(v.unitCost ?? 0),
      vendorSku: v.vendorSku ?? "",
      lowStockLevel: v.lowStockLevel ?? (await getSettings()).stock.defaultLowStockLevel,
      order: i,
      archived: false,
    };
    const clash = await Variant.findOne({ sku: doc.sku, _id: { $ne: v._id ?? null } }).lean();
    if (clash) throw conflict("sku_taken", `SKU ${doc.sku} is already used by another piece.`);
    if (v._id && existing.some((e) => String(e._id) === v._id)) {
      await Variant.updateOne({ _id: v._id }, { $set: doc });
      keep.add(v._id);
    } else {
      const created = await Variant.create({ ...doc, productId });
      keep.add(String(created._id));
      if (v.initialStock && v.initialStock > 0) {
        await adjustStock(String(created._id), { type: "receive", qty: v.initialStock, unitCost: doc.unitCost }, actor, "Opening stock");
      }
    }
  }
  // Removed variants are archived (never deleted) so order history stays intact.
  for (const e of existing) {
    if (!keep.has(String(e._id))) await Variant.updateOne({ _id: e._id }, { $set: { archived: true } });
  }
}

/** Every combination of the chosen options, e.g. colours × sizes. */
export function generateVariantCombos(axes: Record<string, string[]>): Record<string, string>[] {
  let combos: Record<string, string>[] = [{}];
  for (const [axis, values] of Object.entries(axes)) {
    if (!values.length) continue;
    combos = combos.flatMap((c) => values.map((v) => ({ ...c, [axis]: v })));
  }
  return combos.filter((c) => Object.keys(c).length);
}

export async function duplicateProduct(id: string, actor: Actor) {
  const p = await Product.findById(id).lean();
  if (!p) throw notFound();
  const variants = await Variant.find({ productId: id, archived: false }).lean();
  const { _id, slug: _s, createdAt: _c, updatedAt: _u, ...rest } = p as any;
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  return createProduct(
    {
      ...rest,
      attributes: toMapObj(rest.attributes),
      title: `${p.title} (copy)`,
      status: "draft",
      categoryIds: p.categoryIds.map(String),
      relatedProductIds: p.relatedProductIds.map(String),
      images: p.images.map(({ _id: _i, ...im }: any) => ({ ...im, variantIds: [] })),
      variants: variants.map((v) => ({
        sku: `${v.sku}-C${stamp}`,
        options: toMapObj(v.options),
        label: v.label,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        unitCost: v.unitCost,
        vendorSku: v.vendorSku,
        lowStockLevel: v.lowStockLevel,
      })),
    },
    actor,
  );
}

export async function getAdminProduct(id: string) {
  const p = await Product.findById(id).lean();
  if (!p) throw notFound("That product doesn't exist.");
  const variants = await Variant.find({ productId: id, archived: false }).sort({ order: 1 }).lean();
  return { ...p, attributes: toMapObj(p.attributes), variants: variants.map((v) => ({ ...v, options: toMapObj(v.options) })) };
}

export async function bulkUpdateProducts(
  ids: string[],
  change: { status?: string; categoryId?: string; addCategory?: boolean; priceAdjust?: { type: "set" | "percent" | "amount"; value: number } },
) {
  const objIds = ids.map((i) => new mongoose.Types.ObjectId(i));
  if (change.status) {
    const set: any = { status: change.status };
    if (change.status === "published") set.publishedAt = new Date();
    await Product.updateMany({ _id: { $in: objIds } }, { $set: set });
  }
  if (change.categoryId) {
    await Product.updateMany(
      { _id: { $in: objIds } },
      change.addCategory === false ? { $set: { categoryIds: [change.categoryId] } } : { $addToSet: { categoryIds: change.categoryId } },
    );
  }
  if (change.priceAdjust) {
    const variants = await Variant.find({ productId: { $in: objIds }, archived: false });
    for (const v of variants) {
      const a = change.priceAdjust;
      const next = a.type === "set" ? a.value : a.type === "percent" ? Math.round(v.price * (1 + a.value / 100)) : v.price + a.value;
      if (next < 0) throw badRequest("bad_price", "Prices can't go below zero.");
      v.price = Math.round(next);
      if (v.compareAtPrice != null && v.compareAtPrice <= v.price) v.compareAtPrice = null;
      await v.save();
    }
  }
  for (const id of ids) await refreshProductDerived(id);
  return { updated: ids.length };
}

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

export async function addRedirect(from: string, to: string) {
  if (from === to) return;
  // Re-point any redirects that led to the old address, so there are no chains.
  await Redirect.updateMany({ to: from }, { $set: { to } });
  await Redirect.deleteOne({ from: to });
  await Redirect.updateOne({ from }, { $set: { to } }, { upsert: true });
}

export async function createCategory(input: { name: string; slug?: string; parentId?: string | null; hidden?: boolean; description?: string; department?: string; image?: any }) {
  const slug = await uniqueSlug(input.slug || input.name, async (s) => !!(await Category.exists({ slug: s })));
  const order = await Category.countDocuments({ parentId: input.parentId ?? null });
  return Category.create({ ...input, slug, order, parentId: input.parentId || null });
}

export async function updateCategory(id: string, input: { name?: string; slug?: string; parentId?: string | null; hidden?: boolean; description?: string; department?: string; image?: any }) {
  const c = await Category.findById(id);
  if (!c) throw notFound("That category doesn't exist.");
  if (input.parentId && input.parentId === id) throw badRequest("bad_parent", "A category can't be inside itself.");
  if (input.parentId) {
    // Prevent cycles.
    let cur: any = await Category.findById(input.parentId).lean();
    while (cur) {
      if (String(cur._id) === id) throw badRequest("bad_parent", "That would put the category inside one of its own sub-categories.");
      cur = cur.parentId ? await Category.findById(cur.parentId).lean() : null;
    }
  }
  const oldSlug = c.slug;
  let newSlug = oldSlug;
  if (input.slug && input.slug !== oldSlug) {
    newSlug = await uniqueSlug(input.slug, async (s) => s !== oldSlug && !!(await Category.exists({ slug: s })));
  } else if (input.name && input.name !== c.name && !input.slug) {
    // Renaming changes the web address; the old one redirects.
    newSlug = await uniqueSlug(input.name, async (s) => s !== oldSlug && !!(await Category.exists({ slug: s })));
  }
  c.set({ ...input, slug: newSlug, parentId: input.parentId === undefined ? c.parentId : input.parentId || null });
  await c.save();
  if (newSlug !== oldSlug) await addRedirect(`/c/${oldSlug}`, `/c/${newSlug}`);
  return c.toObject();
}

export async function deleteCategory(id: string) {
  const count = await Product.countDocuments({ categoryIds: id, status: { $ne: "archived" } });
  if (count > 0)
    throw conflict("category_has_products", `This category has ${count} product${count === 1 ? "" : "s"}. Move them to another category first.`, { count });
  const children = await Category.countDocuments({ parentId: id });
  if (children > 0) throw conflict("category_has_children", "Move or delete the sub-categories first.");
  const c = await Category.findByIdAndDelete(id);
  if (c) await Product.updateMany({ categoryIds: id }, { $pull: { categoryIds: id } });
  return { deleted: !!c };
}

export async function reorderCategories(ids: string[]) {
  await Promise.all(ids.map((id, i) => Category.updateOne({ _id: id }, { $set: { order: i } })));
}

export async function moveProducts(fromCategoryId: string, toCategoryId: string) {
  await Product.updateMany({ categoryIds: fromCategoryId }, { $addToSet: { categoryIds: toCategoryId } });
  await Product.updateMany({ categoryIds: fromCategoryId }, { $pull: { categoryIds: fromCategoryId } });
  const moved = await Product.find({ categoryIds: toCategoryId }).select("_id").lean();
  for (const p of moved) await refreshProductDerived(String(p._id));
}

/* ------------------------------------------------------------------ */
/* Storefront reads                                                    */
/* ------------------------------------------------------------------ */

const PUBLIC_FILTER = { status: "published" } as const;

export function publicCard(p: any) {
  return {
    id: String(p._id),
    slug: p.slug,
    title: p.title,
    priceMin: p.priceMin,
    priceMax: p.priceMax,
    inStock: p.inStock,
    image: p.images?.[0] ? { url: p.images[0].url, alt: p.images[0].alt || p.title, width: p.images[0].width, height: p.images[0].height } : null,
    image2: p.images?.[1] ? { url: p.images[1].url, alt: p.images[1].alt || p.title } : null,
    isDemo: !!p.isDemo,
    plating: p.plating,
    publishedAt: p.publishedAt,
  };
}

export interface ListingQuery {
  category?: string;
  collection?: string;
  department?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  attrs?: Record<string, string[]>; // colour, plating, occasion, …
  availability?: "in_stock" | "all";
  sort?: "new" | "price_asc" | "price_desc" | "relevance";
  page?: number;
  perPage?: number;
}

export async function listProducts(q: ListingQuery) {
  const filter: any = { ...PUBLIC_FILTER };
  let category: any = null;
  let collection: any = null;
  if (q.department) filter.department = q.department;
  if (q.category) {
    category = await Category.findOne({ slug: q.category, hidden: false }).lean();
    if (!category) return null;
    // Include sub-categories.
    const ids = [category._id];
    let frontier = [category._id];
    while (frontier.length) {
      const kids = await Category.find({ parentId: { $in: frontier }, hidden: false }).select("_id").lean();
      frontier = kids.map((k) => k._id);
      ids.push(...frontier);
    }
    filter.categoryIds = { $in: ids };
  }
  if (q.collection) {
    collection = await Collection.findOne({ slug: q.collection, hidden: false }).lean();
    if (!collection) return null;
    Object.assign(filter, collectionFilter(collection));
  }
  if (q.minPrice != null || q.maxPrice != null) {
    filter.priceMin = {};
    if (q.minPrice != null) filter.priceMin.$gte = q.minPrice;
    if (q.maxPrice != null) filter.priceMin.$lte = q.maxPrice;
  }
  for (const [k, vals] of Object.entries(q.attrs ?? {})) {
    if (!/^[a-z0-9_-]{1,40}$/.test(k) || !vals.length) continue;
    filter[`attributes.${k}`] = { $in: vals.map(String) };
  }
  if (q.availability === "in_stock") filter.inStock = true;

  const perPage = Math.min(Math.max(q.perPage ?? 24, 1), 60);
  const page = Math.max(q.page ?? 1, 1);
  let products: any[];
  let total: number;

  if (q.q && q.q.trim()) {
    const all = await Product.find(filter).lean();
    const scored = all
      .map((p) => ({ p, s: scoreTokens(q.q!, p.searchTokens ?? []) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    total = scored.length;
    products = scored.map((x) => x.p);
    products = sortProducts(products, q.sort ?? "relevance").slice((page - 1) * perPage, page * perPage);
  } else {
    total = await Product.countDocuments(filter);
    const sort: any =
      q.sort === "price_asc" ? { priceMin: 1, _id: 1 } : q.sort === "price_desc" ? { priceMin: -1, _id: 1 } : { inStock: -1, publishedAt: -1, _id: -1 };
    products = await Product.find(filter).sort(sort).skip((page - 1) * perPage).limit(perPage).lean();
  }

  // Facet counts for the filters shown.
  const facetBase = { ...filter };
  for (const k of Object.keys(facetBase)) if (k.startsWith("attributes.")) delete facetBase[k];
  const attrs = await Attribute.find({ filterable: true }).sort({ order: 1 }).lean();
  const facets: any[] = [];
  for (const a of attrs) {
    const counts = await Product.aggregate([
      { $match: facetBase },
      { $project: { v: { $ifNull: [`$attributes.${a.key}`, []] } } },
      { $unwind: "$v" },
      { $group: { _id: "$v", n: { $sum: 1 } } },
    ]);
    if (!counts.length) continue;
    const opts = await Option.find({ attribute: a.key, hidden: false }).sort({ order: 1 }).lean();
    facets.push({
      key: a.key,
      name: a.name,
      options: opts
        .map((o) => ({ slug: o.slug, name: o.name, swatch: o.swatch, count: counts.find((c) => c._id === o.slug)?.n ?? 0 }))
        .filter((o) => o.count > 0),
    });
  }
  const priceAgg = await Product.aggregate([{ $match: facetBase }, { $group: { _id: null, min: { $min: "$priceMin" }, max: { $max: "$priceMin" } } }]);

  return {
    category: category ? { id: String(category._id), name: category.name, slug: category.slug, description: category.description, image: category.image } : null,
    collection: collection ? { name: collection.name, slug: collection.slug, description: collection.description, image: collection.image } : null,
    products: products.map(publicCard),
    total,
    page,
    perPage,
    pages: Math.max(1, Math.ceil(total / perPage)),
    facets,
    priceRange: priceAgg[0] ? { min: priceAgg[0].min, max: priceAgg[0].max } : { min: 0, max: 0 },
  };
}

function sortProducts(products: any[], sort: string) {
  if (sort === "price_asc") return [...products].sort((a, b) => a.priceMin - b.priceMin);
  if (sort === "price_desc") return [...products].sort((a, b) => b.priceMin - a.priceMin);
  if (sort === "new") return [...products].sort((a, b) => +new Date(b.publishedAt ?? 0) - +new Date(a.publishedAt ?? 0));
  return products;
}

export function collectionFilter(c: any): any {
  if (c.type === "manual") return { _id: { $in: c.productIds } };
  const f: any = {};
  const r = c.rules ?? {};
  if (r.categoryIds?.length) f.categoryIds = { $in: r.categoryIds };
  for (const [k, v] of Object.entries(toMapObj(r.attributes))) if ((v as string[]).length) f[`attributes.${k}`] = { $in: v };
  if (r.minPrice != null || r.maxPrice != null) {
    f.priceMin = {};
    if (r.minPrice != null) f.priceMin.$gte = r.minPrice;
    if (r.maxPrice != null) f.priceMin.$lte = r.maxPrice;
  }
  if (r.tags?.length) f.tags = { $in: r.tags };
  return f;
}

let searchCache: { at: number; items: any[] } | null = null;

/** Instant suggestions: image, title and price, tolerant of spelling. */
export async function suggest(query: string, limit = 6) {
  const q = query.trim();
  if (q.length < 2) return { products: [], categories: [] };
  if (!searchCache || Date.now() - searchCache.at > 60_000) {
    const items = await Product.find(PUBLIC_FILTER).select("slug title priceMin priceMax inStock images searchTokens isDemo publishedAt").lean();
    searchCache = { at: Date.now(), items };
  }
  const scored = searchCache.items
    .map((p) => ({ p, s: scoreTokens(q, p.searchTokens ?? []) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || Number(b.p.inStock) - Number(a.p.inStock))
    .slice(0, limit);
  const cats = await Category.find({ hidden: false }).select("name slug").lean();
  const categories = cats.filter((c) => scoreTokens(q, searchTokensFor(c.name)) > 0).slice(0, 3);
  return {
    products: scored.map((x) => publicCard(x.p)),
    categories: categories.map((c) => ({ name: c.name, slug: c.slug })),
  };
}

export async function getPublicProduct(slug: string, opts: { preview?: boolean } = {}) {
  // preview: admin "live preview" shows drafts exactly as the store will.
  const p = await Product.findOne(opts.preview ? { slug } : { slug, ...PUBLIC_FILTER }).lean();
  if (!p) return null;
  const variants = await Variant.find({ productId: p._id, archived: false }).sort({ order: 1 }).lean();
  const cats = await Category.find({ _id: { $in: p.categoryIds } }).select("name slug parentId").lean();
  const attrs = toMapObj(p.attributes);
  const optionSlugs = [...Object.values(attrs).flat(), ...variants.flatMap((v) => Object.values(toMapObj(v.options)))];
  const optionDocs = await Option.find({ slug: { $in: optionSlugs } }).lean();
  const attributeDefs = await Attribute.find({}).lean();
  const name = (slug: string) => optionDocs.find((o: any) => o.slug === slug)?.name ?? slug;

  // Complete the look: hand-picked related pieces, then pieces sharing a look photo.
  let related = p.relatedProductIds.length ? await Product.find({ _id: { $in: p.relatedProductIds }, ...PUBLIC_FILTER }).lean() : [];
  const looks = await Look.find({ active: true, "points.productId": p._id }).lean();
  if (related.length < 3 && looks.length) {
    const ids = looks.flatMap((l) => l.points.map((pt: any) => pt.productId)).filter((id) => String(id) !== String(p._id));
    const more = await Product.find({ _id: { $in: ids, $nin: related.map((r) => r._id) }, ...PUBLIC_FILTER }).limit(4 - related.length).lean();
    related = related.concat(more);
  }

  const reviews = await Review.find({ productId: p._id, status: "approved" }).sort({ createdAt: -1 }).limit(20).lean();
  const madeToOrder = isMadeToOrder(p);
  const ratingAvg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : null;

  return {
    id: String(p._id),
    slug: p.slug,
    title: p.title,
    description: p.description,
    department: p.department,
    categories: cats.map((c) => ({ name: c.name, slug: c.slug })),
    attributes: Object.entries(attrs).map(([key, vals]) => ({
      key,
      name: attributeDefs.find((a) => a.key === key)?.name ?? key,
      values: (vals as string[]).map((v) => ({ slug: v, name: name(v) })),
    })),
    material: p.material,
    plating: p.plating,
    stones: p.stones,
    weight: p.weight,
    size: p.size,
    boxContents: p.boxContents,
    care: p.care,
    sizeGuide: p.sizeGuide,
    images: p.images.map((im: any) => ({ id: String(im._id), url: im.url, alt: im.alt || p.title, width: im.width, height: im.height, variantIds: (im.variantIds ?? []).map(String) })),
    video: p.video ? { url: p.video.url } : null,
    variants: variants.map((v) => {
      const options = toMapObj(v.options);
      return {
        id: String(v._id),
        sku: v.sku,
        label: v.label,
        options: Object.entries(options).map(([axis, slug]) => ({
          axis,
          axisName: attributeDefs.find((a) => a.key === axis)?.name ?? axis,
          slug,
          name: name(slug as string),
        })),
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        // Made to order is never sold out because of stock.
        available: madeToOrder || v.available > 0,
        // Low-stock note only when true: exact count shown only when at or under the low-stock level.
        lowStock: !madeToOrder && v.available > 0 && v.available <= v.lowStockLevel ? v.available : null,
      };
    }),
    priceMin: p.priceMin,
    priceMax: p.priceMax,
    inStock: madeToOrder ? variants.length > 0 : p.inStock,
    madeToOrder,
    makingDays: madeToOrder ? (p.makingDays ?? null) : null,
    /** Making slots left today. null = no daily limit. The page asks again live, as this can be saved ahead of time. */
    slotsLeftToday: await slotsLeftToday(p),
    acceptsMeasurements: !!p.acceptsMeasurements,
    isDemo: p.isDemo,
    related: related.map(publicCard),
    looks: looks.map((l) => ({ slug: l.slug, name: l.name })),
    reviews: reviews.map((r) => ({ id: String(r._id), name: r.name, city: r.city, rating: r.rating, body: r.body, createdAt: r.createdAt })),
    rating: ratingAvg ? { average: Math.round(ratingAvg * 10) / 10, count: reviews.length } : null,
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
    updatedAt: p.updatedAt,
  };
}

export async function getPublicLook(slugOrHome: string) {
  const look = slugOrHome === "home"
    ? (await Look.findOne({ active: true, isHome: true }).lean()) ?? (await Look.findOne({ active: true }).sort({ updatedAt: -1 }).lean())
    : await Look.findOne({ slug: slugOrHome, active: true }).lean();
  if (!look) return null;
  const products = await Product.find({ _id: { $in: look.points.map((p: any) => p.productId) }, ...PUBLIC_FILTER }).lean();
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, archived: false }).sort({ order: 1 }).lean();
  return {
    id: String(look._id),
    slug: look.slug,
    name: look.name,
    image: { url: look.image.url, alt: look.image.alt || look.name, width: look.image.width, height: look.image.height },
    isDemo: look.isDemo,
    points: look.points
      .map((pt: any) => {
        const p = products.find((x) => String(x._id) === String(pt.productId));
        if (!p) return null;
        const v =
          (pt.variantId && variants.find((x) => String(x._id) === String(pt.variantId))) ||
          variants.find((x) => String(x.productId) === String(p._id) && (isMadeToOrder(p) || x.available > 0)) ||
          variants.find((x) => String(x.productId) === String(p._id));
        return {
          x: pt.x,
          y: pt.y,
          product: publicCard(p),
          variantId: v ? String(v._id) : null,
          price: v?.price ?? p.priceMin,
          available: !!v && (isMadeToOrder(p) || v.available > 0),
        };
      })
      .filter(Boolean),
  };
}
