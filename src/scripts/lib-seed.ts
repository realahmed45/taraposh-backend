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
      // An option is a name, [name, swatch], or { name, slug } when the slug is fixed by the code.
      const fixed = typeof o === "object" && !Array.isArray(o) ? (o as { name: string; slug: string }) : null;
      const [name, swatch] = fixed ? [fixed.name, ""] : Array.isArray(o) ? o : [o, ""];
      const slug = fixed ? fixed.slug : slugify(name as string);
      await Option.updateOne({ attribute: a.key, slug }, { $setOnInsert: { attribute: a.key, name, slug, swatch, order: j } }, { upsert: true });
    }
  }
  for (const [i, name] of CATEGORIES.entries()) {
    const slug = slugify(name);
    if (!(await Category.exists({ slug }))) await Category.create({ name, slug, order: i });
  }
  for (const p of PAGES) {
    await Page.updateOne({ slug: p.slug }, { $setOnInsert: { ...p, needsReview: true, published: true } }, { upsert: true });
    // A draft the owner never edited follows the current draft text.
    const cur = await Page.findOne({ slug: p.slug }).lean();
    if (cur && untouched(cur) && (cur.body !== p.body || cur.title !== p.title)) {
      await Page.updateOne({ _id: cur._id }, { $set: { title: p.title, body: p.body, seoDescription: p.seoDescription } }, { timestamps: false });
    }
  }
  if ((await FaqItem.countDocuments()) === 0) {
    await FaqItem.insertMany(FAQ.map(([group, question, answer], order) => ({ group, question, answer, order })));
  }
  for (const [oldQuestion, question] of Object.entries(RENAMED_FAQ)) {
    const next = FAQ.find((f) => f[1] === question);
    const cur = await FaqItem.findOne({ question: oldQuestion }).lean();
    if (next && cur && untouched(cur)) await FaqItem.updateOne({ _id: cur._id }, { $set: { question: next[1], answer: next[2] } }, { timestamps: false });
  }
  return { cities: await City.countDocuments(), categories: await Category.countDocuments(), pages: await Page.countDocuments() };
}

/** True when a seeded document has never been saved since it was created. */
function untouched(doc: { createdAt?: Date; updatedAt?: Date }) {
  return !!doc.createdAt && !!doc.updatedAt && Math.abs(doc.updatedAt.getTime() - doc.createdAt.getTime()) < 2000;
}

/** Draft questions from the first version of the shop, and what replaced them. */
const RENAMED_FAQ: Record<string, string> = {
  "Is this real gold or silver?": "What comes in a nail set?",
  "How do I keep my jewellery looking new?": "How do I put my nails on and take them off?",
  "Which bangle size am I?": "Which size am I?",
};
