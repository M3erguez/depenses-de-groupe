import { describe, expect, it } from 'vitest';
import { aujourdhui, formaterDate, libellePresence } from './dates';

const J = '2026-07-16';

describe('dates', () => {
  it('aujourdhui : date locale AAAA-MM-JJ', () => {
    expect(aujourdhui(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(aujourdhui(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('formaterDate : année seulement si elle diffère', () => {
    expect(formaterDate('2026-07-12', J)).toBe('12/07');
    expect(formaterDate('2025-07-12', J)).toBe('12/07/2025');
  });

  it('libellePresence', () => {
    expect(libellePresence([], J)).toBe('présence non renseignée');
    expect(libellePresence([{ from: '2026-07-12', to: null }], J)).toBe('présent depuis le 12/07');
    expect(libellePresence([{ from: '2026-07-12', to: '2026-07-15' }], J)).toBe('parti le 15/07');
    expect(libellePresence([{ from: '2026-07-12', to: J }], J)).toBe('parti le 16/07');
    expect(libellePresence([{ from: '2026-07-12', to: '2026-07-18' }], J)).toBe('du 12/07 au 18/07');
    expect(
      libellePresence(
        [
          { from: '2026-07-01', to: '2026-07-05' },
          { from: '2026-07-08', to: null },
        ],
        J,
      ),
    ).toBe('du 01/07 au 05/07 ; présent depuis le 08/07');
  });
});
