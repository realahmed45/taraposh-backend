import { env } from "../../config/env.js";
import { sha256 } from "../../lib/crypto.js";
import { mockControl } from "../mock-control.js";

/**
 * Meta Conversions API. Events share event_id with the browser pixel so Meta
 * counts each one once. Docs: developers.facebook.com/docs/marketing-api/conversions-api
 */
export interface CapiEvent {
  event_name: string;
  event_time: number;
  event_id: string;
  event_source_url?: string;
  user: {
    phone?: string; // E.164
    email?: string;
    city?: string;
    externalId?: string;
    ip?: string;
    userAgent?: string;
    fbp?: string;
    fbc?: string;
  };
  custom: {
    value?: number;
    currency?: string;
    content_ids?: string[];
    contents?: { id: string; quantity: number; item_price: number }[];
    order_id?: string;
    search_string?: string;
  };
}

const h = (v: string) => sha256(v);

export function buildCapiPayload(ev: CapiEvent) {
  const u = ev.user;
  const user_data: Record<string, unknown> = { country: [h("pk")] };
  if (u.email) user_data.em = [h(u.email.trim().toLowerCase())];
  if (u.phone) user_data.ph = [h(u.phone.replace(/\D/g, ""))];
  if (u.city) user_data.ct = [h(u.city.toLowerCase().replace(/[^a-z]/g, ""))];
  if (u.externalId) user_data.external_id = [h(u.externalId)];
  if (u.ip) user_data.client_ip_address = u.ip;
  if (u.userAgent) user_data.client_user_agent = u.userAgent;
  if (u.fbp) user_data.fbp = u.fbp;
  if (u.fbc) user_data.fbc = u.fbc;
  const custom_data: Record<string, unknown> = { ...ev.custom };
  if (ev.custom.content_ids) custom_data.content_type = "product";
  const body: Record<string, unknown> = {
    data: [
      {
        event_name: ev.event_name,
        event_time: ev.event_time,
        event_id: ev.event_id,
        action_source: "website",
        event_source_url: ev.event_source_url,
        user_data,
        custom_data,
      },
    ],
  };
  if (env.META_TEST_EVENT_CODE) body.test_event_code = env.META_TEST_EVENT_CODE;
  return body;
}

export async function sendCapiEvent(ev: CapiEvent): Promise<{ sent: boolean; mock: boolean }> {
  if (env.META_CAPI_PROVIDER === "off") return { sent: false, mock: false };
  const body = buildCapiPayload(ev);
  if (env.META_CAPI_PROVIDER === "mock") {
    mockControl.maybeFail("capi");
    mockControl.record("capi", ev.event_name, JSON.stringify(body), ev.event_id);
    return { sent: true, mock: true };
  }
  const url = `https://graph.facebook.com/${env.META_API_VERSION}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN!)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as any;
    throw new Error(`Meta CAPI: ${j?.error?.message ?? res.status}`);
  }
  return { sent: true, mock: false };
}
