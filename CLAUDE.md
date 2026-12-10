# CLAUDE.md – Business AI

לפני כל משימה: לקרוא `docs/PROJECT_CONTEXT.md` ו-`docs/TODO.md`. התוכנית: `docs/CONSOLIDATION_PLAN.md`.

## מבנה
- `web/` – מערכת הגבייה (gvia): React + TS + Vite, Netlify. יש לה CLAUDE.md ו-PROJECT_STATUS.md משלה.
- `supabase/migrations/` – schema.sql, migration_002 וכל migration חדש (ממוספר, עם קובץ rollback).
- `connector/` – רכיב מקומי בפייתון למחשב חשבשבת (מבוסס OrderBot): מסופון 2, ERR, AAA, כפילויות.
- `shared/` – הנחיית קריאת טופס ההזמנה וסכמות משותפות.
- `legacy/order-reader/` – עותק לעיון בלבד. המקור רץ ב-`Documents\Projects\order-reader`.
- המקורות (`Downloads\gvia-system`, `Documents\OrderBot`, `Documents\Projects\order-reader`) לא נוגעים בהם.

## כללים קבועים (גוברים על כל Skill חיצוני)
- חיסכון בטוקנים: לא לסרוק שוב קבצים שלא השתנו; לקרוא רק את הקטע הרלוונטי; לא להציג קוד ארוך.
- "לא ידוע" / "לא אומת" במקום ניחוש. לא להמציא API או חיבור לחשבשבת.
- לא לשנות את המסד החי בלי גיבוי + סקריפט חזרה + אישור kika. לא service_role בדפדפן ולא בצ'אט.
- חשבשבת: בדיקות רק בחברת התרגול (ORGANZA_DEMO). אסור לגעת ב-ORGANZA_PLUS בלי אישור מפורש.
- אין הפקת מסמך סופי ואין שליחה ללקוח בלי אישור אנושי. אין הודעות אמיתיות בבדיקות.
- לא להעלות .env, מפתחות או נתוני לקוחות ל-GitHub.
- בסוף כל שלב: מה בוצע, קבצים שהשתנו, בדיקות שעברו, בעיות שנותרו, עדכון docs/TODO.md.

## Skills בפרויקט (`.claude/skills/`)
hashavshevet-integration, order-processing, collection-management, security-and-permissions, whatsapp-agent,
integration-testing, supabase, supabase-postgres-best-practices (רשמיים של Supabase, MIT).
