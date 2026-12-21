/** All money is whole rupees (integers). */
export function formatRs(amount: number): string {
  return `Rs ${Math.round(amount).toLocaleString("en-US")}`;
}

export function assertWholeRupees(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid rupee amount: ${n}`);
  return n;
}
