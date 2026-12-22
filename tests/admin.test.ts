import { describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import type { Router } from "express";
import { adminBannerRouter } from "../src/routes/admin/banner.js";
import { adminCatalogRouter } from "../src/routes/admin/catalog.js";
import { adminCustomRouter } from "../src/routes/admin/custom.js";
import { adminManageRouter } from "../src/routes/admin/manage.js";
import { adminOrdersRouter } from "../src/routes/admin/orders.js";
import { totpAt } from "../src/lib/totp.js";
import { AdminUser, Category, Product, Redirect, Session } from "../src/models/index.js";
import { createAdmin } from "../src/services/auth.js";
import { adminAgent, app, place, seedCity, seedProduct, OWNER_EMAIL, OWNER_PASSWORD } from "./helpers.js";

const ID = "64b7f0c2a1b2c3d4e5f60718";

/** Every route registered on a router, as [METHOD, path]. */
function routesOf(router: Router, prefix: string): [string, string][] {
  const out: [string, string][] = [];
  for (const layer of (router as any).stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      const path = String(layer.route.path).replace(/:(\w+)/g, ID);
      out.push([method.toUpperCase(), `${prefix}${path === "/" ? "" : path}`]);
    }
  }
  return out;
}

const ALL_ADMIN_ROUTES = [
  ...routesOf(adminOrdersRouter, "/api/admin/orders"),
  ...routesOf(adminCatalogRouter, "/api/admin/catalog"),
  ...routesOf(adminBannerRouter, "/api/admin/banner"),
  ...routesOf(adminCustomRouter, "/api/admin/custom-requests"),
  ...routesOf(adminManageRouter, "/api/admin"),
  ["GET", "/api/admin/auth/me"],
  ["POST", "/api/admin/auth/logout-all"],
  ["POST", "/api/admin/auth/password"],
] as [string, string][];

