import { useEffect } from 'react';

// מסכים שיש בהם עבודה שלא נשמרה. לפני מעבר מסך, סגירת כרטיס או סגירת הדפדפן שואלים.
const open = new Set<object>();

export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const me = {};
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    open.add(me);
    window.addEventListener('beforeunload', h);
    return () => { open.delete(me); window.removeEventListener('beforeunload', h); };
  }, [dirty]);
}

export const confirmLeave = () => !open.size || confirm('יש כאן דברים שלא נשמרו. לצאת בלי לשמור?');
