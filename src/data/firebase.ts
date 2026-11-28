import { initializeApp } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, type Firestore } from 'firebase/firestore';
import { getAuth, signInAnonymously, type Auth } from 'firebase/auth';
import { signal } from '@preact/signals';
import { firebaseConfig } from './firebase-config';

export type EtatConnexion = 'en-cours' | 'connecte' | 'echec';

/** État de la connexion anonyme (observé par l'interface). */
export const etatConnexion = signal<EtatConnexion>('en-cours');
/** UID de l'utilisateur anonyme, une fois connecté. */
export const uid = signal<string | null>(null);

export let db: Firestore | null = null;
export let auth: Auth | null = null;

/** Initialise Firebase ; ne lève jamais : un échec met l'état sur « echec ». */
export async function initFirebase(): Promise<void> {
  try {
    const app = initializeApp(firebaseConfig);
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
    auth = getAuth(app);
    const cred = await signInAnonymously(auth);
    uid.value = cred.user.uid;
    etatConnexion.value = 'connecte';
  } catch (e) {
    console.warn('Firebase indisponible :', e);
    etatConnexion.value = 'echec';
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* sans importance */
  }
}