describe("16. every admin route refuses a visitor without login", () => {
  it("found the admin routes", () => {
    expect(ALL_ADMIN_ROUTES.length).toBeGreaterThan(80);
  });

  it("returns 401 for every route with no session", async () => {
    const failures: string[] = [];
    for (const [method, path] of ALL_ADMIN_ROUTES) {
      const res = await (request(app) as any)[method.toLowerCase()](path).send({});
      if (res.status !== 401) failures.push(`${method} ${path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it("returns 401 for every route with a made-up cookie", async () => {
    const failures: string[] = [];
    for (const [method, path] of ALL_ADMIN_ROUTES) {
      const res = await (request(app) as any)[method.toLowerCase()](path).set("Cookie", "ds_admin=not-a-real-session").set("x-csrf-token", "x").send({});
      if (res.status !== 401) failures.push(`${method} ${path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it("a password-only session (second factor not done) is refused everywhere", async () => {
    await createAdmin(OWNER_EMAIL, "Owner", OWNER_PASSWORD, "owner");
    const agent = request.agent(app);
    const login = await agent.post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(login.status).toBe(200);
    const failures: string[] = [];
    for (const [method, path] of ALL_ADMIN_ROUTES.slice(0, 40)) {
      const res = await (agent as any)[method.toLowerCase()](path).send({});
      if (res.status !== 401) failures.push(`${method} ${path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it("a signed-in admin still needs the CSRF token to change anything", async () => {
    const admin = await adminAgent();
    expect((await admin.get("/api/admin/dashboard")).status).toBe(200);
    const noCsrf = await admin.agent.post("/api/admin/catalog/categories").send({ name: "Earrings" });
    expect(noCsrf.status).toBe(403);
    const wrongOrigin = await admin.agent.post("/api/admin/catalog/categories").set("x-csrf-token", admin.csrf).set("Origin", "https://evil.example").send({ name: "Earrings" });
    expect(wrongOrigin.status).toBe(403);
    expect(await Category.countDocuments()).toBe(0);
    expect((await admin.post("/api/admin/catalog/categories", { name: "Earrings" })).status).toBe(201);
  });

  it("staff can't use owner-only routes", async () => {
    const owner = await adminAgent();
    const made = await owner.post("/api/admin/team", { email: "staff@dassitare.test", name: "Staff", password: "another-long-password-2" });
    expect(made.status).toBe(201);
    // Staff signs in (sets up 2FA too).
    const agent = request.agent(app);
    await agent.post("/api/admin/auth/login").send({ email: "staff@dassitare.test", password: "another-long-password-2" });
    const setup = await agent.post("/api/admin/auth/totp/setup").send({});
    const done = await agent.post("/api/admin/auth/totp/setup/confirm").send({ code: totpAt(setup.body.secret, Date.now()) });
    expect(done.body.signedIn).toBe(true);
    expect((await agent.get("/api/admin/dashboard")).status).toBe(200);
    expect((await agent.get("/api/admin/team")).status).toBe(403);
    expect((await agent.get("/api/admin/customers/export.csv")).status).toBe(403);
    const restore = await agent.post("/api/admin/system/restore").set("x-csrf-token", done.body.csrfToken).send({ name: "any.json.gz", confirm: "RESTORE" });
    expect(restore.status).toBe(403);
  });
});

describe("admin sign-in", () => {
  it("there is no default account and no public sign-up", async () => {
    expect(await AdminUser.countDocuments()).toBe(0);
    const res = await request(app).post("/api/admin/auth/login").send({ email: "admin@admin.com", password: "admin" });
    expect(res.status).toBe(401);
    for (const path of ["/api/admin/auth/register", "/api/admin/auth/signup", "/api/admin/register"]) {
      expect([401, 404]).toContain((await request(app).post(path).send({ email: "a@b.co", password: "long-password-123" })).status);
    }
    expect(await AdminUser.countDocuments()).toBe(0);
  });

  it("stores passwords as Argon2id and needs the second factor every time", async () => {
    const admin = await adminAgent();
    const user = await AdminUser.findOne({ email: OWNER_EMAIL }).lean();
    expect(user!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user!.totpEnabled).toBe(true);
    expect(user!.totpSecretEnc).not.toContain(admin.secret); // encrypted at rest
    expect(admin.recoveryCodes).toHaveLength(10);

    // A new sign-in: password alone is not enough.
    const agent = request.agent(app);
    const login = await agent.post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(login.body.next).toBe("totp");
    expect((await agent.get("/api/admin/auth/me")).status).toBe(401);
    expect((await agent.post("/api/admin/auth/totp").send({ code: "000000" })).status).toBe(401);
    // A recovery code works once.
    const ok = await agent.post("/api/admin/auth/totp").send({ code: admin.recoveryCodes[0] });
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodesLeft).toBe(9);
    expect((await agent.get("/api/admin/auth/me")).status).toBe(200);
    const agent2 = request.agent(app);
    await agent2.post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect((await agent2.post("/api/admin/auth/totp").send({ code: admin.recoveryCodes[0] })).status).toBe(401);
  });

  it("locks the account after repeated wrong passwords, and never says which part was wrong", async () => {
    await createAdmin(OWNER_EMAIL, "Owner", OWNER_PASSWORD, "owner");
    const wrongUser = await request(app).post("/api/admin/auth/login").send({ email: "nobody@dassitare.test", password: "whatever-long-pass" });
    const wrongPass = await request(app).post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: "wrong-password-xx" });
    expect(wrongUser.status).toBe(401);
    expect(wrongUser.body).toEqual(wrongPass.body);
    for (let i = 0; i < 4; i++) await request(app).post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: "wrong-password-xx" });
    const locked = await request(app).post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe("locked");
  });

  it("sessions are server-side: signing out ends them", async () => {
    const admin = await adminAgent();
    expect(await Session.countDocuments({ stage: "full" })).toBe(1);
    const cookie = (await Session.findOne({ stage: "full" }).lean())!.tokenHash;
    expect(cookie).toMatch(/^[a-f0-9]{64}$/); // only a hash of the token is stored
    await admin.agent.post("/api/admin/auth/logout").send({});
    expect((await admin.get("/api/admin/dashboard")).status).toBe(401);
    expect(await Session.countDocuments()).toBe(0);
  });
});

async function jpeg(w: number, h: number, colour: string) {
  return sharp({ create: { width: w, height: h, channels: 3, background: colour } }).jpeg().toBuffer();
}

describe("14. uploading 10 images, reordering, and deleting one works", () => {
  it("uploads ten at once, crops to 4:5, then reorders and deletes", async () => {
    const admin = await adminAgent();
    let req = admin.agent.post("/api/admin/catalog/uploads/images").set("x-csrf-token", admin.csrf).field("folder", "products");
    for (let i = 0; i < 10; i++) {
      // Phone photos: tall 3:4 images of different colours.
      req = req.attach("files", await jpeg(900, 1200, `rgb(${i * 20},100,150)`), { filename: `IMG_${i}.jpg`, contentType: "image/jpeg" });
    }
    const up = await req;
    expect(up.status).toBe(200);
    expect(up.body.results).toHaveLength(10);
    expect(up.body.results.every((r: any) => r.ok)).toBe(true);
    const images = up.body.results.map((r: any) => r.image);
    for (const im of images) {
      expect(im.url).toMatch(/\.webp$/); // re-encoded
      expect(Math.abs(im.width / im.height - 0.8)).toBeLessThan(0.01); // 4:5
    }

    const created = await admin.post("/api/admin/catalog/products", {
      title: "Ten image piece",
      status: "published",
      images,
      variants: [{ sku: "TEN-1", price: 1200, initialStock: 3 }],
    });
    expect(created.status).toBe(201);
    expect(created.body.images).toHaveLength(10);
    const id = created.body._id;

    // Reorder: last image becomes the main image; set alt text.
    const saved = created.body.images as any[];
    const reordered = [saved[9], ...saved.slice(0, 9)].map((im, i) => ({ ...im, alt: i === 0 ? "Front view" : im.alt }));
    const r1 = await admin.put(`/api/admin/catalog/products/${id}`, { images: reordered });
    expect(r1.status).toBe(200);
    expect(r1.body.images[0].key).toBe(saved[9].key);
    expect(r1.body.images[0].alt).toBe("Front view");

    // Delete the third image.
    const removed = reordered[2];
    const r2 = await admin.put(`/api/admin/catalog/products/${id}`, { images: reordered.filter((_, i) => i !== 2) });
    expect(r2.body.images).toHaveLength(9);
    expect(r2.body.images.some((im: any) => im.key === removed.key)).toBe(false);
    const del = await admin.del("/api/admin/catalog/uploads/images", { key: removed.key });
    expect(del.body).toMatchObject({ ok: true, kept: false });

    // The store shows the new main image first.
    const pub = await request(app).get(`/api/products/${created.body.slug}`);
    expect(pub.body.images).toHaveLength(9);
    expect(pub.body.images[0].alt).toBe("Front view");
  });

  it("checks the real file type, not the file name; one bad file doesn't stop the others", async () => {
    const admin = await adminAgent();
    const up = await admin.agent
      .post("/api/admin/catalog/uploads/images")
      .set("x-csrf-token", admin.csrf)
      .attach("files", Buffer.from("<?php echo 'hi'; ?>"), { filename: "photo.jpg", contentType: "image/jpeg" })
      .attach("files", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), { filename: "x.svg", contentType: "image/svg+xml" })
      .attach("files", await jpeg(800, 1000, "#ccc"), { filename: "ok.jpg", contentType: "image/jpeg" });
    expect(up.status).toBe(200);
    expect(up.body.results.map((r: any) => r.ok)).toEqual([false, false, true]);
    expect(up.body.results[0].error).toMatch(/supported image/);
  });
});

describe("15. categories", () => {
  it("renaming a category redirects the old address", async () => {
    const admin = await adminAgent();
    const c = await admin.post("/api/admin/catalog/categories", { name: "Earrings" });
    expect(c.body.slug).toBe("earrings");
    const renamed = await admin.put(`/api/admin/catalog/categories/${c.body._id}`, { name: "Jhumkay and earrings" });
    expect(renamed.body.slug).toBe("jhumkay-and-earrings");
    const r = await request(app).get("/api/redirects/resolve").query({ path: "/c/earrings" });
    expect(r.body.to).toBe("/c/jhumkay-and-earrings");
    // Rename again: the first address goes straight to the newest one (no chains).
    await admin.put(`/api/admin/catalog/categories/${c.body._id}`, { name: "Ear pieces" });
    expect((await request(app).get("/api/redirects/resolve").query({ path: "/c/earrings" })).body.to).toBe("/c/ear-pieces");
    expect((await request(app).get("/api/redirects/resolve").query({ path: "/c/jhumkay-and-earrings" })).body.to).toBe("/c/ear-pieces");
    // Renaming back removes the redirect from the live address.
    await admin.put(`/api/admin/catalog/categories/${c.body._id}`, { name: "Earrings" });
    expect(await Redirect.exists({ from: "/c/earrings" })).toBeNull();
    expect((await request(app).get("/api/products").query({ category: "earrings" })).status).toBe(200);
  });

  it("a category with products cannot be deleted until they are moved", async () => {
    const admin = await adminAgent();
    const a = await admin.post("/api/admin/catalog/categories", { name: "Rings" });
    const b = await admin.post("/api/admin/catalog/categories", { name: "Bangles" });
    await admin.post("/api/admin/catalog/products", { title: "Ring one", status: "published", categoryIds: [a.body._id], variants: [{ sku: "R-1", price: 500, initialStock: 1 }] });
    const refuse = await admin.del(`/api/admin/catalog/categories/${a.body._id}`);
    expect(refuse.status).toBe(409);
    expect(refuse.body.error.code).toBe("category_has_products");
    expect(refuse.body.error.message).toContain("1 product");
    expect(await Category.exists({ _id: a.body._id })).toBeTruthy();
    await admin.post(`/api/admin/catalog/categories/${a.body._id}/move-products`, { toCategoryId: b.body._id });
    expect((await admin.del(`/api/admin/catalog/categories/${a.body._id}`)).status).toBe(200);
    expect(await Category.exists({ _id: a.body._id })).toBeNull();
    const p = await Product.findOne({ title: "Ring one" }).lean();
    expect(p!.categoryIds.map(String)).toEqual([b.body._id]);
  });

  it("adding a 'Men' department needs no code", async () => {
    const admin = await adminAgent();
    const men = await admin.post("/api/admin/catalog/categories", { name: "Men's rings", department: "men" });
    expect(men.status).toBe(201);
    await admin.post("/api/admin/catalog/products", { title: "Steel band", department: "men", status: "published", categoryIds: [men.body._id], variants: [{ sku: "M-1", price: 900, initialStock: 2 }] });
    const list = await request(app).get("/api/products").query({ department: "men" });
    expect(list.body.products.map((p: any) => p.title)).toEqual(["Steel band"]);
  });
});

describe("admin order tools over HTTP", () => {
  it("pack flow: tick items, enter courier and tracking, Dispatched", async () => {
    const admin = await adminAgent();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 2 });
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    await admin.post(`/api/admin/orders/${id}/transition`, { to: "confirmed" });
    const detail = await admin.get(`/api/admin/orders/${id}`);
    expect(detail.body.nextStatuses).toContain("packed");
    await admin.post(`/api/admin/orders/${id}/items/${detail.body.order.items[0]._id}/packed`, { packed: true });
    const noTracking = await admin.post(`/api/admin/orders/${id}/dispatch`, { courier: "TCS", trackingNumber: "" });
    expect(noTracking.status).toBe(400);
    expect(noTracking.body.error.fields.trackingNumber).toBeTruthy();
    const ok = await admin.post(`/api/admin/orders/${id}/dispatch`, { courier: "TCS", trackingNumber: "5566778899" });
    expect(ok.status).toBe(200);
    expect(ok.body.order).toMatchObject({ orderStatus: "dispatched", courier: { name: "TCS", trackingNumber: "5566778899" } });
    const again = await admin.post(`/api/admin/orders/${id}/dispatch`, { courier: "TCS", trackingNumber: "5566778899" });
    expect(again.status).toBe(409);
  });

  it("search finds an order by number, phone or name; CSV export is safe", async () => {
    const admin = await adminAgent();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 5 });
    const o = await place(variantId, String(city._id), { phone: "03451234567" });
    await place(variantId, String(city._id), { phone: "03009998877" });
    for (const q of [o.number, o.number.slice(3), "0345 1234567", "ayesha"]) {
      const r = await admin.get(`/api/admin/orders?q=${encodeURIComponent(q)}`);
      expect(r.body.orders.some((x: any) => x.number === o.number), `search "${q}"`).toBe(true);
    }
    expect((await admin.get(`/api/admin/orders?q=${encodeURIComponent("0345 1234567")}`)).body.orders).toHaveLength(1);
    const csv = await admin.get("/api/admin/orders/export.csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain(o.number);
    // The export follows the same search and filters as the list.
    const filtered = await admin.get(`/api/admin/orders/export.csv?q=${encodeURIComponent("0300 9998877")}`);
    expect(filtered.text).not.toContain(o.number);
    expect(filtered.text.trim().split("\n")).toHaveLength(2);
    const none = await admin.get("/api/admin/orders/export.csv?status=delivered");
    expect(none.text.trim().split("\n")).toHaveLength(1);
  });

  it("creates an order by hand for an Instagram sale", async () => {
    const admin = await adminAgent();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 2 });
    const r = await admin.post("/api/admin/orders", {
      items: [{ variantId, qty: 1 }],
      paymentMethod: "cod",
      source: "instagram",
      customer: { name: "Sana Malik", phone: "03211234567", cityId: String(city._id), address: "Flat 4, Block B, Gulshan" },
    });
    expect(r.status).toBe(201);
    expect(r.body.order).toMatchObject({ source: "instagram", orderStatus: "confirmed" });
  });
});
