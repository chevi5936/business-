# SKILLS_AUDIT – Business AI

10/12/2026. עודכן אחרי אישור kika (12:08): הותקנו 2 Skills של Supabase ונוצרו 6 Skills מותאמים ב-`Documents\Projects\business-ai\.claude\skills\`.

## 1. מה כבר קיים
### בסביבת Claude Code של הפרויקט (זמין לי עכשיו)
| Skill | שימוש בפרויקט |
|---|---|
| `anthropic-skills:xlsx` | בדיקה ובנייה של קובצי האקסל לחשבשבת |
| `anthropic-skills:pdf` | קריאת חשבוניות PDF (כמו `build-defaults.js`) |
| `anthropic-skills:skill-creator` | יצירת ה-Skills המותאמים |
| `anthropic-skills:webapp-testing` | בדיקות דפדפן של gvia |
| `anthropic-skills:community-mcp-builder` | אם נבנה MCP לרכיב המקומי |
| `anthropic-skills:invoice-organizer` | כללי, פחות רלוונטי |
| `security-review`, `code-review`, `simplify` | בדיקת אבטחה וקוד לפני כל מיזוג |
| `claude-api` | בחירת מודל, מחירים, קריאת תמונות/PDF |
| `frontend-design`, `design:accessibility-review`, `design:ux-copy` | ממשק עברי RTL, כחול-לבן, נגישות |
| `desktop-commander:terminal` | עבודה במחשב Windows |
| `init` | יצירת CLAUDE.md |
| Vercel (כל ה-`vercel:*`) | **לא רלוונטי** – האתר על Netlify |

### במחשב nechami
- אין תיקיית Skills אישית (`~/.claude/skills`). תוספים: desktop-commander (פעיל), vercel, browser-use (**נכשל**: חסר `uvx`).
- אין MCP מוגדר ב-Claude Desktop.

### בפרויקטים
| פרויקט | `.claude/skills` | הוראות |
|---|---|---|
| gvia | אין | `CLAUDE.md` טוב (חיסכון, "לא ידוע" במקום ניחוש, בלי מפתחות service_role, בלי שליחה אמיתית) + `PROJECT_STATUS.md` |
| order-reader | אין (רק `.claude/launch.json`) | `README.md` |
| OrderBot | אין | `PROJECT_CONTEXT.md`, `TODO.md` |

## 2. מה נמצא ברשת ונבדק
| מקור | מפתח | רישיון | אמינות | החלטה |
|---|---|---|---|---|
| [supabase/agent-skills](https://github.com/supabase/agent-skills) – `supabase`, `supabase-postgres-best-practices` | Supabase (רשמי) | MIT | ~2.9k כוכבים, שחרורים אוטומטיים, ללא hooks לפי העמוד | **מומלץ להתקין** (רמת פרויקט). לא מבקש מפתחות. ❓ קובץ `.mcp.json` במאגר לא נבדק לפרטים – לבדוק לפני התקנה |
| [n8n-io/skills](https://github.com/n8n-io/skills) | n8n (רשמי) | Apache-2.0 | 556 כוכבים, כולל hooks ו-MCP, דורש שרת n8n ‏2.2+ | **לא עכשיו**: אין n8n ואין צורך בו בשלב זה |
| [anthropics/skills](https://github.com/anthropics/skills) – document-skills | Anthropic | Apache-2.0 (מסמכים) | רשמי | **לא להתקין**: כבר זמין כאן (`anthropic-skills:xlsx/pdf/docx`) – כפילות |
| רשימות "awesome-claude-skills" (ComposioHQ, BehiSecc ועוד) | קהילה | שונים | אוספים, לא נבדקים פריט-פריט | **לא להתקין**. רק מקור רעיונות |
| Skills לוואטסאפ / ERP ישראלי / חשבשבת | – | – | **לא נמצא שום דבר רשמי או אמין** | ליצור בעצמנו |

הערה: גישת ה-API ל-GitHub חסומה בסשן הזה, ולכן לא קראתי את קובצי ההתקנה עצמם. הנתונים מעמודי המאגרים והתיעוד. לפני התקנה אקרא את כל קובצי ה-Skill.

## 3. Skills מותאמים שאציע ליצור (אחרי אישור, ב-`business-ai/.claude/skills/`)
| Skill | צורך | בסיס |
|---|---|---|
| `hashavshevet-integration` | כן – הכי חשוב | יומני WizImport/ERR, מסופון 2, WPR, "קוד עובד לא קיים", טיוטה מול הפקה, איסור על חברה אמיתית בבדיקות |
| `order-processing` | כן | ההנחיה של order-reader + כללי OrderBot (בלי להמציא מק"ט/מחיר, NEEDS_REVIEW, אישור אנושי) |
| `collection-management` | כן | כללי הסוכן החכם של gvia, סטטוסים, מדיניות תזכורות |
| `security-and-permissions` | כן | RLS, תפקידים, "profiles ריק = מנהל", בלי service_role בדפדפן, בדיקות הרשאה (27 בדיקות של gvia) |
| `whatsapp-agent` | כן | Cloud API, חתימה, 24 שעות, תבניות Utility, מספר בדיקה בלבד |
| `integration-testing` | כן | חברת תרגול, מספר WhatsApp לבדיקה, נתוני הדגמה, אין שליחה אמיתית |
| `invoice-retrieval` | אחרי שנגלה איפה ה-PDF | |
| `supabase-development` | **לא** – יכוסה ע"י supabase/agent-skills + הערות ב-security | |
| `document-ocr` | **לא** בנפרד – חלק מ-order-processing | |
| `n8n-automation` | **לא** – אין n8n | |

כל Skill יכלול: תפקיד, הוראות, דוגמאות, כללי בטיחות, בדיקות והוראות ספציפיות ל-Business AI.

## 3א. מה הותקן בפועל (10/12)
- `supabase`, `supabase-postgres-best-practices` מ-supabase/agent-skills (MIT). **נבדק לפני התקנה:** הורד ZIP מ-GitHub, כל הקבצים Markdown בלבד, אין סקריפטים, אין hooks, אין בקשת מפתחות. קובץ `.mcp.json` של המאגר (שרת MCP לתיעוד בלבד) **לא הועתק**. הותקן בהעתקה ידנית לתיקיית הפרויקט, לא דרך `npx skills` (לא הורץ קוד חיצוני).
- הערה: ה-Skill של Supabase ממליץ להריץ SQL ישירות במסד; `CLAUDE.md` של הפרויקט גובר: אין שינוי במסד החי בלי גיבוי, תוכנית חזרה ואישור.
- נוצרו: `hashavshevet-integration`, `order-processing`, `collection-management`, `security-and-permissions`, `whatsapp-agent`, `integration-testing`. כל אחד עם תפקיד, הוראות, דוגמה, כללי בטיחות ובדיקות.
- איך משתמשים: פותחים Claude Code בתיקייה `business-ai`; ה-Skills נטענים לבד לפי התיאור שלהם, או בבקשה מפורשת ("השתמש ב-hashavshevet-integration").

## 4. כלים חיצוניים לעתיד
- Supabase CLI (בדיקת migrations מקומית) – MIT.
- `uv` (כדי ש-browser-use יעבוד, ולסביבת פייתון של הרכיב המקומי) – לבדוק לפני התקנה.
- git ל-Windows – חסר במחשב.
