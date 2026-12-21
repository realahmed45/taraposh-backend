import request from "supertest";
import { createApp } from "../src/app.js";
import { randomToken } from "../src/lib/crypto.js";
import { totpAt } from "../src/lib/totp.js";
import { City, Message, Settings, Variant } from "../src/models/index.js";
import { createAdmin } from "../src/services/auth.js";
import { createProduct } from "../src/services/catalog.js";
import { placeOrder, type PlaceOrderInput } from "../src/services/orders.js";
import { drainQueue } from "../src/services/queue.js";
import { getSettings, invalidateSettings } from "../src/services/settings.js";
import { SYSTEM } from "../src/services/stock.js";

export const app = createApp();
export const OWNER_EMAIL = "owner@taraposh.test";
export const OWNER_PASSWORD = "a-long-test-password-1";

export async function seedCity(name = "Lahore", deliveryFee = 250) {
  return City.create({ name, deliveryFee });
}

/** Owner alerts go to one email and one Telegram chat. */
export async function seedAlerts() {
  await getSettings();
  await Settings.updateOne({ key: "main" }, { $set: { "alerts.emails": [OWNER_EMAIL], "alerts.telegramChatIds": ["12345"] } });
  invalidateSettings();
}

export async function seedProduct(opts: { stock?: number; price?: number; title?: string; sku?: string; cost?: number } = {}) {
  const sku = opts.sku ?? `SKU-${randomToken(4).replace(/[^A-Za-z0-9]/g, "X").toUpperCase()}`;
  const p = await createProduct(
    { title: opts.title ?? "Test jhumka earrings", status: "published", variants: [{ sku, price: opts.price ?? 1000, unitCost: opts.cost ?? 300, initialStock: opts.stock ?? 5 }] },
    SYSTEM,
  );
  const variant = await Variant.findOne({ productId: p._id }).lean();
  return { product: p, variantId: String(variant!._id), sku };
}

export function orderInput(variantId: string, cityId: string, over: Partial<PlaceOrderInput> & { email?: string; phone?: string; qty?: number } = {}): PlaceOrderInput {
  const { email, phone, qty, ...rest } = over;
  return {
    idempotencyKey: `test_${randomToken(16)}`,
    items: [{ variantId, qty: qty ?? 1 }],
    paymentMethod: "cod",
    customer: { name: "Ayesha Khan", phone: phone ?? "03001234567", email: email ?? "ayesha@example.com", cityId, address: "House 12, Street 4, Model Town" },
    ...rest,
  };
}

export async function place(variantId: string, cityId: string, over: Parameters<typeof orderInput>[2] = {}) {
  const { order } = await placeOrder(orderInput(variantId, cityId, over));
  return order;
}

export const variant = (id: string) => Variant.findById(id).lean();
export const drain = (at?: Date) => drainQueue(at);
export const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000);

export async function messages(filter: Record<string, unknown> = {}) {
  return Message.find(filter).sort({ createdAt: 1 }).lean();
}

/** Signs in as the owner (password + TOTP) and returns an agent with cookie + CSRF header. */
export async function adminAgent() {
  await createAdmin(OWNER_EMAIL, "Owner", OWNER_PASSWORD, "owner");
  const agent = request.agent(app);
  const login = await agent.post("/api/admin/auth/login").send({ email: OWNER_EMAIL, password: OWNER_PASSWORD });
  if (login.body.next !== "totp_setup") throw new Error(`expected totp_setup, got ${JSON.stringify(login.body)}`);
  const setup = await agent.post("/api/admin/auth/totp/setup").send({});
  const code = totpAt(setup.body.secret, Date.now());
  const confirm = await agent.post("/api/admin/auth/totp/setup/confirm").send({ code });
  if (!confirm.body.signedIn) throw new Error(`2FA setup failed: ${JSON.stringify(confirm.body)}`);
  const csrf = confirm.body.csrfToken as string;
  const call = {
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object) => agent.post(url).set("x-csrf-token", csrf).send(body ?? {}),
    put: (url: string, body?: object) => agent.put(url).set("x-csrf-token", csrf).send(body ?? {}),
    del: (url: string, body?: object) => agent.delete(url).set("x-csrf-token", csrf).send(body ?? {}),
    agent,
    csrf,
    secret: setup.body.secret as string,
    recoveryCodes: confirm.body.recoveryCodes as string[],
  };
  return call;
}
