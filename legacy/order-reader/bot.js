// בוט מייל: בודק את תיבת הדואר כל חצי דקה, קורא הזמנות שהגיעו ומחזיר קובץ לחשבשבת.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { readOrder } from "./lib/reader.js";
import { processEmail } from "./lib/process-email.js";

const {
  MAIL_USER, MAIL_PASSWORD,
  IMAP_HOST = "imap.gmail.com", SMTP_HOST = "smtp.gmail.com",
  ALLOWED_SENDERS = "", OUTPUT_DIR = "",
} = process.env;
const POLL_SECONDS = Number(process.env.POLL_SECONDS || 30);

for (const [k, v] of Object.entries({ MAIL_USER, MAIL_PASSWORD, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY })) {
  if (!v) { console.error(`חסר ${k} בקובץ .env`); process.exit(1); }
}

// Only these addresses may send orders (so strangers can't use the bot). Empty = anyone.
const allowed = ALLOWED_SENDERS.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const smtp = nodemailer.createTransport({
  host: SMTP_HOST, port: 465, secure: true, auth: { user: MAIL_USER, pass: MAIL_PASSWORD },
});

async function reply(mail, { subject, html, attachments }) {
  const to = mail.replyTo?.value?.[0]?.address || mail.from?.value?.[0]?.address;
  await smtp.sendMail({
    from: MAIL_USER, to, subject, html, attachments,
    inReplyTo: mail.messageId, references: mail.messageId,
  });
}

async function handle(mail) {
  const sender = (mail.from?.value?.[0]?.address || "").toLowerCase();
  if (sender === MAIL_USER.toLowerCase()) return; // never answer ourselves
  if (allowed.length && !allowed.includes(sender)) {
    console.log(`התעלמות ממייל של שולח לא מורשה: ${sender}`);
    return;
  }
  console.log(`מעבד: "${mail.subject}" מאת ${sender}`);
  try {
    const out = await processEmail(mail, readOrder);
    if (out.excel && OUTPUT_DIR) {
      await fs.mkdir(OUTPUT_DIR, { recursive: true });
      await fs.writeFile(path.join(OUTPUT_DIR, out.excel.name), out.excel.buffer);
    }
    await reply(mail, out);
    console.log(`נשלחה תשובה: ${out.subject}`);
  } catch (err) {
    console.error(err);
    await reply(mail, {
      subject: `שגיאה בקריאת ההזמנה - ${mail.subject || ""}`,
      html: `<div dir="rtl" style="font-family:Arial">לא הצלחתי לקרוא את ההזמנה: ${String(err.message || err)}<br>נא לנסות שוב, או לשלוח תמונה ברורה יותר.</div>`,
      attachments: [],
    }).catch((e) => console.error("שליחת הודעת שגיאה נכשלה:", e.message));
  }
}

async function checkInbox() {
  const imap = new ImapFlow({
    host: IMAP_HOST, port: 993, secure: true,
    auth: { user: MAIL_USER, pass: MAIL_PASSWORD }, logger: false,
  });
  await imap.connect();
  const lock = await imap.getMailboxLock("INBOX");
  try {
    const uids = await imap.search({ seen: false }, { uid: true });
    for (const uid of uids || []) {
      const msg = await imap.fetchOne(uid, { source: true }, { uid: true });
      // mark as read first so a failure never causes an endless loop of replies
      await imap.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
      await handle(await simpleParser(msg.source));
    }
  } finally {
    lock.release();
    await imap.logout().catch(() => {});
  }
}

console.log(`בוט ההזמנות פועל. שלחו הזמנות ל- ${MAIL_USER} (בדיקה כל ${POLL_SECONDS} שניות)`);
if (!allowed.length) console.warn("אזהרה: ALLOWED_SENDERS ריק - כל אחד יכול לשלוח הזמנות לבוט.");

async function loop() {
  try { await checkInbox(); }
  catch (err) { console.error("שגיאה בבדיקת תיבת הדואר:", err.message); }
  setTimeout(loop, POLL_SECONDS * 1000);
}
loop();
