/**
 * Remise d'un fichier à l'utilisateur depuis un téléphone.
 *
 * Le fichier est d'abord PRÉPARÉ (peut prendre quelques secondes), puis remis par un clic de
 * l'utilisateur : `navigator.share` exige un geste récent, que la génération asynchrone aurait fait
 * expirer (iPhone surtout).
 * - Partager / Enregistrer : `navigator.share({ files })` si le navigateur l'accepte (Android, iPhone) ;
 * - Télécharger : lien blob avec `download` (Android, ordinateur) ;
 * - Ouvrir : le fichier dans un nouvel onglet (repli iPhone en PWA : visionneuse avec bouton Partager).
 */

export function peutPartagerFichier(fichier: File): boolean {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [fichier] });
  } catch {
    return false;
  }
}

export type ResultatPartage = 'partage' | 'annule' | 'echec';

export async function partagerFichier(fichier: File, titre: string): Promise<ResultatPartage> {
  try {
    await navigator.share({ files: [fichier], title: titre });
    return 'partage';
  } catch (e) {
    return (e as Error).name === 'AbortError' ? 'annule' : 'echec';
  }
}

/** Lien blob (à révoquer avec `URL.revokeObjectURL`). */
export function lienFichier(fichier: Blob): string {
  return URL.createObjectURL(fichier);
}
