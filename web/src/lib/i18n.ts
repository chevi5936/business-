// כל טקסט חדש שמוצג במערכת נמצא ב-src/locales/he.json. כאן רק השליפה והצבת הערכים.
import he from '../locales/he.json';

type Dict = typeof he;
export type Key = { [S in keyof Dict]: `${S & string}.${keyof Dict[S] & string}` }[keyof Dict];
type Vars = Record<string, string | number>;

export function t(key: Key, vars: Vars = {}): string {
  const [s, k] = key.split('.');
  const text = (he as Record<string, Record<string, string>>)[s]?.[k] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, v: string) => (v in vars ? String(vars[v]) : all));
}
/** יחיד ורבים: ‎`key_one`‎ ו-‎`key_many`‎ בקובץ, עם {n} */
export function tn(key: string, n: number, vars: Vars = {}): string {
  return t(`${key}_${n === 1 ? 'one' : 'many'}` as Key, { n: n.toLocaleString('he-IL'), ...vars });
}
