/**
 * Codes d'invitation et code personnel à 4 chiffres (architecture §2 « Inscription »).
 * Aucune dépendance Firebase : testable directement avec Vitest.
 */

/** Alphabet du code d'invitation : sans 0/O/1/I (32 caractères = 5 bits chacun). */
export const ALPHABET_CODE = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const LONGUEUR_CODE = 10;

/** Adresse publique de l'application (lien d'invitation en production). */
export const URL_APP = 'https://m3erguez.github.io/depenses-de-groupe/';

/** Génère un code d'invitation aléatoire de 10 caractères (~50 bits). */
export function genererCodeInvitation(): string {
  const octets = new Uint8Array(LONGUEUR_CODE);
  crypto.getRandomValues(octets);
  // 256 est un multiple de 32 : « & 31 » ne crée aucun biais.
  let code = '';
  for (const o of octets) code += ALPHABET_CODE[o & 31];
  return code;
}

/** `ABCDEFGHJK` → `ABCDE-FGHJK`. */
export function formaterCode(code: string): string {
  return code.length === LONGUEUR_CODE ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

/**
 * Nettoie un code saisi ou collé (espaces, tirets, minuscules, lien complet).
 * Renvoie le code de 10 caractères, ou `null` s'il est invalide.
 */
export function normaliserCode(saisie: string): string | null {
  let s = saisie.trim();
  const i = s.lastIndexOf('/rejoindre/');
  if (i >= 0) s = s.slice(i + '/rejoindre/'.length);
  s = s.toUpperCase().replace(/[\s\-–—_.]/g, '');
  if (s.length !== LONGUEUR_CODE) return null;
  for (const c of s) if (!ALPHABET_CODE.includes(c)) return null;
  return s;
}

/** Lien d'invitation `…/#/rejoindre/CODE`. `base` : adresse de l'app (par défaut, la production). */
export function lienInvitation(code: string, base: string = URL_APP): string {
  return `${base}#/rejoindre/${code}`;
}

/** Vrai si la saisie est un code à 4 chiffres. */
export function pinValide(pin: string): boolean {
  return /^[0-9]{4}$/.test(pin);
}

/** Empreinte SHA-256 (hexadécimal) de `${g}:${memberId}:${pin}`. */
export async function hacherPin(g: string, memberId: string, pin: string): Promise<string> {
  const donnees = new TextEncoder().encode(`${g}:${memberId}:${pin}`);
  const empreinte = await crypto.subtle.digest('SHA-256', donnees);
  return Array.from(new Uint8Array(empreinte), (o) => o.toString(16).padStart(2, '0')).join('');
}

/**
 * Lit une part saisie (« 1 », « 0,5 », « 1.5 ») en centièmes entiers.
 * Renvoie `null` si la saisie est invalide (négative, > 10 ou plus de 2 décimales).
 */
export function lirePart(saisie: string): number | null {
  const s = saisie.trim().replace(',', '.');
  if (!/^[0-9]+(\.[0-9]{1,2})?$/.test(s)) return null;
  const [ent = '0', dec = ''] = s.split('.');
  const centi = Number(ent) * 100 + Number(dec.padEnd(2, '0'));
  return centi <= 1000 ? centi : null;
}
