import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { normalizePkMobile } from "../src/lib/phone.js";
import { formatRs } from "../src/lib/money.js";
import { verifyWhatsAppSignature } from "../src/integrations/whatsapp/cloud.js";
import { buildCapiPayload } from "../src/integrations/meta/capi.js";
import { Message, Order, Product, Settings } from "../src/models/index.js";
import { createBackup, restoreBackup } from "../src/services/backup.js";
import { handleInboundWhatsApp, handleWhatsAppStatus } from "../src/services/inbound.js";
import { transitionOrder } from "../src/services/orders.js";
import { drainQueue } from "../src/services/queue.js";
import { getSettings, invalidateSettings } from "../src/services/settings.js";
import { sendTestEmails } from "../src/services/test-emails.js";
import { buildDailySummary, ensureRecurringJobs } from "../src/jobs/handlers.js";
import { importProductsCsv } from "../src/services/csv-import.js";
import { SYSTEM } from "../src/services/stock.js";
import { adminAgent, app, drain, hoursFromNow, place, seedAlerts, seedCity, seedProduct, variant } from "./helpers.js";

const ADMIN = { kind: "admin" as const, name: "Owner" };

describe("basics", () => {
  it("phone formats", () => {
    expect(normalizePkMobile("03001234567")).toBe("+923001234567");
    expect(normalizePkMobile("+923001234567")).toBe("+923001234567");
    expect(normalizePkMobile("923001234567")).toBe("+923001234567");
    expect(normalizePkMobile("0300-123 4567")).toBe("+923001234567");
    expect(normalizePkMobile("0421234567")).toBeNull(); // landline
    expect(normalizePkMobile("0300123456")).toBeNull();
    expect(normalizePkMobile("+13001234567")).toBeNull();
  });

  it("prices show as Rs 1,450", () => {
    expect(formatRs(1450)).toBe("Rs 1,450");
    expect(formatRs(125000)).toBe("Rs 125,000");
  });
});

describe("search is tolerant of spelling", () => {
  it("jhumka, jhumki and earings all find the earrings", async () => {
    await seedProduct({ title: "Chandbali jhumka earrings", sku: "S-1" });
    await seedProduct({ title: "Velvet bangle set", sku: "S-2" });
    await seedProduct({ title: "Kundan choker necklace", sku: "S-3" });
    for (const q of ["jhumka", "jhumki", "jhumkay", "earings", "earrings", "earing", "JHUMKA", "chandbali", "chandbalee"]) {
      const r = await request(app).get("/api/search/suggest").query({ q });
      expect(r.body.products.map((p: any) => p.title), `query "${q}"`).toContain("Chandbali jhumka earrings");
    }
    const bangles = await request(app).get("/api/search/suggest").query({ q: "choori" });
    expect(bangles.body.products.map((p: any) => p.title)).toEqual(["Velvet bangle set"]);
    const haar = await request(app).get("/api/search/suggest").query({ q: "necklase" });
    expect(haar.body.products.map((p: any) => p.title)).toEqual(["Kundan choker necklace"]);
    const none = await request(app).get("/api/search/suggest").query({ q: "laptop" });
    expect(none.body.products).toEqual([]);
    // Suggestions carry image and price for the dropdown.
    const one = await request(app).get("/api/search/suggest").query({ q: "jhumka" });
    expect(one.body.products[0]).toHaveProperty("priceMin", 1000);
    expect(one.body.products[0]).toHaveProperty("image");
  });

  it("listing filters, sorting and paging work from the URL", async () => {
    const admin = await adminAgent();
    const cat = await admin.post("/api/admin/catalog/categories", { name: "Earrings" });
    const attr = await admin.post("/api/admin/catalog/attributes", { name: "Colour" });
    await admin.post("/api/admin/catalog/options", { attribute: attr.body.key, name: "Green" });
    await admin.post("/api/admin/catalog/options", { attribute: attr.body.key, name: "Red" });
    const mk = (title: string, price: number, colour: string, stock: number, sku: string) =>
      admin.post("/api/admin/catalog/products", { title, status: "published", categoryIds: [cat.body._id], attributes: { [attr.body.key]: [colour] }, variants: [{ sku, price, initialStock: stock }] });
    await mk("Green jhumka", 900, "green", 3, "L-1");
    await mk("Red jhumka", 1500, "red", 0, "L-2");
    await mk("Green studs", 400, "green", 5, "L-3");
    await admin.post("/api/admin/catalog/products", { title: "Draft piece", status: "draft", categoryIds: [cat.body._id], variants: [{ sku: "L-4", price: 100, initialStock: 5 }] });

    const all = await request(app).get("/api/products").query({ category: "earrings" });
    expect(all.body.total).toBe(3); // drafts are never shown
    const green = await request(app).get("/api/products").query({ category: "earrings", [attr.body.key]: "green", sort: "price_asc" });
    expect(green.body.products.map((p: any) => p.title)).toEqual(["Green studs", "Green jhumka"]);
    const cheap = await request(app).get("/api/products").query({ category: "earrings", max: 1000 });
    expect(cheap.body.total).toBe(2);
    const instock = await request(app).get("/api/products").query({ category: "earrings", availability: "in_stock" });
    expect(instock.body.products.map((p: any) => p.title)).not.toContain("Red jhumka");
    const facet = all.body.facets.find((f: any) => f.key === attr.body.key);
    expect(facet.options).toEqual(expect.arrayContaining([expect.objectContaining({ slug: "green", count: 2 }), expect.objectContaining({ slug: "red", count: 1 })]));
    expect((await request(app).get("/api/products").query({ category: "nope" })).status).toBe(404);
    // Sold out is visible on the product, with no invented low-stock note.
    const red = await request(app).get("/api/products/red-jhumka");
    expect(red.body.variants[0]).toMatchObject({ available: false, lowStock: null });
    const greenP = await request(app).get("/api/products/green-jhumka");
    expect(greenP.body.variants[0].lowStock).toBeNull(); // 3 left, low level is 2: no note
  });

  it("the low-stock note appears only when it is true", async () => {
    const { product, variantId } = await seedProduct({ stock: 2, title: "Last two" });
    const p = await request(app).get(`/api/products/${product.slug}`);
    expect(p.body.variants[0].lowStock).toBe(2);
    expect(variantId).toBeTruthy();
  });
});

