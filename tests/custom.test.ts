import { describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import { signLink } from "../src/lib/signed-links.js";
import { AdminNotice, CustomRequest, Message, Option, Order, Settings } from "../src/models/index.js";
import { getSettings, invalidateSettings } from "../src/services/settings.js";
import { adminAgent, app, drain, hoursFromNow, seedAlerts, seedCity, OWNER_EMAIL } from "./helpers.js";

const MEASUREMENTS = [14, 11, 12, 11, 9, 14.5, 11, 12, 11, 9];
const image = (colour = "#b4235a") => sharp({ create: { width: 300, height: 400, channels: 3, background: colour } }).jpeg().toBuffer();

/** The shop's own options, a bank account for advance payment, and the owner's alert address. */
async function seedCustomShop() {
  await seedAlerts();
  await Option.create([
    { attribute: "shape", name: "Almond", slug: "almond" },
    { attribute: "length", name: "Medium", slug: "medium" },
    { attribute: "finish", name: "Chrome", slug: "chrome" },
    { attribute: "colour", name: "Maroon", slug: "maroon", swatch: "#6B1E2E" },
    { attribute: "colour", name: "Gold", slug: "gold", swatch: "#C8963E" },
    { attribute: "occasion", name: "Mehndi", slug: "mehndi" },
  ]);
  await getSettings();
  await Settings.updateOne({ key: "main" }, { $set: { "payments.accounts": [{ method: "bank", title: "Bank", accountNumber: "123", enabled: true }] } });
  invalidateSettings();
  return seedCity("Lahore", 250);
}

function requestData(cityId: string, over: Record<string, unknown> = {}) {
  return {
    idempotencyKey: `custom_test_${Math.random().toString(36).slice(2)}_${Date.now()}`,
    shape: "almond",
    length: "medium",
    finish: "chrome",
    description: "Deep maroon with fine gold stars near the tips, for my sister's mehndi.",
    colours: ["maroon", "gold"],
    vibe: "mehndi",
    size: { kind: "measurements", measurements: MEASUREMENTS },
    neededBy: "",
    customer: { name: "Ayesha Khan", phone: "0300 1234567", email: "ayesha@example.com", cityId, address: "House 12, Street 4, Model Town" },
    termsAccepted: true,
    ...over,
  };
}

async function sendRequest(cityId: string, over: Record<string, unknown> = {}, images = 0) {
  let r = request(app).post("/api/custom/requests").field("data", JSON.stringify(requestData(cityId, over)));
  for (let i = 0; i < images; i++) r = r.attach("images", await image(i % 2 ? "#14213a" : "#c8963e"), { filename: `ref-${i}.jpg`, contentType: "image/jpeg" });
  return r;
}

type Admin = Awaited<ReturnType<typeof adminAgent>>;
const quote = (admin: Admin, id: string, fields: Record<string, string>) => {
  let r = admin.agent.post(`/api/admin/custom-requests/${id}/quote`).set("x-csrf-token", admin.csrf);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r;
};

/** Everything sent, in order. The owner's own sign-in alert (from adminAgent) is not part of these journeys. */
const NOT_LOGIN = { template: { $ne: "admin_login" } };
const sentTo = async (audience: "customer" | "owner") =>
  (await Message.find({ audience, ...NOT_LOGIN }).sort({ createdAt: 1 }).lean()).map((m) => `${m.template}:${m.channel}`);

describe("21. custom request → quote → accept → pay → making → ready → dispatched", () => {
  it("runs the whole journey, with every message sent exactly once", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();

    // The form's choices come from the shop's options.
    const options = await request(app).get("/api/custom/options");
    expect(options.body.shapes.map((o: any) => o.slug)).toEqual(["almond"]);
    expect(options.body.vibes.map((o: any) => o.name)).toEqual(["Mehndi"]);
    expect(options.body.earliestDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // 1. The customer sends a request with five reference images. It is a request, not an order.
    const sent = await sendRequest(String(city._id), {}, 5);
    expect(sent.status).toBe(201);
    const token = sent.body.token as string;
    const reqDoc = (await CustomRequest.findOne({ number: sent.body.number }).lean())!;
    const id = String(reqDoc._id);
    expect(reqDoc).toMatchObject({ status: "new", customer: { phone: "+923001234567", city: "Lahore" }, size: { kind: "measurements", measurements: MEASUREMENTS } });
    expect(reqDoc.design).toMatchObject({ shape: { name: "Almond" }, colours: ["Maroon", "Gold"], vibe: "Mehndi" });
    expect(reqDoc.images).toHaveLength(5);
    expect(await Order.countDocuments()).toBe(0);
    await drain();
    expect(await AdminNotice.findOne({ kind: "custom_request" }).lean()).toMatchObject({ link: `/admin/custom/${id}` });

    // 2. The owner sees it in the queue with its images, and sends a quote with a sketch and a deposit.
    const list = await admin.get("/api/admin/custom-requests?status=new");
    expect(list.body.requests.map((r: any) => r.number)).toEqual([reqDoc.number]);
    expect((await admin.get(`/api/admin/custom-requests/${id}/images/4`)).headers["content-type"]).toContain("image/");
    const quoted = await quote(admin, id, { price: "2400", deposit: "1000", makingDays: "5", note: "Gold leaf on the ring fingers." }).attach("sketch", await image(), { filename: "sketch.jpg", contentType: "image/jpeg" });
    expect(quoted.status).toBe(200);
    await drain();

    // 3. The customer opens the signed quote link and accepts. A double tap makes one order.
    const view = await request(app).get(`/api/custom/${token}`);
    expect(view.body).toMatchObject({ canAccept: true, paymentMethods: ["bank"], request: { status: "quoted", quote: { price: 2400, deliveryFee: 250, total: 2650, deposit: 1000, makingDays: 5, hasSketch: true } } });
    expect((await request(app).get(`/api/custom/${token}/sketch`)).headers["content-type"]).toContain("image/");
    expect((await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "cod" })).status).toBe(400); // never cash on delivery
    const accept = await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" });
    expect(accept.status).toBe(201);
    const again = await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" });
    expect(again.body.orderNumber).toBe(accept.body.orderNumber);
    expect(await Order.countDocuments()).toBe(1);
    const order = (await Order.findOne({}).lean())!;
    const oid = String(order._id);
    expect(order).toMatchObject({ paymentMethod: "bank", orderStatus: "pending_confirmation", paymentStatus: "awaiting_verification", subtotal: 2400, deliveryFee: 250, total: 2650, advanceAmount: 1000, codAmount: 1650 });
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ unitPrice: 2400, qty: 1, madeToOrder: true, makingDays: 5, measurements: MEASUREMENTS }); // measurements snapshotted
    expect((await CustomRequest.findById(id).lean())!).toMatchObject({ status: "accepted", orderId: order._id });
    await drain();

    // 4. Advance payment, exactly as for any advance order: transaction ID + screenshot, then the owner approves.
    const orderToken = accept.body.orderToken as string;
    const page = await request(app).get(`/api/o/${orderToken}`);
    expect(page.body).toMatchObject({ can: { submitPayment: true, confirm: false }, order: { isCustom: true, payNow: 1000 } });
    const paid = await request(app).post(`/api/o/${orderToken}/payment`).field("transactionId", "TX-778899").attach("screenshot", await image("#ffffff"), { filename: "pay.jpg", contentType: "image/jpeg" });
    expect(paid.status).toBe(200);
    await drain();
    expect((await admin.post(`/api/admin/orders/${oid}/payment/approve`)).status).toBe(200);
    const afterPay = (await CustomRequest.findById(id).lean())!;
    expect(afterPay.status).toBe("paid");
    expect(Math.round((new Date(afterPay.dueAt).getTime() - Date.now()) / 86400_000)).toBe(5);
    await drain();

    // 5. It can't be packed or dispatched until it is made.
    const early = await admin.post(`/api/admin/orders/${oid}/dispatch`, { courier: "TCS", trackingNumber: "779900112233" });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("not_ready");
    const board = await admin.get("/api/admin/custom-requests?board=1");
    expect(board.body.requests.map((r: any) => r.number)).toEqual([reqDoc.number]);
    expect((await admin.get("/api/admin/dashboard")).body.needsYou).toMatchObject({ customToQuote: 0, customToMake: 1, toPack: 0 });

    // 6. Making board: start making, then ready to pack.
    expect((await admin.post(`/api/admin/custom-requests/${id}/start-making`)).body.status).toBe("making");
    expect((await admin.post(`/api/admin/custom-requests/${id}/ready`)).body.status).toBe("ready");
    expect((await admin.post(`/api/admin/custom-requests/${id}/ready`)).status).toBe(409); // not twice
    await drain();
    expect((await admin.get("/api/admin/dashboard")).body.needsYou).toMatchObject({ customToMake: 0, toPack: 1 });

    // 7. From here it is the normal pack and dispatch flow, and the request follows the order.
    expect((await admin.post(`/api/admin/orders/${oid}/dispatch`, { courier: "TCS", trackingNumber: "779900112233" })).status).toBe(200);
    expect((await CustomRequest.findById(id).lean())!.status).toBe("dispatched");
    expect((await Order.findById(oid).lean())!).toMatchObject({ orderStatus: "dispatched", paymentStatus: "paid" });
    await drain();
    // Later reminders (quote reminder, quote expiry, due soon) find nothing to do.
    await drain(hoursFromNow(24 * 10));
    await drain(hoursFromNow(24 * 10));

    // Every message exactly once: customer by email and WhatsApp, owner by email.
    const customer = await sentTo("customer");
    expect(customer).toEqual(
      ["custom_request_received", "custom_quote", "order_received_advance", "payment_checking", "custom_making_started", "custom_ready", "dispatched"].flatMap((t) => [`${t}:email`, `${t}:whatsapp`]),
    );
    expect(await sentTo("owner")).toEqual(["custom_request:email", "quote_accepted:email", "check_payment:email", "make_this:email", "pack_this:email"]);
    const all = await Message.find(NOT_LOGIN).lean();
    expect(all.every((m) => m.status === "sent")).toBe(true);
    expect(all.filter((m) => m.audience === "owner").every((m) => m.to === OWNER_EMAIL)).toBe(true);

    // What the messages say.
    const text = (template: string) => all.find((m) => m.template === template && m.channel === "email")!.text as string;
    expect(text("custom_quote")).toContain("Rs 2,650");
    expect(text("custom_quote")).toContain("Rs 1,000"); // to pay now
    expect(text("custom_quote")).toContain(`/q/${token.split(".")[0]}`);
    expect(text("order_received_advance")).toContain("Rs 1,000");
    expect(text("custom_making_started")).toMatch(/ready by \d{1,2} \w{3} \d{4}/);
    expect(text("make_this")).toContain("Due");
    expect(text("dispatched")).toContain("Rs 1,650"); // the rest, at the door
    // The admin shows every step as a notice too.
    expect((await AdminNotice.find({ kind: { $ne: "admin_login" } }).lean()).map((n) => n.kind).sort()).toEqual(["check_payment", "custom_request", "make_this", "pack_this", "quote_accepted"]);
  });

  it("a quote that isn't accepted gets one reminder, then expires once with a link to ask again", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    expect((await quote(admin, id, { price: "3000", makingDays: "4", expiryDays: "3" })).status).toBe(200);
    await drain();
    // After 24 hours (moved into messaging hours): one reminder, however often the job runs.
    await drain(hoursFromNow(40));
    await drain(hoursFromNow(40));
    expect(await Message.countDocuments({ template: "custom_quote_reminder" })).toBe(2); // email + WhatsApp
    // The time runs out.
    await CustomRequest.updateOne({ _id: id }, { $set: { "quote.expiresAt": new Date(Date.now() - 1000) } });
    await drain(hoursFromNow(80));
    await drain(hoursFromNow(80));
    expect((await CustomRequest.findById(id).lean())!.status).toBe("expired");
    const expired = await Message.find({ template: "custom_quote_expired" }).lean();
    expect(expired.map((m) => m.channel).sort()).toEqual(["email", "whatsapp"]);
    expect(expired[0]!.text).toContain("/design-your-own");
    // Not an instant owner alert: it is counted in the daily summary instead.
    expect(await sentTo("owner")).toEqual(["custom_request:email"]);
    // The owner can quote again; the old round's jobs do nothing to the new quote.
    expect((await quote(admin, id, { price: "2800", makingDays: "4" })).status).toBe(200);
    await drain();
    expect(await Message.countDocuments({ template: "custom_quote" })).toBe(4);
    expect((await CustomRequest.findById(id).lean())!).toMatchObject({ status: "quoted", quote: { price: 2800, round: 2 } });
  });

  it("the owner is reminded one day before a paid set is due, only while it isn't ready", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    await quote(admin, id, { price: "3000", makingDays: "3" });
    const accept = await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" });
    const order = (await Order.findOne({ number: accept.body.orderNumber }).lean())!;
    expect(order).toMatchObject({ total: 3000, deliveryFee: 0, advanceAmount: 3000, codAmount: 0 }); // full payment by default; free delivery over the threshold
    await request(app).post(`/api/o/${accept.body.orderToken}/payment`).field("transactionId", "TX-1").attach("screenshot", await image(), { filename: "p.jpg", contentType: "image/jpeg" });
    await admin.post(`/api/admin/orders/${order._id}/payment/approve`);
    await drain();
    expect(await Message.countDocuments({ template: "custom_due_soon" })).toBe(0);
    await drain(hoursFromNow(24 * 2 + 1));
    await drain(hoursFromNow(24 * 2 + 1));
    const due = await Message.find({ template: "custom_due_soon" }).lean();
    expect(due.map((m) => `${m.audience}:${m.channel}`)).toEqual(["owner:email"]);
  });
});

