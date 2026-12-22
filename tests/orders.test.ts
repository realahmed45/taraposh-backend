import { describe, expect, it } from "vitest";
import request from "supertest";
import { mockControl } from "../src/integrations/mock-control.js";
import { AdminNotice, Coupon, Job, Message, Order, OrderEvent, StockMovement } from "../src/models/index.js";
import { CUSTOMER, customerCancel, customerConfirm, editOrderItems, inspectReturnedItem, placeOrder, transitionOrder } from "../src/services/orders.js";
import { drainQueue } from "../src/services/queue.js";
import { app, drain, hoursFromNow, messages, orderInput, place, seedAlerts, seedCity, seedProduct, variant, OWNER_EMAIL } from "./helpers.js";

const ADMIN = { kind: "admin" as const, name: "Owner" };

/** confirmed -> packed -> dispatched */
async function ship(id: string, tracking = "779900") {
  await customerConfirm(id);
  await transitionOrder({ orderId: id, to: "packed", actor: ADMIN });
  return transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, courier: { name: "TCS", trackingNumber: tracking } });
}

describe("placing orders", () => {
  it("1. two people buy the last piece at once: one succeeds", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    const results = await Promise.allSettled([
      placeOrder(orderInput(variantId, String(city._id), { phone: "03001111111" })),
      placeOrder(orderInput(variantId, String(city._id), { phone: "03002222222" })),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.reason.code).toBe("stock_changed");
    expect(await variant(variantId)).toMatchObject({ onHand: 1, reserved: 1, available: 0 });
    expect(await Order.countDocuments()).toBe(1);
  });

  it("available stock never goes below zero under heavy concurrency", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 3 });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => placeOrder(orderInput(variantId, String(city._id), { phone: `0300111111${i}` }))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(await variant(variantId)).toMatchObject({ available: 0, reserved: 3, onHand: 3 });
  });

  it("2. double tap on Place order makes one order", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 5 });
    const input = orderInput(variantId, String(city._id));
    const [a, b] = await Promise.all([placeOrder(input), placeOrder(input)]);
    expect(a.order.number).toBe(b.order.number);
    expect(await Order.countDocuments()).toBe(1);
    expect((await variant(variantId))!.reserved).toBe(1);
    const c = await placeOrder(input); // a third, later tap
    expect(c.duplicate).toBe(true);
    expect(c.order.number).toBe(a.order.number);
  });

  it("2b. double tap through the HTTP API makes one order", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 5 });
    const body = {
      idempotencyKey: "abcdefghijklmnop1234",
      items: [{ variantId, qty: 1 }],
      paymentMethod: "cod",
      customer: { name: "Ayesha Khan", phone: "0300 1234567", email: "", cityId: String(city._id), address: "House 12, Street 4" },
    };
    const [r1, r2] = await Promise.all([request(app).post("/api/checkout").send(body), request(app).post("/api/checkout").send(body)]);
    expect(r1.status).toBeLessThan(300);
    expect(r2.status).toBeLessThan(300);
    expect(r1.body.orderNumber).toBe(r2.body.orderNumber);
    expect(await Order.countDocuments()).toBe(1);
  });

  it("3. a changed price sent from the browser is ignored", async () => {
    const city = await seedCity("Lahore", 250);
    const { variantId } = await seedProduct({ price: 1450 });
    const res = await request(app)
      .post("/api/checkout")
      .send({
        idempotencyKey: "price-tamper-test-0001",
        items: [{ variantId, qty: 2, price: 1, unitPrice: 1, lineTotal: 2 }],
        total: 5,
        subtotal: 2,
        deliveryFee: 0,
        paymentMethod: "cod",
        customer: { name: "Ayesha Khan", phone: "+923001234567", cityId: String(city._id), address: "House 12, Street 4" },
      });
    expect(res.status).toBe(201);
    expect(res.body.total).toBe(1450 * 2 + 250);
    const order = await Order.findOne({ number: res.body.orderNumber }).lean();
    expect(order).toMatchObject({ subtotal: 2900, deliveryFee: 250, total: 3150, codAmount: 3150 });
    expect(order!.items[0].unitPrice).toBe(1450);
  });

  it("accepts all three phone formats and stores E.164", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 9 });
    for (const phone of ["03001234567", "+923001234567", "923001234567"]) {
      const o = await place(variantId, String(city._id), { phone });
      expect(o.customer.phone).toBe("+923001234567");
    }
    await expect(place(variantId, String(city._id), { phone: "12345" })).rejects.toMatchObject({ code: "invalid_phone" });
  });

  it("order numbers look like DS-7K4M2Q and are not sequential", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 9 });
    const a = await place(variantId, String(city._id));
    const b = await place(variantId, String(city._id));
    expect(a.number).toMatch(/^DS-[2-9A-HJ-NP-Z]{6}$/);
    expect(a.number).not.toBe(b.number);
  });
});

