import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { B1, B4 } from '../demo/scenarios';
import { computeBalances, settlementEntities } from './balances';
import { EXACT_LIMIT, planSettlements, settle, settleGreedy, type SettleBalance, type Transfer } from './settle';
import { CalcError } from './types';

const bal = (o: Record<string, number>): SettleBalance[] =>
  Object.entries(o).map(([id, b]) => ({ id, balanceCents: b * 100 }));

/** Applique les virements : chaque débiteur paie (b += x), chaque créancier reçoit (b −= x). */
function apply(entities: readonly SettleBalance[], ts: readonly Transfer[]): Map<string, number> {
  const m = new Map(entities.map((e) => [e.id, e.balanceCents]));
  for (const t of ts) {
    m.set(t.from, m.get(t.from)! + t.amountCents);
    m.set(t.to, m.get(t.to)! - t.amountCents);
  }
  return m;
}
const allZero = (m: Map<string, number>) => [...m.values()].every((v) => v === 0);

describe('S1', () => {
  it('B1 → 2 virements ; B4 → 1 ; tous à 0 → 0', () => {
    const r1 = computeBalances(B1.input);
    expect(planSettlements(settlementEntities(B1.input, r1))).toHaveLength(2);
    const r4 = computeBalances(B4.input);
    expect(planSettlements(settlementEntities(B4.input, r4))).toHaveLength(1);
    expect(settle(bal({ a: 0, b: 0, c: 0 }))).toEqual([]);
    expect(settle([])).toEqual([]);
  });
});

describe('S2 : A +5, B +5, C −3, D −7 (×100) → 3 virements', () => {
  it('aucun sous-ensemble strict de somme nulle', () => {
    const e = bal({ a: 5, b: 5, c: -3, d: -7 });
    const ts = settle(e);
    expect(ts).toHaveLength(3);
    expect(allZero(apply(e, ts))).toBe(true);
  });
});

describe('S3 : A +30, B −30, C +10, D −10 → 2', () => {
  it('deux paires', () => {
    expect(settle(bal({ a: 30, b: -30, c: 10, d: -10 }))).toEqual([
      { from: 'b', to: 'a', amountCents: 3000 },
      { from: 'd', to: 'c', amountCents: 1000 },
    ]);
  });
});

describe('S4 : le DP bat le glouton', () => {
  const e = bal({ a: 60, b: 50, c: -40, d: -30, f: -30, e: -10 });
  it('glouton seul : 5 virements', () => {
    const g = settleGreedy(e);
    expect(g).toHaveLength(5);
    expect(allZero(apply(e, g))).toBe(true);
  });
  it('DP : 4 virements (D→A 30, F→A 30, C→B 40, E→B 10)', () => {
    expect(settle(e)).toEqual([
      { from: 'c', to: 'b', amountCents: 4000 },
      { from: 'd', to: 'a', amountCents: 3000 },
      { from: 'e', to: 'b', amountCents: 1000 },
      { from: 'f', to: 'a', amountCents: 3000 },
    ]);
  });
  it('exactLimit 0 : chemin paires + glouton', () => {
    expect(settle(e, { exactLimit: 0 })).toHaveLength(5);
  });
});

/** Générateur : n soldes entiers (centimes) de somme nulle, ids uniques. */
const balancesArb = (maxN: number) =>
  fc
    .array(fc.integer({ min: -50_000, max: 50_000 }), { minLength: 1, maxLength: maxN - 1 })
    .chain((xs) => {
      const last = -xs.reduce((a, b) => a + b, 0);
      const values = [...xs, last];
      return fc.shuffledSubarray(values, { minLength: values.length, maxLength: values.length });
    })
    .map((values) => values.map((b, i) => ({ id: `e${String(i).padStart(2, '0')}`, balanceCents: b })));

/** Générateur à petites valeurs : nombreux sous-ensembles de somme nulle. */
const smallBalancesArb = (maxN: number) =>
  fc
    .array(fc.integer({ min: -5, max: 5 }), { minLength: 1, maxLength: maxN - 1 })
    .map((xs) => [...xs, -xs.reduce((a, b) => a + b, 0)].map((b, i) => ({ id: `m${i}`, balanceCents: b * 100 })));

/** Référence indépendante : nombre maximal de groupes disjoints de somme nulle (récursion naïve). */
function maxZeroGroups(vals: number[]): number {
  if (vals.length === 0) return 0;
  const [first, ...rest] = vals as [number, ...number[]];
  let best = 0;
  const n = rest.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    let s = first;
    for (let i = 0; i < n; i++) if ((mask >> i) & 1) s += rest[i]!;
    if (s !== 0) continue;
    const left = rest.filter((_, i) => !((mask >> i) & 1));
    best = Math.max(best, 1 + maxZeroGroups(left));
  }
  return best;
}