describe("backups", () => {
  it("a backup restores exactly, after the database is wiped", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 4 });
    const o = await place(variantId, String(city._id));
    const before = await Order.findById(o._id).lean();
    const b = await createBackup();
    expect(b.bytes).toBeGreaterThan(200);

    // Disaster: everything is gone.
    for (const c of await mongoose.connection.db!.collections()) await c.deleteMany({});
    expect(await Order.countDocuments()).toBe(0);
    expect(await Product.countDocuments()).toBe(0);

    const r = await restoreBackup(b.name);
    expect(r.documents).toBeGreaterThan(5);
    const after = await Order.findById(o._id).lean();
    expect(after!.number).toBe(before!.number);
    expect(after!.total).toBe(before!.total);
    expect(after!._id).toBeInstanceOf(mongoose.Types.ObjectId); // types survive
    expect(after!.createdAt).toBeInstanceOf(Date);
    expect(await variant(variantId)).toMatchObject({ onHand: 4, reserved: 1, available: 3 });
    // The restored system keeps working.
    const done = await transitionOrder({ orderId: String(o._id), to: "confirmed", actor: ADMIN });
    expect(done!.orderStatus).toBe("confirmed");
  });

  it("the daily backup and daily summary are scheduled once", async () => {
    await ensureRecurringJobs();
    await ensureRecurringJobs();
    const { Job } = await import("../src/models/index.js");
    expect(await Job.countDocuments({ type: "backup" })).toBe(1);
    expect(await Job.countDocuments({ type: "daily_summary" })).toBe(1);
    const s = await Job.findOne({ type: "daily_summary" }).lean();
    expect(new Date(s!.runAt.getTime() + 5 * 3600_000).getUTCHours()).toBe(9); // 9am Karachi
  });
});

