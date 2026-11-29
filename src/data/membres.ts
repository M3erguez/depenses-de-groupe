/**
 * Membres, familles et groupes réutilisables (architecture §2, étape 3).
 *
 * Toute écriture = document + entrée d'historique dans un même lot (`write.ts`),
 * champs d'audit et `rev + 1`. Les fonctions renvoient la promesse du lot : l'interface
 * ne l'attend PAS (hors ligne, elle ne se résout qu'à la synchronisation) et affiche un
 * message si elle est rejetée plus tard.
 */
import {
  collection,
  doc,
  getDocFromServer,
  serverTimestamp,
  FirestoreError,
  type DocumentData,
  type Firestore,
} from 'firebase/firestore';
import type { FamilyDoc, Id, MemberData, MemberDoc, Period, PresetDoc, WeightCenti, WithId } from '../calc/types';
import { champsCreation, champsModification, ecrire, type Auteur, type Modification } from './write';

export type Membre = WithId<MemberDoc>;
export type Famille = WithId<FamilyDoc>;
export type Preset = WithId<PresetDoc>;

/** Erreur de saisie avec un message prêt à afficher. */
export class ErreurMembres extends Error {}

/** Données d'un document sans son identifiant (ce qu'on garde dans l'historique). */
function sansId<T extends { id: string }>(d: T): DocumentData {
  const { id: _id, ...reste } = d;
  return reste;
}

function modification(coll: string, avant: WithId<{ rev: number }>, champs: DocumentData, auteur: Auteur, action: Modification['action'] = 'update'): Modification {
  return {
    coll,
    id: avant.id,
    action,
    data: { ...champs, ...champsModification(auteur, avant.rev) },
    before: sansId(avant),
    baseRev: avant.rev,
  };
}

function suppressionDouce(coll: string, avant: WithId<{ rev: number }>, auteur: Auteur): Modification {
  return modification(coll, avant, { deleted: true, deletedAt: serverTimestamp(), deletedBy: auteur.memberId }, auteur, 'delete');
}

// ------------------------------------------------------------------ membres

export interface NouveauMembre {
  name: string;
  weightCenti: WeightCenti;
  periods: Period[];
  order: number;
}

/** Ajoute un membre (par exemple sans téléphone). */
export function ajouterMembre(db: Firestore, g: string, auteur: Auteur, n: NouveauMembre): Promise<void> {
  const id = doc(collection(db, 'groups', g, 'members')).id;
  const data: MemberData = {
    name: n.name.trim(),
    weightCenti: n.weightCenti,
    familyId: null,
    periods: n.periods,
    removed: false,
    order: n.order,
  };
  return ecrire(db, g, auteur, [
    { coll: 'members', id, action: 'create', data: { ...data, ...champsCreation(auteur) } },
  ]);
}

export type ChampsMembre = Partial<Pick<MemberData, 'name' | 'weightCenti' | 'periods' | 'familyId' | 'removed'>>;

/** Modifie un membre (nom, part, périodes…). `avant` = dernier état lu (pour `rev` et l'historique). */
export function modifierMembre(db: Firestore, g: string, auteur: Auteur, avant: Membre, champs: ChampsMembre): Promise<void> {
  return ecrire(db, g, auteur, [modification('members', avant, champs, auteur)]);
}

/**
 * Retire (ou rétablit) un membre : réservé à l'organisateur (les règles refusent sinon).
 * Le membre reste dans les calculs (solde) mais n'est plus coché par défaut.
 */
export function retirerMembre(db: Firestore, g: string, auteur: Auteur, avant: Membre, removed = true): Promise<void> {
  return modifierMembre(db, g, auteur, avant, { removed });
}

// ------------------------------------------------------------------ familles

export interface ChampsFamille {
  name: string;
  referentId: Id;
  memberIds: Id[];
}

function verifierFamille(c: ChampsFamille): void {
  if (!c.name.trim()) throw new ErreurMembres('Indiquez le nom de la famille');
  if (c.memberIds.length === 0) throw new ErreurMembres('Choisissez au moins un membre');
  if (!c.memberIds.includes(c.referentId)) throw new ErreurMembres('Le référent doit faire partie de la famille');
}

/** Modifications des membres rattachés / détachés pour que `familyId` suive la sélection. */
function rattachements(f: Id, memberIds: readonly Id[], membres: readonly Membre[], auteur: Auteur): Modification[] {
  const out: Modification[] = [];
  for (const m of membres) {
    const veut = memberIds.includes(m.id);
    if (veut && m.familyId !== f) {
      if (m.familyId) throw new ErreurMembres(`${m.name} fait déjà partie d’une autre famille`);
      out.push(modification('members', m, { familyId: f }, auteur));
    } else if (!veut && m.familyId === f) {
      out.push(modification('members', m, { familyId: null }, auteur));
    }
  }
  return out;
}

