/** הופך שגיאה טכנית למשפט שאפשר להבין ולפעול לפיו */
export function explain(e: unknown): string {
  const x = (e ?? {}) as { code?: string; message?: string };
  const m = String(x.message ?? e ?? '');
  if (/failed to fetch|networkerror|load failed|fetch failed|network request/i.test(m)) return 'אין כרגע חיבור לשרת. כדאי לבדוק את האינטרנט ולנסות שוב.';
  if (/jwt|refresh token/i.test(m) || x.code === 'PGRST301') return 'תוקף הכניסה פג. צריך לצאת ולהיכנס מחדש.';
  if (x.code === '42501') return 'אין לך הרשאה לבצע את הפעולה הזו.';
  if (x.code === '23505') return 'הערך הזה כבר קיים במערכת.';
  if (x.code === '23514') return 'אחד הערכים אינו תקין, או שחסר פרט שחובה למלא.';
  if (x.code === '42P01' || x.code === 'PGRST205' || x.code === 'PGRST204') return 'החלק הזה במערכת עדיין לא הופעל. הוא ייפתח אחרי עדכון מסד הנתונים.';
  if (x.code === '23503') return 'הרשומה מקושרת לנתון שלא קיים או שנמחק.';
  if (x.code === '23502') return 'חסר ערך בשדה חובה.';
  if (x.code === '22P02' || x.code === '22007' || x.code === '22008') return 'אחד הערכים אינו תקין.';
  // הודעות בעברית נכתבו אצלנו (גם במסד). הודעה טכנית באנגלית לא עוזרת למי שעובד במערכת
  if (/[א-ת]/.test(m)) return m;
  if (m) console.error(e);
  return 'לא הצלחנו לעדכן את הנתונים. אפשר לנסות שוב.';
}
