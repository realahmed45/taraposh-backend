import { enqueue } from "./queue.js";
import { sendCapiEvent } from "../integrations/meta/capi.js";
import { registerHandler } from "./queue.js";

export interface BrowserEvent {
  eventName: string;
  eventId: string;
  url?: string;
  fbp?: string;
  fbc?: string;
  value?: number;
  contentIds?: string[];
  searchString?: string;
}

/** Queue a browser event for the Conversions API (same event_id as the pixel). */
export async function trackEvent(ev: BrowserEvent, ip: string, userAgent: string) {
  await enqueue(
    "capi_browser",
    { ...ev, ip, userAgent: userAgent.slice(0, 300), at: Math.floor(Date.now() / 1000) },
    { uniqueKey: `capi_browser:${ev.eventId}`, maxAttempts: 3 },
  );
}

registerHandler("capi_browser", async (p: BrowserEvent & { ip: string; userAgent: string; at: number }) => {
  await sendCapiEvent({
    event_name: p.eventName,
    event_time: p.at,
    event_id: p.eventId,
    event_source_url: p.url,
    user: { ip: p.ip, userAgent: p.userAgent, fbp: p.fbp, fbc: p.fbc },
    custom: {
      currency: "PKR",
      ...(p.value != null ? { value: p.value } : {}),
      ...(p.contentIds?.length ? { content_ids: p.contentIds } : {}),
      ...(p.searchString ? { search_string: p.searchString } : {}),
    },
  });
});
