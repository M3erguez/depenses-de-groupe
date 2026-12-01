/**
 * Dernier groupe ouvert sur ce téléphone : à l'ouverture de l'app sur l'accueil, on y retourne
 * directement. Stockage : localStorage (try/catch : parfois indisponible, l'app fonctionne sans).
 */
const CLE = 'dg:dernier-groupe';

export function lireDernierGroupe(): string | null {
  try {
    const v = localStorage.getItem(CLE);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

export function ecrireDernierGroupe(g: string): void {
  try {
    if (localStorage.getItem(CLE) !== g) localStorage.setItem(CLE, g);
  } catch {
    /* stockage indisponible : pas de redirection au prochain démarrage */
  }
}

/** Oublie le dernier groupe (seulement s'il s'agit de `g`, si précisé). */
export function oublierDernierGroupe(g?: string): void {
  try {
    if (g === undefined || localStorage.getItem(CLE) === g) localStorage.removeItem(CLE);
  } catch {
    /* ignoré */
  }
}

/** Adresse de l'accueil : hash vide, `#` ou `#/`. */
export function estAdresseAccueil(hash: string): boolean {
  return hash === '' || hash === '#' || hash === '#/';
}

/** Délai d'attente de la confirmation du serveur (en ligne) avant de se fier au cache. */
export const DELAI_CONFIRMATION_MS = 1500;

/** Durée pendant laquelle une redirection de démarrage reste possible. */
export const DELAI_REDIRECTION_MS = 5000;

let permise = typeof location !== 'undefined' && estAdresseAccueil(location.hash);
if (typeof window !== 'undefined') {
  // Toute navigation (y compris « ‹ Mes groupes ») clôt la phase de démarrage.
  window.addEventListener('hashchange', () => {
    permise = false;
  });
  setTimeout(() => {
    permise = false;
  }, DELAI_REDIRECTION_MS);
}

/** Vrai tant que l'app n'a pas quitté l'adresse d'accueil avec laquelle elle a démarré. */
export function redirectionDemarragePermise(): boolean {
  return permise;
}

export function cloreDemarrage(): void {
  permise = false;
}

export interface LectureRedirection {
  /** `undefined` : lecture en cours ; `null` : document absent. */
  data: unknown;
  refuse?: boolean;
  /** Vrai si la valeur vient du cache local (une absence n'est alors pas fiable). */
  cache?: boolean;
}

export interface EntreeRedirection {
  dernier: string | null;
  utilisateur: LectureRedirection & { data: { groups?: string[] } | null | undefined };
  groupe: LectureRedirection & { data: { status?: string } | null | undefined };
  telephone: LectureRedirection & { data: { revoked?: boolean } | null | undefined };
  /**
   * Vrai en ligne tant que le délai de confirmation n'est pas écoulé : on attend alors la réponse
   * du serveur (le cache peut dater d'avant une révocation) avant de rediriger.
   */
  confirmerSurServeur?: boolean;
}

export type DecisionRedirection = 'rien' | 'attendre' | 'aller' | 'oublier';

/** Décide quoi faire du dernier groupe au démarrage (logique pure). */
export function decisionRedirection(e: EntreeRedirection): DecisionRedirection {
  if (!e.dernier) return 'rien';
  if (e.groupe.refuse || e.telephone.refuse) return 'oublier';
  if (e.telephone.data?.revoked === true) return 'oublier';
  const absent = (l: LectureRedirection) => l.data === null && l.cache !== true;
  const u = e.utilisateur;
  if (u.data === undefined) return 'attendre';
  if (u.data !== null && !(u.data.groups ?? []).includes(e.dernier)) return 'oublier';
  if (absent(u) || absent(e.groupe) || absent(e.telephone)) return 'oublier';
  if (u.data === null || e.groupe.data === null || e.telephone.data === null) return 'attendre';
  if (e.groupe.data === undefined || e.telephone.data === undefined) return 'attendre';
  if (e.confirmerSurServeur && [u, e.groupe, e.telephone].some((l) => l.cache === true)) return 'attendre';
  const s = e.groupe.data.status;
  if (s !== undefined && s !== 'ouvert' && s !== 'clos') return 'oublier';
  return 'aller';
}
