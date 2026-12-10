---
name: hashavshevet-integration
description: Use for any work touching Hashavshevet (חשבשבת) – Masofon 2 imports, WPR mappings, AAA Excel files, ERR logs, SQL/ODBC reads, invoice PDFs, the local connector.
---

# חיבור לחשבשבת – Business AI

## תפקיד
לעבוד מול חשבשבת Windows 2026a SP4.1 רק בדרכים שאומתו, בלי להמציא ממשקים, ובלי לסכן את החברה האמיתית.

## עובדות מאומתות (10/12/2026)
- התקנה: `C:\Hash7`. שרת SQL: `WIN-7O5JIFL6TOR\sqlexpress`. H: = `\\WIN-7O5JIFL6TOR\hash` (להשתמש בנתיב UNC, לא באות כונן).
- חברות: `ORGANZA_PLUS` = אמיתית. `ORGANZA_DEMO` = "חברה לתרגול – אורגנזה". כל הבדיקות רק בתרגול.
- מסופון 2: `C:\Hash7\orderbot_drafts.bat` → סוג יבוא `118.4` (מאגר זמני), משתמש קולט 1. הגדרות ב-`C:\Hash7\Masofon.ini`.
- יומנים: `C:\Hash7\DataImpExpLogs\WizImport_<PC>_<DD>.log`, `WizImportError_<PC>.log`, `SuccessList\*.CSV`, ERR ב-`H:\rep\Err` (`.ok.` / `.err.`).
- WPR נוכחי (`orderbot_in.wpr`): Excel Files → Stock, טווח `[AAA]`, ממפה רק: מפתח חשבון, מס אסמכתא, סוג מסמך, מק"ט, כמות. **אין מחיר → מחיר 0.** עריכה: "אשף ממשקי יבוא" (בחברת התרגול בלבד).
- AAA תקין: גיליון AAA, כותרות `סוג מסמך | מפתח חשבון | מס אסמכתא | מק"ט | כמות | מחיר | הנחה`, סוג מסמך/אסמכתא/כמות **כמספרים** (טקסט = 0 שורות נקלטו). קוד: `connector/app/hashavshevet_masofon2/aaa_export.py`.
- בהזמנה ידנית: אסמכתא נוצרת לבד, מחיר נשלף מהמחירון, "כמות 1 נוסף" = כמות בקרטון, טיוטה = "המסמך טרם הופק".
- H-Connect לא מותקן. לפי התיעוד הרשמי גם הוא כותב דרך מסופון 2.
- `H:\rep\InvPdf` מכיל רק 4 קבצים ישנים – לא מאגר החשבוניות הנוכחי.

## שגיאות מוכרות
| הודעה | משמעות | פתרון |
|---|---|---|
| קוד עובד לא קיים | אין משתמש בחברה הקולטת | נוצר משתמש 1 בתרגול (8/12) |
| אי הרשאת אדמינסטרטור או נעילה של קובץ הפרמטרים | imovein.prm נעול / בלי הרשאה | לסגור חלונות יבוא פתוחים, להריץ שוב |
| Empty Path Name was choosen | נבחר יבוא בלי קובץ | לבדוק נתיב קובץ |
| "הצלחה" אבל אין מסמך (OdbcStockNoIssue) | **פתוח** – טיוטות נעלמות. השערה: "בחירת מנה" ריקה / Batch 9996 | ממתין לתמיכת חשבשבת |

## כללי בטיחות
1. לא להריץ BAT שה-SHA-256 שלו לא תואם ל-.env, ולא אם Masofon.ini מצביע על חברה שאינה ORGANZA_DEMO.
2. לא לסמן "שדות כמות ומחיר ללא נקודה עשרונית יחולקו ב-100".
3. יבוא שמפיק (`stbIssueDoc=YES`, `ISSUEDOC`) = אסור בלי אישור. ביומן לוודא `NoIssue`.
4. תוצאה אופטימית ביותר = `PENDING_VERIFICATION`, לעולם לא "נקלט". אימות רק אחרי שהמסמך נראה במאגר הזמני.
5. לא לכתוב BAT משלנו; תחביר מסופון 2 לא מתועד. BAT ו-WPR kika יוצרת במסכי חשבשבת.
6. SQL: רק משתמש לקריאה בלבד. לעולם לא לכתוב ישירות למסד של חשבשבת.

## דוגמה
"נכשל ייבוא הזמנה 6464/990201" → קובץ ה-ERR האחרון + שורות התאריך ב-WizImportError → התאמה לטבלה → דיווח בעברית מה קרה ומה לעשות.

## בדיקות
`cd connector && .venv\Scripts\python -m pytest tests/test_aaa_export.py tests/test_masofon2.py tests/test_masofon_ini.py` ו-`python -m tools.masofon_check`.
