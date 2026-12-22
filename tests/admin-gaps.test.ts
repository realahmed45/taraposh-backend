import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Category, FaqItem, Page, Settings, StockMovement } from "../src/models/index.js";
import { seedBase } from "../src/scripts/lib-seed.js";
import { getSettings, invalidateSettings } from "../src/services/settings.js";
import { factValues, fillFacts } from "../src/services/shop-facts.js";
import { adminAgent, app, place, seedCity, seedProduct, variant } from "./helpers.js";

/** Backups written by these tests (mock store = ./backups), removed afterwards. */
const made: string[] = [];
afterEach(async () => {
  for (const name of made.splice(0)) await fs.rm(path.resolve("backups", path.basename(name)), { force: true });
});

describe("restoring a backup from admin", () => {
  it("needs RESTORE typed out, keeps a safety copy, and brings the old data back", async () => {
    const admin = await adminAgent();
    await Category.create({ name: "Before", slug: "before", order: 0 });
    const backup = await admin.post("/api/admin/system/backup");
    expect(backup.status).toBe(200);
    made.push(backup.body.name);
    await Category.create({ name: "After", slug: "after", order: 1 });

    const refused = await admin.post("/api/admin/system/restore", { name: backup.body.name, confirm: "restore" });
    expect(refused.status).toBe(400);
    const noWord = await admin.post("/api/admin/system/restore", { name: backup.body.name });
    expect(noWord.status).toBe(400);
    const missing = await admin.post("/api/admin/system/restore", { name: "dassitare-not-there.json.gz", confirm: "RESTORE" });
    expect(missing.status).toBe(404);
    expect(await Category.countDocuments()).toBe(2);

    const ok = await admin.post("/api/admin/system/restore", { name: backup.body.name, confirm: "RESTORE" });
    expect(ok.status).toBe(200);
    made.push(ok.body.safetyBackup);
    expect(ok.body.safetyBackup).not.toBe(backup.body.name);
    expect((await Category.find({}).lean()).map((c) => c.slug)).toEqual(["before"]);

    // The owner is still signed in, and the safety copy is in the list.
    const system = await admin.get("/api/admin/system");
    expect(system.status).toBe(200);
    expect(system.body.backups.map((b: { name: string }) => b.name)).toContain(ok.body.safetyBackup);
  });
});

