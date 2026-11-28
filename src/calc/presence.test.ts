import { describe, expect, it } from 'vitest';
import { membre } from '../demo/scenarios';
import { computeBalances } from './balances';
import {
  defaultBeneficiaries,
  endPeriod,
  isPresent,
  isValidDate,
  nextDay,
  normalizePeriods,
  startPeriod,
} from './presence';
import { CalcError } from './types';

const ids = (d: string, ms: Parameters<typeof defaultBeneficiaries>[0]) =>
  defaultBeneficiaries(ms, d).beneficiaries.map((b) => b.memberId);

describe('P1 : présences', () => {
  const alice = membre('alice', 'Alice', 100, { order: 1, periods: [{ from: '2026-07-01', to: '2026-07-10' }] });
  const bruno = membre('bruno', 'Bruno', 100, {
    order: 2,
    periods: [
      { from: '2026-07-03', to: '2026-07-05' },
      { from: '2026-07-08', to: null },
    ],
  });
  const ms = [bruno, alice];

  it.each([
    ['2026-07-04', ['alice', 'bruno']],
    ['2026-07-05', ['alice', 'bruno']],
    ['2026-07-06', ['alice']],
    ['2026-07-12', ['bruno']],
  ])('%s → %j', (d, attendu) => {
    expect(ids(d, ms)).toEqual(attendu);
    expect(defaultBeneficiaries(ms, d).warning).toBeNull();
  });

  it('30/06 : personne, avertissement', () => {
    const r = defaultBeneficiaries(ms, '2026-06-30');
    expect(r.beneficiaries).toEqual([]);
    expect(r.warning).toMatch(/Personne/);
  });

  it('arrivée et départ inclus', () => {
    expect(isPresent(alice, '2026-07-01')).toBe(true);
    expect(isPresent(alice, '2026-07-10')).toBe(true);
    expect(isPresent(alice, '2026-07-11')).toBe(false);
    expect(isPresent(bruno, '2030-01-01')).toBe(true);
  });

  it('parts reprises ; tous à 0 part → avertissement', () => {
    const bebe = membre('bebe', 'Bébé', 0);
    expect(defaultBeneficiaries([alice, bebe], '2026-07-04').beneficiaries).toEqual([
      { memberId: 'bebe', weightCenti: 0 },
      { memberId: 'alice', weightCenti: 100 },
    ]);
    expect(defaultBeneficiaries([bebe], '2026-07-04').warning).toMatch(/0 part/);
  });

  it('ordre identique : départage par id', () => {
    const x = membre('x', 'X');
    const y = membre('y', 'Y');
    expect(ids('2026-07-04', [y, x])).toEqual(['x', 'y']);
    expect(ids('2026-07-04', [x, y])).toEqual(['x', 'y']);
  });
});

