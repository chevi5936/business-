import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildWorkbook, findIssues, mergeDuplicates, normalizeSku, fileName } from "../lib/excel.js";

assert.equal(normalizeSku("3245/5"), "3245-5");
assert.equal(normalizeSku("3245|1"), "3245-1");
assert.equal(normalizeSku(" 2307 "), "2307");
assert.equal(fileName("212", "45896"), "212_45896.xlsx");

const rows = [
  { sku: "488", quantity: "9", price: "", discount: "" },
  { sku: "2250", quantity: "", price: "24.90 ₪", discount: "15%" },
  { sku: "9718", quantity: "3", price: "", discount: "" },
  { sku: "9718", quantity: "5", price: "18", discount: "" },
  { sku: "???", quantity: "4", price: "", discount: "" },
];

const issues = findIssues({ accountKey: "212", reference: "45896", rows });
assert.ok(issues.some((s) => s.includes("שורה 2: חסרה כמות")));
assert.ok(issues.some((s) => s.includes("כפילות") && s.includes("9718")));
assert.ok(issues.some((s) => s.includes("לא קריא")));

const merged = mergeDuplicates(rows);
assert.equal(merged.length, 4);
assert.deepEqual(merged[2], rows[3]); // larger quantity kept, with its price

const buf = await buildWorkbook({ accountKey: "212", reference: "45896", rows });
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf);
const ws = wb.getWorksheet("Import");
// same column order as H:\rep\דוגמת_יבוא_חשבשבת_הזמנה.xls
assert.deepEqual(ws.getRow(1).values.slice(1), ["סוג מסמך", "מפתח חשבון", 'מק"ט', "כמות", "מספר אסמכתא", "מחיר", "הנחה"]);
assert.deepEqual(ws.getRow(2).values.slice(1, 6), ["6", "212", "488", "9", "45896"]);
assert.equal(typeof ws.getRow(2).getCell(1).value, "string");
assert.equal(ws.getRow(2).getCell(1).numFmt, "@");
assert.equal(ws.getRow(3).getCell(6).value, 24.9); // price numeric, no ₪
assert.equal(ws.getRow(3).getCell(7).value, "15"); // discount without %
assert.equal(ws.getRow(3).getCell(4).value, "???"); // missing qty marked
const names = wb.definedNames.model;
assert.ok(names.some((n) => n.name === "CCC" && n.ranges[0].includes("$A$1:$E$6")), JSON.stringify(names));
assert.ok(names.some((n) => n.name === "AAA" && n.ranges[0].includes("$A$1:$G$6")), JSON.stringify(names));

console.log("כל הבדיקות עברו ✓");
