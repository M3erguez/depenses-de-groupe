import { initializeApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { connectAuthEmulator, getAuth, signInAnonymously, type Auth } from 'firebase/auth';
import { signal } from '@preact/signals';
import { firebaseConfig } from './firebase-config';

export type EtatConnexion = 'en-cours' | 'connecte' | 'echec';

/** État de la connexion anonyme (observé par l'interface). */
export const etatConnexion = signal<EtatConnexion>('en-cours');
/** UID de l'utilisateur anonyme, une fois connecté. */
export const uid = signal<string | null>(null);

export let db: Firestore | null = null;
export let auth: Auth | null = null;

/**
 * Mode émulateurs (tests de bout en bout) : `VITE_USE_EMULATORS=1 npm run dev`.
 * Jamais actif dans un build de production (`import.meta.env.PROD`).
 */
export const EMULATEURS = import.meta.env.VITE_USE_EMULATORS === '1' && !import.meta.env.PROD;

/** Initialise Firebase ; ne lève jamais : un échec met l'état sur « echec ». */
export async function initFirebase(): Promise<void> {
  try {
    const app = initializeApp(EMULATEURS ? { ...firebaseConfig, projectId: 'demo-depenses-de-groupe' } : firebaseConfig);
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
    auth = getAuth(app);
    if (EMULATEURS) {
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    }
    // Utilisateur déjà connecté sur ce téléphone : fonctionne aussi hors ligne.
    await auth.authStateReady();
    const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
    uid.value = user.uid;
    etatConnexion.value = 'connecte';
  } catch (e) {
    console.warn('Firebase indisponible :', e);
    etatConnexion.value = 'echec';
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* sans importance */
  }
}