describe('P2 : normalisation des périodes', () => {
  it('01–05 + 06–09 → 01–09 (périodes qui se touchent)', () => {
    expect(
      normalizePeriods([
        { from: '2026-07-06', to: '2026-07-09' },
        { from: '2026-07-01', to: '2026-07-05' },
      ]),
    ).toEqual([{ from: '2026-07-01', to: '2026-07-09' }]);
  });

  it('01–05 + 03–08 → 01–08 (chevauchement)', () => {
    expect(
      normalizePeriods([
        { from: '2026-07-01', to: '2026-07-05' },
        { from: '2026-07-03', to: '2026-07-08' },
      ]),
    ).toEqual([{ from: '2026-07-01', to: '2026-07-08' }]);
  });

  it('période incluse, période disjointe, période ouverte', () => {
    expect(
      normalizePeriods([
        { from: '2026-07-01', to: '2026-07-10' },
        { from: '2026-07-03', to: '2026-07-04' },
        { from: '2026-07-20', to: null },
        { from: '2026-07-12', to: '2026-07-15' },
      ]),
    ).toEqual([
      { from: '2026-07-01', to: '2026-07-10' },
      { from: '2026-07-12', to: '2026-07-15' },
      { from: '2026-07-20', to: null },
    ]);
    expect(
      normalizePeriods([
        { from: '2026-07-01', to: null },
        { from: '2026-07-05', to: '2026-07-08' },
      ]),
    ).toEqual([{ from: '2026-07-01', to: null }]);
    expect(
      normalizePeriods([
        { from: '2026-07-01', to: '2026-07-05' },
        { from: '2026-07-06', to: null },
      ]),
    ).toEqual([{ from: '2026-07-01', to: null }]);
  });

  it('ne modifie pas l’entrée', () => {
    const p = [
      { from: '2026-07-01', to: '2026-07-05' },
      { from: '2026-07-06', to: '2026-07-09' },
    ];
    normalizePeriods(p);
    expect(p[0]!.to).toBe('2026-07-05');
  });

  it('to < from refusé', () => {
    expect(() => normalizePeriods([{ from: '2026-07-05', to: '2026-07-01' }])).toThrow(CalcError);
    expect(() => normalizePeriods([{ from: '2026-07-05', to: '2026-07-01' }])).toThrow(/précède/);
  });

  it('deux périodes ouvertes refusé', () => {
    expect(() =>
      normalizePeriods([
        { from: '2026-07-01', to: null },
        { from: '2026-07-08', to: null },
      ]),
    ).toThrow(/Une seule période/);
  });

  it('dates invalides refusées', () => {
    expect(() => normalizePeriods([{ from: '2026-02-30', to: null }])).toThrow(/Date invalide/);
    expect(() => normalizePeriods([{ from: '2026-07-01', to: '07/08/2026' }])).toThrow(/Date invalide/);
  });

  it('nextDay / isValidDate', () => {
    expect(nextDay('2026-07-31')).toBe('2026-08-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('2026-7-1')).toBe(false);
    expect(() => nextDay('x')).toThrow(CalcError);
  });

  it('réactivation et départ', () => {
    const p1 = endPeriod([{ from: '2026-07-01', to: null }], '2026-07-05');
    expect(p1).toEqual([{ from: '2026-07-01', to: '2026-07-05' }]);
    const p2 = startPeriod(p1, '2026-07-08');
    expect(p2).toEqual([
      { from: '2026-07-01', to: '2026-07-05' },
      { from: '2026-07-08', to: null },
    ]);
    expect(startPeriod(p1, '2026-07-06')).toEqual([{ from: '2026-07-01', to: null }]);
    expect(() => startPeriod(p2, '2026-07-20')).toThrow(/Une seule période/);
    expect(() => endPeriod(p1, '2026-07-09')).toThrow(/Aucune période en cours/);
    expect(() => endPeriod(p2, '2026-07-07')).toThrow(/précède/);
    expect(() => endPeriod(p2, 'demain')).toThrow(/Date invalide/);
    expect(endPeriod(p2, '2026-07-08')).toEqual([
      { from: '2026-07-01', to: '2026-07-05' },
      { from: '2026-07-08', to: '2026-07-08' },
    ]);
  });
});

describe('P3 : membre retiré', () => {
  it('jamais coché par défaut, solde toujours compté', () => {
    const alice = membre('alice', 'Alice');
    const bruno = membre('bruno', 'Bruno', 100, { removed: true });
    expect(ids('2026-07-04', [alice, bruno])).toEqual(['alice']);
    const r = computeBalances({
      members: [alice, bruno],
      operations: [
        {
          id: 'o1',
          type: 'depense',
          amountCents: 2000,
          date: '2026-07-04',
          payers: [{ who: 'bruno', amountCents: 2000 }],
          beneficiaries: [
            { memberId: 'alice', weightCenti: 100 },
            { memberId: 'bruno', weightCenti: 100 },
          ],
        },
      ],
    });
    expect(r.members).toEqual({ alice: -1000, bruno: 1000 });
    expect(r.invalid).toEqual([]);
  });

  it('membre supprimé (deleted) jamais coché non plus', () => {
    expect(ids('2026-07-04', [membre('a', 'A', 100, { deleted: true })])).toEqual([]);
  });
});
