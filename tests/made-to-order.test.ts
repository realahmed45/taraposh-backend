import { describe, expect, it } from "vitest";
import request from "supertest";
import { Customer, MakingDay, Message, Order, StockMovement, Variant } from "../src/models/index.js";
import { pkDateKey } from "../src/lib/time.js";
import { createProduct, getPublicProduct, listProducts, updateProduct } from "../src/services/catalog.js";
import { customerCancel, customerConfirm, editOrderItems, placeOrder, transitionOrder } from "../src/services/orders.js";
import { buildQuote } from "../src/services/pricing.js";
import { SYSTEM } from "../src/services/stock.js";
import { adminAgent, app, drain, orderInput, place, seedAlerts, seedCity, variant } from "./helpers.js";

const ADMIN = { kind: "admin" as const, name: "Owner" };
const IMAGE = { key: "t/one", url: "https://img.example.com/one.webp", alt: "", variantIds: [] };
let n = 0;

/** A made-to-order product with no stock at all. */
async function seedMadeToOrder(opts: { capacity?: number | null; makingDays?: number; stock?: number } = {}) {
  const sku = `MTO-${++n}-${Date.now().toString(36).toUpperCase()}`;
  const p = await createProduct(
    {
      title: "Hand-painted set",
      status: "published",
      fulfilment: "made_to_order",
      makingDays: opts.makingDays ?? 4,
      dailyCapacity: opts.capacity ?? null,
      images: [IMAGE],
      variants: [{ sku, price: 2500, unitCost: 600, initialStock: opts.stock ?? 0 }],
    },
    SYSTEM,
  );
  const v = await Variant.findOne({ productId: p._id }).lean();
  return { product: p, variantId: String(v!._id) };
}

/** Sizes M and "custom" (send my measurements), kept in stock. */
async function seedMeasured(opts: { accepts?: boolean } = {}) {
  const tag = `${++n}-${Date.now().toString(36).toUpperCase()}`;
  const p = await createProduct(
    {
      title: "Almond set",
      status: "published",
      acceptsMeasurements: opts.accepts ?? true,
      variants: [
        { sku: `ALM-M-${tag}`, price: 1800, options: { size: "m" }, initialStock: 5 },
        { sku: `ALM-C-${tag}`, price: 2200, options: { size: "custom" }, initialStock: 5 },
      ],
    },
    SYSTEM,
  );
  const vs = await Variant.find({ productId: p._id }).sort({ order: 1 }).lean();
  return { product: p, standardId: String(vs[0]!._id), customId: String(vs[1]!._id) };
}

const TEN = [14, 11.5, 12, 11, 9, 14.5, 11, 12.5, 11, 8.5];
const OTHER = [15, 12, 13, 12, 10, 15, 12, 13, 12, 10];