describe("daily summary", () => {
  it("counts orders, to pack, to call and problems, and is sent to the owner", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 9 });
    const a = await place(variantId, String(city._id), { phone: "03001111111" });
    await place(variantId, String(city._id), { phone: "03002222222" });
    await transitionOrder({ orderId: String(a._id), to: "confirmed", actor: ADMIN });
    const s = await buildDailySummary();
    expect(s).toMatchObject({ placed: 2, toPack: 1, toCall: 0, dispatched: 0 });
    await ensureRecurringJobs();
    await drainQueue(hoursFromNow(25));
    await drainQueue(hoursFromNow(25));
    const sum = await Message.find({ template: "daily_summary" }).lean();
    expect(sum.map((m) => m.channel)).toEqual(["email"]);
    expect(sum[0]!.text).toContain("To pack: 1");
  });

  it("an alert switched off in settings is not sent", async () => {
    await seedAlerts();
    await Settings.updateOne({ key: "main" }, { $set: { "alerts.enabled.new_order": false } });
    invalidateSettings();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    expect(await Message.countDocuments({ orderId: o._id, audience: "owner" })).toBe(0);
    expect(await Message.countDocuments({ orderId: o._id, audience: "customer" })).toBe(2);
  });

  it("low stock alerts the owner with the vendor", async () => {
    await seedAlerts();
    const admin = await adminAgent();
    const p = await admin.post("/api/admin/catalog/products", { title: "Low piece", vendor: "Anarkali Traders", status: "published", variants: [{ sku: "LOW-1", price: 800, initialStock: 3, lowStockLevel: 2 }] });
    const city = await seedCity();
    await place(String(p.body.variants[0]._id), String(city._id));
    await drain();
    await drain();
    const alert = await Message.findOne({ template: "low_stock", channel: "email" }).lean();
    expect(alert!.text).toContain("Low piece");
    expect(alert!.text).toContain("Anarkali Traders");
  });
});

describe("emails", () => {
  it("the test button sends one of every email, each with a plain-text version", async () => {
    const r = await sendTestEmails("me@example.com");
    expect(r.failed).toBe(0);
    expect(r.sent).toBeGreaterThanOrEqual(25);
    const templates = r.results.map((x) => x.template);
    for (const t of [
      "order_received_cod", "order_received_advance", "confirm_reminder", "final_reminder", "order_confirmed", "payment_checking", "payment_received",
      "payment_problem", "dispatched", "out_for_delivery", "delivered", "review_request", "cancelled", "return_update", "return_received", "refund_sent",
      "exchange_received", "back_in_stock",
      "owner_new_order", "owner_pack_this", "owner_check_payment", "owner_order_cancelled", "owner_return_to_inspect", "owner_exchange_request",
      "owner_low_stock", "owner_daily_summary", "owner_system_problem", "owner_admin_login",
      "custom_request_received", "custom_quote", "custom_quote_reminder", "custom_quote_expired", "custom_request_declined", "custom_making_started", "custom_ready",
      "owner_custom_request", "owner_quote_accepted", "owner_make_this", "owner_custom_due_soon",
    ]) {
      expect(templates, `missing ${t}`).toContain(t);
    }
  });

  it("emails carry the star line, the brand colours and no invented claims", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    const m = await Message.findOne({ orderId: o._id, channel: "email", audience: "customer" }).lean();
    expect(m!.html).toContain("#B4235A"); // Rani button
    expect(m!.html).toContain("#C8963E"); // Sona point of light
    for (const stage of ["Placed", "Confirmed", "Dispatched", "On the way", "Delivered"]) expect(m!.html).toContain(stage);
    expect(m!.html.toLowerCase()).not.toMatch(/tarnish-proof|hypoallergenic|no\. ?1 in pakistan|only \d+ left/);
    expect(m!.text.length).toBeGreaterThan(80);
    expect(m!.text).not.toContain("<");
  });
});

