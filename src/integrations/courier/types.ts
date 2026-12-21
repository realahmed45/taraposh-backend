/**
 * Courier adapter. Only the manual version is used now: the owner types the
 * courier name and tracking number. A PostEx adapter can implement the same
 * interface later without changing any order logic.
 */
export interface CourierCity {
  name: string;
  code?: string;
}

export interface CreateShipmentInput {
  orderNumber: string;
  customerName: string;
  phone: string;
  city: string;
  address: string;
  codAmount: number;
  items: { title: string; qty: number }[];
  /** Manual adapter: entered by hand. */
  courierName?: string;
  trackingNumber?: string;
}

export interface Shipment {
  courierName: string;
  trackingNumber: string;
  trackingUrl: string;
}

export type TrackStatus = "booked" | "in_transit" | "out_for_delivery" | "delivered" | "returning" | "returned" | "unknown";

export interface CourierAdapter {
  name: string;
  /** True if the courier pushes/pulls status automatically. Manual = false, so admin shows status buttons. */
  automaticTracking: boolean;
  cities(): Promise<CourierCity[]>;
  create(input: CreateShipmentInput): Promise<Shipment>;
  track(trackingNumber: string): Promise<{ status: TrackStatus; detail?: string }>;
  cancel(trackingNumber: string): Promise<void>;
  /** Printable label (HTML), or null if the courier provides its own. */
  label(shipment: Shipment, input: CreateShipmentInput): Promise<string | null>;
}
