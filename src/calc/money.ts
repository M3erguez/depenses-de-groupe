import type { Cents } from './types';

/** Montant maximal d'une opération (règles Firestore) : 100 000,00 €. */
export const MAX_AMOUNT_CENTS = 10_000_000;

const SPACES = /[\s  ]/g;
const AMOUNT = /^(\d+)(?:[.,](\d{1,2}))?$/;

/**
 * Convertit une saisie (« 12,37 », « 12.37 », « 12 », « 1 234,5 », « 12,37 € »)
 * en centimes entiers, sans passer par un flottant.
 * Renvoie `null` si la saisie est invalide, négative, a plus de deux décimales
 * ou dépasse {@link MAX_AMOUNT_CENTS}.
 */
export function parseAmount(input: string): Cents | null {
  const s = input.replace(SPACES, '').replace(/€$/, '');
  const m = AMOUNT.exec(s);
  if (!m) return null;
  const euros = m[1]!;
  const dec = (m[2] ?? '').padEnd(2, '0');
  if (euros.length > 9) return null;
  const cents = Number(euros) * 100 + Number(dec);
  return cents > MAX_AMOUNT_CENTS ? null : cents;
}

const EUR = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const EUR_SIGNED = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero',
});

function assertCents(cents: Cents): void {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`Montant invalide (centimes entiers attendus) : ${cents}`);
  }
}

/**
 * Formate des centimes en euros, à la française (« 1 234,56 € »).
 * Avec `signe`, les montants positifs sont préfixés de « + ».
 * La division par 100 ne sert qu'à l'affichage.
 */
export function formatEuros(cents: Cents, opts: { signe?: boolean } = {}): string {
  assertCents(cents);
  return (opts.signe ? EUR_SIGNED : EUR).format(cents / 100);
}

/** Valeur à préremplir dans un champ de saisie : « 12,37 » (sans symbole ni séparateur de milliers). */
export function centsToInput(cents: Cents): string {
  assertCents(cents);
  const neg = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${neg}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}
