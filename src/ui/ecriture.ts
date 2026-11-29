import { signal } from '@preact/signals';
import { messageRefus } from '../data/membres';

/** Dernier message d'écriture rejetée (affiché en haut de l'écran Membres). */
export const erreurEcriture = signal<string | null>(null);

/**
 * Lance une écriture SANS l'attendre : hors ligne, la promesse d'un lot ne se résout qu'à la
 * synchronisation. L'interface se met à jour via les écouteurs `onSnapshot` (écriture locale
 * immédiate) ; si le serveur la rejette plus tard, la modification est annulée et on l'affiche.
 */
export function lancer(promesse: Promise<unknown>): void {
  erreurEcriture.value = null;
  promesse.catch((e) => {
    console.warn('Écriture rejetée :', e);
    erreurEcriture.value = messageRefus(e);
  });
}
