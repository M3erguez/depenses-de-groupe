import { CalcError, cmpStr, type Cents, type Id } from './types';

const encoder = new TextEncoder();

/** Hachage FNV-1a 32 bits (octets UTF-8), résultat non signé. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (const byte of encoder.encode(s)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface SplitShare {
  id: Id;
  /** Poids entier ≥ 0 (centièmes de part). */
  w: number;
}

export interface SplitResult {
  id: Id;
  amountCents: Cents;
}

/**
 * Répartit `total` centimes selon les poids, par la méthode du plus grand reste
 * (architecture §4.2). Déterministe : à reste égal, le centime va à l'id dont
 * `fnv1a32(seed + '|' + id)` est le plus petit (puis l'id lui-même).
 * Le résultat suit l'ordre d'entrée ; les poids nuls reçoivent 0.
 * Invariant : la somme vaut exactement `total`.
 */
export function split(total: Cents, shares: readonly SplitShare[], seed: string): SplitResult[] {
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new CalcError('split/total', `Montant à répartir invalide : ${total}`);
  }
  const seen = new Set<Id>();
  for (const s of shares) {
    if (!Number.isSafeInteger(s.w) || s.w < 0) {
      throw new CalcError('split/poids', `Part invalide pour ${s.id} : ${s.w}`);
    }
    if (seen.has(s.id)) {
      throw new CalcError('split/doublon', `Bénéficiaire en double : ${s.id}`);
    }
    seen.add(s.id);
  }
  const active = shares.filter((s) => s.w > 0);
  const W = active.reduce((acc, s) => acc + s.w, 0);
  if (W === 0) {
    throw new CalcError('split/poids-nuls', 'Aucune part : impossible de répartir le montant');
  }

  const rows = active.map((s) => {
    const p = total * s.w;
    if (!Number.isSafeInteger(p)) {
      throw new CalcError('split/depassement', 'Montant ou part trop grand pour un calcul exact');
    }
    const r = p % W;
    // (p − r) est un multiple exact de W : la division est exacte, sans arrondi.
    return { id: s.id, q: (p - r) / W, r, h: fnv1a32(`${seed}|${s.id}`) };
  });
  const R = total - rows.reduce((acc, x) => acc + x.q, 0);

  const order = [...rows].sort(
    (a, b) => b.r - a.r || a.h - b.h || cmpStr(a.id, b.id),
  );
  const amounts = new Map<Id, Cents>();
  order.forEach((x, i) => amounts.set(x.id, x.q + (i < R ? 1 : 0)));

  return shares.map((s) => ({ id: s.id, amountCents: amounts.get(s.id) ?? 0 }));
}

/** Variante pratique : résultat sous forme d'objet `{ id: centimes }`. */
export function splitToRecord(
  total: Cents,
  shares: readonly SplitShare[],
  seed: string,
): Record<Id, Cents> {
  const out: Record<Id, Cents> = {};
  for (const { id, amountCents } of split(total, shares, seed)) out[id] = amountCents;
  return out;
}
