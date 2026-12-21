import { Attribute, Category, City, FaqItem, Option, Page } from "../models/index.js";
import { slugify } from "../lib/slug.js";
import { getSettings } from "../services/settings.js";
import { ATTRIBUTES, CATEGORIES, CITIES, FAQ, PAGES } from "./data/base.js";

/** Idempotent: creates anything missing, never overwrites what the owner has edited. */
export async function seedBase() {
  const s = await getSettings();
  for (const [name, province, order] of CITIES) {
    await City.updateOne({ name }, { $setOnInsert: { name, province, order, deliveryFee: s.delivery.defaultFee, etaMinDays: order <= 5 ? 2 : 3, etaMaxDays: order <= 5 ? 3 : 5 } }, { upsert: true });
  }
  for (const [i, a] of ATTRIBUTES.entries()) {
    await Attribute.updateOne({ key: a.key }, { $setOnInsert: { key: a.key, name: a.name, filterable: a.filterable, variantAxis: a.variantAxis, order: i } }, { upsert: true });
    for (const [j, o] of a.options.entries()) {
      const [name, swatch] = Array.isArray(o) ? o : [o, ""];
      await Option.updateOne({ attribute: a.key, slug: slugify(name as string) }, { $setOnInsert: { attribute: a.key, name, slug: slugify(name as string), swatch, order: j } }, { upsert: true });
    }
  }
  for (const [i, name] of CATEGORIES.entries()) {
    const slug = slugify(name);
    if (!(await Category.exists({ slug }))) await Category.create({ name, slug, order: i });
  }
  for (const p of PAGES) await Page.updateOne({ slug: p.slug }, { $setOnInsert: { ...p, needsReview: true, published: true } }, { upsert: true });
  if ((await FaqItem.countDocuments()) === 0) {
    await FaqItem.insertMany(FAQ.map(([group, question, answer], order) => ({ group, question, answer, order })));
  }
  return { cities: await City.countDocuments(), categories: await Category.countDocuments(), pages: await Page.countDocuments() };
}
