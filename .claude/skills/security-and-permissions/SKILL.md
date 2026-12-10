---
name: security-and-permissions
description: Use for auth, roles, RLS policies, secrets, audit logs, document protection or any change that affects who can see or do what in Business AI.
---

# אבטחה והרשאות – Business AI

## תפקידים
- `admin` מנהל: הכול. `secretary` מזכירות: כל הלקוחות, בלי שינוי שיוך ופרטי לקוח. `agent` סוכן: רק `customers.agent_id = my_agent_id()`.
- פונקציות: `my_role()`, `is_admin()`, `is_staff()`, `my_agent_id()`, `can_see_customer()` (migration_002).

## סיכון ידוע
`my_role()` מחזיר admin כש-profiles ריקה. חובה: הרשמה חופשית כבויה ב-Supabase + kika מוגדרת admin. כל migration חדש בודק את זה.

## כללים
1. כל הרשאה נאכפת ב-RLS במסד, לא רק במסך. טבלה חדשה: `enable row level security` + מדיניות + `revoke all from anon`.
2. סוכני AI ו-Edge Functions עובדים עם ה-JWT של העובד. service_role רק בשרת, לפעולות מערכת מתועדות, לעולם לא בדפדפן או בצ'אט.
3. עובד בוואטסאפ מזוהה לפי `profiles.phone` מנורמל (972...). טלפון לא מוכר = אין גישה.
4. מסמכים (PDF) ב-Storage פרטי + קישור חתום קצר; נשלחים רק אם `can_see_customer`.
5. יומן ביקורת לכל פעולה רגישה; אי אפשר לערוך או למחוק.
6. מפתחות רק ב-.env בשרת / Supabase secrets. לא ב-git. לבדוק `git diff` לפני commit.
7. מניעת שליחה כפולה: מפתח ייחודי לכל הודעה/משימה.

## בדיקות
כל שינוי הרשאה: בדיקות SQL על Postgres מקומי עם admin/secretary/agent + משתמש לא רשום. `security-review` לפני מיזוג.
