import ExcelJS from "exceljs";

// Layout matches the import already set up in Hashavshevet
// (H:\rep\דוגמת_יבוא_חשבשבת_הזמנה.xls + Stock....CCC.wpr): sheet "Import", range CCC = A:E.
export const HEADERS = ["סוג מסמך", "מפתח חשבון", 'מק"ט', "כמות", "מספר אסמכתא", "מחיר", "הנחה"];
const DOC_TYPE = "6";
const SHEET = "Import";
const PRICE_COL = 6; // F - the only numeric column

const clean = (v) => (v == null ? "" : String(v).trim());

/** Normalize a SKU: "/" or "|" before the last number -> "-". */
export function normalizeSku(sku) {
  const s = clean(sku).replace(/\s+/g, "");
  if (s.includes("?")) return s;
  return s.replace(/^(\d+)[/|](\d+)$/, "$1-$2");
}

/** Strips ₪, commas and spaces from a price. Returns "" or a numeric string. */
export function normalizePrice(p) {
  return clean(p).replace(/[₪,\s]/g, "");
}

export function normalizeDiscount(d) {
  return clean(d).replace(/[%\s]/g, "");
}

/**
 * Validates the order before creating Excel. Returns a list of issues (Hebrew strings).
 */
export function findIssues({ accountKey, reference, rows }) {
  const issues = [];
  if (!clean(accountKey)) issues.push("לא הוזן מפתח חשבון.");
  if (!clean(reference)) issues.push("לא הוזן מספר אסמכתא.");
  if (!rows.length) issues.push("אין שורות בהזמנה.");

  rows.forEach((r, i) => {
    const n = i + 1;
    const sku = clean(r.sku);
    const qty = clean(r.quantity);
    if (!sku) issues.push(`שורה ${n}: חסר מק"ט.`);
    else if (sku.includes("?")) issues.push(`שורה ${n}: מק"ט לא קריא (${sku}).`);
    if (!qty) issues.push(`שורה ${n}: חסרה כמות.`);
    else if (qty.includes("?")) issues.push(`שורה ${n}: כמות לא קריאה.`);
    const price = normalizePrice(r.price);
    if (price && !/^\d+(\.\d+)?$/.test(price)) issues.push(`שורה ${n}: מחיר לא מספרי (${price}).`);
  });

  for (const [sku, idx] of duplicateGroups(rows)) {
    issues.push(`כפילות: מק"ט ${sku} מופיע ${idx.length} פעמים (שורות ${idx.map((i) => i + 1).join(", ")}).`);
  }
  return issues;
}

/** Map of sku -> [row indexes] for skus appearing more than once. */
export function duplicateGroups(rows) {
  const map = new Map();
  rows.forEach((r, i) => {
    const sku = normalizeSku(r.sku);
    if (!sku || sku.includes("?")) return;
    if (!map.has(sku)) map.set(sku, []);
    map.get(sku).push(i);
  });
  return [...map].filter(([, idx]) => idx.length > 1);
}

/**
 * Merge duplicates: one row per SKU, keeping the row with the largest quantity
 * (its price/discount come along). Position = first occurrence.
 */
export function mergeDuplicates(rows) {
  const best = new Map();
  rows.forEach((r, i) => {
    const sku = normalizeSku(r.sku);
    const q = parseFloat(clean(r.quantity));
    const cur = best.get(sku);
    if (!cur) best.set(sku, { first: i, row: r, q });
    else if (!isNaN(q) && (isNaN(cur.q) || q > cur.q)) best.set(sku, { ...cur, row: r, q });
  });
  return rows
    .map((r, i) => {
      const sku = normalizeSku(r.sku);
      if (!sku || sku.includes("?")) return r; // unreadable rows are never merged
      const b = best.get(sku);
      return b.first === i ? b.row : null;
    })
    .filter(Boolean);
}

export function fileName(accountKey, reference) {
  const safe = (s) => clean(s).replace(/[\\/:*?"<>|]/g, "_");
  return `${safe(accountKey)}_${safe(reference)}.xlsx`;
}

/** Builds the Hashavshevet import workbook. Returns a Buffer. */
export async function buildWorkbook({ accountKey, reference, rows }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(SHEET, { views: [{ rightToLeft: true }] });

  ws.columns = HEADERS.map((h, i) => ({
    header: h,
    width: i === 2 ? 16 : 12,
    // all text except price
    style: i + 1 === PRICE_COL ? {} : { numFmt: "@" },
  }));

  for (const r of rows) {
    const price = normalizePrice(r.price);
    const row = ws.addRow([
      DOC_TYPE,
      clean(accountKey) || "???",
      normalizeSku(r.sku) || "???",
      clean(r.quantity) || "???",
      clean(reference) || "???",
      price && /^\d+(\.\d+)?$/.test(price) ? Number(price) : null,
      normalizeDiscount(r.discount),
    ]);
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col !== PRICE_COL) cell.numFmt = "@";
    });
  }
  ws.getRow(1).font = { bold: true };

  const last = rows.length + 1;
  // CCC: the range the saved Hashavshevet import reads (5 columns, with headers)
  wb.definedNames.add(`${SHEET}!$A$1:$E$${last}`, "CCC");
  // AAA: whole table incl. price/discount, per the original instructions document
  wb.definedNames.add(`${SHEET}!$A$1:$G$${last}`, "AAA");

  return Buffer.from(await wb.xlsx.writeBuffer());
}
