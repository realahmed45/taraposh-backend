/**
 * Pakistani mobile numbers. Accepts 03XXXXXXXXX, +923XXXXXXXXX, 923XXXXXXXXX
 * (spaces and dashes ignored). Returns E.164 (+923XXXXXXXXX) or null.
 */
export function normalizePkMobile(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "");
  let m = /^\+?92(3\d{9})$/.exec(digits);
  if (m) return `+92${m[1]}`;
  m = /^0(3\d{9})$/.exec(digits);
  if (m) return `+92${m[1]}`;
  m = /^0092(3\d{9})$/.exec(digits);
  if (m) return `+92${m[1]}`;
  return null;
}

/** +923001234567 -> 0300 1234567 */
export function formatPkMobile(e164: string): string {
  const local = `0${e164.replace(/^\+92/, "")}`;
  return `${local.slice(0, 4)} ${local.slice(4)}`;
}

/** +923001234567 -> 0300 ***4567 */
export function maskPhone(e164: string): string {
  const local = `0${e164.replace(/^\+92/, "")}`;
  return `${local.slice(0, 4)} ***${local.slice(-4)}`;
}

/** wa.me wants digits only. */
export function waDigits(e164: string): string {
  return e164.replace(/\D/g, "");
}