function checkProperties(e: SettleBalance[]): void {
  const ts = settle(e);
  const n = e.filter((x) => x.balanceCents !== 0).length;
  // conservation par entité
  expect(allZero(apply(e, ts))).toBe(true);
  // montants entiers > 0
  for (const t of ts) {
    expect(Number.isSafeInteger(t.amountCents)).toBe(true);
    expect(t.amountCents).toBeGreaterThan(0);
    expect(t.from).not.toBe(t.to);
  }
  // ≤ n − 1
  expect(ts.length).toBeLessThanOrEqual(Math.max(0, n - 1));
  // optimum exact : n − k (référence naïve pour n ≤ 9)
  if (n <= 9) {
    const vals = e.map((x) => x.balanceCents).filter((v) => v !== 0);
    expect(ts.length).toBe(n - maxZeroGroups(vals));
  }
  // DP ≤ glouton
  expect(ts.length).toBeLessThanOrEqual(settleGreedy(e).length);
  // déterminisme (et indépendance vis-à-vis de l'ordre d'entrée)
  expect(settle(e)).toEqual(ts);
  expect(settle([...e].reverse())).toEqual(ts);
  // sortie triée
  const keys = ts.map((t) => `${t.from}\u0000${t.to}`);
  expect([...keys].sort()).toEqual(keys);
}

describe('S5 : propriétés aléatoires', () => {
  it('soldes quelconques (1000 tirages, n ≤ 12)', () => {
    fc.assert(fc.property(balancesArb(12), checkProperties), { numRuns: 1000, seed: 20261128 });
  });
  it('petites valeurs, beaucoup de groupes nuls (300 tirages, n ≤ 14)', () => {
    fc.assert(fc.property(smallBalancesArb(14), checkProperties), { numRuns: 300, seed: 7 });
  });
});

describe('S6 : plus de 20 entités', () => {
  it('21 entités non nulles → paires + glouton, ≤ 20 virements, exact', () => {
    const values = [
      3000, -3000, 1234, -1234, 777, 501, -1278, 2500, -1000, -1500, 999, -333, -333, -333, 4200, -4199, -1, 700,
      -325, -325, 0,
    ];
    // 21e entité non nulle pour équilibrer
    const sum = values.reduce((a, b) => a + b, 0);
    const e = values.map((b, i) => ({ id: `x${String(i).padStart(2, '0')}`, balanceCents: b }));
    e[20] = { id: 'x20', balanceCents: -sum };
    expect(sum).not.toBe(0);
    expect(e.filter((x) => x.balanceCents !== 0)).toHaveLength(21);
    expect(EXACT_LIMIT).toBe(20);
    const ts = settle(e);
    expect(ts.length).toBeLessThanOrEqual(20);
    expect(allZero(apply(e, ts))).toBe(true);
    // les paires exactes sont réglées directement
    expect(ts).toContainEqual({ from: 'x01', to: 'x00', amountCents: 3000 });
    expect(ts).toContainEqual({ from: 'x03', to: 'x02', amountCents: 1234 });
    expect(settle([...e].reverse())).toEqual(ts);
  });

  it('propriétés sur 21 à 40 entités (100 tirages)', () => {
    const arb = fc
      .array(fc.integer({ min: 1, max: 10_000 }), { minLength: 20, maxLength: 39 })
      .map((xs) => {
        const signed = xs.map((x, i) => (i % 2 ? -x : x));
        const vals = [...signed, -signed.reduce((a, b) => a + b, 0)];
        return vals.map((b, i) => ({ id: `y${i}`, balanceCents: b }));
      })
      .filter((e) => e.filter((x) => x.balanceCents !== 0).length > EXACT_LIMIT);
    fc.assert(
      fc.property(arb, (e) => {
        const ts = settle(e);
        const n = e.filter((x) => x.balanceCents !== 0).length;
        expect(allZero(apply(e, ts))).toBe(true);
        expect(ts.length).toBeLessThanOrEqual(n - 1);
        for (const t of ts) expect(t.amountCents).toBeGreaterThan(0);
      }),
      { numRuns: 100, seed: 3 },
    );
  });
});

describe('performance', () => {
  it('DP exact pour n = 20 en moins de 3 s', () => {
    // 20 valeurs distinctes sans sous-ensemble strict de somme nulle évident (pire cas : tout le DP)
    const xs = Array.from({ length: 19 }, (_, i) => (i % 2 ? -1 : 1) * (1000 + i * 37 + i * i));
    const e = [...xs, -xs.reduce((a, b) => a + b, 0)].map((b, i) => ({ id: `p${i}`, balanceCents: b }));
    expect(e.filter((x) => x.balanceCents !== 0)).toHaveLength(20);
    const t0 = performance.now();
    const ts = settle(e);
    const ms = performance.now() - t0;
    console.log(`DP n = 20 : ${ms.toFixed(0)} ms, ${ts.length} virements`);
    expect(allZero(apply(e, ts))).toBe(true);
    expect(ms).toBeLessThan(3000);
  });
});

describe('entrées invalides', () => {
  it('somme non nulle, doublon, non-entier', () => {
    expect(() => settle(bal({ a: 1, b: -2 }))).toThrow(/somme/);
    expect(() => settle([{ id: 'a', balanceCents: 1 }, { id: 'a', balanceCents: -1 }])).toThrow(/double/);
    expect(() => settle([{ id: 'a', balanceCents: 0.5 }, { id: 'b', balanceCents: -0.5 }])).toThrow(CalcError);
  });
});
