# PROJECT_CONTEXT – Business AI

עודכן: 10/12/2026 (שלב 1-2: סריקה ותוכנית בלבד, שום קוד מערכת לא שונה).
כל מה שלא נבדק בפועל מסומן **לא אומת**. קובץ זה הוא נקודת הכניסה לכל שיחה חדשה.

## המטרה
מערכת אחת בשם Business AI: ממשק ניהול בעברית, מאגר משותף (לקוחות, מוצרים, חובות, הזמנות, מסמכים),
סוכני AI (הזמנות, גבייה, חשבוניות, סוכן אישי ב-WhatsApp) וחיבור אמין לחשבשבת. בשלבים, בלי להרוס את הקיים.

## מה קיים במחשב nechami (Windows, 8GB RAM, i5-11400, בלי GPU, Node 26.13, Python 3.13, בלי git)
| רכיב | נתיב | טכנולוגיה | מצב |
|---|---|---|---|
| gvia – מערכת גבייה | `C:\Users\nechami\Downloads\gvia-system` (חילוץ מ-9/12, בלי git ובלי node_modules) | React 19 + TS + Vite, Supabase `odedzlmgwcvrpqspxcna`, Netlify `gviaapp.netlify.app`, GitHub `chevi5936/gvia` | פעיל באוויר; 1,037 לקוחות במסד החי |
| order-reader | `C:\Users\nechami\Documents\Projects\order-reader` | Node + Express + Claude API + exceljs + בוט מייל (IMAP) | `server.js` רץ עכשיו על פורט 3000, **בלי מפתח AI** |
| OrderBot (פרויקט שלישי, לא הוזכר בבקשה) | `C:\Users\nechami\Documents\OrderBot\orderbot` | Python + FastAPI + Gemini + SQLite + מסופון 2 + WhatsApp Cloud API (לא מוגדר) | הכי מתקדם בחיבור לחשבשבת; 78 בדיקות; חסם פתוח במסופון 2 |
| חשבשבת | `C:\Hash7`, 2026a SP4.1; שרת SQL `WIN-7O5JIFL6TOR\sqlexpress`; כונן H: = `\\WIN-7O5JIFL6TOR\hash` | | WizSched.exe רץ; מסופון 2 מוגדר לחברת התרגול |

## גיבויים (10/12/2026)
`C:\Users\nechami\Documents\Projects\backups\pre-business-ai-2026-12-10\`
- `order-reader-full.zip` (52.5MB, כולל node_modules ו-.env) SHA256 55BAD173…
- `order-reader-git\` (עותק של תיקיית ‎.git)
- `gvia-system-full.zip` SHA256 7287C19E…
- `OrderBot-python-full-no-venv.zip` (בלי ‎.venv, שנבנה מחדש מ-requirements.txt) SHA256 E9F063F3…
- `Hash7_orderbot_drafts.bat`, `Hash7_Masofon.ini`
- גיבוי קודם: `order-reader-source-2026-12-09.zip`. גיבוי מסד gvia: סכמה `backup_20261209` ב-Supabase (לפי PROJECT_STATUS של gvia).
- **לא גובה:** המסד החי של Supabase היום (אין לי גישה; kika צריכה להריץ גיבוי לפני שינוי מסד).

## עובדות חשבשבת שאומתו בקבצי היומן
- יבוא מסופון 2: `C:\Hash7\orderbot_drafts.bat` → `has.exe importsql.prj -batch` → חברה `ORGANZA_DEMO`, סוג יבוא `118.4`, WPR `Documents\OrderBot\masofon\orderbot_in.wpr`, משתמש 1.
- 7/12: "קוד עובד לא קיים" ×6 (חברת תרגול בלי משתמש). 8/12: נפתר אחרי יצירת משתמש 1; 4 ריצות "הצלחה" (OdbcStockNoIssue, מזהים 62,63,64,68).
- לפי OrderBot: המסמכים של מצב הטיוטה **לא נשארים** בחשבשבת למרות "הצלחה". חסם פתוח, ממתין לתמיכת חשבשבת.
- ה-WPR ממפה 5 עמודות בלבד: מפתח חשבון, מס אסמכתא, סוג מסמך, מק"ט, כמות. **אין מחיר** → מחיר 0 / מחירון.
- `H:\rep\InvPdf` קיים ונגיש מהמחשב הזה, אבל יש בו רק 4 קובצי PDF מ-2022–2023. **זה לא מאגר החשבוניות הנוכחי.**
- חיבורי ODBC: COMPANY, WIZCOUNT, WZRALLCOMP, WZRCURCOMP (SQL Server). הרשאת קריאה למסד ORGANZA_PLUS: חסומה לפי gvia (לא נבדק מחדש היום).
- H-Connect: לא נמצא מותקן ב-C:\Hash7. לפי התיעוד הרשמי הוא כותב דרך תוסף מקומי + מסופון 2, כלומר גם הוא תלוי במסופון 2.

## החלטות
- 10/12: kika אישרה ארכיטקטורה (Monorepo פשוט על Supabase משותף, סעיף 6 בתוכנית) ו-Skills.
- מאגר העבודה: `C:\Users\nechami\Documents\Projects\business-ai` (web/, connector/, supabase/, shared/, legacy/, docs/, ‎.claude/skills). המקורות נשארים כמו שהם.

## מסמכים בתיקייה
`CONSOLIDATION_PLAN.md` (סריקה + ארכיטקטורה + עלויות + תוכנית), `SKILLS_AUDIT.md`, `TODO.md`.

## עדכון 10/12/2026 12:05 – צילומי מסך מ-kika
1. **הזמנה ידנית בחשבשבת:** מספר האסמכתא נוצר אוטומטית (51640). המחיר נשלף לבד מהמחירון (12.90, 1.95).
   עמודת **"כמות 1 נוסף" = כמות בקרטון** (12, 6). זה המקור המאומת ליחידות בקרטון שחסר ב-OrderBot (TODO משימה 1).
   מסמך שלא הופק מוצג כ"המסמך טרם הופק" – כך צריכה להיראות טיוטה תקינה.
2. **אשף ממשקי יבוא** (כלי חשבשבת): בו בונים/עורכים את קובץ המיפוי WPR ("ממשק קיים" / "יבוא תנועות מלאי").
   כאן מוסיפים עמודת מחיר ואפשרות שליפת מחיר. **בצילום האשף פתוח על "אורגנזה פלוס" (החברה האמיתית)** – לעבוד רק בחברת התרגול.
3. **הגדרת הזנת נתונים אוטומטית (מסופון 2):** orderbot_drafts.bat, ODBC, קוד קולט 1, ERR ב-H:\rep\Err.
   ריקים: "בחירת מנה", "פסילת מסמכים כפולים", "שליפת שערים". לא מסומן: "שדות כמות ומחיר ללא נקודה עשרונית יחולקו ב-100" (חייב להישאר לא מסומן).
   כפתור "עריכה ידנית masofon.ini" = אותו קובץ C:\Hash7\Masofon.ini שגובה.
4. ✅ פענוח orderbot_in.wpr: מקור Excel Files → טבלה Stock, טווח [AAA], ממופים רק מפתח חשבון, מס אסמכתא, סוג מסמך, מק"ט, כמות. אין מחיר.
   השערה (לא אומתה): ביומן הייבוא של הטיוטות השאילתות מסננות Batch=9996; ייתכן שהקשר בין "בחירת מנה" הריקה למנה זמנית הוא סיבת היעלמות הטיוטות. לשאול את תמיכת חשבשבת.
