/**
 * Demo catalogue so the store can be seen before real photos exist.
 * Every demo product is flagged isDemo, is labelled "Demo" on the store, is
 * left out of the Meta feed, and is removed with:  npm run remove:demo
 */
import sharp from "sharp";
import { connectDb, disconnectDb } from "../db/connect.js";
import { getStorage } from "../integrations/storage/index.js";
import { Category, Look, Product, Variant } from "../models/index.js";
import { createProduct } from "../services/catalog.js";
import { SYSTEM } from "../services/stock.js";
import { seedBase } from "./lib-seed.js";

const RAAT = "#14213A";
const CHAANDI = "#EEF1F6";
const SONA = "#C8963E";
const MUTED = "#4A5670";

const SHAPES: Record<string, string> = {
  earrings: `<g fill="none" stroke="${RAAT}" stroke-width="3"><path d="M430 520v70"/><circle cx="430" cy="690" r="100"/><circle cx="430" cy="690" r="52"/><path d="M770 520v70"/><circle cx="770" cy="690" r="100"/><circle cx="770" cy="690" r="52"/><path d="M380 800l-12 60M430 808v64M480 800l12 60M720 800l-12 60M770 808v64M820 800l12 60"/></g>`,
  necklaces: `<g fill="none" stroke="${RAAT}" stroke-width="3"><path d="M330 430c20 330 150 470 270 470s250-140 270-470"/><path d="M380 440c18 270 120 390 220 390s202-120 220-390"/><path d="M600 900l-46 76 46 76 46-76z"/></g>`,
  bangles: `<g fill="none" stroke="${RAAT}" stroke-width="3"><ellipse cx="600" cy="640" rx="250" ry="92"/><ellipse cx="600" cy="700" rx="250" ry="92"/><ellipse cx="600" cy="760" rx="250" ry="92"/><ellipse cx="600" cy="820" rx="250" ry="92"/></g>`,
  rings: `<g fill="none" stroke="${RAAT}" stroke-width="3"><circle cx="600" cy="790" r="150"/><circle cx="600" cy="790" r="118"/><path d="M600 640l-56-70 56-70 56 70z"/></g>`,
  sets: `<g fill="none" stroke="${RAAT}" stroke-width="3"><path d="M390 400c16 250 110 360 210 360s194-110 210-360"/><path d="M600 760l-36 60 36 60 36-60z"/><circle cx="430" cy="1010" r="56"/><circle cx="770" cy="1010" r="56"/><path d="M430 930v24M770 930v24"/></g>`,
  tikka: `<g fill="none" stroke="${RAAT}" stroke-width="3"><path d="M600 380v300"/><circle cx="600" cy="770" r="90"/><circle cx="600" cy="770" r="46"/><path d="M560 860l-10 60M600 866v66M640 860l10 60"/></g>`,
};

function placeholderSvg(shape: string, label: string, variant: number) {
  const bg = variant === 0 ? "#FFFFFF" : CHAANDI;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500" viewBox="0 0 1200 1500">
  <rect width="1200" height="1500" fill="${bg}"/>
  <rect x="40" y="40" width="1120" height="1420" fill="none" stroke="#D6DCE6" stroke-width="2"/>
  <g transform="${variant === 1 ? "translate(120 150) scale(0.8)" : ""}">${SHAPES[shape] ?? SHAPES.earrings}</g>
  <circle cx="600" cy="1250" r="5" fill="${SONA}"/>
  <text x="600" y="1310" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="34" letter-spacing="6" fill="${RAAT}">DEMO PHOTO</text>
  <text x="600" y="1362" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="28" fill="${MUTED}">${label}${variant === 1 ? " · detail" : ""}</text>
</svg>`;
}

/** A neutral, clearly labelled stand-in for the model photograph. No real person. */
function heroSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="2000" viewBox="0 0 1600 2000">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B2B4B"/><stop offset="1" stop-color="${RAAT}"/></linearGradient></defs>
  <rect width="1600" height="2000" fill="url(#g)"/>
  <g fill="none" stroke="#3A4A6B" stroke-width="3">
    <ellipse cx="800" cy="560" rx="210" ry="270"/>
    <path d="M690 810c-10 90-40 130-230 190-150 48-210 150-230 420M910 810c10 90 40 130 230 190 150 48 210 150 230 420"/>
    <path d="M1030 1500c40-150 70-250 60-330M1090 1170c30-60 70-80 100-60s20 80-10 130"/>
  </g>
  <text x="800" y="1820" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="40" letter-spacing="8" fill="#AEB8CC">DEMO · MODEL PHOTOGRAPH GOES HERE</text>
  <text x="800" y="1880" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30" fill="#7F8BA5">Upload yours in Admin → Looks</text>
</svg>`;
}

async function image(svg: string, folder: string, alt: string) {
  const out = await sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  const s = await getStorage().putPublic(out.data, { folder, contentType: "image/webp", ext: "webp", width: out.info.width, height: out.info.height });
  return { key: s.key, url: s.url, width: out.info.width, height: out.info.height, alt, variantIds: [] };
}

