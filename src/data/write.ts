/**
 * Écritures avec historique (architecture §2 « Hors ligne et historique ») :
 * toute modification d'un document audité est ajoutée au MÊME lot (`writeBatch`)
 * qu'une entrée `groups/{g}/history/{id}`, de façon atomique.
 *
 * Réutilisable par toutes les étapes : membres, familles, opérations, etc.
 */
import {
  Bytes,
  collection,
  doc,
  serverTimestamp,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';

export type ActionHistorique = 'create' | 'update' | 'delete' | 'restore' | 'revert' | 'close' | 'reopen';

/** Qui écrit : membre choisi sur ce téléphone + uid anonyme du téléphone. */
export interface Auteur {
  memberId: string;
  uid: string;
}

export interface Modification {
  /** `'groups'` pour le document du groupe lui-même, sinon le nom de la sous-collection. */
  coll: string;
  /** Identifiant du document (pour `'groups'`, l'identifiant du groupe). */
  id: string;
  action: ActionHistorique;
  /** `create` : document complet (`set`) ; autres actions : champs modifiés (`update`). */
  data: DocumentData;
  /** État avant la modification (null pour une création). */
  before?: DocumentData | null;
  /** `rev` lu avant la modification (null pour une création). */
  baseRev?: number | null;
}

/** Référence du document visé par une modification. */
export function refDocument(db: Firestore, g: string, coll: string, id: string): DocumentReference {
  return coll === 'groups' ? doc(db, 'groups', g) : doc(db, 'groups', g, coll, id);
}

/** Champs d'audit d'un document créé (rev = 1). */
export function champsCreation(a: Auteur): DocumentData {
  return {
    createdAt: serverTimestamp(),
    createdBy: a.memberId,
    updatedAt: serverTimestamp(),
    updatedBy: a.memberId,
    updatedByUid: a.uid,
    rev: 1,
    deleted: false,
    deletedAt: null,
    deletedBy: null,
  };
}

/** Champs d'audit d'une modification (rev = baseRev + 1). */
export function champsModification(a: Auteur, baseRev: number): DocumentData {
  return {
    updatedAt: serverTimestamp(),
    updatedBy: a.memberId,
    updatedByUid: a.uid,
    rev: baseRev + 1,
  };
}

/** Retire les octets (photos) d'un instantané destiné à l'historique. */
function sansOctets(d: DocumentData | null | undefined): DocumentData | null {
  if (!d) return null;
  const r: DocumentData = {};
  for (const [k, v] of Object.entries(d)) if (!(v instanceof Bytes)) r[k] = v;
  return r;
}

/** Ajoute au lot l'écriture du document ET son entrée d'historique. */
export function ajouterAuLot(batch: WriteBatch, db: Firestore, g: string, auteur: Auteur, m: Modification): void {
  const ref = refDocument(db, g, m.coll, m.id);
  if (m.action === 'create') batch.set(ref, m.data);
  else batch.update(ref, m.data);

  const after = m.action === 'create' ? m.data : { ...(m.before ?? {}), ...m.data };
  batch.set(doc(collection(db, 'groups', g, 'history')), {
    coll: m.coll,
    targetId: m.id,
    action: m.action,
    before: sansOctets(m.before),
    after: sansOctets(after),
    baseRev: m.baseRev ?? null,
    by: auteur.memberId,
    byUid: auteur.uid,
    at: serverTimestamp(),
    clientAt: Date.now(),
  });
}

/**
 * Écrit plusieurs modifications (et leur historique) en un seul lot atomique.
 * `supplement` ajoute au même lot des écritures SANS historique (photos de tickets, `tickets.ts`).
 */
export function ecrire(
  db: Firestore,
  g: string,
  auteur: Auteur,
  modifications: Modification[],
  supplement?: (batch: WriteBatch) => void,
): Promise<void> {
  const batch = writeBatch(db);
  for (const m of modifications) ajouterAuLot(batch, db, g, auteur, m);
  supplement?.(batch);
  return batch.commit();
}

/** Données d'un document sans son identifiant (ce qu'on garde dans l'historique). */
export function sansId<T extends { id: string }>(d: T): DocumentData {
  const { id: _id, ...reste } = d;
  return reste;
}

/** Modification d'un document existant : champs + audit (`rev + 1`) ; `avant` = dernier état lu. */
export function modificationAudit(
  coll: string,
  avant: { id: string; rev: number },
  champs: DocumentData,
  auteur: Auteur,
  action: Modification['action'] = 'update',
): Modification {
  return {
    coll,
    id: avant.id,
    action,
    data: { ...champs, ...champsModification(auteur, avant.rev) },
    before: sansId(avant),
    baseRev: avant.rev,
  };
}

/** Suppression douce (`deleted: true`), réversible. */
export function suppressionDouce(coll: string, avant: { id: string; rev: number }, auteur: Auteur): Modification {
  return modificationAudit(coll, avant, { deleted: true, deletedAt: serverTimestamp(), deletedBy: auteur.memberId }, auteur, 'delete');
}
