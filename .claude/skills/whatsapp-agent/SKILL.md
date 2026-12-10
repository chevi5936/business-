---
name: whatsapp-agent
description: Use for the WhatsApp Cloud API integration – webhook, employee identification, intent routing, templates, media download and sending invoices/Excel in Business AI.
---

# סוכן WhatsApp – Business AI

## תפקיד
מספר WhatsApp מרכזי: עובד כותב בשפה טבעית → זיהוי לפי טלפון → בדיקת הרשאה → ניתוב לסוכן (הזמנות / גבייה / חשבוניות / כללי).

## עובדות (נבדק 10/12/2026)
- WhatsApp Cloud API הרשמי של Meta בלבד (לא ספריות לא רשמיות – מסכנות חסימת מספר).
- מחיר ישראל מ-1/10/2026: נכנסות חינם; שירות בתוך 24 שעות – 1,000 בחודש חינם ואז ‎$0.0053; Utility ‎$0.0053; שיווק ‎$0.0353.
- קוד קיים: `connector/app/whatsapp.py` – אימות חתימה, נרמול טלפון, הורדת מדיה עם מגבלת גודל, שליחת טקסט.

## הוראות
1. Webhook: לאמת חתימה לפני כל דבר; לשמור `message_id` ולהתעלם מכפול.
2. ניתוב: קודם כללים פשוטים (תמונה/PDF = הזמנה, "חשבונית" + מספר = חשבוניות); AI רק כשלא ברור.
3. מחוץ לחלון 24 שעות – רק תבנית מאושרת.
4. קבצים יוצאים (Excel/PDF) – רק אחרי בדיקת הרשאה.
5. רישום כל הודעה ב-message_log.

## אסור
לשלוח ללקוחות אמיתיים בבדיקות. לענות לטלפון לא מוכר עם מידע עסקי.

## בדיקות
`connector/tests/test_security_whatsapp.py`; מספר הבדיקה של Meta לפני מספר אמיתי.
