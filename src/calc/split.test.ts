import { describe, expect, it } from 'vitest';
import { fnv1a32, split, splitToRecord } from './split';
import { CalcError } from './types';

const total = (r: { amountCents: number }[]) => r.reduce((a, x) => a + x.amountCents, 0);
const amounts = (r: { amountCents: number }[]) => r.map((x) => x.amountCents);

describe('fnv1a32', () => {
  it('vecteurs de référence', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });
  it('UTF-8 et résultat non signé', () => {
    const h = fnv1a32('Chloé');
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 32);
    expect(h).not.toBe(fnv1a32('Chloe'));
  });
});

describe('split (plus grand reste)', () => {
  const abc = [
    { id: 'alice', w: 100 },
    { id: 'bruno', w: 100 },
    { id: 'chloe', w: 100 },
  ];

  it('R1 : 100,00 € à trois → 3333 ×3 + 1 centime au plus petit hash', () => {
    const r = split(10000, abc, 'op-1');
    expect(total(r)).toBe(10000);
    const winner = [...abc].sort((a, b) => fnv1a32(`op-1|${a.id}`) - fnv1a32(`op-1|${b.id}`))[0]!.id;
    for (const x of r) expect(x.amountCents).toBe(x.id === winner ? 3334 : 3333);
    expect(split(10000, abc, 'op-1')).toEqual(r);
    // l'ordre d'entrée ne change rien
    expect(splitToRecord(10000, [...abc].reverse(), 'op-1')).toEqual(splitToRecord(10000, abc, 'op-1'));
  });

  it('R1 : le centime tourne selon le seed', () => {
    const winners = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const r = split(10000, abc, `op-${i}`);
      winners.add(r.find((x) => x.amountCents === 3334)!.id);
    }
    expect(winners.size).toBe(3);
  });

  it('R2 : 10,00 € ; A 100, B 100, Emma 50 → 400/400/200', () => {
    const r = split(1000, [{ id: 'alice', w: 100 }, { id: 'bruno', w: 100 }, { id: 'emma', w: 50 }], 's');
    expect(amounts(r)).toEqual([400, 400, 200]);
  });

  it('R3 : 10,01 € ; A 100, B 100, Emma 50 → 401/400/200 ou 400/401/200', () => {
    for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6']) {
      const r = split(1001, [{ id: 'alice', w: 100 }, { id: 'bruno', w: 100 }, { id: 'emma', w: 50 }], seed);
      expect([[401, 400, 200], [400, 401, 200]]).toContainEqual(amounts(r));
      const winner = fnv1a32(`${seed}|alice`) < fnv1a32(`${seed}|bruno`) ? 0 : 1;
      expect(r[winner]!.amountCents).toBe(401);
    }
  });

  it('R4 : 0,07 € ; A 100, Emma 50 → 5/2', () => {
    expect(amounts(split(7, [{ id: 'alice', w: 100 }, { id: 'emma', w: 50 }], 'x'))).toEqual([5, 2]);
  });

  it('R5 : 0,01 € à trois → 1/0/0', () => {
    const r = split(1, abc, 'x');
    expect(amounts(r).sort()).toEqual([0, 0, 1]);
  });

  it('R6 : 0 € → tous 0', () => {
    expect(amounts(split(0, abc, 'x'))).toEqual([0, 0, 0]);
  });

  it('R7 : un seul bénéficiaire reçoit tout', () => {
    expect(split(12345, [{ id: 'alice', w: 37 }], 'x')).toEqual([{ id: 'alice', amountCents: 12345 }]);
  });

  it('R8 : poids tous à 0 → erreur', () => {
    expect(() => split(100, [{ id: 'a', w: 0 }, { id: 'b', w: 0 }], 'x')).toThrow(CalcError);
    expect(() => split(100, [], 'x')).toThrow(/Aucune part/);
  });

  it('R9 : 300 dépenses de 0,01 € à trois → chacun entre 80 et 120, total 300', () => {
    const acc: Record<string, number> = { alice: 0, bruno: 0, chloe: 0 };
    for (let i = 0; i < 300; i++) {
      for (const x of split(1, abc, `depense-${i}`)) acc[x.id]! += x.amountCents;
    }
    expect(acc.alice! + acc.bruno! + acc.chloe!).toBe(300);
    for (const v of Object.values(acc)) {
      expect(v).toBeGreaterThanOrEqual(80);
      expect(v).toBeLessThanOrEqual(120);
    }
  });

  it('R10 : 250,00 € ; A, B, C 100, Emma 50 → 7143/7143/7143/3571', () => {
    const r = split(25000, [...abc, { id: 'emma', w: 50 }], 'quelconque');
    expect(amounts(r)).toEqual([7143, 7143, 7143, 3571]);
  });

  it('poids nul : écarté mais présent dans le résultat avec 0', () => {
    expect(splitToRecord(1000, [{ id: 'a', w: 100 }, { id: 'bebe', w: 0 }, { id: 'b', w: 100 }], 'x')).toEqual({
      a: 500,
      bebe: 0,
      b: 500,
    });
  });

  it('égalité de reste et de hash → départage par id', () => {
    // collision FNV-1a trouvée par recherche exhaustive
    expect(fnv1a32('s|m3949')).toBe(fnv1a32('s|m354632'));
    const r = split(1, [{ id: 'm354632', w: 1 }, { id: 'm3949', w: 1 }], 's');
    expect(r).toEqual([
      { id: 'm354632', amountCents: 1 },
      { id: 'm3949', amountCents: 0 },
    ]);
    const r2 = split(1, [{ id: 'm3949', w: 1 }, { id: 'm354632', w: 1 }], 's');
    expect(r2[1]!.amountCents).toBe(1);
  });

  it('entrées invalides', () => {
    expect(() => split(-1, abc, 'x')).toThrow(/Montant à répartir invalide/);
    expect(() => split(1.5, abc, 'x')).toThrow(CalcError);
    expect(() => split(100, [{ id: 'a', w: -1 }], 'x')).toThrow(/Part invalide/);
    expect(() => split(100, [{ id: 'a', w: 0.5 }], 'x')).toThrow(/Part invalide/);
    expect(() => split(100, [{ id: 'a', w: 1 }, { id: 'a', w: 2 }], 'x')).toThrow(/en double/);
    expect(() => split(2 ** 52, [{ id: 'a', w: 4 }], 'x')).toThrow(/trop grand/);
  });

  it('montant maximal × part maximale : exact', () => {
    const r = split(10_000_000, [{ id: 'a', w: 1000 }, { id: 'b', w: 999 }, { id: 'c', w: 1 }], 'x');
    expect(total(r)).toBe(10_000_000);
    expect(amounts(r)).toEqual([5_000_000, 4_995_000, 5_000]);
  });
});

describe('cmpStr', () => {
  it('ordre des chaînes', async () => {
    const { cmpStr } = await import('./types');
    expect(cmpStr('a', 'b')).toBe(-1);
    expect(cmpStr('b', 'a')).toBe(1);
    expect(cmpStr('a', 'a')).toBe(0);
  });
});
