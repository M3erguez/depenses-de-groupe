/**
 * Indicateur de synchronisation (architecture §2) : « Synchronisé » / « En attente (n) » / « Hors ligne ».
 * TypeScript pur : l'interface fournit `navigator.onLine`, `metadata.fromCache` et le nombre de
 * documents écoutés qui portent une écriture locale pas encore confirmée (`metadata.hasPendingWrites`).
 */

export type NiveauSynchro = 'ok' | 'attente' | 'hors-ligne' | 'connexion';

export interface EtatSynchro {
  niveau: NiveauSynchro;
  texte: string;
}

/** Au-delà de ce délai, des données venant toujours du cache = pas de connexion au serveur. */
export const DELAI_CACHE_MS = 4000;

export function etatSynchro(p: {
  enLigne: boolean;
  /** Au moins un écouteur ne sert que le cache local. */
  cache: boolean;
  /** Depuis combien de temps (ms) les données viennent du cache. */
  cacheDepuisMs: number;
  /** Éléments modifiés sur ce téléphone, pas encore reçus par le serveur. */
  enAttente: number;
}): EtatSynchro {
  const n = Math.max(0, p.enAttente);
  const horsLigne = !p.enLigne || (p.cache && p.cacheDepuisMs >= DELAI_CACHE_MS);
  if (horsLigne) return { niveau: 'hors-ligne', texte: n > 0 ? `Hors ligne · En attente (${n})` : 'Hors ligne' };
  if (n > 0) return { niveau: 'attente', texte: `En attente (${n})` };
  if (p.cache) return { niveau: 'connexion', texte: 'Connexion…' };
  return { niveau: 'ok', texte: 'Synchronisé' };
}
