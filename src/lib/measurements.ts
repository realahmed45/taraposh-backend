/**
 * Customer measurements: ten widths in millimetres, one per finger.
 * Order: left hand thumb to little finger, then right hand thumb to little finger.
 *
 * Convention: the size option with slug "custom" means "Send my measurements".
 * A product only asks for them when it has "accepts measurements" switched on.
 */
export const CUSTOM_SIZE_SLUG = "custom";
export const MEASUREMENT_COUNT = 10;
export const MEASUREMENT_MIN_MM = 5;
export const MEASUREMENT_MAX_MM = 25;

const FINGERS = ["thumb", "index", "middle", "ring", "little"] as const;
export const MEASUREMENT_LABELS: string[] = [
  ...FINGERS.map((f) => `Left ${f}`),
  ...FINGERS.map((f) => `Right ${f}`),
];

const optionsOf = (variant: any): Record<string, string> =>
  variant?.options instanceof Map ? Object.fromEntries(variant.options) : (variant?.options ?? {});

/** True when this variant of this product must come with measurements. */
export function wantsMeasurements(product: any, variant: any): boolean {
  return !!product?.acceptsMeasurements && optionsOf(variant).size === CUSTOM_SIZE_SLUG;
}

/** Ten numbers, 5 to 25 mm, at most one decimal. Anything else returns null. */
export function cleanMeasurements(input: unknown): number[] | null {
  if (!Array.isArray(input) || input.length !== MEASUREMENT_COUNT) return null;
  const out: number[] = [];
  for (const x of input) {
    if (typeof x !== "number" || !Number.isFinite(x)) return null;
    if (x < MEASUREMENT_MIN_MM || x > MEASUREMENT_MAX_MM) return null;
    const tenths = Math.round(x * 10);
    if (Math.abs(x * 10 - tenths) > 1e-6) return null;
    out.push(tenths / 10);
  }
  return out;
}

export function hasMeasurements(m: unknown): m is number[] {
  return Array.isArray(m) && m.length === MEASUREMENT_COUNT;
}

/** Part of a bag line's identity: the same variant with different measurements is a different line. */
export function measurementsKey(m: unknown): string {
  return hasMeasurements(m) ? m.join("-") : "";
}

export function lineKey(variantId: string, m: unknown): string {
  const k = measurementsKey(m);
  return k ? `${variantId}:${k}` : variantId;
}

/** "Left hand 14, 11, 12, 11, 9 mm · Right hand 14, 11, 12, 11, 9 mm (thumb to little finger)" */
export function formatMeasurements(m: unknown): string {
  if (!hasMeasurements(m)) return "";
  return `Left hand ${m.slice(0, 5).join(", ")} mm · Right hand ${m.slice(5).join(", ")} mm (thumb to little finger)`;
}
