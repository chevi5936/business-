import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmLeave } from './unsaved';

/** הכתובת קובעת מה מוצג: ‎#customers‎ הוא מסך, ‎#customers/<id>‎ הוא כרטיס לקוח מעל אותו מסך */
export interface Route { tab: string; id: string | null }

export function parseHash(hash: string): Route {
  const [tab, id] = hash.replace(/^#/, '').split('/');
  return /^[a-z]+$/.test(tab) ? { tab, id: id || null } : { tab: 'agent', id: null };
}
export const toHash = (r: Route) => `#${r.tab}${r.id ? `/${r.id}` : ''}`;

/** ready=false: לא נוגעים בכתובת (בזמן כניסה היא מכילה את פרטי הקישור מהמייל) */
export function useRoute(ready: boolean) {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  const now = useRef(route);
  const pushed = useRef(false); // הכרטיס נפתח מתוך האתר, ולכן סגירה = חזרה אחורה

  const show = useCallback((r: Route, mode: 'push' | 'replace') => {
    now.current = r; setRoute(r);
    try { history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', toHash(r)); return true; } catch { return false; }
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (location.hash !== toHash(now.current)) show(now.current, 'replace');
    const h = () => {
      const to = parseHash(location.hash);
      if (to.tab === now.current.tab && to.id === now.current.id) return;
      if (!confirmLeave()) { history.pushState(null, '', toHash(now.current)); return; }
      pushed.current = false; now.current = to; setRoute(to);
    };
    window.addEventListener('popstate', h);
    return () => window.removeEventListener('popstate', h);
  }, [ready, show]);

  const go = useCallback((tab: string) => {
    if (tab === now.current.tab && !now.current.id) return true;
    if (!confirmLeave()) return false;
    pushed.current = false; show({ tab, id: null }, 'push');
    return true;
  }, [show]);
  const open = useCallback((id: string) => {
    const { tab, id: cur } = now.current;
    if (cur === id || (cur && !confirmLeave())) return;
    if (cur) show({ tab, id }, 'replace'); else pushed.current = show({ tab, id }, 'push');
  }, [show]);
  const close = useCallback(() => {
    const { tab, id } = now.current;
    if (!id || !confirmLeave()) return;
    if (pushed.current) { pushed.current = false; now.current = { tab, id: null }; setRoute(now.current); history.back(); }
    else show({ tab, id: null }, 'replace');
  }, [show]);
  return { route, go, open, close };
}
