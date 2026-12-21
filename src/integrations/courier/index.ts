import { manualCourier } from "./manual.js";
import type { CourierAdapter } from "./types.js";

export type { CourierAdapter } from "./types.js";

export function getCourier(): CourierAdapter {
  return manualCourier;
}
