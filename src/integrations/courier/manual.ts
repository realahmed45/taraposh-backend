import { City } from "../../models/index.js";
import type { CourierAdapter } from "./types.js";

/** Known tracking pages; anything else gets no link. */
const TRACKING_URLS: Record<string, (n: string) => string> = {
  postex: (n) => `https://postex.pk/tracking?cn=${encodeURIComponent(n)}`,
  tcs: (n) => `https://www.tcsexpress.com/track/${encodeURIComponent(n)}`,
  leopards: (n) => `https://www.leopardscourier.com/tracking?cn=${encodeURIComponent(n)}`,
  "m&p": (n) => `https://www.mulphilog.com/tracking/${encodeURIComponent(n)}`,
  trax: (n) => `https://sonic.pk/tracking?tracking_number=${encodeURIComponent(n)}`,
};

export const manualCourier: CourierAdapter = {
  name: "manual",
  automaticTracking: false,
  async cities() {
    const cities = await City.find({ active: true }).sort({ order: 1, name: 1 }).lean();
    return cities.map((c) => ({ name: c.name }));
  },
  async create(input) {
    const courierName = (input.courierName ?? "").trim();
    const trackingNumber = (input.trackingNumber ?? "").trim();
    if (!courierName || !trackingNumber) throw new Error("Courier and tracking number are required");
    const fn = TRACKING_URLS[courierName.toLowerCase()];
    return { courierName, trackingNumber, trackingUrl: fn ? fn(trackingNumber) : "" };
  },
  async track() {
    return { status: "unknown" };
  },
  async cancel() {
    /* nothing to cancel with a manual booking */
  },
  async label() {
    return null; // the admin prints our own address label
  },
};
