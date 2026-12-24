/**
 * מריץ משימת טעינה אחת בכל רגע. בקשה שמגיעה באמצע טעינה מחכה לטעינה נוספת אחריה,
 * כך שמי ששמר נתון ואז ביקש רענון תמיד יקבל תשובה שכוללת אותו, ותשובה ישנה לא תדרוס חדשה.
 * המשימה עצמה אחראית לטפל בשגיאות שלה.
 */
export function coalesce(job: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const start = () => (running = job().finally(() => { running = null; }));
  return () => {
    if (!running) return start();
    next ??= running.then(() => { next = null; return running ?? start(); });
    return next;
  };
}
