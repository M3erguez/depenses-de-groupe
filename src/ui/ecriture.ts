import { signal } from '@preact/signals';
import { FirestoreError } from 'firebase/firestore';
import { messageRefus } from '../data/membres';

export interface ErreurEcriture {
  message: string;
  /** Code Firestore (`permission-denied`…), ou null. */
  code: string | null;
}

/** Dernière écriture rejetée (affichée en haut de chaque écran du groupe). */
export const erreurEcriture = signal<ErreurEcriture | null>(null);

/**
 * Texte affiché : si le groupe est clos entre-temps, on le dit (« Modification refusée : le groupe
 * est clos ») ; sinon le message de `messageRefus`.
 */
export function messageErreurEcriture(e: ErreurEcriture, statutGroupe: string | undefined): string {
  if (e.code === 'permission-denied' && statutGroupe && statutGroupe !== 'ouvert') {
    return 'Modification refusée : le groupe est clos. Elle a été annulée.';
  }
  return e.message;
}

/**
 * Lance une écriture SANS l'attendre : hors ligne, la promesse d'un lot ne se résout qu'à la
 * synchronisation. L'interface se met à jour via les écouteurs `onSnapshot` (écriture locale
 * immédiate) ; si le serveur la rejette plus tard, la modification est annulée et on l'affiche.
 */
export function lancer(promesse: Promise<unknown> | null | undefined): void {
  if (!promesse) return;
  erreurEcriture.value = null;
  promesse.catch((e) => {
    console.warn('Écriture rejetée :', e);
    const code = e instanceof FirestoreError ? e.code : ((e as { code?: string } | null)?.code ?? null);
    erreurEcriture.value = { message: messageRefus(e), code };
  });
}