interface Demo {
  title: string;
  cat: string;
  shape: string;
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
  { title: "Chandbali jhumka earrings", cat: "earrings", shape: "earrings", price: 1450, cost: 520, occasion: ["eid", "mehndi"], plating: "gold-plated", colours: ["gold", "green", "maroon"], stock: 6, material: "Brass alloy", stones: "Glass kundan, faux pearls", weight: "18 g per pair", size: "Drop 6.5 cm" },
  { title: "Pearl drop tops", cat: "earrings", shape: "earrings", price: 650, cost: 210, occasion: ["everyday", "office"], plating: "gold-plated", stock: 14, material: "Brass alloy", stones: "Faux pearl", weight: "5 g per pair", size: "Drop 2 cm" },
  { title: "Oxidised jhumki", cat: "earrings", shape: "earrings", price: 890, cost: 300, occasion: ["everyday", "mehndi"], plating: "antique-finish", stock: 2, material: "Brass alloy", stones: "None", weight: "12 g per pair", size: "Drop 4 cm" },
  { title: "Kundan choker necklace", cat: "necklaces", shape: "necklaces", price: 2850, cost: 1100, occasion: ["barat", "eid"], plating: "gold-plated", colours: ["gold", "red"], stock: 4, material: "Brass alloy", stones: "Glass kundan", weight: "62 g", size: "Adjustable dori, 30 to 40 cm" },
  { title: "Layered chain necklace", cat: "necklaces", shape: "necklaces", price: 1250, cost: 430, occasion: ["everyday", "office"], plating: "gold-plated", stock: 9, material: "Brass alloy", stones: "None", weight: "20 g", size: "Lengths 40 and 46 cm" },
  { title: "Velvet thread bangle set", cat: "bangles", shape: "bangles", price: 950, cost: 340, occasion: ["mehndi", "eid"], plating: "gold-plated", colours: ["green", "maroon"], sizes: ["2-4", "2-6"], stock: 5, material: "Metal with velvet thread", stones: "Small glass stones", weight: "70 g per set", size: "Set of 12 bangles" },
  { title: "Plain gold-tone kara", cat: "bangles", shape: "bangles", price: 1150, cost: 400, occasion: ["everyday", "eid"], plating: "gold-plated", sizes: ["2-4", "2-6", "2-8"], stock: 4, material: "Brass alloy", stones: "None", weight: "32 g", size: "Width 1 cm" },
  { title: "Adjustable zircon ring", cat: "rings", shape: "rings", price: 550, cost: 160, occasion: ["everyday", "office"], plating: "rhodium-plated", stock: 18, material: "Brass alloy", stones: "Cubic zirconia", weight: "3 g", size: "Adjustable, fits most" },
  { title: "Statement cocktail ring", cat: "rings", shape: "rings", price: 780, cost: 250, occasion: ["barat", "eid"], plating: "gold-plated", colours: ["green", "red"], stock: 0, material: "Brass alloy", stones: "Glass stone", weight: "8 g", size: "Adjustable, fits most" },
  { title: "Bridal set with tikka", cat: "sets", shape: "sets", price: 5400, cost: 2300, occasion: ["barat"], plating: "gold-plated", colours: ["gold", "maroon"], stock: 2, material: "Brass alloy", stones: "Glass kundan, faux pearls", weight: "180 g", size: "Necklace, earrings and tikka" },
  { title: "Everyday pendant set", cat: "sets", shape: "sets", price: 1350, cost: 470, occasion: ["everyday", "office"], plating: "rose-gold-plated", stock: 8, material: "Brass alloy", stones: "Cubic zirconia", weight: "14 g", size: "Chain 42 cm, studs 0.8 cm" },
  { title: "Pearl maang tikka", cat: "tikka-and-matha-patti", shape: "tikka", price: 990, cost: 330, occasion: ["mehndi", "barat"], plating: "gold-plated", stock: 6, material: "Brass alloy", stones: "Faux pearls, glass kundan", weight: "11 g", size: "Chain 12 cm, pendant 3.5 cm" },
];

await connectDb();
await seedBase();
const created: { title: string; id: string }[] = [];

for (const [n, d] of DEMOS.entries()) {
  const title = `Demo: ${d.title}`;
  if (await Product.exists({ title })) continue;
  const cat = await Category.findOne({ slug: d.cat }).lean();
  const images = [await image(placeholderSvg(d.shape, d.title, 0), "demo", `Demo placeholder for ${d.title}`), await image(placeholderSvg(d.shape, d.title, 1), "demo", `Demo placeholder detail for ${d.title}`)];
  const axes: Record<string, string>[] = [];
  if (d.colours && d.sizes) for (const c of d.colours) for (const s of d.sizes) axes.push({ colour: c, size: s });
  else if (d.colours) for (const c of d.colours) axes.push({ colour: c });
  else if (d.sizes) for (const s of d.sizes) axes.push({ size: s });
  else axes.push({});
  const base = `DEMO-${String(n + 1).padStart(2, "0")}`;
  const p = await createProduct(
    {
      title,
      description: `${d.title} from the Taraposh demo catalogue. This is sample text so you can see how a product page reads: describe how the piece looks, how it feels to wear and what it pairs with.`,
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
    ["Plain gold-tone kara", 68.5, 61],
    ["Statement cocktail ring", 73, 57.5],
  ];
  const points = [];
  for (const [t, x, y] of pts) {
    const p = await find(t);
    if (!p) continue;
    const v = await Variant.findOne({ productId: p._id, archived: false, available: { $gt: 0 } }).lean();
    points.push({ x, y, productId: p._id, variantId: v?._id ?? null });
  }
  const img = await image(heroSvg(), "demo", "Demo placeholder for the model photograph");
  const hasHome = await Look.exists({ isHome: true });
  await Look.create({ name: "Demo look: Eid evening", slug: "demo-eid-evening", image: img, points, active: true, isHome: !hasHome, isDemo: true });
}

console.log(`Demo catalogue ready: ${created.length} new demo products${created.length ? "" : " (already present)"}.\nRemove everything demo with: npm run remove:demo`);
await disconnectDb();
