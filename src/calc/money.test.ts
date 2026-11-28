import { describe, expect, it } from 'vitest';
import { centsToInput, formatEuros, MAX_AMOUNT_CENTS, parseAmount } from './money';

/** Remplace les espaces insécables (U+00A0, U+202F) par des espaces ordinaires. */
const plain = (s: string) => s.replace(/[  ]/g, ' ');

describe('parseAmount', () => {
  it.each([
    ['12,37', 1237],
    ['12.37', 1237],
    ['12', 1200],
    ['12,3', 1230],
    ['12.5', 1250],
    ['0,07', 7],
    ['0', 0],
    [' 1 234,56 ', 123456],
    ['1 234,56 €', 123456],
    ['49,00 €', 4900],
    ['007,10', 710],
    ['100000', MAX_AMOUNT_CENTS],
  ])('« %s » → %i centimes', (s, cents) => {
    expect(parseAmount(s)).toBe(cents);
  });

  it.each(['', ' ', 'abc', '12,345', '-5', '1.234,56', '12,', ',5', '1e3', '100000,01', '1234567890', '12..3'])(
    'refuse « %s »',
    (s) => {
      expect(parseAmount(s)).toBeNull();
    },
  );

  it('aucune erreur de flottant (0,29 ; 1,15 ; 4,35)', () => {
    expect(parseAmount('0,29')).toBe(29);
    expect(parseAmount('1,15')).toBe(115);
    expect(parseAmount('4.35')).toBe(435);
  });
});

describe('formatEuros', () => {
  it('format fr-FR', () => {
    expect(plain(formatEuros(4900))).toBe('49,00 €');
    expect(plain(formatEuros(123456))).toBe('1 234,56 €');
    expect(plain(formatEuros(-4286))).toBe('-42,86 €');
    expect(plain(formatEuros(0))).toBe('0,00 €');
    expect(plain(formatEuros(7))).toBe('0,07 €');
  });
  it('avec signe', () => {
    expect(plain(formatEuros(4500, { signe: true }))).toBe('+45,00 €');
    expect(plain(formatEuros(-1500, { signe: true }))).toBe('-15,00 €');
    expect(plain(formatEuros(0, { signe: true }))).toBe('0,00 €');
  });
  it('refuse les non-entiers', () => {
    expect(() => formatEuros(12.5)).toThrow(RangeError);
    expect(() => formatEuros(Number.NaN)).toThrow(RangeError);
  });
});

describe('centsToInput', () => {
  it('valeur de champ', () => {
    expect(centsToInput(1237)).toBe('12,37');
    expect(centsToInput(5)).toBe('0,05');
    expect(centsToInput(-1230)).toBe('-12,30');
    expect(centsToInput(123456)).toBe('1234,56');
  });
  it('aller-retour avec parseAmount', () => {
    for (const c of [0, 1, 99, 100, 1237, 999999]) expect(parseAmount(centsToInput(c))).toBe(c);
  });
  it('refuse les non-entiers', () => {
    expect(() => centsToInput(0.5)).toThrow(RangeError);
  });
});