describe("WhatsApp", () => {
  it("checks the webhook signature on the raw body", () => {
    const secret = "app-secret";
    const raw = Buffer.from(JSON.stringify({ entry: [{ id: "1" }] }));
    const sig = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
    expect(verifyWhatsAppSignature(raw, sig, secret)).toBe(true);
    expect(verifyWhatsAppSignature(Buffer.from(raw.toString() + " "), sig, secret)).toBe(false); // one byte different
    expect(verifyWhatsAppSignature(raw, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyWhatsAppSignature(raw, undefined, secret)).toBe(false);
  });

  it("refuses webhooks without a valid signature", async () => {
    const r = await request(app).post("/api/webhooks/whatsapp").set("content-type", "application/json").send(JSON.stringify({ entry: [] }));
    expect(r.status).toBe(401);
    expect((await request(app).get("/api/webhooks/whatsapp").query({ "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "1" })).status).toBe(403);
  });

  it("a customer replying YES confirms their order; a repeated webhook is ignored", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id), { phone: "03001234567" });
    await drain();
    const first = await handleInboundWhatsApp({ id: "wamid.A1", from: "923001234567", text: "Haan" });
    expect(first).toMatchObject({ confirmed: o.number });
    expect((await Order.findById(o._id).lean())!.orderStatus).toBe("confirmed");
    const again = await handleInboundWhatsApp({ id: "wamid.A1", from: "923001234567", text: "Haan" });
    expect(again).toEqual({ duplicate: true });
    expect(await Message.countDocuments({ template: "reply" })).toBe(1);
  });

  it("delivery status updates are recorded; a failed message becomes a one-tap button", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    const wa = await Message.findOne({ orderId: o._id, channel: "whatsapp" }).lean();
    await handleWhatsAppStatus({ id: wa!.providerId, status: "delivered" });
    expect((await Message.findById(wa!._id).lean())!.status).toBe("delivered");
    await handleWhatsAppStatus({ id: wa!.providerId, status: "failed", error: "Re-engagement message" });
    const failed = await Message.findById(wa!._id).lean();
    expect(failed!.status).toBe("manual_pending");
    expect(failed!.waFallbackUrl).toContain("wa.me");
  });
});

describe("Meta Conversions API", () => {
  it("hashes contact details and shares the event id", () => {
    const body: any = buildCapiPayload({
      event_name: "Purchase",
      event_time: 1700000000,
      event_id: "purchase_TP-ABC234_x",
      user: { phone: "+923001234567", email: " Hira@Example.com ", city: "Rahim Yar Khan", ip: "203.0.113.5", userAgent: "UA", fbp: "fb.1.1.2" },
      custom: { currency: "PKR", value: 1650, content_ids: ["v1"], order_id: "DS-ABC234" },
    });
    const ev = body.data[0];
    const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
    expect(ev.event_id).toBe("purchase_TP-ABC234_x");
    expect(ev.action_source).toBe("website");
    expect(ev.user_data.ph).toEqual([sha("923001234567")]);
    expect(ev.user_data.em).toEqual([sha("hira@example.com")]);
    expect(ev.user_data.ct).toEqual([sha("rahimyarkhan")]);
    expect(ev.user_data.country).toEqual([sha("pk")]);
    expect(ev.user_data.fbp).toBe("fb.1.1.2"); // not hashed
    expect(ev.user_data.client_ip_address).toBe("203.0.113.5");
    expect(JSON.stringify(body)).not.toContain("3001234567");
    expect(ev.custom_data).toMatchObject({ currency: "PKR", value: 1650, content_type: "product" });
  });

  it("the product feed has live price and stock, and leaves demo products out", async () => {
    const { product, variantId } = await seedProduct({ stock: 2, price: 1450, title: "Feed piece" });
    await Product.updateOne({ _id: product._id }, { $set: { images: [{ key: "k", url: "https://img.example/p.webp" }] } });
    const demo = await seedProduct({ title: "Demo: thing", sku: "DM-1" });
    await Product.updateOne({ _id: demo.product._id }, { $set: { isDemo: true, images: [{ key: "k2", url: "https://img.example/d.webp" }] } });
    const feed = await request(app).get("/api/feeds/meta.xml");
    expect(feed.headers["content-type"]).toContain("xml");
    expect(feed.text).toContain(`<g:id>${variantId}</g:id>`); // same id the pixel uses
    expect(feed.text).toContain("<g:price>1450.00 PKR</g:price>");
    expect(feed.text).toContain("<g:availability>in stock</g:availability>");
    expect(feed.text).not.toContain("Demo: thing");
  });
});

describe("payment screenshots are private", () => {
  it("only a signed-in admin can open one", async () => {
    await getSettings();
    await Settings.updateOne({ key: "main" }, { $set: { "payments.accounts": [{ method: "jazzcash", title: "JazzCash", accountNumber: "0300", enabled: true }] } });
    invalidateSettings();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id), { paymentMethod: "jazzcash" });
    const { signLink } = await import("../src/lib/signed-links.js");
    const sharp = (await import("sharp")).default;
    const shot = await sharp({ create: { width: 400, height: 800, channels: 3, background: "#fff" } }).png().toBuffer();
    const token = signLink(String(o._id), "order", 30);
    const sub = await request(app).post(`/api/o/${token}/payment`).field("transactionId", "JC-778899").attach("screenshot", shot, { filename: "pay.png", contentType: "image/png" });
    expect(sub.status).toBe(200);
    const saved = await Order.findById(o._id).lean();
    expect(saved!.payment.screenshotKey).toBeTruthy();
    // Not reachable from the public media folder or without login.
    expect((await request(app).get(`/media/${saved!.payment.screenshotKey}`)).status).toBe(404);
    expect((await request(app).get(`/api/admin/orders/${o._id}/payment/screenshot`)).status).toBe(401);
    const admin = await adminAgent();
    const img = await admin.get(`/api/admin/orders/${o._id}/payment/screenshot`);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toContain("image/");
    expect(img.headers["cache-control"]).toContain("no-store");
    // A text file pretending to be a screenshot is refused.
    const fake = await request(app).post(`/api/o/${token}/payment`).field("transactionId", "JC-778899").attach("screenshot", Buffer.from("not an image"), { filename: "pay.png", contentType: "image/png" });
    expect(fake.status).toBe(400);
  });
});

