import { useEffect, useState } from 'preact/hooks';
import {
  doc,
  onSnapshot,
  type DocumentData,
  type Query,
} from 'firebase/firestore';
import { db, uid } from '../data/firebase';
import { lienInvitation, URL_APP } from '../data/codes';

/** Vrai si l'app est ouverte depuis l'écran d'accueil (PWA installée). */
export function estStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone / iPad (y compris iPadOS qui se présente comme un Mac tactile). */
export function estIphone(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Sur iPhone hors mode installé : stockage différent de l'app installée → ne rien rattacher. */
export function iphoneNonInstalle(): boolean {
  return estIphone() && !estStandalone();
}

export function useEnLigne(): boolean {
  const [enLigne, setEnLigne] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setEnLigne(true);
    const off = () => setEnLigne(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return enLigne;
}

export interface Lecture<T> {
  /** undefined : en cours ; null : document absent. */
  data: T | null | undefined;
  refuse: boolean;
  /** Écriture locale pas encore confirmée (elle peut encore être refusée par le serveur). */
  enAttente?: boolean;
  /** Requête : nombre de documents portant une écriture locale pas encore confirmée. */
  nbEnAttente?: number;
  /** Données servies par le cache local seulement (pas encore confirmées par le serveur). */
  cache?: boolean;
}

/** Écoute un document (chemin depuis la racine), une fois connecté. */
export function useDocument<T = DocumentData>(chemin: string | null): Lecture<T> {
  const u = uid.value;
  const [etat, setEtat] = useState<Lecture<T>>({ data: undefined, refuse: false });
  useEffect(() => {
    setEtat({ data: undefined, refuse: false });
    if (!db || !u || !chemin) return;
    return onSnapshot(
      doc(db, chemin),
      { includeMetadataChanges: true },
      (s) =>
        setEtat({
          data: s.exists() ? (s.data({ serverTimestamps: 'estimate' }) as T) : null,
          refuse: false,
          enAttente: s.metadata.hasPendingWrites,
          cache: s.metadata.fromCache,
        }),
      (e) => setEtat({ data: null, refuse: e.code === 'permission-denied' }),
    );
  }, [u, chemin]);
  return etat;
}

/** Écoute une requête ; `fabrique` est appelée une fois connecté (dépend de `cle`). */
export function useRequete<T = DocumentData>(
  cle: string | null,
  fabrique: () => Query,
): Lecture<Array<T & { id: string }>> {
  const u = uid.value;
  const [etat, setEtat] = useState<Lecture<Array<T & { id: string }>>>({ data: undefined, refuse: false });
  useEffect(() => {
    setEtat({ data: undefined, refuse: false });
    if (!db || !u || !cle) return;
    return onSnapshot(
      fabrique(),
      { includeMetadataChanges: true },
      (s) =>
        setEtat({
          data: s.docs.map((d) => ({ ...(d.data({ serverTimestamps: 'estimate' }) as T), id: d.id })),
          refuse: false,
          nbEnAttente: s.docs.reduce((n, d) => n + (d.metadata.hasPendingWrites ? 1 : 0), 0),
          cache: s.metadata.fromCache,
        }),
      (e) => setEtat({ data: null, refuse: e.code === 'permission-denied' }),
    );
  }, [u, cle]);
  return etat;
}

/** Lien d'invitation : adresse de production, ou serveur local en développement. */
export function lienPour(code: string): string {
  return lienInvitation(code, import.meta.env.PROD ? URL_APP : `${location.origin}${import.meta.env.BASE_URL}`);
}

/** Partage natif si disponible, sinon copie du lien. */
export async function partagerOuCopier(titre: string, texte: string, url: string): Promise<'partage' | 'copie' | 'annule' | 'echec'> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: titre, text: texte, url });
      return 'partage';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'annule';
    }
  }
  return (await copier(url)) ? 'copie' : 'echec';
}

export async function copier(texte: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texte);
    return true;
  } catch {
    return false;
  }
}

/** « 1 part », « 0,5 part », « 2 parts ». */
export function libellePart(weightCenti: number): string {
  const n = (weightCenti / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  return `${n} part${weightCenti >= 200 ? 's' : ''}`;
}
