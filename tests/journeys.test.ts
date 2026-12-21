import { describe, expect, it } from "vitest";
import request from "supertest";
import { mockControl } from "../src/integrations/mock-control.js";
import { signLink } from "../src/lib/signed-links.js";
import { Job, Message, Order, Review, Settings } from "../src/models/index.js";
import { placeOrder, submitAdvancePayment, transitionOrder } from "../src/services/orders.js";
import { claimJob, drainQueue, enqueue, runOneJob } from "../src/services/queue.js";
import { getSettings, invalidateSettings } from "../src/services/settings.js";
import { adminAgent, app, drain, hoursFromNow, orderInput, place, seedAlerts, seedCity, seedProduct, variant } from "./helpers.js";

const ADMIN = { kind: "admin" as const, name: "Owner" };

describe("17. one customer cannot open another's order", () => {
  it("tracking needs the matching phone and never reveals whether an order exists", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 3 });
    const mine = await place(variantId, String(city._id), { phone: "03001111111" });
    const wrongPhone = await request(app).post("/api/track").send({ orderNumber: mine.number, phone: "03002222222" });
    const noSuchOrder = await request(app).post("/api/track").send({ orderNumber: "TP-ZZZZZZ", phone: "03001111111" });
    expect(wrongPhone.status).toBe(404);
    expect(noSuchOrder.status).toBe(404);
    expect(wrongPhone.body).toEqual(noSuchOrder.body); // identical answers
    const ok = await request(app).post("/api/track").send({ orderNumber: mine.number.toLowerCase(), phone: "+92 300 1111111" });
    expect(ok.status).toBe(200);
    expect(ok.body.customer.phone).toBe("0300 ***1111"); // masked
    expect(JSON.stringify(ok.body)).not.toContain("Model Town"); // address masked
    expect(JSON.stringify(ok.body)).not.toContain("3001111111");
  });

  it("signed links can't be forged, edited or used for another order, and they expire", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 3 });
    const mine = await place(variantId, String(city._id), { phone: "03001111111" });
    const theirs = await place(variantId, String(city._id), { phone: "03002222222" });
    const token = signLink(String(mine._id), "order", 30);
    expect((await request(app).get(`/api/o/${token}`)).status).toBe(200);
    // Swap in the other order's id but keep my signature.
    const forged = [String(theirs._id), ...token.split(".").slice(1)].join(".");
    expect((await request(app).get(`/api/o/${forged}`)).status).toBe(410);
    expect((await request(app).post(`/api/o/${forged}/cancel`).send({})).status).toBe(410);
    expect((await request(app).get(`/api/o/${token.slice(0, -2)}xx`)).status).toBe(410);
    expect((await request(app).get(`/api/o/${signLink(String(mine._id), "order", -1)}`)).status).toBe(410); // expired
    // A review-scope link can't be used to cancel.
    expect((await request(app).post(`/api/o/${signLink(String(mine._id), "review", 30)}/cancel`).send({})).status).toBe(410);
    expect((await request(app).get(`/api/o/${String(theirs._id)}`)).status).toBe(410); // a bare id is not a link
    expect((await Order.findById(theirs._id).lean())!.orderStatus).toBe("pending_confirmation");
  });

  it("NoSQL operators in input are rejected, not run", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const mine = await place(variantId, String(city._id));
    const r = await request(app).post("/api/track").send({ orderNumber: { $ne: "" }, phone: { $ne: "" } });
    expect(r.status).toBe(400);
    const r2 = await request(app).post("/api/track").send({ orderNumber: mine.number, phone: { $regex: ".*" } });
    expect(r2.status).toBe(400);
  });
});

