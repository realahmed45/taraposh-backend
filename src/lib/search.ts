/**
 * Spelling-tolerant search for Roman Urdu and English shop words.
 * "jhumka", "jhumki" and "jhumkay" share a key; "earings" matches "earrings";
 * and small typos are forgiven with edit distance.
 */

const SYNONYMS: Record<string, string[]> = {
  nail: ["nails", "nakhun", "nakhoon", "presson", "pressons", "press", "fake", "acrylic", "tips"],
  earring: ["jhumka", "jhumki", "bali", "baliyan", "tops", "stud", "studs", "chandbali", "earing", "ear"],
  necklace: ["haar", "mala", "chain", "choker", "locket", "pendant", "galuband"],
  bangle: ["kara", "kada", "kangan", "choori", "churi", "chooriyan", "bracelet"],
  ring: ["anguthi", "angoothi", "challa"],
  tikka: ["maang", "matha", "mathapatti", "tika", "teeka"],
  nath: ["nose", "nosepin", "koka", "laung"],
  anklet: ["payal", "pazeb", "jhanjar"],
  set: ["bridal", "jewellery", "jewelry"],
  gold: ["golden", "sona", "sunehri"],
  silver: ["chandi", "chaandi", "silvery"],
};

export function phoneticKey(word: string): string {
  let w = word.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");
  if (!w) return "";
  w = w
    .replace(/ph/g, "f")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/jh/g, "j")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/q/g, "k")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/(.)\1+/g, "$1"); // earrings -> earings
  // Strip plural / Urdu endings: jhumka, jhumki, jhumkay, jhumkiyan -> jumk
  w = w.replace(/(iyan|yan|ian|ay|ey|es|s)$/, "");
  w = w.replace(/[aeiouy]+$/, "");
  return w.length >= 2 ? w : word.toLowerCase();
}

/** Canonical concept for a word (e.g. "jhumki" -> "earring"). */
const synonymIndex = new Map<string, string>();
for (const [canon, words] of Object.entries(SYNONYMS)) {
  synonymIndex.set(phoneticKey(canon), canon);
  for (const w of words) synonymIndex.set(phoneticKey(w), canon);
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 2);
}

/** Tokens stored on a product: phonetic keys + canonical concepts. */
export function searchTokensFor(text: string): string[] {
  const out = new Set<string>();
  for (const t of tokenize(text)) {
    const k = phoneticKey(t);
    out.add(k);
    const canon = synonymIndex.get(k);
    if (canon) out.add(`=${canon}`);
  }
  return [...out];
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Score a product's tokens against a query. Every query word must match
 * something (exact key, concept, prefix, or a close typo).
 */
export function scoreTokens(queryText: string, productTokens: string[]): number {
  const qTokens = tokenize(queryText);
  if (!qTokens.length) return 0;
  let score = 0;
  for (const qt of qTokens) {
    const k = phoneticKey(qt);
    const canon = synonymIndex.get(k);
    let best = 0;
    for (const pt of productTokens) {
      if (pt.startsWith("=")) {
        if (canon && pt === `=${canon}`) best = Math.max(best, 8);
        continue;
      }
      if (pt === k) best = Math.max(best, 10);
      else if (k.length >= 2 && pt.startsWith(k)) best = Math.max(best, 6);
      else if (k.length >= 4 && levenshtein(pt, k) <= (k.length >= 7 ? 2 : 1)) best = Math.max(best, 4);
    }
    if (best === 0) return 0;
    score += best;
  }
  return score;
}