describe("4. coupons", () => {
  it("expired and used-up coupons are refused", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 9 });
    await Coupon.create({ code: "OLD10", type: "percent", value: 10, endsAt: new Date(Date.now() - 1000) });
    await Coupon.create({ code: "GONE", type: "fixed", value: 100, totalLimit: 1, usedCount: 1 });
    await Coupon.create({ code: "SOON", type: "fixed", value: 100, startsAt: hoursFromNow(5) });
    for (const code of ["OLD10", "GONE", "SOON", "NOPE"]) {
      await expect(placeOrder(orderInput(variantId, String(city._id), { couponCode: code }))).rejects.toMatchObject({ code: "coupon_invalid" });
    }
    expect(await Order.countDocuments()).toBe(0);
    expect((await variant(variantId))!.reserved).toBe(0);
  });

  it("the last use of a coupon can't be taken twice at the same moment", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 9 });
    await Coupon.create({ code: "ONCE", type: "fixed", value: 200, totalLimit: 1 });
    const results = await Promise.allSettled([
      placeOrder(orderInput(variantId, String(city._id), { couponCode: "ONCE", phone: "03001111111" })),
      placeOrder(orderInput(variantId, String(city._id), { couponCode: "ONCE", phone: "03002222222" })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await Coupon.findOne({ code: "ONCE" }).lean())!.usedCount).toBe(1);
    expect((await variant(variantId))!.reserved).toBe(1);
  });

  it("per-phone limit holds at the same moment; the server applies the discount", async () => {
    const city = await seedCity("Lahore", 250);
    const { variantId } = await seedProduct({ stock: 9, price: 1000 });
    await Coupon.create({ code: "ME1", type: "percent", value: 10, perPhoneLimit: 1 });
    const results = await Promise.allSettled([
      placeOrder(orderInput(variantId, String(city._id), { couponCode: "ME1" })),
      placeOrder(orderInput(variantId, String(city._id), { couponCode: "ME1" })),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<any>[];
    expect(ok).toHaveLength(1);
    expect(ok[0]!.value.order).toMatchObject({ discount: 100, total: 1150 });
    await expect(placeOrder(orderInput(variantId, String(city._id), { couponCode: "ME1" }))).rejects.toMatchObject({ code: "coupon_invalid" });
  });

  it("cancelling an order gives the coupon use back", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    await Coupon.create({ code: "BACK", type: "fixed", value: 100, totalLimit: 1 });
    const o = await place(variantId, String(city._id), { couponCode: "BACK" });
    await customerCancel(String(o._id), "");
    expect((await Coupon.findOne({ code: "BACK" }).lean())!.usedCount).toBe(0);
  });
});