describe("CSV import", () => {
  it("previews with clear errors and saves nothing until the file is clean", async () => {
    const bad = `title,sku,price,stock,category\nGold jhumka,GJ-1,1450,5,Earrings\nGold jhumka,GJ-1,abc,-2,Nowhere\n,GJ-3,900,1,`;
    const prev = await importProductsCsv(bad, true, SYSTEM);
    expect(prev.ok).toBe(false);
    expect(prev.committed).toBeFalsy();
    const rowErrors = prev.rows.flatMap((r: any) => r.errors).join(" ");
    expect(rowErrors).toMatch(/appears twice/);
    expect(rowErrors).toMatch(/whole number of rupees/);
    expect(rowErrors).toMatch(/doesn't exist/);
    expect(rowErrors).toMatch(/Title is empty/);
    expect(await Product.countDocuments()).toBe(0);

    const good = `title,sku,price,stock,variant\nGold jhumka,GJ-1,1450,5,Gold\nGold jhumka,GJ-2,1450,3,Silver\n"Bangle, velvet",BV-1,900,2,`;
    const preview = await importProductsCsv(good, false, SYSTEM);
    expect(preview).toMatchObject({ ok: true, committed: false, productCount: 2, variantCount: 3 });
    expect(await Product.countDocuments()).toBe(0);
    const done = await importProductsCsv(good, true, SYSTEM);
    expect(done).toMatchObject({ ok: true, committed: true, productCount: 2 });
    const p = await Product.findOne({ title: "Gold jhumka" }).lean();
    expect(p!.status).toBe("draft");
    expect(await Product.exists({ title: "Bangle, velvet" })).toBeTruthy();
  });
});

describe("stock screen", () => {
  it("records every change with reason, person and time; on hand can't go below reserved", async () => {
    const admin = await adminAgent();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 3 });
    await place(variantId, String(city._id), { qty: 2 });
    const tooLow = await admin.post(`/api/admin/catalog/stock/${variantId}`, { type: "set", onHand: 1 });
    expect(tooLow.status).toBe(409);
    expect(tooLow.body.error.message).toContain("2 of these are reserved");
    const set = await admin.post(`/api/admin/catalog/stock/${variantId}`, { type: "set", onHand: 10, note: "Counted the drawer" });
    expect(set.body.variant).toMatchObject({ onHand: 10, reserved: 2, available: 8 });
    const recv = await admin.post(`/api/admin/catalog/stock/${variantId}`, { type: "receive", qty: 5, unitCost: 350, vendor: "Anarkali Traders" });
    expect(recv.body.variant).toMatchObject({ onHand: 15, available: 13 });
    const hist = await admin.get(`/api/admin/catalog/stock/${variantId}/history`);
    const reasons = hist.body.movements.map((m: any) => m.reason);
    expect(reasons).toEqual(expect.arrayContaining(["received_from_vendor", "manual_count", "order_reserved"]));
    const count = hist.body.movements.find((m: any) => m.reason === "manual_count");
    expect(count).toMatchObject({ actorName: "Owner", note: "Counted the drawer", onHandDelta: 7 });
    expect(count.createdAt).toBeTruthy();
    expect(hist.body.movements.find((m: any) => m.reason === "received_from_vendor")).toMatchObject({ vendor: "Anarkali Traders", unitCost: 350 });
  });
});

