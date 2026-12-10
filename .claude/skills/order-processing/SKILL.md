---
name: order-processing
description: Use when reading order forms (images/PDF), mapping products and customers, building order lines, or changing the order agent flow in Business AI.
---

# עיבוד הזמנות – Business AI

## תפקיד
טופס הזמנה (תמונה/PDF, כתב יד, טופס "Organza Plus") → שורות הזמנה בדוקות → אישור אנושי → קובץ/ייבוא לחשבשבת.

## הוראות
1. קריאה ב-AI דרך ממשק ספק אחד (`connector/app/ai/base.py`), כך שמחליפים מודל בהגדרה. הנחיית הטופס: `shared/order-form-prompt.js` (כללי הטופס: סיומות, NX, וי/מקף = כמות רגילה, סימני העתקה).
2. פלט AI הוא JSON מובנה (side, page, row, raw, sku, quantity, price, discount, uncertain, note). אין יצירת אקסל ב-AI.
3. לקוח: התאמה אוטומטית רק כששם/כינוי שייך לחשבון אחד בדיוק (`Customers.resolve`). אחרת – בחירה ידנית עם הצעות.
4. מוצר: מק"ט חייב להיות קיים בקטלוג. כמות בקרטון מ"כמות 1 נוסף" של כרטיס הפריט (לא לנחש).
5. כל שורה בספק → `NEEDS_REVIEW`. ייצוא חסום כל עוד יש שורה כזו (`validate_order_for_export`).
6. מניעת כפילות: ייחודיות (מפתח חשבון + אסמכתא) במסד + ledger מקומי.

## אסור
- להמציא מק"ט, מחיר או כמות. "???" נשאר "???" ומסומן.
- לאחד כפילויות בלי אישור אדם.
- להפיק מסמך סופי. רק טיוטה במאגר זמני, אחרי אישור.
- לשלוח טופס אמיתי למודל במסלול חינמי שמשתמש בנתונים לאימון (Gemini free).

## דוגמה
"488 - 9 / 12" → 488-9 ו-488-12, כמות ריקה → כמות רגילה מהקטלוג, `note: "כמות רגילה מהקטלוג"`.

## בדיקות
`connector/tests/test_rules.py`, `test_aaa_export.py`, `test_folder_import.py`; טופסי בדיקה ב-`connector/samples/`. מבחן מודלים: 5–10 טפסים אמיתיים מול תוצאה ידנית, מדידת שורות שגויות ועלות.
