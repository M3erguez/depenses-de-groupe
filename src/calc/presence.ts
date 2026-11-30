import {
  CalcError,
  cmpStr,
  type Beneficiary,
  type DateStr,
  type MemberInput,
  type Period,
} from './types';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Vrai si `d` est une date `AAAA-MM-JJ` existante. */
export function isValidDate(d: string): boolean {
  const m = DATE.exec(d);
  if (!m) return false;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, da));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === da;
}

function assertDate(d: string): void {
  if (!isValidDate(d)) {
    throw new CalcError('periode/date', `Date invalide : « ${d} » (format AAAA-MM-JJ attendu)`);
  }
}

/** Lendemain d'une date `AAAA-MM-JJ` (calcul en UTC, sans fuseau). */
export function nextDay(d: DateStr): DateStr {
  assertDate(d);
  const [y, m, j] = d.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, j + 1)).toISOString().slice(0, 10);
}

/** Présent à `d` : une période avec `from ≤ d` et (`to` nul ou `d ≤ to`), bornes incluses. */
export function isPresent(member: Pick<MemberInput, 'periods'>, d: DateStr): boolean {
  return member.periods.some((p) => p.from <= d && (p.to === null || d <= p.to));
}

export interface DefaultBeneficiaries {
  beneficiaries: Beneficiary[];
  /** Avertissement à afficher, ou `null`. */
  warning: string | null;
}

/**
 * Bénéficiaires cochés par défaut pour une opération datée `d` : membres non
 * retirés (ni supprimés), présents à `d`, avec leurs parts ; ordre `order` puis id.
 */
export function defaultBeneficiaries(members: readonly MemberInput[], d: DateStr): DefaultBeneficiaries {
  const beneficiaries = members
    .filter((m) => !m.removed && !m.deleted && isPresent(m, d))
    .sort((a, b) => a.order - b.order || cmpStr(a.id, b.id))
    .map((m) => ({ memberId: m.id, weightCenti: m.weightCenti }));
  let warning: string | null = null;
  if (beneficiaries.length === 0) {
    warning = 'Personne n’est présent à cette date : cochez les bénéficiaires.';
  } else if (beneficiaries.every((b) => b.weightCenti === 0)) {
    warning = 'Les personnes présentes à cette date ont toutes 0 part : cochez les bénéficiaires.';
  }
  return { beneficiaries, warning };
}

/**
 * Normalise une liste de périodes : vérification des dates, tri, fusion des
 * périodes qui se chevauchent ou se touchent (jours consécutifs).
 * Lève une {@link CalcError} si `to < from` ou s'il y a plus d'une période ouverte.
 */
export function normalizePeriods(periods: readonly Period[]): Period[] {
  let open = 0;
  for (const p of periods) {
    assertDate(p.from);
    if (p.to !== null) {
      assertDate(p.to);
      if (p.to < p.from) {
        throw new CalcError(
          'periode/inversee',
          `Période invalide : le départ (${p.to}) précède l’arrivée (${p.from})`,
        );
      }
    } else if (++open > 1) {
      throw new CalcError('periode/ouvertes', 'Une seule période sans date de départ est permise');
    }
  }
  const sorted = [...periods].sort((a, b) => cmpStr(a.from, b.from));
  const out: Period[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && (last.to === null || p.from <= nextDay(last.to))) {
      if (last.to !== null && (p.to === null || p.to > last.to)) last.to = p.to;
    } else {
      out.push({ from: p.from, to: p.to });
    }
  }
  return out;
}

/** Réactivation (arrivée) à `d` : ajoute `{from: d, to: null}` puis normalise. */
export function startPeriod(periods: readonly Period[], d: DateStr): Period[] {
  return normalizePeriods([...periods, { from: d, to: null }]);
}

/** Départ le `d` (inclus) : ferme la période ouverte. */
export function endPeriod(periods: readonly Period[], d: DateStr): Period[] {
  const norm = normalizePeriods(periods);
  const open = norm.find((p) => p.to === null);
  if (!open) {
    throw new CalcError('periode/aucune-ouverte', 'Aucune période en cours à terminer');
  }
  assertDate(d);
  if (d < open.from) {
    throw new CalcError(
      'periode/inversee',
      `Période invalide : le départ (${d}) précède l’arrivée (${open.from})`,
    );
  }
  return norm.map((p) => (p === open ? { from: p.from, to: d } : p));
}