describe("23. made-to-order products", () => {
  it("are never sold out because of stock, and never touch stock", async () => {
    const city = await seedCity();
    const { product, variantId } = await seedMadeToOrder();
    expect(await variant(variantId)).toMatchObject({ onHand: 0, available: 0 });

    // Product page, listing and ad feed all say available.
    const pub = await getPublicProduct(product.slug);
    expect(pub).toMatchObject({ inStock: true, madeToOrder: true, makingDays: 4, slotsLeftToday: null });
    expect(pub!.variants[0]).toMatchObject({ available: true, lowStock: null });
    const listing = await listProducts({ availability: "in_stock" });
    expect(listing!.products.map((c) => c.slug)).toContain(product.slug);
    const feed = await request(app).get("/api/feeds/meta.xml");
    expect(feed.text).toContain("<g:availability>in stock</g:availability>");
    expect(feed.text).not.toContain("out of stock");

    // Ordering, dispatching: stock is not checked, reserved or deducted.
    const quote = await buildQuote({ items: [{ variantId, qty: 3 }] });
    expect(quote.hasProblems).toBe(false);
    expect(quote.lines[0]).toMatchObject({ madeToOrder: true, makingDays: 4, problem: null });
    const o = await place(variantId, String(city._id), { qty: 3 });
    expect(o.items[0]).toMatchObject({ madeToOrder: true, makingDays: 4, makingDay: pkDateKey(new Date()), qty: 3 });
    await customerConfirm(String(o._id));
    await transitionOrder({ orderId: String(o._id), to: "dispatched", actor: ADMIN, courier: { name: "TCS", trackingNumber: "771100" } });
    expect(await variant(variantId)).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
    expect(await StockMovement.countDocuments({ orderId: o._id })).toBe(0);
    expect((await getPublicProduct(product.slug))!.inStock).toBe(true);

    // Cancelling another order releases nothing either.
    const o2 = await place(variantId, String(city._id), { phone: "03009998877" });
    await customerCancel(String(o2._id), "Changed my mind");
    expect(await variant(variantId)).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
    expect(await StockMovement.countDocuments()).toBe(0);
  });

  it("stay available when switched from in stock with nothing left, and need a making time", async () => {
    await expect(createProduct({ title: "No time set", fulfilment: "made_to_order", variants: [{ sku: "NOTIME-1", price: 100 }] }, SYSTEM)).rejects.toMatchObject({ code: "making_days" });
    const p = await createProduct({ title: "Plain set", status: "published", variants: [{ sku: "PLAIN-1", price: 900 }] }, SYSTEM);
    expect((await getPublicProduct(p.slug))!.inStock).toBe(false);
    await expect(updateProduct(String(p._id), { fulfilment: "made_to_order" }, SYSTEM)).rejects.toMatchObject({ code: "making_days" });
    await updateProduct(String(p._id), { fulfilment: "made_to_order", makingDays: 2 }, SYSTEM);
    expect(await getPublicProduct(p.slug)).toMatchObject({ inStock: true, madeToOrder: true, makingDays: 2 });
    await updateProduct(String(p._id), { fulfilment: "in_stock" }, SYSTEM);
    expect(await getPublicProduct(p.slug)).toMatchObject({ inStock: false, madeToOrder: false, makingDays: null });
  });

  it("respect daily capacity, and a cancelled order gives its slots back", async () => {
    const city = await seedCity();
    const cityId = String(city._id);
    const { product, variantId } = await seedMadeToOrder({ capacity: 3 });
    expect((await getPublicProduct(product.slug))!.slotsLeftToday).toBe(3);

    // More than the day takes: refused before anything is written.
    await expect(place(variantId, cityId, { qty: 4 })).rejects.toMatchObject({ code: "slots_full" });
    const first = await place(variantId, cityId, { qty: 2 });
    const live = await request(app).get(`/api/products/${product.slug}/making`);
    expect(live.body).toMatchObject({ madeToOrder: true, makingDays: 4, slotsLeftToday: 1 });

    // One slot left: two are refused with the number left, one is taken.
    const q = await buildQuote({ items: [{ variantId, qty: 2 }] });
    expect(q.lines[0]).toMatchObject({ problem: "slots_full", available: 1 });
    await expect(place(variantId, cityId, { qty: 2, phone: "03002223344" })).rejects.toMatchObject({ code: "slots_full", message: expect.stringContaining("only 1 making slot left today") });
    await place(variantId, cityId, { phone: "03002223344" });

    // Full: the checkout says so in plain words.
    const res = await request(app)
      .post("/api/checkout")
      .send({ idempotencyKey: "slots-full-test-00001", items: [{ variantId, qty: 1 }], paymentMethod: "cod", customer: { name: "Sana Malik", phone: "0301 5556677", cityId, address: "House 3, Street 9, DHA" } });
    expect(res.status).toBe(409);
    expect(res.body.error?.message ?? res.body.message).toContain("Today's making slots");
    expect((await request(app).get(`/api/products/${product.slug}/making`)).body.slotsLeftToday).toBe(0);
    expect(await Order.countDocuments()).toBe(2);

    // Cancelling gives the slots back.
    await customerCancel(String(first._id), "Changed my mind");
    expect((await MakingDay.findOne({ productId: product._id }).lean())!.used).toBe(1);
    await place(variantId, cityId, { qty: 2, phone: "03005556677" });
    await expect(place(variantId, cityId, { phone: "03007778899" })).rejects.toMatchObject({ code: "slots_full" });
  });

  it("two simultaneous orders for the last slot: exactly one succeeds", async () => {
    const city = await seedCity();
    const { product, variantId } = await seedMadeToOrder({ capacity: 1 });
    const results = await Promise.allSettled([
      placeOrder(orderInput(variantId, String(city._id), { phone: "03001111111" })),
      placeOrder(orderInput(variantId, String(city._id), { phone: "03002222222" })),
    ]);
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason.code).toBe("slots_full");
    expect(await Order.countDocuments()).toBe(1);
    expect(await MakingDay.find({ productId: product._id }).lean()).toMatchObject([{ day: pkDateKey(new Date()), used: 1 }]);
  });

  it("capacity holds under heavy concurrency, with a row already there", async () => {
    const city = await seedCity();
    const { product, variantId } = await seedMadeToOrder({ capacity: 4 });
    await place(variantId, String(city._id));
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => placeOrder(orderInput(variantId, String(city._id), { phone: `0300111111${i}` }))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect((await MakingDay.findOne({ productId: product._id }).lean())!.used).toBe(4);
  });

  it("capacity is counted per Karachi day: yesterday's orders don't use today's slots", async () => {
    const city = await seedCity();
    const { product, variantId } = await seedMadeToOrder({ capacity: 1 });
    const yesterday = pkDateKey(new Date(Date.now() - 24 * 3600_000));
    await MakingDay.create({ productId: product._id, day: yesterday, used: 1 });
    expect((await getPublicProduct(product.slug))!.slotsLeftToday).toBe(1);
    await place(variantId, String(city._id));
    expect((await MakingDay.findOne({ productId: product._id, day: yesterday }).lean())!.used).toBe(1);
  });

  it("stay off the stock screen and the low-stock count, but can be picked for an order", async () => {
    const admin = await adminAgent();
    const { variantId } = await seedMadeToOrder();
    const stockScreen = await admin.get("/api/admin/catalog/stock?stocked=1");
    expect(stockScreen.body.variants).toHaveLength(0);
    expect((await admin.get("/api/admin/catalog/stock?low=1")).body.variants).toHaveLength(0);
    const picker = await admin.get("/api/admin/catalog/stock");
    expect(picker.body.variants).toMatchObject([{ id: variantId, madeToOrder: true }]);
  });

  it("editing an order's items keeps slots right and leaves stock alone", async () => {
    const city = await seedCity();
    const { product, variantId } = await seedMadeToOrder({ capacity: 5 });
    const o = await place(variantId, String(city._id), { qty: 2 });
    await editOrderItems(String(o._id), [{ variantId, qty: 4 }], ADMIN);
    expect((await MakingDay.findOne({ productId: product._id }).lean())!.used).toBe(4);
    const e = await editOrderItems(String(o._id), [{ variantId, qty: 1 }], ADMIN);
    expect((await MakingDay.findOne({ productId: product._id }).lean())!.used).toBe(1);
    expect(e!.items[0]).toMatchObject({ qty: 1, madeToOrder: true, lineTotal: 2500 });
    expect(await variant(variantId)).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
  });
});