describe("shop facts on the info pages", () => {
  it("never shows a bracket or a placeholder, and leaves out what the owner hasn't filled in", async () => {
    await seedBase();
    for (const p of await Page.find({}).lean()) {
      const res = await request(app).get(`/api/pages/${p.slug}`);
      expect(res.status).toBe(200);
      expect(res.body.body).not.toMatch(/\{\{|\}\}|Draft for you|\[(?![^\]]*\]\()/);
    }
    const guide = (await request(app).get("/api/pages/size-guide")).body.body as string;
    expect(guide).not.toContain("Find your size");
    expect(guide).toContain("Between two sizes?");
    const care = (await request(app).get("/api/pages/care")).body.body as string;
    expect(care).not.toContain("How long they last");
    expect(care).toContain("hold it firmly.");
    expect(care).not.toContain("Keep holding");
    const faq = await request(app).get("/api/faq");
    expect(JSON.stringify(faq.body)).not.toMatch(/\{\{/);
  });

  it("uses the owner's values once they are saved in settings", async () => {
    await seedBase();
    const admin = await adminAgent();
    const rows = [
      { label: "XS", values: ["14", "10", "11", "10", "7"] },
      { label: "S", values: ["15", "", "", "", ""] },
    ];
    const saved = await admin.put("/api/admin/settings", { facts: { glueHoldSeconds: "30", wearTimeGlue: "up to two weeks", sizeChart: { unit: "mm", columns: ["Thumb", "Index", "Middle", "Ring", "Little"], rows } } });
    expect(saved.status).toBe(200);

    const care = (await request(app).get("/api/pages/care")).body.body as string;
    expect(care).toContain("Keep holding for 30 seconds.");
    expect(care).toContain("**With glue:** up to two weeks");
    expect(care).not.toContain("With adhesive tabs");

    const guide = (await request(app).get("/api/pages/size-guide")).body.body as string;
    expect(guide).toContain("| XS | 14 mm | 10 mm | 11 mm | 10 mm | 7 mm |");
    expect(guide).not.toContain("| S |"); // an unfinished row is not shown

    const overview = await admin.get("/api/admin/shop-facts");
    expect(overview.status).toBe(200);
    const item = (key: string) => overview.body.items.find((i: { key: string }) => i.key === key);
    expect(item("glue_hold_seconds").filled).toBe(true);
    expect(item("soak_minutes").filled).toBe(false);
    expect(item("soak_minutes").usedOn).toContain("Wear and care");
    expect(overview.body.bracketPages).toEqual([]);
  });

  it("drops sentences, list items, table rows and empty sections, and unknown placeholders", () => {
    const text = ["## A", "", "Keep this. Lose {{nope}} this. Keep that too.", "", "## B", "", "- {{nope}}", "", "## C", "", "| H | V |", "| --- | --- |", "| x | {{nope}} |", "", "## D", "", "Stay {{yes}}."].join("\n");
    expect(fillFacts(text, { yes: "here" })).toBe(["## A", "", "Keep this. Keep that too.", "", "## D", "", "Stay here."].join("\n"));
  });

  it("an exchange window of 0 hides the exchange sentences", async () => {
    await getSettings();
    await Settings.updateOne({ key: "main" }, { $set: { "exchange.windowDays": 0 } });
    invalidateSettings();
    expect(factValues(await getSettings()).exchange_days).toBe("");
    expect(await FaqItem.countDocuments()).toBe(0);
  });
});

describe("counting many pieces at once", () => {
  it("saves each line through the stock history and reports a bad line without stopping the rest", async () => {
    const admin = await adminAgent();
    const city = await seedCity();
    const a = await seedProduct({ stock: 5, sku: "BULK-A" });
    const b = await seedProduct({ stock: 5, sku: "BULK-B" });
    await place(b.variantId, String(city._id), { qty: 3 }); // 3 of B are now reserved

    const noReason = await admin.post("/api/admin/catalog/stock/bulk", { note: " ", items: [{ variantId: a.variantId, onHand: 9 }] });
    expect(noReason.status).toBe(400);

    const res = await admin.post("/api/admin/catalog/stock/bulk", {
      note: "Monthly count",
      items: [
        { variantId: a.variantId, onHand: 9 },
        { variantId: b.variantId, onHand: 1 },
        { variantId: "64b7f0c2a1b2c3d4e5f60718", onHand: 4 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(1);
    expect(res.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false, false]);
    expect(res.body.results[1].error).toContain("reserved");

    expect((await variant(a.variantId))!.onHand).toBe(9);
    expect((await variant(b.variantId))!.onHand).toBe(5);
    const move = await StockMovement.findOne({ variantId: a.variantId, reason: "manual_count" }).lean();
    expect(move).toMatchObject({ onHandDelta: 4, note: "Monthly count", actorName: "Owner" });
  });
});

describe("a product video", () => {
  it("refuses a file that is not a real MP4 or WebM, and stores one that is", async () => {
    const admin = await adminAgent();
    const fake = await admin.agent.post("/api/admin/catalog/uploads/video").set("x-csrf-token", admin.csrf).attach("file", Buffer.from("this is not a video"), { filename: "clip.mp4", contentType: "video/mp4" });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe("bad_type");

    // The smallest thing file-type reads as MP4: an "ftyp" box with the isom brand.
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2"), Buffer.alloc(64)]);
    const ok = await admin.agent.post("/api/admin/catalog/uploads/video").set("x-csrf-token", admin.csrf).attach("file", mp4, { filename: "clip.mp4", contentType: "video/mp4" });
    expect(ok.status).toBe(200);
    expect(ok.body.video.url).toMatch(/\/media\/products\/video\/.+\.mp4$/);

    const { product } = await seedProduct();
    const saved = await admin.put(`/api/admin/catalog/products/${String(product._id)}`, { video: ok.body.video });
    expect(saved.status).toBe(200);
    expect(saved.body.video.key).toBe(ok.body.video.key);
    const shown = await request(app).get(`/api/products/${product.slug}`);
    expect(shown.body.video.url).toBe(ok.body.video.url);

    // Still used by the product: kept. Taken off the product: the file goes.
    expect((await admin.del("/api/admin/catalog/uploads/video", { key: ok.body.video.key })).body.kept).toBe(true);
    await admin.put(`/api/admin/catalog/products/${String(product._id)}`, { video: null });
    expect((await admin.del("/api/admin/catalog/uploads/video", { key: ok.body.video.key })).body.kept).toBe(false);
  });
});
