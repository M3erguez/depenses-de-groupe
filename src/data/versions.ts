/**
 * Corbeille, retour à une version, dernière visite (étape 5). Chaque écriture = document + entrée
 * d'historique dans un même lot (`write.ts`) ; l'interface n'attend pas les promesses (hors ligne).
 */
import { doc, serverTimestamp, updateDoc, type DocumentData, type Firestore } from 'firebase/firestore';
import { champsRetour, type EntreeHistorique } from './historique';
import type { Famille, Membre } from './membres';
import { ecrire, modificationAudit, type Auteur, type Modification } from './write';

/** Document lu (dernier état connu) : identifiant, `rev` et ses champs. */
export type DocLu = { id: string; rev: number } & DocumentData;

const RESTAURE = { deleted: false, deletedAt: null, deletedBy: null };

/** Restaure un élément supprimé (Corbeille) : action `restore`, `rev + 1`. */
export function restaurer(db: Firestore, g: string, auteur: Auteur, coll: string, avant: DocLu): Promise<void> {
  return ecrire(db, g, auteur, [modificationAudit(coll, avant, RESTAURE, auteur, 'restore')]);
}

/**
 * Restaure une famille et rattache à nouveau ses membres d'alors (`memberIdsSupprimes`, noté à la
 * suppression), s'ils ne sont pas entre-temps entrés dans une autre famille.
 */
export function restaurerFamille(db: Firestore, g: string, auteur: Auteur, avant: Famille, membres: readonly Membre[]): Promise<void> {
  const ids = new Set(((avant as DocumentData).memberIdsSupprimes as string[] | undefined) ?? []);
  const mods: Modification[] = [modificationAudit('families', avant, RESTAURE, auteur, 'restore')];
  for (const m of membres) {
    if (ids.has(m.id) && !m.familyId) mods.push(modificationAudit('members', m, { familyId: avant.id }, auteur));
  }
  return ecrire(db, g, auteur, mods);
}

/**
 * « Revenir à cette version » : réécrit les champs métier de `version.after` qui diffèrent de l'état
 * actuel (audit à jour, `rev + 1`, action `revert`). `null` si l'élément est déjà dans cet état.
 */
export function revenirAVersion(
  db: Firestore,
  g: string,
  auteur: Auteur,
  actuel: DocLu,
  version: Pick<EntreeHistorique, 'coll' | 'after'>,
  opts: { organisateur: boolean },
): Promise<void> | null {
  if (!version.after) return null;
  const champs = champsRetour(version.coll, actuel, version.after, opts);
  if (!champs) return null;
  return ecrire(db, g, auteur, [modificationAudit(version.coll, actuel, champs, auteur, 'revert')]);
}

/** Dernière visite du groupe enregistrée sur le document du téléphone (autorisé par les règles). */
export function marquerVuServeur(db: Firestore, g: string, uid: string): Promise<void> {
  return updateDoc(doc(db, 'groups', g, 'devices', uid), { lastSeenAt: serverTimestamp() });
}
