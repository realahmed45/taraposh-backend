/**
 * Business time is Asia/Karachi (UTC+5, no daylight saving). Dates are stored in UTC.
 * Because Pakistan has no DST, a fixed offset is exact.
 */
export const PK_OFFSET_MS = 5 * 60 * 60 * 1000;

export function nowUtc(): Date {
  return new Date();
}

/** Hour of day (0-23) in Karachi. */
export function pkHour(d: Date): number {
  return new Date(d.getTime() + PK_OFFSET_MS).getUTCHours();
}

/** YYYY-MM-DD in Karachi. */
export function pkDateKey(d: Date): string {
  return new Date(d.getTime() + PK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The UTC instant of hh:00 Karachi on the Karachi calendar day of `d`. */
export function pkAt(d: Date, hour: number): Date {
  const local = new Date(d.getTime() + PK_OFFSET_MS);
  local.setUTCHours(hour, 0, 0, 0);
  return new Date(local.getTime() - PK_OFFSET_MS);
}

/** Start (00:00 Karachi) of the Karachi day containing d, as UTC. */
export function pkStartOfDay(d: Date): Date {
  return pkAt(d, 0);
}

/**
 * Move a time into the allowed messaging window [startHour, endHour) Karachi.
 * Before the window -> today at startHour. After -> tomorrow at startHour.
 */
export function intoQuietWindow(d: Date, startHour = 9, endHour = 21): Date {
  const h = pkHour(d);
  if (h >= startHour && h < endHour) return d;
  if (h < startHour) return pkAt(d, startHour);
  return pkAt(new Date(d.getTime() + 24 * 3600 * 1000), startHour);
}

/** Next 09:00 Karachi strictly after `d`. */
export function nextPkHour(d: Date, hour: number): Date {
  const today = pkAt(d, hour);
  return today.getTime() > d.getTime() ? today : pkAt(new Date(d.getTime() + 24 * 3600 * 1000), hour);
}

export function formatPkDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

export function formatPkDate(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric" }).format(d);
}

export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;
