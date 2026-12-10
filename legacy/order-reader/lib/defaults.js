// Standard ("regular") quantity per item, used when the agent wrote only ✓ / - / nothing.
// Source: data/default-qty.csv (sku,qty). Edit that file to add or change items.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "default-qty.csv");

let cache;
let cacheMtime = 0;

/** Map sku -> qty. Re-reads the file when it changes, so edits apply without restart. */
export function loadDefaults(file = FILE) {
  const mtime = fs.existsSync(file) ? fs.statSync(file).mtimeMs : 0;
  if (cache && mtime === cacheMtime) return cache;
  cache = new Map();
  cacheMtime = mtime;
  if (!mtime) return cache;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/).slice(1)) {
    const [sku, qty] = line.split(",").map((s) => s?.trim());
    if (sku && qty) cache.set(sku, qty);
  }
  return cache;
}

/**
 * Exact SKU first. Otherwise the most common quantity among the other colors/variants
 * of the same base item (e.g. a new 5426-xx -> 12). Returns { qty, guessed }.
 */
export function lookupQty(sku, table = loadDefaults()) {
  if (!sku) return { qty: "", guessed: false };
  if (table.has(sku)) return { qty: table.get(sku), guessed: false };
  const base = sku.split("-")[0];
  const counts = new Map();
  for (const [k, q] of table) if (k === base || k.startsWith(base + "-")) counts.set(q, (counts.get(q) || 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || (ranked[1] && ranked[1][1] === ranked[0][1])) return { qty: "", guessed: false }; // none or tie
  return { qty: ranked[0][0], guessed: true };
}

export const defaultQty = (sku, table) => lookupQty(sku, table).qty;

/** Fills empty quantities from the catalog; marks rows it could not fill. */
export function applyDefaults(lines, table = loadDefaults()) {
  return lines.map((l) => {
    if (String(l.quantity ?? "").trim()) return l;
    const { qty: q, guessed } = lookupQty(l.sku, table);
    const why = guessed ? "כמות לפי צבעים אחרים של הפריט - כדאי לבדוק" : "כמות רגילה מהקטלוג";
    if (q) return { ...l, quantity: q, uncertain: l.uncertain || guessed, note: [l.note, why].filter(Boolean).join(" | ") };
    return { ...l, note: [l.note, "אין כמות רגילה בקטלוג לפריט הזה"].filter(Boolean).join(" | ") };
  });
}
