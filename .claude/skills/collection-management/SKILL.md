---
name: collection-management
description: Use for debt collection features – debtors, payments, reminders, collection status, the smart collection agent and its WhatsApp reminders in Business AI.
---

# ניהול גבייה – Business AI

## תפקיד
סוכן גבייה שמבוסס על מה שכבר עובד ב-`web/` (gvia). לא לבנות מחדש.

## קוד קיים
- `web/src/lib/calc.ts` – FIFO, סטטוס תשלום, הרגל תשלום, תקופות, תבניות הודעה, wa.me.
- `web/src/lib/collector.ts` – חוקי הסוכן החכם ורשימת התזכורות היומית.
- `web/src/lib/insights.ts` – סיכון A–D, הבטחות שהופרו, תחזית, ביצועי סוכנים.
- טבלאות: customers, debts, payments, reminders, activities (יומן שאי אפשר לערוך).

## הוראות
1. "מי חייב לי?" → שאילתה בצד השרת עם הזהות של העובד (RLS), לא טעינת כל הטבלה.
2. סכומים מחושבים בקוד (calc.ts), לא ב-AI. AI רק לניסוח ולהבנת הבקשה.
3. כל תזכורת נרשמת ב-reminders + activities. כל תגובת לקוח נרשמת.
4. מדיניות: לא לשלוח למשפטי / מחלוקת / הסדר / נדחה / מי שקיבל תזכורת בשבוע האחרון (כללים בהגדרות).
5. שליחה ללקוח ב-WhatsApp = תבנית Utility מאושרת + אישור אנושי (לפחות בהפעלה ההדרגתית).

## אסור
לשלוח ללקוח אמיתי בבדיקות. להראות לסוכן לקוח שלא שלו.

## דוגמה
"תזכיר ללקוח 1234" → הרשאה → חוב פתוח וגיל → נוסח לפי רמה (עדין/תקיף/שיחה) → "ממתין לאישור" → שליחה → רישום.

## בדיקות
`cd web && npx tsc -b`, בנייה, בדיקה במצב הדגמה. הרשאות: 27 הבדיקות של migration_002.
