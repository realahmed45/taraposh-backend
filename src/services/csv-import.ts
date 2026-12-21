import { Category, Product, Variant } from "../models/index.js";
import { createProduct } from "./catalog.js";
import type { Actor } from "./stock.js";

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, newlines in cells). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQ = false;
  const t = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (inQ) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') inQ = false;
      else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

export const CSV_COLUMNS = ["title", "sku", "price", "stock", "category", "variant", "cost", "vendor", "vendor_sku", "description", "material", "plating", "compare_at_price"] as const;

interface RowResult {
  row: number;
  title: string;
  sku: string;
  price: number;
  stock: number;
  category: string;
  variant: string;
  errors: string[];
}

/**
 * CSV import with preview. Rows with the same title become variants of one
 * product. With commit=false nothing is saved: the owner sees every row and
 * every error first. Imported products are saved as drafts.
 */
export async function importProductsCsv(text: string, commit: boolean, actor: Actor) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { ok: false, error: "The file is empty. Add a header row and at least one product.", columns: CSV_COLUMNS, rows: [] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = ["title", "sku", "price"].filter((c) => !header.includes(c));
  if (missing.length) return { ok: false, error: `Missing column(s): ${missing.join(", ")}. Required: title, sku, price.`, columns: CSV_COLUMNS, rows: [] };
  const col = (r: string[], name: string) => (r[header.indexOf(name)] ?? "").trim();

  const cats = await Category.find({}).lean();
  const existingSkus = new Set((await Variant.find({}).select("sku").lean()).map((v) => v.sku));
  const seen = new Set<string>();
  const results: RowResult[] = [];
  const num = (s: string) => Number(s.replace(/[, ]|rs\.?/gi, ""));

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const errors: string[] = [];
    const title = col(r, "title");
    const sku = col(r, "sku").toUpperCase();
    const price = num(col(r, "price"));
    const stock = col(r, "stock") ? num(col(r, "stock")) : 0;
    const category = col(r, "category");
    if (!title) errors.push("Title is empty.");
    if (!sku) errors.push("SKU is empty.");
    else if (!/^[A-Z0-9_-]+$/.test(sku)) errors.push("SKU can only use letters, numbers, - and _.");
    else if (existingSkus.has(sku)) errors.push(`SKU ${sku} already exists in the store.`);
    else if (seen.has(sku)) errors.push(`SKU ${sku} appears twice in this file.`);
    seen.add(sku);
    if (!Number.isInteger(price) || price <= 0) errors.push("Price must be a whole number of rupees, e.g. 1450.");
    if (!Number.isInteger(stock) || stock < 0) errors.push("Stock must be a whole number, 0 or more.");
    if (category && !cats.some((c) => c.name.toLowerCase() === category.toLowerCase())) errors.push(`Category "${category}" doesn't exist. Create it first or fix the spelling.`);
    const cmp = col(r, "compare_at_price");
    if (cmp && !(num(cmp) > price)) errors.push("Compare-at price must be higher than the price.");
    results.push({ row: i + 1, title, sku, price, stock, category, variant: col(r, "variant"), errors });
  }

  const errorCount = results.filter((r) => r.errors.length).length;
  const groups = new Map<string, number[]>();
  results.forEach((r, idx) => {
    if (!r.title) return;
    const k = r.title.toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), idx]);
  });

  if (!commit || errorCount) {
    return { ok: errorCount === 0, committed: false, productCount: groups.size, variantCount: results.length, errorCount, columns: CSV_COLUMNS, rows: results };
  }

  let created = 0;
  for (const idxs of groups.values()) {
    const first = rows[idxs[0]! + 1]!;
    const cat = cats.find((c) => c.name.toLowerCase() === col(first, "category").toLowerCase());
    if (await Product.exists({ title: col(first, "title"), status: { $ne: "archived" } })) continue;
    await createProduct(
      {
        title: col(first, "title"),
        description: col(first, "description"),
        material: col(first, "material"),
        plating: col(first, "plating"),
        vendor: col(first, "vendor"),
        categoryIds: cat ? [String(cat._id)] : [],
        status: "draft",
        variants: idxs.map((idx) => {
          const r = rows[idx + 1]!;
          const cmp = col(r, "compare_at_price");
          return {
            sku: results[idx]!.sku,
            label: col(r, "variant"),
            price: results[idx]!.price,
            initialStock: results[idx]!.stock,
            unitCost: col(r, "cost") ? num(col(r, "cost")) : 0,
            vendorSku: col(r, "vendor_sku"),
            compareAtPrice: cmp ? num(cmp) : null,
          };
        }),
      },
      actor,
    );
    created++;
  }
  return { ok: true, committed: true, productCount: created, variantCount: results.length, errorCount: 0, columns: CSV_COLUMNS, rows: results };
}