/** Crée une famille et rattache ses membres (un membre = une seule famille), en un seul lot. */
export function creerFamille(db: Firestore, g: string, auteur: Auteur, c: ChampsFamille, membres: readonly Membre[]): Promise<void> {
  verifierFamille(c);
  const id = doc(collection(db, 'groups', g, 'families')).id;
  const mods: Modification[] = [
    { coll: 'families', id, action: 'create', data: { name: c.name.trim(), referentId: c.referentId, ...champsCreation(auteur) } },
    ...rattachements(id, c.memberIds, membres, auteur),
  ];
  return ecrire(db, g, auteur, mods);
}

/** Renomme / change le référent / change les membres d'une famille. */
export function modifierFamille(
  db: Firestore,
  g: string,
  auteur: Auteur,
  avant: Famille,
  c: ChampsFamille,
  membres: readonly Membre[],
): Promise<void> {
  verifierFamille(c);
  const mods: Modification[] = [
    modification('families', avant, { name: c.name.trim(), referentId: c.referentId }, auteur),
    ...rattachements(avant.id, c.memberIds, membres, auteur),
  ];
  return ecrire(db, g, auteur, mods);
}

/** Suppression douce d'une famille ; ses membres sont détachés (même lot). */
export function supprimerFamille(db: Firestore, g: string, auteur: Auteur, avant: Famille, membres: readonly Membre[]): Promise<void> {
  const mods: Modification[] = [
    suppressionDouce('families', avant, auteur),
    ...rattachements(avant.id, [], membres, auteur),
  ];
  return ecrire(db, g, auteur, mods);
}

// ------------------------------------------------------------------ groupes réutilisables

export interface ChampsPreset {
  name: string;
  memberIds: Id[];
}

function verifierPreset(c: ChampsPreset): void {
  if (!c.name.trim()) throw new ErreurMembres('Indiquez le nom du groupe');
  if (c.memberIds.length === 0) throw new ErreurMembres('Choisissez au moins un membre');
}

export function creerPreset(db: Firestore, g: string, auteur: Auteur, c: ChampsPreset): Promise<void> {
  verifierPreset(c);
  const id = doc(collection(db, 'groups', g, 'presets')).id;
  return ecrire(db, g, auteur, [
    { coll: 'presets', id, action: 'create', data: { name: c.name.trim(), memberIds: c.memberIds, ...champsCreation(auteur) } },
  ]);
}

export function modifierPreset(db: Firestore, g: string, auteur: Auteur, avant: Preset, c: ChampsPreset): Promise<void> {
  verifierPreset(c);
  return ecrire(db, g, auteur, [modification('presets', avant, { name: c.name.trim(), memberIds: c.memberIds }, auteur)]);
}

export function supprimerPreset(db: Firestore, g: string, auteur: Auteur, avant: Preset): Promise<void> {
  return ecrire(db, g, auteur, [suppressionDouce('presets', avant, auteur)]);
}

// ------------------------------------------------------------------ téléphone et erreurs

const DELAI_PIN_MS = 8000;

/**
 * Le membre a-t-il un téléphone ? Les règles n'autorisent que la lecture d'un code ABSENT :
 * lecture réussie = pas de code = sans téléphone ; lecture refusée = code présent = a un téléphone.
 * `null` si on ne peut pas savoir (hors ligne, délai dépassé).
 */
export async function aUnTelephone(db: Firestore, g: string, m: Id): Promise<boolean | null> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<null>((r) => {
    minuteur = setTimeout(() => r(null), DELAI_PIN_MS);
  });
  try {
    const lecture = getDocFromServer(doc(db, 'groups', g, 'pins', m)).then((s) => s.exists());
    return await Promise.race([lecture, delai]);
  } catch (e) {
    const code = e instanceof FirestoreError ? e.code : (e as { code?: string } | null)?.code;
    return code === 'permission-denied' ? true : null;
  } finally {
    clearTimeout(minuteur);
  }
}

/** Message affiché quand une écriture est rejetée (immédiatement ou à la synchronisation). */
export function messageRefus(e: unknown): string {
  if (e instanceof ErreurMembres) return e.message;
  const code = e instanceof FirestoreError ? e.code : (e as { code?: string } | null)?.code;
  if (code === 'permission-denied') {
    return 'Modification refusée : le groupe est clos ou cette action est réservée à l’organisateur. Elle a été annulée.';
  }
  return 'Modification non enregistrée : réessayez.';
}
