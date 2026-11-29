/**
 * Photos de tickets (architecture §2 `receipts`, étape 8) : calculs purs de compression.
 * Aucun accès au navigateur ici : tout est testable avec Vitest (`photo.test.ts`).
 */

/** Plus grand côté de la photo enregistrée, en pixels. */
export const COTE_MAX = 1280;
/** Poids visé après compression (octets). */
export const OCTETS_VISES = 250_000;
/** Poids maximal accepté (octets) : plafond des règles Firestore pour `receipts.data`. */
export const OCTETS_MAX = 900_000;
/** Qualité de départ du JPEG / WebP. */
export const QUALITE_DEPART = 0.6;
/** Qualité plancher : en dessous, on réduit plutôt les dimensions. */
export const QUALITE_MIN = 0.35;
/** Plus petit côté maximal essayé avant d'abandonner. */
export const COTE_MIN = 480;

export interface Dimensions {
  width: number;
  height: number;
}

/** Dimensions après réduction : le grand côté vaut au plus `coteMax`, jamais d'agrandissement, ratio conservé. */
export function dimensionsCibles(largeur: number, hauteur: number, coteMax: number = COTE_MAX): Dimensions {
  const l = Math.max(1, Math.round(largeur));
  const h = Math.max(1, Math.round(hauteur));
  const grand = Math.max(l, h);
  if (grand <= coteMax) return { width: l, height: h };
  const f = coteMax / grand;
  return { width: Math.max(1, Math.round(l * f)), height: Math.max(1, Math.round(h * f)) };
}

export interface Reglage {
  /** Plus grand côté autorisé. */
  cote: number;
  /** Qualité d'encodage (0 à 1). */
  qualite: number;
}

/** Premier essai : 1280 px, qualité 0,6. */
export const REGLAGE_DEPART: Reglage = { cote: COTE_MAX, qualite: QUALITE_DEPART };

const arrondi = (n: number) => Math.round(n * 100) / 100;

/**
 * Réglage suivant quand l'essai `octets` pèse plus que la cible : on baisse la qualité de 0,1 jusqu'au
 * plancher, puis on réduit le côté de 20 % en remontant la qualité à 0,5 ; `null` quand la cible est
 * atteinte ou qu'il n'y a plus rien à réduire.
 */
export function reglageSuivant(r: Reglage, octets: number, cible: number = OCTETS_VISES): Reglage | null {
  if (octets <= cible) return null;
  if (r.qualite - 0.1 >= QUALITE_MIN - 1e-9) return { cote: r.cote, qualite: arrondi(r.qualite - 0.1) };
  const cote = Math.round(r.cote * 0.8);
  if (cote < COTE_MIN) return null;
  return { cote, qualite: 0.5 };
}

/** Le poids est-il accepté par les règles (≤ 900 000 octets) ? */
export function poidsAccepte(octets: number): boolean {
  return octets > 0 && octets <= OCTETS_MAX;
}

/** Photo prête à écrire (octets déjà compressés). */
export interface PhotoCompressee {
  octets: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

/**
 * Compresse en essayant des réglages de plus en plus bas jusqu'à ≤ `cible`. `encoder` rend les octets
 * pour un réglage ; renvoie le meilleur essai (le plus léger). Au final, `poidsAccepte` dit s'il passe.
 */
export async function chercherReglage<T extends { taille: number }>(
  encoder: (r: Reglage) => Promise<T>,
  cible: number = OCTETS_VISES,
): Promise<{ meilleur: T; reglage: Reglage }> {
  let reglage: Reglage = REGLAGE_DEPART;
  let meilleur = await encoder(reglage);
  let retenu = reglage;
  for (;;) {
    const suivant = reglageSuivant(reglage, meilleur.taille, cible);
    if (!suivant) break;
    reglage = suivant;
    const essai = await encoder(reglage);
    if (essai.taille < meilleur.taille) {
      meilleur = essai;
      retenu = reglage;
    }
    if (essai.taille <= cible) break;
  }
  return { meilleur, reglage: retenu };
}

export const MESSAGE_TROP_LOURDE = 'Photo trop lourde, même après réduction. Essayez une autre image.';
export const MESSAGE_ILLISIBLE = 'Ce fichier n’est pas une image lisible.';
