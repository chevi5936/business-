import { useCallback, useRef, useState } from 'react';
import { explain } from './errors';

/** פעולת שמירה בטוחה: לחיצה כפולה לא נרשמת פעמיים, וכישלון תמיד מוצג. מחזיר האם הצליח. */
export function useAction(toast: (m: string, bad?: boolean) => void, failed = '') {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (job: () => Promise<unknown>, done?: string): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true; setBusy(true);
    try {
      await job();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(failed ? `${failed}: ${explain(e)}` : explain(e), true);
      return false;
    } finally { lock.current = false; setBusy(false); }
  }, [toast, failed]);
  return { busy, run };
}
