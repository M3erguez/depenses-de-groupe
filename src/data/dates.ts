/**
 * Dates de séjour (`'AAAA-MM-JJ'`) : date du jour et affichage à la française.
 * TypeScript pur, sans Firebase.
 */
import type { DateStr, Period } from '../calc/types';

/** Date du jour (fuseau du téléphone) au format `AAAA-MM-JJ`. */
export function aujourdhui(d: Date = new Date()): DateStr {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const j = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${j}`;
}

/** « 12/07 » ; avec l'année (« 12/07/2025 ») si elle diffère de celle de `aujourdhuiStr`. */
export function formaterDate(d: DateStr, aujourdhuiStr: DateStr = aujourdhui()): string {
  const [a, m, j] = d.split('-');
  return a === aujourdhuiStr.slice(0, 4) ? `${j}/${m}` : `${j}/${m}/${a}`;
}

/**
 * Libellé de présence d'un membre :
 * - aucune période : « présence non renseignée » ;
 * - une période ouverte : « présent depuis le 12/07 » ;
 * - une seule période fermée dont le départ est passé ou du jour : « parti le 15/07 » ;
 * - une seule période fermée à venir : « du 12/07 au 18/07 » ;
 * - plusieurs périodes : « du 01/07 au 05/07 ; présent depuis le 08/07 ».
 */
export function libellePresence(periods: readonly Period[], aujourdhuiStr: DateStr = aujourdhui()): string {
  if (periods.length === 0) return 'présence non renseignée';
  const f = (d: DateStr) => formaterDate(d, aujourdhuiStr);
  if (periods.length === 1) {
    const p = periods[0]!;
    if (p.to === null) return `présent depuis le ${f(p.from)}`;
    if (p.to <= aujourdhuiStr) return `parti le ${f(p.to)}`;
    return `du ${f(p.from)} au ${f(p.to)}`;
  }
  return periods.map((p) => (p.to === null ? `présent depuis le ${f(p.from)}` : `du ${f(p.from)} au ${f(p.to)}`)).join(' ; ');
}
