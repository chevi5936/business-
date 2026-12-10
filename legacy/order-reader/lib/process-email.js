// Turns one incoming email (already parsed by mailparser) into a reply:
// reads the attached order pages, builds the Hashavshevet Excel and lists problems.
import sharp from "sharp";
import { buildWorkbook, fileName, findIssues, normalizeSku } from "./excel.js";
import { applyDefaults } from "./defaults.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Subject like "212 45896" or "הזמנה 212 / 45896" -> { accountKey, reference } */
export function parseSubject(subject = "") {
  const tokens = (subject.replace(/^(re|fw|fwd)\s*:\s*/gi, "").match(/[A-Za-z0-9-]*\d[A-Za-z0-9-]*/g)) || [];
  return { accountKey: tokens[0] || "", reference: tokens[1] || "" };
}

function isOrderFile(a) {
  return a.contentType?.startsWith("image/") || a.contentType === "application/pdf";
}

/** Phone photos can be large; scale down and fix rotation. */
async function preparePage(a) {
  if (a.contentType === "application/pdf") return { buffer: a.content, mimetype: "application/pdf" };
  const buffer = await sharp(a.content).rotate()
    .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 }).toBuffer();
  return { buffer, mimetype: "image/jpeg" };
}

const page = (title, body) => `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;color:#222">
<h2 style="margin:0 0 12px">${title}</h2>${body}</div>`;

/**
 * @param mail parsed email ({ subject, attachments })
 * @param readOrder async (pages) => { lines, general_notes }
 * @returns { subject, html, attachments: [{filename, content}], excel?: {name, buffer} }
 */
export async function processEmail(mail, readOrder) {
  const { accountKey, reference } = parseSubject(mail.subject);
  const files = (mail.attachments || []).filter(isOrderFile);

  if (!accountKey || !reference) {
    return {
      subject: "חסרים מפתח חשבון ומספר אסמכתא",
      html: page("לא נקלטה ההזמנה", `<p>בנושא המייל צריך לכתוב <b>מפתח חשבון</b> ואחריו <b>מספר אסמכתא</b>, למשל:</p>
        <p style="font-size:20px"><b>212 45896</b></p><p>נא לשלוח שוב את המייל עם הנושא המתאים.</p>`),
      attachments: [],
    };
  }
  if (!files.length) {
    return {
      subject: `לא נמצאה תמונה - ${accountKey} ${reference}`,
      html: page("לא נמצאה תמונה של הזמנה", "<p>נא לצרף למייל תמונה או PDF של טופס ההזמנה.</p>"),
      attachments: [],
    };
  }

  const pages = await Promise.all(files.map(preparePage));
  const result = await readOrder(pages);
  const rows = applyDefaults(result.lines.map((l) => ({ ...l, sku: normalizeSku(l.sku) })));
  const issues = findIssues({ accountKey, reference, rows });
  const buffer = await buildWorkbook({ accountKey, reference, rows });
  const name = fileName(accountKey, reference);

  const table = `<table style="border-collapse:collapse;font-size:14px" cellpadding="5">
    <tr style="background:#eee"><th>#</th><th>מק"ט</th><th>כמות</th><th>מחיר</th><th>הנחה</th><th>כתוב בטופס</th><th>הערה</th></tr>
    ${rows.map((r, i) => {
      const bad = (v) => !String(v ?? "").trim() || String(v).includes("?");
      const bg = r.uncertain ? "#fff4d6" : "";
      const cell = (v, check) => `<td style="border-bottom:1px solid #ddd;white-space:nowrap;${check && bad(v) ? "background:#fde3e3;font-weight:bold" : ""}">${esc(v || (check ? "???" : ""))}</td>`;
      return `<tr style="background:${bg}"><td style="border-bottom:1px solid #ddd">${i + 1}</td>${cell(r.sku, true)}${cell(r.quantity, true)}${cell(r.price)}${cell(r.discount)}<td dir="ltr" style="border-bottom:1px solid #ddd;color:#777">${esc(r.raw)}</td><td style="border-bottom:1px solid #ddd;color:#777">${esc(r.note)}</td></tr>`;
    }).join("")}</table>`;

  const issuesHtml = issues.length
    ? `<div style="background:#fde3e3;padding:10px 14px;border-radius:6px"><b>⚠ נמצאו ${issues.length} בעיות - יש לתקן בקובץ לפני הקליטה בחשבשבת:</b>
       <ul>${issues.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`
    : `<div style="background:#e6f6ec;padding:10px 14px;border-radius:6px"><b>✓ לא נמצאו בעיות. הקובץ מוכן לקליטה בחשבשבת.</b></div>`;

  const notes = result.general_notes ? `<p style="color:#555"><b>הערות:</b> ${esc(result.general_notes)}</p>` : "";

  return {
    subject: `${issues.length ? "⚠ לבדיקה" : "✓ מוכן"} - הזמנה ${accountKey} / ${reference} (${rows.length} שורות)`,
    html: page(`הזמנה ${accountKey} / אסמכתא ${reference}`,
      `${issuesHtml}${notes}<p>קובץ הייבוא מצורף: <b>${esc(name)}</b>. שורות בצהוב = המערכת לא בטוחה, כדאי להשוות לתמונה.</p>${table}`),
    attachments: [{ filename: name, content: buffer }],
    excel: { name, buffer },
  };
}
