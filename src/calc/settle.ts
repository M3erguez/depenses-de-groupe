import type { SettlementEntity } from './balances';
import { CalcError, cmpStr, type Cents, type EntityRef, type Id, type SettlementData } from './types';

/** Au-delà de ce nombre d'entités non nulles, on renonce à l'optimum exact. */
export const EXACT_LIMIT = 20;

export interface SettleBalance {
  id: string;
  /** `b > 0` : on doit de l'argent à cette entité (créancier). */
  balanceCents: Cents;
}

export interface Transfer {
  /** Débiteur. */
  from: string;
  /** Créancier. */
  to: string;
  amountCents: Cents;
}

interface Row {
  id: string;
  b: number;
}

/** Valide les soldes et les met dans l'ordre canonique : |b| décroissant, puis id ; soldes nuls écartés. */
function canonical(entities: readonly SettleBalance[]): Row[] {
  const ids = new Set<string>();
  let total = 0;
  for (const e of entities) {
    if (!Number.isSafeInteger(e.balanceCents)) {
      throw new CalcError('virements/montant', `Solde invalide pour ${e.id} : ${e.balanceCents}`);
    }
    if (ids.has(e.id)) throw new CalcError('virements/doublon', `Entité en double : ${e.id}`);
    ids.add(e.id);
    total += e.balanceCents;
  }
  if (total !== 0) {
    throw new CalcError('virements/somme', `La somme des soldes n’est pas nulle (${total} centimes)`);
  }
  return entities
    .filter((e) => e.balanceCents !== 0)
    .map((e) => ({ id: e.id, b: e.balanceCents }))
    .sort((x, y) => Math.abs(y.b) - Math.abs(x.b) || cmpStr(x.id, y.id));
}

/** Plus gros débiteur ↔ plus gros créancier, `min(|d|, c)` ; à égalité, ordre des ids. */
function greedy(rows: readonly Row[]): Transfer[] {
  const pool = rows.map((r) => ({ ...r }));
  const out: Transfer[] = [];
  const pick = (sign: 1 | -1) => {
    let best: Row | undefined;
    for (const r of pool) {
      if (Math.sign(r.b) !== sign) continue;
      if (!best || Math.abs(r.b) > Math.abs(best.b) || (Math.abs(r.b) === Math.abs(best.b) && r.id < best.id)) {
        best = r;
      }
    }
    return best;
  };
  for (;;) {
    const d = pick(-1);
    const c = pick(1);
    if (!d || !c) break;
    const x = Math.min(-d.b, c.b);
    out.push({ from: d.id, to: c.id, amountCents: x });
    d.b += x;
    c.b -= x;
  }
  return out;
}

/**
 * Partition optimale en groupes de somme nulle (nombre maximal de groupes),
 * par programmation dynamique sur les sous-ensembles : O(n·2ⁿ).
 */
function exactGroups(rows: readonly Row[]): Row[][] {
  const n = rows.length;
  const N = 1 << n;
  const sum = new Float64Array(N);
  const dp = new Int8Array(N);
  for (let mask = 1; mask < N; mask++) {
    const low = mask & -mask;
    sum[mask] = sum[mask ^ low]! + rows[31 - Math.clz32(low)]!.b;
    let best = 0;
    for (let m = mask; m !== 0; m &= m - 1) {
      const v = dp[mask ^ (m & -m)]!;
      if (v > best) best = v;
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
  }

  const groups: Row[][] = [];
  let current: Row[] = [];
  let mask = N - 1;
  while (mask !== 0) {
    const z = sum[mask] === 0 ? 1 : 0;
    let i = 0;
    while (!((mask >> i) & 1) || dp[mask] !== dp[mask ^ (1 << i)]! + z) i++;
    current.push(rows[i]!);
    mask ^= 1 << i;
    if (mask === 0 || sum[mask] === 0) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

/** Tri (débiteur, créancier) : une paire n'apparaît jamais deux fois. */
function sortTransfers(ts: Transfer[]): Transfer[] {
  return ts.sort((a, b) => cmpStr(a.from, b.from) || cmpStr(a.to, b.to));
}

export interface SettleOptions {
  /** Nombre maximal d'entités pour l'optimum exact (défaut et plafond : {@link EXACT_LIMIT}). */
  exactLimit?: number;
}

/**
 * Virements minimisant leur nombre (architecture §4.4).
 * n ≤ 20 : optimum exact (n − k virements, k = nombre maximal de groupes de
 * somme nulle) puis glouton dans chaque groupe. n > 20 : paires exactes puis
 * glouton. Sortie triée (débiteur, créancier, montant), déterministe.
 */
export function settle(entities: readonly SettleBalance[], opts: SettleOptions = {}): Transfer[] {
  const rows = canonical(entities);
  const limit = Math.min(opts.exactLimit ?? EXACT_LIMIT, EXACT_LIMIT);
  if (rows.length <= limit) {
    return sortTransfers(exactGroups(rows).flatMap(greedy));
  }
  const out: Transfer[] = [];
  const used = new Set<Row>();
  for (const c of rows) {
    if (c.b <= 0 || used.has(c)) continue;
    const d = rows.find((r) => r.b === -c.b && !used.has(r));
    if (d) {
      used.add(c).add(d);
      out.push({ from: d.id, to: c.id, amountCents: c.b });
    }
  }
  out.push(...greedy(rows.filter((r) => !used.has(r))));
  return sortTransfers(out);
}

/** Glouton seul (référence de comparaison, pas toujours optimal). */
export function settleGreedy(entities: readonly SettleBalance[]): Transfer[] {
  return sortTransfers(greedy(canonical(entities)));
}

/** Virement proposé, prêt à devenir un document `settlements`. */
export type PlannedSettlement = Pick<
  SettlementData,
  'fromEntity' | 'toEntity' | 'fromMemberId' | 'toMemberId' | 'amountCents'
>;

/** Virements entre entités de règlement (familles via leur référent, membres sans famille). */
export function planSettlements(
  entities: readonly SettlementEntity[],
  opts: SettleOptions = {},
): PlannedSettlement[] {
  const memberOf = new Map<EntityRef, Id>(entities.map((e) => [e.id, e.memberId]));
  return settle(entities, opts).map((t) => ({
    fromEntity: t.from as EntityRef,
    toEntity: t.to as EntityRef,
    fromMemberId: memberOf.get(t.from as EntityRef)!,
    toMemberId: memberOf.get(t.to as EntityRef)!,
    amountCents: t.amountCents,
  }));
}