describe("24. ten measurements", () => {
  it("reach the order, the packing slip data, the owner's email and the customer record", async () => {
    await seedAlerts();
    const admin = await adminAgent();
    const city = await seedCity();
    const cityId = String(city._id);
    const { customId } = await seedMeasured();

    const quote = await request(app).post("/api/cart/quote").send({ items: [{ variantId: customId, qty: 1, measurements: TEN }] });
    expect(quote.body.hasProblems).toBe(false);
    expect(quote.body.lines[0]).toMatchObject({ measurements: TEN, problem: null, unitPrice: 2200 });

    const res = await request(app)
      .post("/api/checkout")
      .send({
        idempotencyKey: "measurements-test-0001",
        items: [{ variantId: customId, qty: 1, measurements: TEN, unitPrice: 1 }],
        paymentMethod: "cod",
        customer: { name: "Hira Baig", phone: "0333 5556677", cityId, address: "Flat 2, Block 5, Clifton" },
      });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(2200 + 250); // price from the server, not the browser

    const order = await Order.findOne({ number: res.body.orderNumber }).lean();
    expect(order!.items[0].measurements).toEqual(TEN);

    // The admin order page and the packing slip both read this.
    const detail = await admin.get(`/api/admin/orders/${order!._id}`);
    expect(detail.body.order.items[0].measurements).toEqual(TEN);
    expect(detail.body.customer.measurements).toEqual(TEN);

    // "Pack this" email to the owner carries the numbers.
    await customerConfirm(String(order!._id));
    await drain();
    const pack = await Message.find({ orderId: order!._id, audience: "owner", template: "pack_this" }).lean();
    expect(pack).toHaveLength(1);
    expect(pack[0]!.text).toContain("Left hand 14, 11.5, 12, 11, 9 mm");
    expect(pack[0]!.text).toContain("Right hand 14.5, 11, 12.5, 11, 8.5 mm");

    // Kept on the customer, and replaced by newer ones.
    expect((await Customer.findOne({ phone: "+923335556677" }).lean())!.measurements).toEqual(TEN);
    await place(customId, cityId, { phone: "03335556677", items: [{ variantId: customId, qty: 1, measurements: OTHER }] });
    expect((await Customer.findOne({ phone: "+923335556677" }).lean())!.measurements).toEqual(OTHER);
    expect((await Order.findById(order!._id).lean())!.items[0].measurements).toEqual(TEN); // the snapshot doesn't move

    // An order typed in by the owner without measurements uses the saved ones.
    const typed = await admin.post("/api/admin/orders", {
      items: [{ variantId: customId, qty: 1 }],
      paymentMethod: "cod",
      customer: { name: "Hira Baig", phone: "0333 5556677", cityId, address: "Flat 2, Block 5, Clifton" },
    });
    expect(typed.status).toBe(201);
    expect(typed.body.order.items[0].measurements).toEqual(OTHER);
  });

  it("missing or invalid measurements are refused", async () => {
    const city = await seedCity();
    const cityId = String(city._id);
    const { customId, standardId } = await seedMeasured();
    const plain = await seedMeasured({ accepts: false });
    const send = (items: unknown[]) =>
      request(app)
        .post("/api/checkout")
        .send({ idempotencyKey: `bad-measurements-${++n}-0000`, items, paymentMethod: "cod", customer: { name: "Hira Baig", phone: "0333 5556677", cityId, address: "Flat 2, Block 5, Clifton" } });

    const missing = await send([{ variantId: customId, qty: 1 }]);
    expect(missing.status).toBe(400);
    expect(missing.body.error?.code ?? missing.body.code).toBe("measurements_required");

    // Nine numbers, text, out of range, two decimals: all refused.
    expect((await send([{ variantId: customId, qty: 1, measurements: TEN.slice(0, 9) }])).status).toBe(400);
    expect((await send([{ variantId: customId, qty: 1, measurements: TEN.map(String) }])).status).toBe(400);
    for (const bad of [4.9, 25.1, 12.55, 0, -3]) {
      const m = [...TEN];
      m[3] = bad;
      await expect(place(customId, cityId, { items: [{ variantId: customId, qty: 1, measurements: m }] })).rejects.toMatchObject({ code: "measurements_required" });
      const q = await buildQuote({ items: [{ variantId: customId, qty: 1, measurements: m }] });
      expect(q.lines[0]!.problem).toBe("measurements_missing");
    }

    // Measurements where they don't belong: a standard size, or a product that doesn't take them.
    await expect(place(standardId, cityId, { items: [{ variantId: standardId, qty: 1, measurements: TEN }] })).rejects.toMatchObject({ code: "measurements_not_accepted" });
    await expect(place(plain.customId, cityId, { items: [{ variantId: plain.customId, qty: 1, measurements: TEN }] })).rejects.toMatchObject({ code: "measurements_not_accepted" });

    expect(await Order.countDocuments()).toBe(0);
    expect(await variant(customId)).toMatchObject({ reserved: 0, available: 5 });

    // The edges of the range are fine, and a standard size needs none.
    const edge = [5, 25, 12, 11, 9, 14.5, 11, 12.5, 11, 8.5];
    const ok = await place(customId, cityId, { items: [{ variantId: customId, qty: 1, measurements: edge }, { variantId: standardId, qty: 1 }] });
    expect(ok.items.map((i: any) => i.measurements)).toEqual([edge, []]);
    // A product that doesn't take measurements sells its "custom" option like any other.
    await place(plain.customId, cityId);
  });

  it("the same variant with different measurements stays two lines; the same ones merge", async () => {
    const city = await seedCity();
    const { customId } = await seedMeasured();
    const items = [
      { variantId: customId, qty: 1, measurements: TEN },
      { variantId: customId, qty: 2, measurements: OTHER },
      { variantId: customId, qty: 1, measurements: TEN },
    ];
    const q = await buildQuote({ items });
    expect(q.lines.map((l) => [l.qty, l.measurements])).toEqual([[2, TEN], [2, OTHER]]);
    expect(new Set(q.lines.map((l) => l.key)).size).toBe(2);
    expect(q.subtotal).toBe(2200 * 4);

    // Stock is shared by both lines: 3 + 3 of 5 is refused.
    const tooMany = [{ variantId: customId, qty: 3, measurements: TEN }, { variantId: customId, qty: 3, measurements: OTHER }];
    expect((await buildQuote({ items: tooMany })).lines.map((l) => l.problem)).toEqual(["not_enough", "not_enough"]);
    await expect(place(customId, String(city._id), { items: tooMany })).rejects.toMatchObject({ code: "stock_changed" });

    const o = await place(customId, String(city._id), { items });
    expect(o.items.map((i: any) => [i.qty, i.measurements])).toEqual([[2, TEN], [2, OTHER]]);
    expect(await variant(customId)).toMatchObject({ reserved: 4, available: 1 });

    // Editing one item by its id leaves the other item and its measurements alone.
    const [a, b] = o.items;
    const e = await editOrderItems(String(o._id), [{ variantId: customId, qty: 1, itemId: String(a._id) }, { variantId: customId, qty: 2, itemId: String(b._id) }], ADMIN);
    expect(e!.items.map((i: any) => [i.qty, i.measurements])).toEqual([[1, TEN], [2, OTHER]]);
    expect(await variant(customId)).toMatchObject({ reserved: 3, available: 2 });
  });
});