describe("22. custom orders are safe", () => {
  it("an expired quote cannot be accepted", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const token = sent.body.token as string;
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    // Nothing to accept before there is a quote.
    expect((await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" })).status).toBe(409);
    await quote(admin, id, { price: "3000", makingDays: "4" });
    // The time has run out, even though the tidy-up job hasn't run yet.
    await CustomRequest.updateOne({ _id: id }, { $set: { "quote.expiresAt": new Date(Date.now() - 1000) } });
    const late = await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("quote_expired");
    expect((await request(app).get(`/api/custom/${token}`)).body).toMatchObject({ canAccept: false, expired: true });
    // And after the job has marked it expired.
    await drain(hoursFromNow(24 * 4));
    expect((await CustomRequest.findById(id).lean())!.status).toBe("expired");
    expect((await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" })).body.error.code).toBe("quote_expired");
    expect(await Order.countDocuments()).toBe(0);
  });

  it("a declined request cannot be accepted, and gets no reminder", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    await quote(admin, id, { price: "3000", makingDays: "4" });
    const detail = await admin.get(`/api/admin/custom-requests/${id}`);
    const reason = detail.body.declineReasons[0] as string;
    expect(reason).toMatch(/protected character, logo or brand/);
    expect((await admin.post(`/api/admin/custom-requests/${id}/decline`, { reason })).status).toBe(200);
    const no = await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" });
    expect(no.status).toBe(409);
    expect(await Order.countDocuments()).toBe(0);
    await drain();
    await drain(hoursFromNow(24 * 5));
    expect(await Message.countDocuments({ template: { $in: ["custom_quote_reminder", "custom_quote_expired"] } })).toBe(0);
    const told = await Message.findOne({ template: "custom_request_declined", channel: "email" }).lean();
    expect(told!.text).toContain("protected character");
    expect((await CustomRequest.findById(id).lean())!.status).toBe("declined");
  });

  it("making cannot start before the payment is approved", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    const start = () => admin.post(`/api/admin/custom-requests/${id}/start-making`);
    expect((await start()).status).toBe(409); // new
    await quote(admin, id, { price: "3000", makingDays: "4" });
    expect((await start()).status).toBe(409); // quoted
    const accept = await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" });
    const order = (await Order.findOne({ number: accept.body.orderNumber }).lean())!;
    expect((await start()).status).toBe(409); // accepted, not paid
    // Payment sent but not approved yet: still no.
    await request(app).post(`/api/o/${accept.body.orderToken}/payment`).field("transactionId", "TX-1").attach("screenshot", await image(), { filename: "p.jpg", contentType: "image/jpeg" });
    const refused = await start();
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("payment_not_approved");
    expect((await admin.post(`/api/admin/custom-requests/${id}/ready`)).status).toBe(409);
    expect((await CustomRequest.findById(id).lean())!.status).toBe("accepted");
    // A custom order can't be confirmed without its payment either.
    expect((await admin.post(`/api/admin/orders/${order._id}/transition`, { to: "confirmed" })).status).toBe(409);
    // Approved: now it can start.
    await admin.post(`/api/admin/orders/${order._id}/payment/approve`);
    expect((await start()).status).toBe(200);
    // Once making has started the customer can't cancel from the link.
    expect((await request(app).post(`/api/o/${accept.body.orderToken}/cancel`).send({})).status).toBe(409);
  });

  it("cancelling the order before payment closes the request", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    await quote(admin, id, { price: "3000", makingDays: "4" });
    const accept = await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" });
    expect((await request(app).post(`/api/o/${accept.body.orderToken}/cancel`).send({ reason: "Changed my mind" })).status).toBe(200);
    expect((await CustomRequest.findById(id).lean())!).toMatchObject({ status: "declined", declineReason: "Order cancelled: Changed my mind" });
    expect((await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" })).status).toBe(409);
    expect(await Order.countDocuments()).toBe(1);
  });

  it("reference images are not reachable without an admin session", async () => {
    const city = await seedCustomShop();
    const sent = await sendRequest(String(city._id), {}, 2);
    const token = sent.body.token as string;
    const doc = (await CustomRequest.findOne({ number: sent.body.number }).lean())!;
    const id = String(doc._id);
    // Not in the public media folder, not through the admin API without login, not through the customer's link.
    for (const key of doc.images) expect((await request(app).get(`/media/${key}`)).status).toBe(404);
    expect((await request(app).get(`/api/admin/custom-requests/${id}/images/0`)).status).toBe(401);
    expect((await request(app).get(`/api/admin/custom-requests/${id}`)).status).toBe(401);
    expect((await request(app).get(`/api/custom/${token}/images/0`)).status).toBe(404);
    const view = await request(app).get(`/api/custom/${token}`);
    expect(view.status).toBe(200);
    expect(view.body.request.imagesCount).toBe(2);
    for (const key of doc.images) expect(JSON.stringify(view.body)).not.toContain(key);
    expect(JSON.stringify(view.body)).not.toContain("Model Town"); // nor the address
    // A signed-in admin can.
    const admin = await adminAgent();
    const img = await admin.get(`/api/admin/custom-requests/${id}/images/1`);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toContain("image/");
    expect(img.headers["cache-control"]).toContain("no-store");
    expect((await admin.get(`/api/admin/custom-requests/${id}/images/2`)).status).toBe(404);
    const detail = await admin.get(`/api/admin/custom-requests/${id}`);
    for (const key of doc.images) expect(JSON.stringify(detail.body)).not.toContain(key);
  });

  it("a request without the terms tick is refused, and so is anything that isn't a real image", async () => {
    const city = await seedCustomShop();
    const noTick = await sendRequest(String(city._id), { termsAccepted: false });
    expect(noTick.status).toBe(400);
    expect(noTick.body.error.fields.termsAccepted).toMatch(/tick the box/);
    const missing = await request(app).post("/api/custom/requests").field("data", JSON.stringify({ ...requestData(String(city._id)), termsAccepted: undefined }));
    expect(missing.status).toBe(400);
    const fake = await request(app)
      .post("/api/custom/requests")
      .field("data", JSON.stringify(requestData(String(city._id))))
      .attach("images", Buffer.from("<?php not an image"), { filename: "ref.jpg", contentType: "image/jpeg" });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe("bad_type");
    const six = await sendRequest(String(city._id), {}, 6);
    expect(six.status).toBeGreaterThanOrEqual(400);
    // Bad details are refused too: a wrong phone, nine measurements, a date that is too soon.
    expect((await sendRequest(String(city._id), { customer: { ...requestData(String(city._id)).customer, phone: "12345678901" } })).status).toBe(400);
    expect((await sendRequest(String(city._id), { size: { kind: "measurements", measurements: MEASUREMENTS.slice(1) } })).status).toBe(400);
    expect((await sendRequest(String(city._id), { size: { kind: "measurements", measurements: [...MEASUREMENTS.slice(1), 40] } })).status).toBe(400);
    expect((await sendRequest(String(city._id), { neededBy: new Date().toISOString().slice(0, 10) })).body.error.code).toBe("too_soon");
    expect(await CustomRequest.countDocuments()).toBe(0);
    expect(await Message.countDocuments()).toBe(0);
    // The same request sent twice (double tap) is saved once.
    const data = requestData(String(city._id), { size: { kind: "standard", standard: "M" } });
    const a = await request(app).post("/api/custom/requests").field("data", JSON.stringify(data));
    const b = await request(app).post("/api/custom/requests").field("data", JSON.stringify(data));
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.number).toBe(a.body.number);
    expect(await CustomRequest.countDocuments()).toBe(1);
  });

  it("deleting a customer on request erases their custom requests and reference images", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id), {}, 1);
    const doc = (await CustomRequest.findOne({ number: sent.body.number }).lean())!;
    const id = String(doc._id);
    await quote(admin, id, { price: "3000", makingDays: "4" });
    const accept = await request(app).post(`/api/custom/${sent.body.token}/accept`).send({ paymentMethod: "bank" });
    const order = (await Order.findOne({ number: accept.body.orderNumber }).lean())!;
    await admin.post(`/api/admin/orders/${order._id}/transition`, { to: "cancelled", cancelReason: "Customer asked" });
    await drain();
    const exported = await admin.get(`/api/admin/customers/${order.customerId}/export`);
    expect(exported.body.customRequests).toHaveLength(1);
    expect(JSON.stringify(exported.body.customRequests)).not.toContain(doc.images[0]);
    expect((await admin.del(`/api/admin/customers/${order.customerId}`)).status).toBe(200);
    const after = (await CustomRequest.findById(id).lean())!;
    expect(after.customer).toMatchObject({ name: "Deleted customer", email: "", address: "Deleted" });
    expect(after.customer.phone).not.toBe("+923001234567");
    expect(after.images).toEqual([]);
    expect(after.size.measurements).toEqual([]);
    expect((await admin.get(`/api/admin/custom-requests/${id}/images/0`)).status).toBe(404);
    expect(await Message.countDocuments({ requestId: id, audience: "customer" })).toBe(0);
  });

  it("a request link can't open an order, and an order link can't open a request", async () => {
    const city = await seedCustomShop();
    const admin = await adminAgent();
    const sent = await sendRequest(String(city._id));
    const token = sent.body.token as string;
    const id = String((await CustomRequest.findOne({ number: sent.body.number }).lean())!._id);
    await quote(admin, id, { price: "3000", makingDays: "4" });
    const accept = await request(app).post(`/api/custom/${token}/accept`).send({ paymentMethod: "bank" });
    const order = (await Order.findOne({ number: accept.body.orderNumber }).lean())!;
    expect((await request(app).get(`/api/o/${signLink(String(order._id), "request", 30)}`)).status).toBe(410);
    expect((await request(app).get(`/api/custom/${signLink(id, "order", 30)}`)).status).toBe(410);
    expect((await request(app).get(`/api/custom/${token.slice(0, -2)}xx`)).status).toBe(410);
    expect((await request(app).get(`/api/custom/${signLink(id, "request", -1)}`)).status).toBe(410); // expired link
    expect((await request(app).post(`/api/custom/${signLink(id, "order", 30)}/accept`).send({ paymentMethod: "bank" })).status).toBe(410);
  });
});
