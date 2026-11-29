/**
 * Photos de tickets (architecture §2 `groups/{g}/receipts/{operationId}`, étape 8).
 *
 * - Document SÉPARÉ de la dépense : la liste des dépenses n'écoute jamais les octets.
 * - Lecture à la demande uniquement (`getDoc`), jamais d'écouteur permanent.
 * - Les règles interdisent la modification : remplacer = supprimer puis recréer ; ni historique ni
 *   audit sur ce document (l'historique parle de `operations.hasReceipt`, jamais des octets).
 */
import { Bytes, doc, getDoc, serverTimestamp, type Firestore, type WriteBatch } from 'firebase/firestore';
import type { PhotoCompressee } from './photo';
import type { Auteur } from './write';

export function refTicket(db: Firestore, g: string, opId: string) {
  return doc(db, 'groups', g, 'receipts', opId);
}

/** Ajoute au lot la création du document photo (id = id de la dépense). */
export function creerTicketDansLot(batch: WriteBatch, db: Firestore, g: string, auteur: Auteur, opId: string, p: PhotoCompressee): void {
  batch.set(refTicket(db, g, opId), {
    data: Bytes.fromUint8Array(p.octets),
    mime: p.mime,
    width: p.width,
    height: p.height,
    createdBy: auteur.memberId,
    createdAt: serverTimestamp(),
  });
}

/** Ajoute au lot la suppression du document photo. */
export function supprimerTicketDansLot(batch: WriteBatch, db: Firestore, g: string, opId: string): void {
  batch.delete(refTicket(db, g, opId));
}

export interface TicketLu {
  blob: Blob;
  width: number;
  height: number;
}

/** Lit la photo (une seule fois, à la demande) ; `null` si le document n'existe pas. Hors ligne : cache local seulement. */
export async function lireTicket(db: Firestore, g: string, opId: string): Promise<TicketLu | null> {
  const s = await getDoc(refTicket(db, g, opId));
  if (!s.exists()) return null;
  const d = s.data();
  const octets = (d.data as Bytes).toUint8Array();
  return { blob: new Blob([octets as BlobPart], { type: String(d.mime ?? 'image/jpeg') }), width: Number(d.width ?? 0), height: Number(d.height ?? 0) };
}
