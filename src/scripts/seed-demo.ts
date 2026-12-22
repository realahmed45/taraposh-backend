/**
 * Demo catalogue so the store can be seen before real photos exist.
 * Every demo product is flagged isDemo, is labelled "Demo" on the store, is
 * left out of the Meta feed, and is removed with:  npm run remove:demo
 */
import { connectDb, disconnectDb } from "../db/connect.js";
import { Category, Look, Product, Variant } from "../models/index.js";
import { createProduct } from "../services/catalog.js";
import { SYSTEM } from "../services/stock.js";
import { seedBase } from "./lib-seed.js";

/**
 * Demo photographs are plain files in the frontend repo (public/demo), so they
 * show on the live site whatever image storage is configured. Credits are in
 * public/demo/CREDITS.txt there.
 */
function image(file: string, alt: string, width = 1200, height = 1500) {
  return { key: `demo/${file}.webp`, url: `/demo/${file}.webp`, width, height, alt, variantIds: [] };
}

interface Demo {
  title: string;
  cat: string;
  photo: string;
  price: number;
  cost: number;
  occasion: string[];
  plating: string;
  colours?: string[];
  sizes?: string[];
  stock: number;
  material: string;
  stones: string;
  weight: string;
  size: string;
}

const DEMOS: Demo[] = [
  { title: "Chandbali jhumka earrings", cat: "earrings", photo: "jhumka", price: 1450, cost: 520, occasion: ["eid","mehndi"], plating: "gold-plated", colours: ["gold","green","maroon"], stock: 6, material: "Brass alloy", stones: "Glass kundan, faux pearls", weight: "18 g per pair", size: "Drop 6.5 cm" },
  { title: "Meenakari jhumki", cat: "earrings", photo: "jhumki-stall", price: 890, cost: 300, occasion: ["everyday","mehndi"], plating: "antique-finish", colours: ["green","maroon"], stock: 12, material: "Brass alloy", stones: "Faux pearls", weight: "12 g per pair", size: "Drop 4 cm" },
  { title: "Kundan choker necklace", cat: "necklaces", photo: "kundan-choker", price: 2850, cost: 1100, occasion: ["barat","eid"], plating: "gold-plated", stock: 4, material: "Brass alloy", stones: "Glass kundan, faux pearls", weight: "62 g", size: "Adjustable dori, 30 to 40 cm" },
  { title: "Cord necklace with bar pendant", cat: "necklaces", photo: "cord-necklace", price: 750, cost: 240, occasion: ["everyday","office"], plating: "gold-plated", stock: 9, material: "Cord with brass alloy", stones: "None", weight: "6 g", size: "Length 40 cm plus 5 cm extender" },
  { title: "Stone pendant necklace", cat: "necklaces", photo: "stone-pendant", price: 1650, cost: 600, occasion: ["eid","office"], plating: "rhodium-plated", stock: 5, material: "Brass alloy", stones: "Glass stones", weight: "24 g", size: "Chain 45 cm, pendant 4 cm" },
  { title: "Bright bangle set", cat: "bangles", photo: "bangles-bright", price: 950, cost: 340, occasion: ["mehndi","eid"], plating: "gold-plated", colours: ["green","maroon"], sizes: ["2-4","2-6"], stock: 5, material: "Metal with glitter finish", stones: "None", weight: "70 g per set", size: "Set of 12 bangles" },
  { title: "Gold-tone glass bangles", cat: "bangles", photo: "bangles-gold", price: 1150, cost: 400, occasion: ["everyday","eid"], plating: "gold-plated", sizes: ["2-4","2-6","2-8"], stock: 4, material: "Glass", stones: "None", weight: "90 g per set", size: "Set of 24 bangles" },
  { title: "Statement cocktail ring", cat: "rings", photo: "cocktail-ring", price: 780, cost: 250, occasion: ["barat","eid"], plating: "rhodium-plated", stock: 7, material: "Brass alloy", stones: "Glass crystals", weight: "8 g", size: "Adjustable, fits most" },
  { title: "Antique finish signet ring", cat: "rings", photo: "signet-ring", price: 990, cost: 330, occasion: ["everyday"], plating: "antique-finish", stock: 0, material: "Brass alloy", stones: "Cubic zirconia", weight: "11 g", size: "Adjustable, fits most" },
  { title: "Kundan maang tikka", cat: "tikka-and-matha-patti", photo: "maang-tikka", price: 990, cost: 330, occasion: ["mehndi","barat"], plating: "gold-plated", stock: 6, material: "Brass alloy", stones: "Glass kundan, green drops", weight: "11 g", size: "Chain 12 cm, pendant 3.5 cm" },
];

