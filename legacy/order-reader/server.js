import "dotenv/config";
import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readOrder } from "./lib/reader.js";
import { applyDefaults } from "./lib/defaults.js";
import { buildWorkbook, fileName, findIssues, mergeDuplicates, normalizeSku } from "./lib/excel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const OUTPUT_DIR = process.env.OUTPUT_DIR || ""; // optional shared folder for the import files
const APP_PASSWORD = process.env.APP_PASSWORD || "";

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
});

// Allow the collections system (gvia) to call this server from the browser.
// Only these sites may call it; more can be added in .env (ALLOWED_ORIGINS, comma separated).
const ORIGINS = ["https://gviaapp.netlify.app", "http://localhost:5173", "http://localhost:4173",
  ...(process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)];
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ORIGINS.includes(origin)) {
    res.set({
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Expose-Headers": "X-Saved-To, Content-Disposition",
      "Access-Control-Allow-Private-Network": "true",
      Vary: "Origin",
    });
    if (req.method === "OPTIONS") return res.status(204).end();
  }
  next();
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, apiKey: !!process.env.ANTHROPIC_API_KEY, outputDir: !!OUTPUT_DIR });
});

// Optional simple password (Basic auth) so only the office can use it
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    const [, b64 = ""] = (req.headers.authorization || "").split(" ");
    const [, pass] = Buffer.from(b64, "base64").toString().split(":");
    if (pass === APP_PASSWORD) return next();
    res.set("WWW-Authenticate", 'Basic realm="orders"').status(401).send("נדרשת סיסמה");
  });
}

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

app.post("/api/read", upload.array("pages", 10), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "לא הועלה קובץ." });
    const bad = files.find((f) => !ALLOWED.includes(f.mimetype));
    if (bad) return res.status(400).json({ error: `סוג קובץ לא נתמך: ${bad.originalname}` });

    const result = await readOrder(files);
    const lines = applyDefaults(result.lines.map((l) => ({ ...l, sku: normalizeSku(l.sku) })));
    res.json({ lines, general_notes: result.general_notes });
  } catch (err) {
    console.error(err);
    const msg = err?.status === 401
      ? "מפתח ה-API של Claude שגוי או חסר (בקובץ .env)."
      : err?.message || "שגיאה בקריאת הטופס.";
    res.status(500).json({ error: msg });
  }
});

app.post("/api/check", (req, res) => {
  const { accountKey, reference, rows = [] } = req.body || {};
  res.json({ issues: findIssues({ accountKey, reference, rows }) });
});

app.post("/api/merge", (req, res) => {
  res.json({ rows: mergeDuplicates(req.body?.rows || []) });
});

app.post("/api/excel", async (req, res) => {
  try {
    const { accountKey, reference, rows = [] } = req.body || {};
    const buf = await buildWorkbook({ accountKey, reference, rows });
    const name = fileName(accountKey, reference);
    let savedTo = "";
    if (OUTPUT_DIR) {
      await fs.mkdir(OUTPUT_DIR, { recursive: true });
      savedTo = path.join(OUTPUT_DIR, name);
      await fs.writeFile(savedTo, buf);
    }
    res.set({
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Saved-To": encodeURIComponent(savedTo),
    });
    res.send(buf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "שגיאה ביצירת קובץ האקסל." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`המערכת פועלת: http://localhost:${PORT}`);
  console.log("ממחשבים אחרים ברשת: http://<כתובת-IP-של-המחשב-הזה>:" + PORT);
  if (!process.env.ANTHROPIC_API_KEY) console.warn("אזהרה: לא הוגדר ANTHROPIC_API_KEY בקובץ .env");
});
