import assert from "node:assert/strict";
import fs from "node:fs/promises";
import sharp from "sharp";
import { parseSubject, processEmail } from "../lib/process-email.js";

assert.deepEqual(parseSubject("212 45896"), { accountKey: "212", reference: "45896" });
assert.deepEqual(parseSubject("Re: הזמנה 212 / 45896"), { accountKey: "212", reference: "45896" });
assert.deepEqual(parseSubject("הזמנה"), { accountKey: "", reference: "" });

// a big "phone photo" to check resizing
const photo = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#fff" } }).jpeg().toBuffer();
const attachments = [{ contentType: "image/jpeg", content: photo }, { contentType: "text/plain", content: Buffer.from("x") }];

let received;
const stubReader = async (pages) => {
  received = pages;
  return {
    general_notes: "שורה 2307-8 מחוקה.",
    lines: [
      { side: "right", page: 1, row: 1, raw: "9-488", sku: "488", quantity: "9", price: "", discount: "", uncertain: false, note: "" },
      { side: "right", page: 1, row: 2, raw: "✓-3359", sku: "3359", quantity: "", price: "", discount: "", uncertain: false, note: "" },
      { side: "right", page: 1, row: 3, raw: "✓-635", sku: "635", quantity: "", price: "", discount: "", uncertain: false, note: "" },
      { side: "right", page: 1, row: 3, raw: "3245/5", sku: "3245/5", quantity: "12", price: "", discount: "", uncertain: true, note: "" },
    ],
  };
};

const out = await processEmail({ subject: "212 45896", attachments }, stubReader);
assert.equal(received.length, 1); // text attachment ignored
const meta = await sharp(received[0].buffer).metadata();
assert.ok(meta.width <= 2400, `resized to ${meta.width}`);
assert.equal(out.attachments[0].filename, "212_45896.xlsx");
assert.match(out.subject, /לבדיקה/);
assert.match(out.html, /שורה 2: חסרה כמות/);
assert.match(out.html, /3245-5/);
assert.match(out.html, /כמות רגילה מהקטלוג/); // 635 filled with 12
await fs.writeFile(process.argv[2] || "reply-preview.html", out.html);

const noSubject = await processEmail({ subject: "", attachments }, stubReader);
assert.match(noSubject.subject, /חסרים/);
const noFile = await processEmail({ subject: "212 1", attachments: [] }, stubReader);
assert.match(noFile.subject, /לא נמצאה תמונה/);

console.log("בדיקות המייל עברו ✓");