describe("18. a worker crash mid-job loses nothing and sends nothing twice", () => {
  it("a job whose worker died is picked up again after the lock expires", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    // Worker A claims the first job and "crashes" before doing anything.
    const claimed = await claimJob();
    expect(claimed!.status).toBe("running");
    expect(await runOneJob()).toBe(true); // other jobs still run
    await drain();
    expect((await Job.findById(claimed!._id).lean())!.status).toBe("running"); // still locked, not taken twice
    // After the lock expires another worker finishes it.
    const later = new Date(Date.now() + 6 * 60_000);
    await drainQueue(later);
    await drainQueue(later);
    expect((await Job.findById(claimed!._id).lean())!.status).toBe("done");
    expect(await Job.countDocuments({ status: { $in: ["running", "failed"] } })).toBe(0);
    const custEmails = await Message.find({ orderId: o._id, audience: "customer", channel: "email" }).lean();
    expect(custEmails).toHaveLength(1);
    expect(custEmails[0]!.status).toBe("sent");
    expect(mockControl.sent().filter((s) => s.channel === "email" && s.to === "ayesha@example.com")).toHaveLength(1);
  });

  it("a crash after the provider accepted the email, but before we saved 'sent', does not send twice", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    const { handleNotify, handleSendMessage } = await import("../src/services/notify.js");
    await handleNotify({ event: "order_placed", orderId: String(o._id) });
    const msg = await Message.findOne({ orderId: o._id, audience: "customer", channel: "email" });
    await handleSendMessage({ messageId: String(msg!._id) });
    // The crash: the provider has it, our record still says "sending".
    await Message.updateOne({ _id: msg!._id }, { $set: { status: "sending" } });
    await handleSendMessage({ messageId: String(msg!._id) }); // the retried job
    await drain();
    expect(mockControl.sent().filter((s) => s.channel === "email" && s.to === "ayesha@example.com")).toHaveLength(1);
    expect((await Message.findById(msg!._id).lean())!.status).toBe("sent");
  });

  it("the order and its messages are saved together or not at all (outbox)", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    await expect(placeOrder(orderInput(variantId, String(city._id), { qty: 2 }))).rejects.toBeTruthy();
    expect(await Order.countDocuments()).toBe(0);
    expect(await Job.countDocuments({ type: { $in: ["notify", "confirmation_step", "capi", "send_message"] } })).toBe(0);
    await place(variantId, String(city._id));
    expect(await Job.countDocuments({ type: "notify" })).toBe(1);
    expect(await Job.countDocuments({ type: "confirmation_step" })).toBe(3);
  });

  it("enqueueing the same job twice creates one job", async () => {
    await enqueue("notify", { event: "x", orderId: "1" }, { uniqueKey: "same" });
    await enqueue("notify", { event: "x", orderId: "1" }, { uniqueKey: "same" });
    expect(await Job.countDocuments({ uniqueKey: "same" })).toBe(1);
  });
});

