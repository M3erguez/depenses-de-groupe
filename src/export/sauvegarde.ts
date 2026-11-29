/**
 * Lecture des données pour la sauvegarde complète (historique paginé, photos) puis construction du
 * fichier JSON. Seule partie de l'export qui parle à Firestore.
 */
import { collection, getDocs, limit, orderBy, query, startAfter, type Firestore, type QueryDocumentSnapshot } from 'firebase/firestore';
import type { Virement } from '../data/cloture';
import type { Operation } from '../data/depenses';
import type { Famille, Membre, Preset } from '../data/membres';
import { lireTicket } from '../data/tickets';
import { construireSauvegarde, nomFichierJson, type PhotoSauvegarde } from './donnees';
import type { GroupDoc } from '../calc';

const PAGE = 300;

/** Tout l'historique du groupe (pages de 300, du plus récent au plus ancien). */
export async function lireToutHistorique(db: Firestore, g: string): Promise<object[]> {
  const out: object[] = [];
  let dernier: QueryDocumentSnapshot | undefined;
  for (;;) {
    const q = dernier
      ? query(collection(db, 'groups', g, 'history'), orderBy('at', 'desc'), startAfter(dernier), limit(PAGE))
      : query(collection(db, 'groups', g, 'history'), orderBy('at', 'desc'), limit(PAGE));
    const s = await getDocs(q);
    for (const d of s.docs) out.push({ id: d.id, ...d.data() });
    if (s.docs.length < PAGE) return out;
    dernier = s.docs[s.docs.length - 1];
  }
}

function enBase64(octets: Uint8Array): string {
  let s = '';
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Photos des dépenses qui en ont une (lecture une à une ; hors ligne : celles du cache seulement). */
export async function lirePhotos(db: Firestore, g: string, ids: readonly string[]): Promise<{ photos: Record<string, PhotoSauvegarde>; manquantes: number }> {
  const photos: Record<string, PhotoSauvegarde> = {};
  let manquantes = 0;
  for (const id of ids) {
    try {
      const t = await lireTicket(db, g, id);
      if (!t) {
        manquantes++;
        continue;
      }
      photos[id] = { mime: t.blob.type, width: t.width, height: t.height, base64: enBase64(new Uint8Array(await t.blob.arrayBuffer())) };
    } catch {
      manquantes++;
    }
  }
  return { photos, manquantes };
}

export interface DonneesAExporter {
  g: string;
  groupe: GroupDoc;
  membres: readonly Membre[];
  familles: readonly Famille[];
  presets: readonly Preset[];
  operations: readonly Operation[];
  virements: readonly Virement[];
}

export interface FichierSauvegarde {
  fichier: File;
  /** Photos qui n'ont pas pu être lues (hors ligne, jamais ouvertes sur ce téléphone). */
  photosManquantes: number;
}

export async function creerSauvegarde(db: Firestore, d: DonneesAExporter, avecPhotos: boolean): Promise<FichierSauvegarde> {
  const maintenant = new Date();
  const historique = await lireToutHistorique(db, d.g);
  let photos: Record<string, PhotoSauvegarde> | undefined;
  let photosManquantes = 0;
  if (avecPhotos) {
    const r = await lirePhotos(db, d.g, d.operations.filter((o) => o.hasReceipt).map((o) => o.id));
    photos = r.photos;
    photosManquantes = r.manquantes;
  }
  const s = construireSauvegarde({
    g: d.g,
    groupe: d.groupe,
    membres: d.membres,
    familles: d.familles,
    presets: d.presets,
    operations: d.operations,
    virements: d.virements,
    historique,
    photos,
    maintenant,
  });
  const fichier = new File([JSON.stringify(s)], nomFichierJson(d.groupe.name, maintenant), { type: 'application/json' });
  return { fichier, photosManquantes };
}