describe("messages", () => {
  it("5. a new order sends the customer email and the owner alert email once each", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    await drain(); // running again must not send anything twice
    const all = await messages({ orderId: o._id });
    const cust = all.filter((m) => m.audience === "customer" && m.channel === "email");
    const ownerEmail = all.filter((m) => m.audience === "owner" && m.channel === "email");
    expect(cust).toHaveLength(1);
    expect(cust[0]).toMatchObject({ status: "sent", template: "order_received_cod", to: "ayesha@example.com" });
    expect(cust[0]!.html).toContain("Confirm my order");
    expect(cust[0]!.text).toContain(o.number);
    expect(ownerEmail).toHaveLength(1);
    expect(ownerEmail[0]).toMatchObject({ status: "sent", template: "new_order", to: OWNER_EMAIL });
    expect(all.filter((m) => m.audience === "owner")).toHaveLength(1); // the email is the only owner message
    expect(ownerEmail[0]!.text).toContain(o.number);
    expect(ownerEmail[0]!.text).toContain("Lahore");
    const sent = mockControl.sent();
    expect(sent.filter((s) => s.channel === "email")).toHaveLength(2);
  });

  it("6. no email address: the order still works from start to finish", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 2 });
    const o = await place(variantId, String(city._id), { email: "" });
    const id = String(o._id);
    await drain();
    expect(await Message.countDocuments({ orderId: o._id, audience: "customer", channel: "email" })).toBe(0);
    expect(await Message.countDocuments({ orderId: o._id, audience: "customer", channel: "whatsapp", status: "sent" })).toBe(1);
    await ship(id, "T1");
    await transitionOrder({ orderId: id, to: "out_for_delivery", actor: ADMIN });
    const done = await transitionOrder({ orderId: id, to: "delivered", actor: ADMIN });
    await drain();
    expect(done).toMatchObject({ orderStatus: "delivered", paymentStatus: "cod_collected" });
    expect(await Job.countDocuments({ status: "failed" })).toBe(0);
    expect(await Message.countDocuments({ orderId: o._id, audience: "customer", channel: "email" })).toBe(0);
  });

  it("7. a failed email retries, then appears in System health and leaves a notice in admin", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct();
    mockControl.failNext("email", 50); // the email provider is down
    const o = await place(variantId, String(city._id));
    for (let i = 1; i <= 8; i++) await drainQueue(hoursFromNow(i * 7)); // step past each growing retry delay
    const custEmail = await Message.findOne({ orderId: o._id, audience: "customer", channel: "email" }).lean();
    expect(custEmail!.status).toBe("failed");
    expect(custEmail!.attempts).toBeGreaterThanOrEqual(5); // it retried
    const failedJobs = await Job.find({ status: "failed", type: "send_message" }).lean();
    expect(failedJobs.length).toBeGreaterThanOrEqual(1); // listed in System health
    // The notice inside admin is saved in the database, so it reaches me while email is down.
    const notices = await AdminNotice.find({ kind: "system_problem" }).lean();
    expect(notices.length).toBeGreaterThanOrEqual(1);
    expect(notices[0]).toMatchObject({ title: "Something needs you", link: "/admin/system" });
    expect(notices[0]!.body).toContain("A message could not be sent after several tries.");
    // An alert email is created for me too. (It cannot go out while email is down, and its own failure raises no further alert.)
    const alertEmails = await Message.find({ audience: "owner", channel: "email", template: "system_problem" }).lean();
    expect(alertEmails.length).toBeGreaterThanOrEqual(1);
    expect(alertEmails[0]).toMatchObject({ to: OWNER_EMAIL, subject: "Something needs you" });
  });

  it("every customer WhatsApp message carries a one-tap fallback link, so none is lost", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    const wa = await Message.findOne({ orderId: o._id, channel: "whatsapp" }).lean();
    expect(wa!.waFallbackUrl).toContain("https://wa.me/923001234567?text=");
    expect(decodeURIComponent(wa!.waFallbackUrl)).toContain(o.number);
  });

  it("a WhatsApp message that keeps failing becomes a one-tap button in admin", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    mockControl.failNext("whatsapp", 50);
    const o = await place(variantId, String(city._id), { email: "" });
    for (let i = 1; i <= 8; i++) await drainQueue(hoursFromNow(i * 7));
    const wa = await Message.findOne({ orderId: o._id, channel: "whatsapp", template: "order_received_cod" }).lean();
    expect(wa!.status).toBe("manual_pending");
  });
});