await connectDb();
await seedBase();
const created: { title: string; id: string }[] = [];

for (const [n, d] of DEMOS.entries()) {
  const title = `Demo: ${d.title}`;
  if (await Product.exists({ title })) continue;
  const cat = await Category.findOne({ slug: d.cat }).lean();
  const images = [image(d.photo, `Demo photo for ${d.title}`)];
  const axes: Record<string, string>[] = [];
  if (d.colours && d.sizes) for (const c of d.colours) for (const s of d.sizes) axes.push({ colour: c, size: s });
  else if (d.colours) for (const c of d.colours) axes.push({ colour: c });
  else if (d.sizes) for (const s of d.sizes) axes.push({ size: s });
  else axes.push({});
  const base = `DEMO-${String(n + 1).padStart(2, "0")}`;
  const p = await createProduct(
    {
      title,
      description: `${d.title} from the Das Sitare demo catalogue. This is sample text so you can see how a product page reads: describe how the piece looks, how it feels to wear and what it pairs with.`,
      categoryIds: cat ? [String(cat._id)] : [],
      attributes: { occasion: d.occasion, plating: [d.plating], ...(d.colours ? { colour: d.colours } : {}) },
      material: d.material,
      plating: d.plating.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()),
      stones: d.stones,
      weight: d.weight,
      size: d.size,
      boxContents: "The piece, a soft pouch and a care card",
      care: "Keep dry. Put on after perfume and makeup. Store in the pouch.",
      sizeGuide: d.sizes ? "size-guide" : "",
      vendor: "Demo vendor",
      status: "published",
      images,
      variants: axes.map((o, i) => ({
        sku: `${base}${Object.values(o).length ? `-${Object.values(o).map((x) => x.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5)).join("-")}` : ""}`,
        options: o,
        price: d.price,
        unitCost: d.cost,
        initialStock: i === axes.length - 1 && axes.length > 1 && n % 3 === 0 ? 0 : d.stock,
        lowStockLevel: 2,
      })),
    },
    SYSTEM,
  );
  await Product.updateOne({ _id: p._id }, { $set: { isDemo: true } });
  created.push({ title, id: String(p._id) });
}

// A demo look for the home hero: points of light on four pieces.
if (!(await Look.exists({ isDemo: true }))) {
  const find = async (t: string) => Product.findOne({ title: `Demo: ${t}` }).lean();
  const pts: [string, number, number][] = [
    ["Chandbali jhumka earrings", 37.5, 33],
    ["Kundan choker necklace", 50, 46.5],
    ["Gold-tone glass bangles", 68.5, 61],
    ["Statement cocktail ring", 73, 57.5],
  ];
  const points = [];
  for (const [t, x, y] of pts) {
    const p = await find(t);
    if (!p) continue;
    const v = await Variant.findOne({ productId: p._id, archived: false, available: { $gt: 0 } }).lean();
    points.push({ x, y, productId: p._id, variantId: v?._id ?? null });
  }
  const img = image("look", "Demo placeholder for the model photograph", 1600, 2000);
  const hasHome = await Look.exists({ isHome: true });
  await Look.create({ name: "Demo look: Eid evening", slug: "demo-eid-evening", image: img, points, active: true, isHome: !hasHome, isDemo: true });
}

console.log(`Demo catalogue ready: ${created.length} new demo products${created.length ? "" : " (already present)"}.\nRemove everything demo with: npm run remove:demo`);
await disconnectDb();
