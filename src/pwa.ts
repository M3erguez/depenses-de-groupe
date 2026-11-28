import { signal } from '@preact/signals';
import { registerSW } from 'virtual:pwa-register';

/** Vrai quand une nouvelle version est prête à être installée. */
export const miseAJourDispo = signal(false);

let appliquer: ((recharger?: boolean) => Promise<void>) | null = null;

export function initPwa(): void {
  appliquer = registerSW({
    onNeedRefresh() {
      miseAJourDispo.value = true;
    },
  });
}

export function mettreAJour(): void {
  void appliquer?.(true);
}
