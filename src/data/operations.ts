/**
 * Écriture des dépenses (type `depense`, architecture §2 `operations`) : document + historique
 * dans un même lot (`write.ts`). Les promesses ne sont PAS attendues par l'interface (hors ligne).
 */
import { collection, doc, type DocumentData, type Firestore } from 'firebase/firestore';
import type { Category, GroupDoc } from '../calc/types';
import { CATEGORIES_PAR_DEFAUT, doitEcrireCategories, type DonneesDepense, type Operation } from './depenses';
import { champsCreation, ecrire, modificationAudit, suppressionDouce, type Auteur, type Modification } from './write';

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
): Promise<void> {
  const mods: Modification[] = [
    {
      coll: 'operations',
      id,
      action: 'create',
      data: { ...d, hasReceipt: false, clientCreatedAt: Date.now(), ...champsCreation(auteur) },
    },
  ];
  const cats = categoriesParDefaut(g, groupe, auteur);
  if (cats) mods.push(cats);
  return ecrire(db, g, auteur, mods);
}

const CHAMPS: Array<keyof DonneesDepense> = ['type', 'amountCents', 'date', 'label', 'categoryId', 'payers', 'beneficiaries', 'from', 'to', 'subtype'];

/** Modifie une dépense (`avant` = dernier état lu). Rien n'est écrit si rien n'a changé. */
export function modifierDepense(db: Firestore, g: string, auteur: Auteur, avant: Operation, d: DonneesDepense): Promise<void> {
  const champs: DocumentData = {};
  for (const k of CHAMPS) {
    if (JSON.stringify(d[k]) !== JSON.stringify(avant[k] ?? null)) champs[k] = d[k];
  }
  if (Object.keys(champs).length === 0) return Promise.resolve();
  return ecrire(db, g, auteur, [modificationAudit('operations', avant, champs, auteur)]);
}

/** Suppression douce d'une opération (réversible). */
export function supprimerDepense(db: Firestore, g: string, auteur: Auteur, avant: Operation): Promise<void> {
  return ecrire(db, g, auteur, [suppressionDouce('operations', avant, auteur)]);
}

/** Désigne (ou retire) la personne qui tient la cagnotte : `groups.potHolderId` (un membre peut le faire). */
export function changerPorteur(db: Firestore, g: string, auteur: Auteur, groupe: GroupeLu, porteurId: string | null): Promise<void> {
  return ecrire(db, g, auteur, [modificationAudit('groups', { ...groupe, id: g }, { potHolderId: porteurId }, auteur)]);
}