describe("confirmation reminders", () => {
  it("8. a confirmed or cancelled order gets no more reminders", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 5 });
    const confirmed = await place(variantId, String(city._id), { phone: "03001111111" });
    const cancelled = await place(variantId, String(city._id), { phone: "03002222222" });
    const waiting = await place(variantId, String(city._id), { phone: "03003333333" });
    await drain();
    await customerConfirm(String(confirmed._id));
    await customerCancel(String(cancelled._id), "");
    await drainQueue(hoursFromNow(40)); // past both reminders
    const reminders = (id: unknown) => Message.countDocuments({ orderId: id, template: { $in: ["confirm_reminder", "final_reminder"] } });
    expect(await reminders(confirmed._id)).toBe(0);
    expect(await reminders(cancelled._id)).toBe(0);
    expect(await reminders(waiting._id)).toBe(4); // 2 reminders x (email + WhatsApp)
    expect((await Order.findById(waiting._id).lean())!.callList.added).toBe(true); // "Call these"
    await drainQueue(hoursFromNow(70));
    expect((await Order.findById(confirmed._id).lean())!.orderStatus).toBe("confirmed");
  });

  it("a reminder already queued is skipped if the customer confirms before it is sent", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    await drain();
    const { handleNotify } = await import("../src/services/notify.js");
    await handleNotify({ event: "reminder1", orderId: String(o._id) });
    await customerConfirm(String(o._id));
    await drain();
    const rem = await Message.find({ orderId: o._id, template: "confirm_reminder" }).lean();
    expect(rem).toHaveLength(2);
    expect(rem.every((m) => m.status === "skipped")).toBe(true);
  });

  it("reminders are only sent between 9am and 9pm Karachi time", async () => {
    const { intoQuietWindow, pkHour } = await import("../src/lib/time.js");
    const lateNight = new Date("2027-01-10T19:30:00Z"); // 00:30 Karachi
    expect(pkHour(intoQuietWindow(lateNight))).toBe(9);
    const evening = new Date("2027-01-10T17:00:00Z"); // 22:00 Karachi
    expect(pkHour(intoQuietWindow(evening))).toBe(9);
    expect(intoQuietWindow(evening).getTime()).toBeGreaterThan(evening.getTime());
    const noon = new Date("2027-01-10T07:00:00Z"); // 12:00 Karachi
    expect(intoQuietWindow(noon).getTime()).toBe(noon.getTime());
  });

  it("9. no reply for 48 hours cancels the order and releases stock", async () => {
    await seedAlerts();
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 3 });
    const o = await place(variantId, String(city._id), { qty: 2 });
    expect(await variant(variantId)).toMatchObject({ available: 1, reserved: 2 });
    await drainQueue(hoursFromNow(47));
    expect((await Order.findById(o._id).lean())!.orderStatus).toBe("pending_confirmation");
    await drainQueue(hoursFromNow(49));
    await drainQueue(hoursFromNow(49));
    const after = await Order.findById(o._id).lean();
    expect(after!.orderStatus).toBe("cancelled");
    expect(after!.cancelReason).toMatch(/^No confirmation/);
    expect(await variant(variantId)).toMatchObject({ onHand: 3, available: 3, reserved: 0 });
    const cancelMsg = await Message.findOne({ orderId: o._id, template: "cancelled", channel: "email" }).lean();
    expect(cancelMsg!.html).toContain("Order again");
    // Auto-cancels go in the daily summary, not an instant owner alert.
    expect(await Message.countDocuments({ orderId: o._id, audience: "owner", template: "order_cancelled" })).toBe(0);
  });
});