describe("19. full journey: ad link -> product -> checkout -> confirm -> pack -> dispatch -> delivered -> review request", () => {
  it("works end to end through the HTTP API", async () => {
    await seedAlerts();
    const admin = await adminAgent();
    const city = await seedCity("Karachi", 200);
    const { variantId, product } = await seedProduct({ stock: 3, price: 1450, title: "Chandbali jhumka" });

    // Arrives from an Instagram ad, opens the product.
    const page = await request(app).get(`/api/products/${product.slug}`);
    expect(page.status).toBe(200);
    expect(page.body.variants[0]).toMatchObject({ price: 1450, available: true });

    // Bag re-checks price and stock on the server.
    const quote = await request(app).post("/api/cart/quote").send({ items: [{ variantId, qty: 1 }], cityId: String(city._id), paymentMethod: "cod" });
    expect(quote.body).toMatchObject({ subtotal: 1450, deliveryFee: 200, total: 1650 });

    // Checkout: no account.
    const checkout = await request(app)
      .post("/api/checkout")
      .send({
        idempotencyKey: "journey-19-key-000001",
        items: [{ variantId, qty: 1 }],
        paymentMethod: "cod",
        customer: { name: "Hira Baig", phone: "0333 5556677", email: "hira@example.com", cityId: String(city._id), address: "Flat 2, Block 5, Clifton", landmark: "Near Park Towers" },
        tracking: { utmSource: "instagram", utmCampaign: "eid_launch", fbclid: "abc123", fbp: "fb.1.111.222" },
      });
    expect(checkout.status).toBe(201);
    const number = checkout.body.orderNumber as string;
    const token = checkout.body.orderToken as string;
    expect(checkout.body.purchaseEventId).toMatch(/^purchase_/);
    await drain();

    // Customer email has the Confirm button; owner got the instant alert.
    const order = await Order.findOne({ number }).lean();
    expect(order!.tracking).toMatchObject({ utmSource: "instagram", utmCampaign: "eid_launch", fbclid: "abc123" });
    const first = await Message.findOne({ orderId: order!._id, channel: "email", audience: "customer" }).lean();
    expect(first!.html).toContain(`/o/${token.split(".")[0]}`);
    expect(await Message.countDocuments({ orderId: order!._id, audience: "owner", template: "new_order", status: "sent" })).toBe(2);
    // Purchase sent to Meta once, with the same event id the browser uses.
    const purchases = mockControl.sent().filter((s) => s.channel === "capi" && s.to === "Purchase");
    expect(purchases).toHaveLength(1);
    expect(purchases[0]!.idempotencyKey).toBe(checkout.body.purchaseEventId);

    // Refreshing the thank-you page (same idempotency key) records no second purchase.
    const refresh = await request(app).post("/api/checkout").send({
      idempotencyKey: "journey-19-key-000001",
      items: [{ variantId, qty: 1 }],
      paymentMethod: "cod",
      customer: { name: "Hira Baig", phone: "0333 5556677", cityId: String(city._id), address: "Flat 2, Block 5, Clifton" },
    });
    expect(refresh.body.orderNumber).toBe(number);
    await drain();
    expect(mockControl.sent().filter((s) => s.channel === "capi" && s.to === "Purchase")).toHaveLength(1);

    // Customer taps "Confirm my order" in the message (twice, by accident).
    const view = await request(app).get(`/api/o/${token}`);
    expect(view.body.can).toMatchObject({ confirm: true, cancel: true, editAddress: true });
    const c1 = await request(app).post(`/api/o/${token}/confirm`).send({});
    const c2 = await request(app).post(`/api/o/${token}/confirm`).send({});
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    await drain();
    const packAlerts = await Message.find({ orderId: order!._id, audience: "owner", template: "pack_this" }).lean();
    expect(packAlerts).toHaveLength(2); // one email + one Telegram, not four
    expect(packAlerts.find((m) => m.channel === "telegram")!.text).toContain("Clifton");

    // Owner: "What needs you now" shows one to pack.
    const dash = await admin.get("/api/admin/dashboard");
    expect(dash.body.needsYou.toPack).toBe(1);

    // Pack and dispatch.
    const id = String(order!._id);
    const detail = await admin.get(`/api/admin/orders/${id}`);
    await admin.post(`/api/admin/orders/${id}/items/${detail.body.order.items[0]._id}/packed`, { packed: true });
    const disp = await admin.post(`/api/admin/orders/${id}/dispatch`, { courier: "Leopards", trackingNumber: "LP123456" });
    expect(disp.status).toBe(200);
    expect(await variant(variantId)).toMatchObject({ onHand: 2, reserved: 0, available: 2 });
    await drain();
    const dispMail = await Message.findOne({ orderId: id, template: "dispatched", channel: "email" }).lean();
    expect(dispMail!.text).toContain("LP123456");
    expect(dispMail!.text).toContain("Rs 1,650");

    // Customer tracks with order number + phone.
    const track = await request(app).post("/api/track").send({ orderNumber: number, phone: "03335556677" });
    expect(track.body).toMatchObject({ orderStatus: "dispatched", courier: { trackingNumber: "LP123456" } });

    // Courier isn't connected yet: owner taps the buttons.
    await admin.post(`/api/admin/orders/${id}/transition`, { to: "out_for_delivery" });
    const delivered = await admin.post(`/api/admin/orders/${id}/transition`, { to: "delivered" });
    expect(delivered.body.order).toMatchObject({ orderStatus: "delivered", paymentStatus: "cod_collected" });
    await drain();
    expect(await Message.countDocuments({ orderId: id, template: "delivered", channel: "email", status: "sent" })).toBe(1);
    // No review request yet…
    expect(await Message.countDocuments({ orderId: id, template: "review_request" })).toBe(0);
    // …it arrives after 5 days.
    await drainQueue(hoursFromNow(24 * 6));
    await drainQueue(hoursFromNow(24 * 6));
    const reviewMail = await Message.findOne({ orderId: id, template: "review_request", channel: "email" }).lean();
    expect(reviewMail!.status).toBe("sent");
    const reviewToken = /\/review\/([A-Za-z0-9._-]+)/.exec(reviewMail!.html)![1]!;

    // She writes a review; it waits for approval, then shows on the product.
    const form = await request(app).get(`/api/review/${reviewToken}`);
    expect(form.body.items).toHaveLength(1);
    const posted = await request(app).post(`/api/review/${reviewToken}`).send({ productId: form.body.items[0].productId, rating: 2, body: "Smaller than I expected.", name: "Hira" });
    expect(posted.status).toBe(201);
    expect((await request(app).get(`/api/products/${product.slug}`)).body.reviews).toHaveLength(0);
    const pending = await admin.get("/api/admin/reviews?status=pending");
    // A genuine negative review can't be removed for being negative: only spam or abuse.
    const bad = await admin.post(`/api/admin/reviews/${pending.body.reviews[0].id}`, { action: "remove", reason: "negative" });
    expect(bad.status).toBe(400);
    await admin.post(`/api/admin/reviews/${pending.body.reviews[0].id}`, { action: "approve" });
    const shown = await request(app).get(`/api/products/${product.slug}`);
    expect(shown.body.reviews[0]).toMatchObject({ rating: 2, name: "Hira" });
    expect(await Review.countDocuments()).toBe(1);

    // Reports count the sale now that it is delivered, by campaign.
    const rep = await admin.get("/api/admin/reports");
    expect(rep.body.profit).toMatchObject({ revenue: 1650, deliveredOrders: 1 });
    expect(rep.body.campaigns.find((c: any) => c.campaign === "eid_launch")).toMatchObject({ delivered: 1, revenue: 1650 });
    // Server events for Meta: confirmed and delivered.
    const capi = mockControl.sent().filter((s) => s.channel === "capi").map((s) => s.to);
    expect(capi).toEqual(expect.arrayContaining(["Purchase", "OrderConfirmed", "OrderDelivered"]));
    expect(await Job.countDocuments({ status: "failed" })).toBe(0);
  });

  it("customer can fix the address or cancel before packing, but not after", async () => {
    const city = await seedCity("Karachi", 200);
    const far = await seedCity("Gwadar", 400);
    const { variantId } = await seedProduct({ stock: 2, price: 1000 });
    const o = await place(variantId, String(city._id));
    const token = signLink(String(o._id), "order", 30);
    const fix = await request(app).post(`/api/o/${token}/address`).send({ address: "House 9, Street 2, Phase 6", landmark: "Masjid", cityId: String(far._id) });
    expect(fix.status).toBe(200);
    expect(fix.body.order).toMatchObject({ deliveryFee: 400, total: 1400, codAmount: 1400 }); // new city, new fee
    await request(app).post(`/api/o/${token}/confirm`).send({});
    await transitionOrder({ orderId: String(o._id), to: "packed", actor: ADMIN });
    const late = await request(app).post(`/api/o/${token}/cancel`).send({});
    expect(late.status).toBe(409);
    expect(late.body.error.message).toMatch(/already packed/);
    expect((await request(app).post(`/api/o/${token}/address`).send({ address: "Somewhere else entirely" })).status).toBe(409);
  });
});

