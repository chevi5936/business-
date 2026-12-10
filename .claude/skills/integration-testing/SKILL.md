---
name: integration-testing
description: Use when testing Business AI end to end or before any rollout – test company, test WhatsApp number, demo data, safe test procedures.
---

# בדיקות אינטגרציה – Business AI

## סביבות בטוחות
- חשבשבת: רק `ORGANZA_DEMO` (חברה לתרגול), משתמש 1.
- Supabase: Postgres מקומי או מצב הדגמה (`VITE_SUPABASE_URL=` ריק).
- WhatsApp: מספר הבדיקה של Meta, נמענים מורשים בלבד.
- AI: טפסי בדיקה (`connector/samples/`). טפסים אמיתיים רק במסלול בתשלום שלא מאמן על הנתונים.

## סדר בדיקה
1. יחידה: `web: npx tsc -b && npx vite build`; `connector: pytest`; `legacy/order-reader: npm test`.
2. הרשאות: admin / secretary / agent / לא רשום.
3. הזמנה מקצה לקצה: טופס → שורות → אישור → AAA → מסופון 2 בתרגול → אימות במסך "מסמכים במאגר זמני": קיים, לא הופק, עם מחירים.
4. כפילות: שליחה חוזרת נחסמת.
5. גבייה: תזכורת נכנסת ל"ממתין לאישור", לא נשלחת לבד.

## דיווח
מה עבר, מה נכשל (עם הפלט), מה לא נבדק ולמה. "לא אומת" כשלא נבדק בפועל.

## אסור
בדיקה מול ORGANZA_PLUS, מול לקוחות אמיתיים, או עם service_role מהדפדפן.
