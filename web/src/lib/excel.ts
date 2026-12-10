/* eslint-disable @typescript-eslint/no-explicit-any */
const loadExcel = async () => (await import('exceljs')).default;

export type Cell = string | number | null;
export interface Sheet { name: string; rows: Cell[][] }

export async function readWorkbook(file: File): Promise<Sheet[]> {
  const buf = await file.arrayBuffer();
  const name = file.name.toLowerCase();
  // xlsx רגיל: exceljs. כל השאר (xls ישן, csv, txt, קובץ HTML ששמור כ-xls - כמו שחשבשבת מייצאת): SheetJS
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
    try {
      const ExcelJS = await loadExcel();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      return wb.worksheets.map(ws => {
        const rows: Cell[][] = [];
        ws.eachRow({ includeEmpty: false }, row => {
          rows.push(Array.from((row.values as any[]).slice(1), cellValue));
        });
        return { name: ws.name, rows };
      });
    } catch { /* ננסה עם SheetJS */ }
  }
  const XLSX = await import('xlsx');
  // טבלאות קידוד לקבצי xls ישנים בעברית
  XLSX.set_cptable(await import('xlsx/dist/cpexcel.full.mjs'));
  let wb;
  if (/\.(csv|txt|tsv|prn)$/.test(name)) {
    // קבצי טקסט מחשבשבת שמורים לרוב בקידוד עברית של חלונות (1255)
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1255').decode(buf);
    wb = XLSX.read(text.replace(/^\uFEFF/, ''), { type: 'string', raw: true });
  } else {
    wb = XLSX.read(new Uint8Array(buf), { type: 'array', codepage: 1255 });
  }
  return wb.SheetNames.map(n => {
    const raw = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[n], { header: 1, blankrows: false, defval: null, raw: true });
    return { name: n, rows: raw.map(r => Array.from(r, cellValue)) };
  });
}

function cellValue(v: any): Cell {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result);
    if ('richText' in v) return v.richText.map((t: any) => t.text).join('');
    if ('text' in v) return String(v.text);
    return null;
  }
  return v;
}

/** שורת הכותרות: השורה הראשונה עם 3 תאי טקסט לפחות */
export function detectHeader(rows: Cell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const texts = (rows[i] ?? []).filter(c => typeof c === 'string' && c.trim() && isNaN(Number(c)));
    if (texts.length >= 3) return i;
  }
  return 0;
}

export function toDate(v: Cell): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    return null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

export function toNumber(v: Cell): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  let s = String(v).replace(/[₪,\s]/g, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  const n = Number(s);
  return isNaN(n) ? null : neg ? -n : n;
}

function saveFile(buf: ArrayBuffer, name: string) {
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  const href = window.URL.createObjectURL(blob);
  link.href = href;
  link.download = name;
  link.click();
  window.setTimeout(() => window.URL.revokeObjectURL(href), 5000);
}

export async function exportTable(name: string, headers: string[], rows: (string | number | null)[][]) {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('דוח', { views: [{ rightToLeft: true }] });
  ws.addRow(headers).font = { bold: true };
  rows.forEach(r => ws.addRow(r));
  ws.columns.forEach(c => (c.width = 18));
  saveFile(await wb.xlsx.writeBuffer() as ArrayBuffer, name);
}

/**
 * כרטסת הנהלת חשבונות כמו שחשבשבת מייצאת: לכל חשבון שורת כותרת (שם + מפתח), שורת "יתרת פתיחה",
 * שורות תנועה ושורות סה"כ. הפונקציה הופכת אותה לטבלה שטוחה אחת: שורה לכל תנועה עם מפתח ושם החשבון.
 * מחזירה null אם הגיליון לא במבנה הזה.
 */
export const FLAT_HEADERS = ['מפתח חשבון', 'שם חשבון', 'תאריך', 'תאריך פירעון', 'אסמכתא', 'פרטים', 'חובה', 'זכות', 'מספר תנועה'];
export function flattenHashLedger(rows: Cell[][]): { rows: Cell[][]; accounts: number } | null {
  const txt = (c: Cell) => (c == null ? '' : String(c).trim());
  const h = rows.findIndex((r, i) => i < 40 && r.some(c => txt(c).includes('ת.ערך')) && r.some(c => txt(c).includes('חובה')));
  if (h < 0) return null;
  const head = rows[h].map(txt);
  const col = (test: (s: string) => boolean) => head.findIndex(test);
  const cDoc = col(s => s.includes('ת.אסמכ'));
  const cVal = col(s => s.includes('ת.ערך'));
  const cRef = col(s => s === "אסמ'" || s === 'אסמכתא');
  const cRef2 = col(s => s.startsWith("אסמ'2") || s.includes('אסמכתא 2'));
  const cDet = col(s => s === 'פרטים');
  const cType = col(s => s === 'ס"ת');
  const cDebit = col(s => s.endsWith('חובה'));
  const cCredit = col(s => s.endsWith('זכות'));
  const cBal = col(s => s.startsWith('יתרה'));
  const cTx = col(s => s === 'כותרת' || s === 'תנועה');
  const cMove = col(s => s === 'תנועה');
  if (cDebit < 0 || cCredit < 0 || (cDoc < 0 && cVal < 0)) return null;

  // תחילת התקופה (לשורת יתרת הפתיחה), מתוך שורת הסינון שמעל הכותרות
  let start: string | null = null;
  for (let i = 0; i < h && !start; i++) {
    const m = rows[i].map(txt).join(' ').match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
    if (m) start = toDate(m[1]);
  }

  const out: Cell[][] = [FLAT_HEADERS];
  let key = '', name = '', accounts = 0;
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    const a = txt(r[0]);
    if (a.startsWith('סה"כ') || a.startsWith('מספר תנועות')) { if (a.includes('לדו"ח')) break; continue; }
    const isTx = cTx >= 0 ? typeof r[cTx] === 'number' : r[cDebit] != null || r[cCredit] != null;
    if (!isTx) {
      if (r.some(c => txt(c).startsWith('יתרת פתיחה'))) {
        const ob = cBal >= 0 ? toNumber(r[cBal]) : null;
        // בחשבשבת יתרה שלילית = הלקוח חייב (חובה)
        if (key && ob && Math.abs(ob) > 0.001 && start)
          out.push([key, name, start, start, 'פתיחה', 'יתרה לתחילת התקופה', ob < 0 ? -ob : null, ob > 0 ? ob : null, `open-${key}-${start}`]);
        continue;
      }
      if (a && txt(r[1])) { name = a; key = txt(r[1]); accounts++; }
      continue;
    }
    if (!key) continue;
    const doc = cDoc >= 0 ? r[cDoc] : r[cVal];
    const ref = txt(cRef >= 0 ? r[cRef] : null) || txt(cRef2 >= 0 ? r[cRef2] : null);
    const det = [txt(cDet >= 0 ? r[cDet] : null), txt(cType >= 0 ? r[cType] : null) === 'חל' ? 'חשבונית' : ''].filter(Boolean).join(' ');
    const move = cMove >= 0 ? r[cMove] : cTx >= 0 ? r[cTx] : null;
    out.push([key, name, doc, cVal >= 0 ? r[cVal] : doc, ref, det, r[cDebit], r[cCredit], move == null ? null : String(move)]);
  }
  return out.length > 1 ? { rows: out, accounts } : null;
}