describe("20. full journey: refused parcel -> returned -> inspected -> back in stock", () => {
  it("works end to end, and tells people who asked that it's back", async () => {
    await seedAlerts();
    const admin = await adminAgent();
    const city = await seedCity();
    const { variantId, product } = await seedProduct({ stock: 1, price: 2000 });
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    await admin.post(`/api/admin/orders/${id}/transition`, { to: "confirmed" });
    await admin.post(`/api/admin/orders/${id}/dispatch`, { courier: "TCS", trackingNumber: "RT1" });
    await admin.post(`/api/admin/orders/${id}/transition`, { to: "out_for_delivery" });
    expect((await request(app).get(`/api/products/${product.slug}`)).body.inStock).toBe(false);

    // Someone else wants it: "Tell me when it's back".
    const bis = await request(app).post("/api/back-in-stock").send({ variantId, channel: "email", contact: "Wanter@Example.com" });
    expect(bis.status).toBe(200);
    const bisWa = await request(app).post("/api/back-in-stock").send({ variantId, channel: "whatsapp", contact: "0312 0001122" });
    expect(bisWa.status).toBe(200);

    // Customer refuses the parcel at the door.
    await admin.post(`/api/admin/orders/${id}/transition`, { to: "returning" });
    const returned = await admin.post(`/api/admin/orders/${id}/transition`, { to: "returned" });
    expect(returned.body.order).toMatchObject({ orderStatus: "returned", paymentStatus: "cod_due" }); // nothing was collected
    await drain();
    expect(await Message.countDocuments({ orderId: id, audience: "owner", template: "return_to_inspect" })).toBe(2);
    expect((await admin.get("/api/admin/dashboard")).body.needsYou.returnsToInspect).toBe(1);

    // Still not on sale, and nobody has been told it's back.
    expect((await request(app).get(`/api/products/${product.slug}`)).body.inStock).toBe(false);
    expect(await Message.countDocuments({ template: "back_in_stock" })).toBe(0);
    const stock = await admin.get("/api/admin/catalog/stock");
    expect(stock.body.variants[0]).toMatchObject({ onHand: 0, available: 0, awaitingInspection: 1 });

    // Owner inspects: fine, back on sale.
    const insp = await admin.post(`/api/admin/orders/${id}/items/${returned.body.order.items[0]._id}/inspect`, { outcome: "restocked" });
    expect(insp.status).toBe(200);
    expect(await variant(variantId)).toMatchObject({ onHand: 1, available: 1, awaitingInspection: 0 });
    await drain();
    await drain();
    // listing "inStock" refreshes with a stock change through admin; the product page reads live variants.
    expect((await request(app).get(`/api/products/${product.slug}`)).body.variants[0].available).toBe(true);
    const notices = await Message.find({ template: "back_in_stock" }).lean();
    expect(notices.map((m) => `${m.channel}:${m.to}`).sort()).toEqual(["email:wanter@example.com", "whatsapp:+923120001122"]);
    expect(notices.every((m) => m.status === "sent")).toBe(true);
    // Told once only.
    await enqueue("back_in_stock", { variantId }, { uniqueKey: "bis-again" });
    await drain();
    expect(await Message.countDocuments({ template: "back_in_stock" })).toBe(2);

    const cust = await admin.get("/api/admin/customers");
    expect(cust.body.customers[0]).toMatchObject({ returnedCount: 1, deliveredCount: 0 });
    // The full timeline is kept.
    const detail = await admin.get(`/api/admin/orders/${id}`);
    const path = detail.body.events.filter((e: any) => e.type === "status_change").map((e: any) => e.toStatus);
    expect(path).toEqual(["confirmed", "dispatched", "out_for_delivery", "returning", "returned"]);
    expect(detail.body.events.some((e: any) => e.type === "return_inspected")).toBe(true);
  });

  it("a paid order that comes back is marked for refund", async () => {
    await getSettings();
    await Settings.updateOne({ key: "main" }, { $set: { "payments.accounts": [{ method: "bank", title: "Bank", accountNumber: "123", enabled: true }] } });
    invalidateSettings();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    const o = await place(variantId, String(city._id), { paymentMethod: "bank" });
    const id = String(o._id);
    await submitAdvancePayment(id, { transactionId: "TX9", screenshotKey: "payments/x.webp" });
    await transitionOrder({ orderId: id, to: "confirmed", payment: "paid", actor: ADMIN });
    await transitionOrder({ orderId: id, to: "packed", actor: ADMIN });
    await transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, courier: { name: "TCS", trackingNumber: "P1" } });
    await transitionOrder({ orderId: id, to: "returning", actor: ADMIN });
    const r = await transitionOrder({ orderId: id, to: "returned", actor: ADMIN });
    expect(r!.paymentStatus).toBe("refund_due");
    const done = await transitionOrder({ orderId: id, payment: "refunded", actor: ADMIN });
    expect(done!.paymentStatus).toBe("refunded");
  });
});
