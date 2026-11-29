/**
 * Dernière visite d'un groupe (badge « nouveautés », architecture §2) : `lastSeenAt` en localStorage
 * (try/catch : stockage parfois indisponible) et sur `devices/{uid}.lastSeenAt` (repli).
 *
 * Une « visite » commence à l'entrée dans le groupe et dure tant qu'on passe d'un onglet à l'autre ;
 * elle se termine au retour à « Mes groupes ». Pendant la visite, le repère reste celui de la visite
 * précédente : les éléments nouveaux restent mis en évidence jusqu'au prochain passage.
 */
import { db } from '../data/firebase';
import { marquerVuServeur } from '../data/versions';

const cle = (g: string) => `dg:vu:${g}`;

export function lireVu(g: string): number | null {
  try {
    const v = localStorage.getItem(cle(g));
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function ecrireVu(g: string, ms: number): void {
  try {
    localStorage.setItem(cle(g), String(ms));
  } catch {
    /* stockage indisponible : le document du téléphone sert de repli */
  }
}

/** Repère de la visite en cours, par groupe. */
const visites = new Map<string, number | null>();

/**
 * Repère de la visite en cours (fixé à l'entrée dans le groupe) : localStorage, sinon `lastSeenAt`
 * du téléphone. `undefined` tant que le document du téléphone n'est pas lu et que localStorage est vide.
 */
export function repereVisite(g: string, vuServeurMs: number | null | undefined): number | null | undefined {
  if (visites.has(g)) return visites.get(g)!;
  const local = lireVu(g);
  if (local === null && vuServeurMs === undefined) return undefined;
  const r = local ?? vuServeurMs ?? null;
  visites.set(g, r);
  return r;
}

/** Retour à « Mes groupes » : la prochaine entrée dans un groupe est une nouvelle visite. */
export function terminerVisites(): void {
  visites.clear();
}

/** Délai avant de considérer le groupe comme vu. */
export const DELAI_VU_MS = 2000;
const INTERVALLE_SERVEUR_MS = 60000;
const dernierEnvoi = new Map<string, number>();

/** Note « vu maintenant » (localStorage + document du téléphone, au plus une fois par minute). */
export function marquerVu(g: string, uid: string): void {
  const maintenant = Date.now();
  ecrireVu(g, maintenant);
  if (!db) return;
  if (maintenant - (dernierEnvoi.get(g) ?? 0) < INTERVALLE_SERVEUR_MS) return;
  dernierEnvoi.set(g, maintenant);
  marquerVuServeur(db, g, uid).catch((e) => console.warn('lastSeenAt non enregistré :', e));
}
