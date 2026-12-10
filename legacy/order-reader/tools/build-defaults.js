// בונה את טבלת "כמות בקרטון" מתוך חשבוניות PDF של חשבשבת.
// שימוש:  node tools/build-defaults.js <תיקייה או קבצי PDF...>
// לכל פריט נבחרת הכמות שהופיעה הכי הרבה פעמים בחשבוניות.
// פלט: data/default-qty.csv (הטבלה שהבוט משתמש בה) + data/qty-stats.csv (פירוט לבדיקה).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKU_RE = /^[0-9]{2,7}(-[0-9A-Za-z]{1,5})?$/;
const NUM_RE = /^-?[0-9]+(\.[0-9]+)?$/;

function listPdfs(args) {
  const out = [];
  for (const a of args) {
    if (fs.statSync(a).isDirectory()) {
      for (const f of fs.readdirSync(a)) if (f.toLowerCase().endsWith(".pdf")) out.push(path.join(a, f));
    } else out.push(a);
  }
  return out;
}

/** Returns [{sku, qty}] for one invoice PDF, or null if it isn't a sales invoice. */
export async function extractLines(file) {
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items
      .filter((i) => i.str.trim())
      .map((i) => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }));
    // credit note title ("חשבונית מס זיכוי") - skip. (The footer also says "זיכוי", so check the title only.)
    if (p === 1 && items.some((i) => /^חשבונית.*זיכוי/.test(i.s) || i.s === "זיכוי")) return null;
    const skuHead = items.find((i) => i.s === "מפתח פריט");
    const qtyHead = items.find((i) => i.s === "כמות" && skuHead && Math.abs(i.y - skuHead.y) < 4);
    if (!skuHead || !qtyHead) continue; // not an invoice page (e.g. a ledger)

    const below = items.filter((i) => i.y < skuHead.y - 5);
    for (const s of below) {
      if (!SKU_RE.test(s.s) || s.x < skuHead.x - 10 || s.x > skuHead.x + 60) continue;
      const q = below.find((i) => Math.abs(i.y - s.y) < 2.5 && i.x > qtyHead.x - 15 && i.x < qtyHead.x + 35 && NUM_RE.test(i.s));
      if (q && Number(q.s) > 0) lines.push({ sku: s.s, qty: Number(q.s) });
    }
  }
  return lines;
}

async function main() {
  const files = listPdfs(process.argv.slice(2));
  if (!files.length) {
    console.log("שימוש: node tools/build-defaults.js <תיקייה עם חשבוניות PDF>");
    process.exit(1);
  }
  const seen = new Map(); // sku -> Map(qty -> count)
  let used = 0;
  for (const f of files) {
    try {
      const lines = await extractLines(f);
      if (!lines?.length) { console.log(`דילוג (לא חשבונית מכירה): ${path.basename(f)}`); continue; }
      used++;
      for (const { sku, qty } of lines) {
        if (!seen.has(sku)) seen.set(sku, new Map());
        const m = seen.get(sku);
        m.set(qty, (m.get(qty) || 0) + 1);
      }
      console.log(`${path.basename(f)}: ${lines.length} שורות`);
    } catch (e) {
      console.log(`שגיאה בקובץ ${path.basename(f)}: ${e.message}`);
    }
  }

  const rows = [...seen].map(([sku, m]) => {
    // most frequent quantity; on a tie, the smaller one (one carton rather than two)
    const [best] = [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const all = [...m].sort((a, b) => b[1] - a[1]).map(([q, c]) => `${q}x${c}`).join(" ");
    return { sku, qty: best[0], times: [...m.values()].reduce((a, b) => a + b, 0), all, mixed: m.size > 1 };
  }).sort((a, b) => a.sku.localeCompare(b.sku, "en", { numeric: true }));

  fs.mkdirSync(path.join(ROOT, "data"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "data", "default-qty.csv"),
    "sku,qty\n" + rows.map((r) => `${r.sku},${r.qty}`).join("\n") + "\n");
  // BOM so Excel opens the Hebrew header correctly
  fs.writeFileSync(path.join(ROOT, "data", "qty-stats.csv"),
    "﻿מק\"ט,כמות בקרטון,מספר הופעות,כל הכמויות (כמות x פעמים),לבדיקה\n" +
    rows.map((r) => `${r.sku},${r.qty},${r.times},${r.all},${r.mixed ? "כמויות שונות" : ""}`).join("\n") + "\n");

  console.log(`\nנקראו ${used} חשבוניות. ${rows.length} פריטים בטבלה, מתוכם ${rows.filter((r) => r.mixed).length} עם כמויות שונות (ראו data/qty-stats.csv).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
