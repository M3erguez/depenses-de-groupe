/**
 * Écriture des dépenses (type `depense`, architecture §2 `operations`) : document + historique
 * dans un même lot (`write.ts`). Les promesses ne sont PAS attendues par l'interface (hors ligne).
 */
import { collection, doc, type DocumentData, type Firestore } from 'firebase/firestore';
import type { Category, GroupDoc } from '../calc/types';
import { donneesVersementContribution, VERSEMENTS_PAR_LOT, type LigneContribution } from './cagnotte';
import { CATEGORIES_PAR_DEFAUT, doitEcrireCategories, type DonneesDepense, type Operation } from './depenses';
import type { PhotoCompressee } from './photo';
import { creerTicketDansLot, supprimerTicketDansLot } from './tickets';
import { champsCreation, ecrire, modificationAudit, suppressionDouce, type Auteur, type Modification } from './write';

/**
 * Ce que le formulaire fait de la photo du ticket à l'enregistrement :
 * rien (`aucun`), ajout (dépense sans photo), remplacement (suppression puis création, les règles
 * interdisent la modification) ou retrait.
 */
export type ChangementPhoto =
  | { action: 'aucun' }
  | { action: 'ajouter' | 'remplacer'; photo: PhotoCompressee }
  | { action: 'retirer' };

/** Identifiant d'une nouvelle opération, généré côté client (sert aussi de graine de répartition). */
export function nouvelIdOperation(db: Firestore, g: string): string {
  return doc(collection(db, 'groups', g, 'operations')).id;
}

/** Données du groupe nécessaires pour écrire ses catégories par défaut (dernier état lu). */
export type GroupeLu = Pick<GroupDoc, 'categories' | 'rev'> & DocumentData;

/** Modification du groupe qui stocke la liste de catégories par défaut, ou `null` si elle existe déjà. */
function categoriesParDefaut(g: string, groupe: GroupeLu | null | undefined, auteur: Auteur): Modification | null {
  if (!groupe || !doitEcrireCategories(groupe.categories as Category[] | undefined)) return null;
  return modificationAudit('groups', { ...groupe, id: g }, { categories: CATEGORIES_PAR_DEFAUT }, auteur);
}

/**
 * Crée une dépense. Si le groupe n'a pas encore de catégories, la liste par défaut est écrite
 * dans le même lot.
 */
export function creerDepense(
  db: Firestore,
  g: string,
  auteur: Auteur,
  id: string,
  d: DonneesDepense,
  groupe?: GroupeLu | null,
  photo?: PhotoCompressee | null,
): Promise<void> {
  const mods: Modification[] = [
    {
      coll: 'operations',
      id,
      action: 'create',
      data: { ...d, hasReceipt: !!photo, clientCreatedAt: Date.now(), ...champsCreation(auteur) },
    },
  ];
  const cats = categoriesParDefaut(g, groupe, auteur);
  if (cats) mods.push(cats);
  // La photo part dans le MÊME lot que la dépense (atomique, aussi hors ligne).
  return ecrire(db, g, auteur, mods, photo ? (b) => creerTicketDansLot(b, db, g, auteur, id, photo) : undefined);
}

const CHAMPS: Array<keyof DonneesDepense> = ['type', 'amountCents', 'date', 'label', 'categoryId', 'payers', 'beneficiaries', 'from', 'to', 'subtype'];

/**
 * Modifie une dépense (`avant` = dernier état lu) et, au besoin, sa photo de ticket. Rien n'est écrit
 * si rien n'a changé. Ajout / retrait : `hasReceipt` et le document photo partent dans le même lot
 * (ligne d'historique « a ajouté / retiré la photo du ticket »). Remplacement : un premier lot supprime
 * l'ancienne photo, le second crée la nouvelle (une suppression et une création du même document ne
 * passent pas ensemble les règles : elles voient une modification).
 */
export function modifierDepense(
  db: Firestore,
  g: string,
  auteur: Auteur,
  avant: Operation,
  d: DonneesDepense,
  photo: ChangementPhoto = { action: 'aucun' },
): Promise<void> {
  const champs: DocumentData = {};
  for (const k of CHAMPS) {
    if (JSON.stringify(d[k]) !== JSON.stringify(avant[k] ?? null)) champs[k] = d[k];
  }
  if (photo.action === 'ajouter') champs.hasReceipt = true;
  if (photo.action === 'retirer') champs.hasReceipt = false;
  if (Object.keys(champs).length === 0 && photo.action !== 'remplacer') return Promise.resolve();
  const mods = Object.keys(champs).length > 0 ? [modificationAudit('operations', avant, champs, auteur)] : [];
  switch (photo.action) {
    case 'ajouter':
      return ecrire(db, g, auteur, mods, (b) => creerTicketDansLot(b, db, g, auteur, avant.id, photo.photo));
    case 'retirer':
      return ecrire(db, g, auteur, mods, (b) => supprimerTicketDansLot(b, db, g, avant.id));
    case 'remplacer': {
      const retrait = ecrire(db, g, auteur, [], (b) => supprimerTicketDansLot(b, db, g, avant.id));
      const creation = ecrire(db, g, auteur, mods, (b) => creerTicketDansLot(b, db, g, auteur, avant.id, photo.photo));
      return Promise.all([retrait, creation]).then(() => undefined);
    }
    default:
      return ecrire(db, g, auteur, mods);
  }
}

/** Suppression douce d'une opération (réversible). */
export function supprimerDepense(db: Firestore, g: string, auteur: Auteur, avant: Operation): Promise<void> {
  return ecrire(db, g, auteur, [suppressionDouce('operations', avant, auteur)]);
}

/** Désigne (ou retire) la personne qui tient la cagnotte : `groups.potHolderId` (un membre peut le faire). */
export function changerPorteur(db: Firestore, g: string, auteur: Auteur, groupe: GroupeLu, porteurId: string | null): Promise<void> {
  return ecrire(db, g, auteur, [modificationAudit('groups', { ...groupe, id: g }, { potHolderId: porteurId }, auteur)]);
}

/**
 * Enregistre une contribution des participants : UN versement (`operations`, type `versement`) par
 * participant, tous marqués du même `collecteId`, chacun avec son entrée d'historique (`write.ts`).
 * Écrits par lots de {@link VERSEMENTS_PAR_LOT} au plus.
 */
export function creerContribution(
  db: Firestore,
  g: string,
  auteur: Auteur,
  collecteId: string,
  lignes: readonly LigneContribution[],
  date: string,
  label: string,
): Promise<void> {
  const mods: Modification[] = lignes.map((l) => ({
    coll: 'operations',
    id: nouvelIdOperation(db, g),
    action: 'create',
    data: { ...donneesVersementContribution(l, date, label, collecteId), hasReceipt: false, clientCreatedAt: Date.now(), ...champsCreation(auteur) },
  }));
  const lots: Promise<void>[] = [];
  for (let i = 0; i < mods.length; i += VERSEMENTS_PAR_LOT) lots.push(ecrire(db, g, auteur, mods.slice(i, i + VERSEMENTS_PAR_LOT)));
  return Promise.all(lots).then(() => undefined);
}