describe("backup order notification inside admin", () => {
  it("a new order always leaves a notice in admin, even when alerts are off and nothing has been sent", async () => {
    const { AdminNotice } = await import("../src/models/system.js");
    await seedAlerts();
    await Settings.updateOne({ key: "main" }, { $set: { "alerts.enabled.new_order": false } });
    invalidateSettings();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));

    // Saved with the order itself: it exists before the worker has run a single job.
    const before = await AdminNotice.find({ orderId: o._id }).lean();
    expect(before).toHaveLength(1);
    expect(before[0].kind).toBe("new_order");
    expect(before[0].title).toContain(o.number);
    expect(before[0].link).toBe(`/admin/orders/${o._id}`);

    // Running the jobs does not create a second notice for the same order.
    await drain();
    expect(await AdminNotice.countDocuments({ orderId: o._id, kind: "new_order" })).toBe(1);
    expect(await Message.countDocuments({ orderId: o._id, audience: "owner" })).toBe(0);
  });

  it("admin can list notices and mark them read; visitors cannot", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    expect((await request(app).get("/api/admin/notices")).status).toBe(401);

    const admin = await adminAgent();
    const list = await admin.get("/api/admin/notices");
    expect(list.status).toBe(200);
    expect(list.body.unread).toBeGreaterThanOrEqual(1);
    const mine = list.body.items.find((n: any) => n.orderId === String(o._id));
    expect(mine).toMatchObject({ kind: "new_order", read: false });

    const read = await admin.post("/api/admin/notices/read", { ids: [mine.id] });
    expect(read.status).toBe(200);
    const after = await admin.get("/api/admin/notices");
    expect(after.body.items.find((n: any) => n.id === mine.id).read).toBe(true);
  });
});

describe("simple email: everything to the owner's own inbox", () => {
  it("OWNER_EMAIL always gets owner alerts, and EMAIL_CUSTOMERS=off sends nothing to customers", async () => {
    const { env } = await import("../src/config/env.js");
    const before = { owner: env.OWNER_EMAIL, customers: env.EMAIL_CUSTOMERS };
    (env as any).OWNER_EMAIL = "Owner.Inbox@example.test";
    (env as any).EMAIL_CUSTOMERS = "off";
    try {
      const city = await seedCity();
      const { variantId } = await seedProduct({ stock: 2 });
      // No alert address has been typed in admin: the owner's inbox still gets the alert.
      const order = await place(variantId, String(city._id), { email: "customer@example.com" });
      await drain();

      const owner = await Message.find({ orderId: order._id, audience: "owner", template: "new_order" }).lean();
      expect(owner).toHaveLength(1);
      expect(owner[0]).toMatchObject({ channel: "email", to: "owner.inbox@example.test", status: "sent" });

      const customer = await Message.find({ orderId: order._id, audience: "customer", channel: "email" }).lean();
      expect(customer.length).toBeGreaterThan(0);
      expect(customer.every((m) => m.status === "skipped")).toBe(true);
      // The order itself is untouched and can still be confirmed.
      expect((await Order.findById(order._id).lean())!.orderStatus).toBe("pending_confirmation");
    } finally {
      (env as any).OWNER_EMAIL = before.owner;
      (env as any).EMAIL_CUSTOMERS = before.customers;
    }
  });
});