describe("transitions", () => {
  it("10. confirm and cancel pressed at the same moment gives one clear result", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    const results = await Promise.allSettled([
      transitionOrder({ orderId: id, to: "confirmed", actor: CUSTOMER, expectFrom: "pending_confirmation" }),
      transitionOrder({ orderId: id, to: "cancelled", actor: CUSTOMER, expectFrom: "pending_confirmation" }),
    ]);
    const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason.status).toBe(409);
    expect(bad[0]!.reason.message).toMatch(/already|just changed/i);
    const final = await Order.findById(id).lean();
    const v = await variant(variantId);
    if (final!.orderStatus === "confirmed") expect(v).toMatchObject({ reserved: 1, available: 0 });
    else expect(v).toMatchObject({ reserved: 0, available: 1 });
    expect(await OrderEvent.countDocuments({ orderId: id, type: "status_change" })).toBe(1);
  });

  it("refuses moves that aren't allowed", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct();
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    await expect(transitionOrder({ orderId: id, to: "delivered", actor: ADMIN })).rejects.toMatchObject({ code: "invalid_transition" });
    await expect(transitionOrder({ orderId: id, to: "packed", actor: ADMIN })).rejects.toMatchObject({ code: "invalid_transition" });
    await customerCancel(id, "");
    await expect(transitionOrder({ orderId: id, to: "confirmed", actor: ADMIN })).rejects.toMatchObject({ code: "invalid_transition" });
  });

  it("11. editing an order keeps total, stock and COD amount correct", async () => {
    const city = await seedCity("Lahore", 250);
    const a = await seedProduct({ stock: 5, price: 1000, title: "Piece A" });
    const b = await seedProduct({ stock: 2, price: 700, title: "Piece B" });
    const o = await place(a.variantId, String(city._id), { qty: 1 });
    const id = String(o._id);
    expect(o).toMatchObject({ subtotal: 1000, deliveryFee: 250, total: 1250, codAmount: 1250 });
    // 1 x A  ->  3 x A + 2 x B  (now over the free-delivery level of Rs 3,000)
    let e = await editOrderItems(id, [{ variantId: a.variantId, qty: 3 }, { variantId: b.variantId, qty: 2 }], ADMIN);
    expect(e).toMatchObject({ subtotal: 4400, deliveryFee: 0, total: 4400, codAmount: 4400 });
    expect(await variant(a.variantId)).toMatchObject({ onHand: 5, reserved: 3, available: 2 });
    expect(await variant(b.variantId)).toMatchObject({ onHand: 2, reserved: 2, available: 0 });
    // Remove B, back to 1 x A
    e = await editOrderItems(id, [{ variantId: a.variantId, qty: 1 }], ADMIN);
    expect(e).toMatchObject({ subtotal: 1000, deliveryFee: 250, total: 1250, codAmount: 1250 });
    expect(await variant(a.variantId)).toMatchObject({ reserved: 1, available: 4 });
    expect(await variant(b.variantId)).toMatchObject({ reserved: 0, available: 2 });
    // Can't take more than exists, and a failed edit changes nothing
    await expect(editOrderItems(id, [{ variantId: b.variantId, qty: 3 }], ADMIN)).rejects.toMatchObject({ code: "not_enough_stock" });
    expect(await variant(a.variantId)).toMatchObject({ reserved: 1, available: 4 });
    expect(await variant(b.variantId)).toMatchObject({ reserved: 0, available: 2 });
    // Not after dispatch
    await ship(id, "X1");
    await expect(editOrderItems(id, [{ variantId: a.variantId, qty: 2 }], ADMIN)).rejects.toMatchObject({ code: "too_late" });
    expect(await OrderEvent.countDocuments({ orderId: id, type: "items_edited" })).toBe(2);
  });

  it("12. dispatch needs a tracking number and cannot be repeated by accident", async () => {
    const city = await seedCity("Lahore", 250);
    const { variantId } = await seedProduct({ stock: 4, price: 1000 });
    const o = await place(variantId, String(city._id), { qty: 2 });
    const id = String(o._id);
    await customerConfirm(id);
    await transitionOrder({ orderId: id, to: "packed", actor: ADMIN });
    await expect(transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN })).rejects.toMatchObject({ code: "tracking_required" });
    await expect(transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, courier: { name: "TCS", trackingNumber: "  " } })).rejects.toMatchObject({ code: "tracking_required" });
    expect(await variant(variantId)).toMatchObject({ onHand: 4, reserved: 2 }); // nothing deducted yet
    const taps = await Promise.allSettled([
      transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, expectFrom: "packed", courier: { name: "TCS", trackingNumber: "779900" } }),
      transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, expectFrom: "packed", courier: { name: "TCS", trackingNumber: "779900" } }),
    ]);
    expect(taps.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    await expect(transitionOrder({ orderId: id, to: "dispatched", actor: ADMIN, courier: { name: "TCS", trackingNumber: "779900" } })).rejects.toMatchObject({ status: 409 });
    expect(await variant(variantId)).toMatchObject({ onHand: 2, reserved: 0, available: 2 }); // deducted exactly once
    expect(await StockMovement.countDocuments({ orderId: id, reason: "order_dispatched" })).toBe(1);
    await drain();
    const disp = await Message.find({ orderId: id, template: "dispatched", channel: "email" }).lean();
    expect(disp).toHaveLength(1);
    expect(disp[0]!.text).toContain("779900");
    expect(disp[0]!.text).toContain("Rs 2,250"); // COD amount to keep ready
  });

  it("13. a returned piece is not sellable until inspected", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    await ship(id, "R1");
    await transitionOrder({ orderId: id, to: "returning", actor: ADMIN });
    const returned = await transitionOrder({ orderId: id, to: "returned", actor: ADMIN });
    expect(returned!.items[0].inspection).toBe("pending");
    expect(await variant(variantId)).toMatchObject({ onHand: 0, available: 0, awaitingInspection: 1 });
    await expect(place(variantId, String(city._id), { phone: "03009999999" })).rejects.toMatchObject({ code: "stock_changed" });
    await inspectReturnedItem(id, String(returned!.items[0]._id), "restocked", ADMIN);
    expect(await variant(variantId)).toMatchObject({ onHand: 1, available: 1, awaitingInspection: 0 });
    await expect(inspectReturnedItem(id, String(returned!.items[0]._id), "restocked", ADMIN)).rejects.toMatchObject({ code: "not_pending" });
    expect((await place(variantId, String(city._id), { phone: "03009999999" })).number).toBeTruthy();
  });

  it("a written-off return never goes back on sale", async () => {
    const city = await seedCity();
    const { variantId } = await seedProduct({ stock: 1 });
    const o = await place(variantId, String(city._id));
    const id = String(o._id);
    await ship(id, "R1");
    await transitionOrder({ orderId: id, to: "returning", actor: ADMIN });
    const r = await transitionOrder({ orderId: id, to: "returned", actor: ADMIN });
    await inspectReturnedItem(id, String(r!.items[0]._id), "written_off", ADMIN);
    expect(await variant(variantId)).toMatchObject({ onHand: 0, available: 0, awaitingInspection: 0 });
  });
});
