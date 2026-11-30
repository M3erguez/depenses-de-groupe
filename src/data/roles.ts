/**
 * Rôles et réglages du groupe (architecture §2, étape 10) : co-organisateurs, retrait d'un membre
 * avec révocation de ses téléphones, lien d'invitation, réinitialisation du code à 4 chiffres,
 * renommage et suppression du groupe.
 *
 * Les actions d'organisateur exigent une connexion (lecture sur le serveur, délai) : hors ligne,
 * elles échouent avec « Connexion Internet nécessaire ». Seul le renommage fonctionne hors ligne
 * (comme les autres modifications : il est mis en file).
 */
import {
  arrayRemove,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  FirestoreError,
  type Firestore,
  type DocumentReference,
} from 'firebase/firestore';
import type { GroupDoc, Id } from '../calc/types';
import { genererCodeInvitation } from './codes';
import { enLigne, ErreurInscription } from './inscription';
import type { Membre } from './membres';
import { ecrire, modificationAudit, type Auteur } from './write';

/** Erreur avec un message prêt à afficher. */
export class ErreurRoles extends Error {}

export const MSG_CONNEXION = 'Connexion Internet nécessaire';
export const MSG_DERNIER_ORGANISATEUR = 'Il faut toujours au moins un organisateur';
export const TAILLE_LOT = 400;

function codeErreur(e: unknown): string | undefined {
  return e instanceof FirestoreError ? e.code : (e as { code?: string } | null)?.code;
}

/** Texte affiché pour une action d'organisateur qui échoue. */
export function messageErreurRoles(e: unknown): string {
  if (e instanceof ErreurRoles || e instanceof ErreurInscription) return e.message;
  const c = codeErreur(e);
  if (c === 'permission-denied') return 'Action refusée : elle est réservée aux organisateurs (ou le groupe a changé). Réessayez.';
  if (c === 'unavailable' || c === 'deadline-exceeded') return MSG_CONNEXION;
  return 'Action impossible, réessayez';
}

/** Écrit « en ligne » : jamais de mise en file silencieuse pour une action d'organisateur. */
function enLigneObligatoire<T>(p: Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.reject(new ErreurRoles(MSG_CONNEXION));
  return enLigne(p, MSG_CONNEXION);
}

// ------------------------------------------------------------------ organisateurs (logique pure)

/** Ajoute un co-organisateur (sans doublon). */
export function ajouterOrganisateur(organisateurs: readonly Id[], id: Id): Id[] {
  return organisateurs.includes(id) ? [...organisateurs] : [...organisateurs, id];
}

/** Retire un organisateur : il en reste toujours au moins un. */
export function retirerOrganisateur(organisateurs: readonly Id[], id: Id): Id[] {
  const reste = organisateurs.filter((o) => o !== id);
  if (reste.length === 0) throw new ErreurRoles(MSG_DERNIER_ORGANISATEUR);
  return reste;
}

/** « Transmettre mon rôle » : `de` laisse sa place à `vers` (déjà organisateur : `de` se retire simplement). */
export function transmettreRole(organisateurs: readonly Id[], de: Id, vers: Id): Id[] {
  if (de === vers) throw new ErreurRoles('Choisissez une autre personne');
  return retirerOrganisateur(ajouterOrganisateur(organisateurs, vers), de);
}

/** Membres qu'on peut nommer co-organisateur : présents, pas déjà organisateurs. */
export function candidatsOrganisateur(membres: readonly Membre[], organisateurs: readonly Id[]): Membre[] {
  return membres.filter((m) => !m.removed && !organisateurs.includes(m.id));
}

/**
 * Un téléphone révoqué ne se rétablit seul que si son membre n'est pas retiré (sinon un membre
 * retiré retrouverait l'accès) : pour lui, « Rétablir » le membre dans l'onglet Membres.
 */
export function peutRetablirTelephone(membres: readonly Membre[], memberId: Id | null): boolean {
  return memberId === null || membres.some((m) => m.id === memberId && !m.removed);
}

/** Un membre organisateur ne peut pas être retiré du groupe : d'abord lui retirer son rôle. */
export function peutRetirerMembre(organisateurs: readonly Id[], id: Id): boolean {
  return !organisateurs.includes(id);
}

const DEUX = (n: number) => String(n).padStart(2, '0');

/** « aujourd’hui à 14:30 », « hier à 09:05 », « le 12/11 à 14:30 », « jamais ouvert ». */
export function libelleVisite(ms: number | null, maintenant: number = Date.now()): string {
  if (ms === null) return 'pas encore ouvert';
  const d = new Date(ms);
  const heure = `${DEUX(d.getHours())}:${DEUX(d.getMinutes())}`;
  const debutJour = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const ecart = Math.round((debutJour(new Date(maintenant)) - debutJour(d)) / 86_400_000);
  if (ecart === 0) return `aujourd’hui à ${heure}`;
  if (ecart === 1) return `hier à ${heure}`;
  return `le ${DEUX(d.getDate())}/${DEUX(d.getMonth() + 1)} à ${heure}`;
}

/** Le texte tapé correspond-il au nom du séjour (seconde confirmation de la suppression) ? */
export function nomConfirme(saisie: string, nomSejour: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr-FR');
  return norm(nomSejour) !== '' && norm(saisie) === norm(nomSejour);
}

/** Découpe en lots d'au plus `taille` éléments. */
export function decouper<T>(elements: readonly T[], taille: number = TAILLE_LOT): T[][] {
  const lots: T[][] = [];
  for (let i = 0; i < elements.length; i += taille) lots.push(elements.slice(i, i + taille));
  return lots;
}

// ------------------------------------------------------------------ organisateurs (écritures)

/** Enregistre la nouvelle liste d'organisateurs (au moins un), avec historique. */
export async function definirOrganisateurs(
  db: Firestore,
  g: string,
  auteur: Auteur,
  groupe: GroupDoc,
  organisateurs: readonly Id[],
): Promise<void> {
  if (organisateurs.length === 0) throw new ErreurRoles(MSG_DERNIER_ORGANISATEUR);
  await enLigneObligatoire(ecrire(db, g, auteur, [modificationAudit('groups', { ...groupe, id: g }, { organizers: [...organisateurs] }, auteur)]));
}

/** Renomme le séjour (tous les membres tant qu'il est ouvert) : écriture normale, possible hors ligne. */
export function renommerSejour(db: Firestore, g: string, auteur: Auteur, groupe: GroupDoc, nom: string): Promise<void> {
  const n = nom.trim();
  if (!n) throw new ErreurRoles('Indiquez le nom du séjour');
  if (n.length > 60) throw new ErreurRoles('Le nom du séjour ne doit pas dépasser 60 caractères');
  return ecrire(db, g, auteur, [modificationAudit('groups', { ...groupe, id: g }, { name: n }, auteur)]);
}

// ------------------------------------------------------------------ membres et téléphones

/** Téléphones rattachés à un membre (lecture sur le serveur, réservée à l'organisateur). */
async function telephonesDuMembre(db: Firestore, g: string, m: Id) {
  const s = await enLigneObligatoire(getDocsFromServer(query(collection(db, 'groups', g, 'devices'), where('memberId', '==', m))));
  return s.docs;
}

/**
 * Retire un membre ET révoque ses téléphones, dans le même lot. Renvoie le nombre de téléphones
 * révoqués. Le membre reste dans les calculs (solde).
 */
export async function retirerMembreEtTelephones(db: Firestore, g: string, auteur: Auteur, membre: Membre): Promise<number> {
  const aRevoquer = (await telephonesDuMembre(db, g, membre.id)).filter((d) => d.data().revoked !== true);
  await enLigneObligatoire(
    ecrire(db, g, auteur, [modificationAudit('members', membre, { removed: true }, auteur)], (lot) => {
      for (const d of aRevoquer) lot.update(d.ref, { revoked: true });
    }),
  );
  return aRevoquer.length;
}

/** Rétablit un membre et rend l'accès à ses téléphones (y compris ceux révoqués à la main). */
export async function retablirMembreEtTelephones(db: Firestore, g: string, auteur: Auteur, membre: Membre): Promise<number> {
  const revoques = (await telephonesDuMembre(db, g, membre.id)).filter((d) => d.data().revoked === true);
  await enLigneObligatoire(
    ecrire(db, g, auteur, [modificationAudit('members', membre, { removed: false }, auteur)], (lot) => {
      for (const d of revoques) lot.update(d.ref, { revoked: false });
    }),
  );
  return revoques.length;
}

/** Révoque (ou rétablit) un téléphone : il ne lit plus rien du groupe. */
export async function revoquerTelephone(db: Firestore, g: string, uid: string, revoque = true): Promise<void> {
  await enLigneObligatoire(updateDoc(doc(db, 'groups', g, 'devices', uid), { revoked: revoque }));
}

/**
 * Réinitialise le code à 4 chiffres d'un membre : `pins/{m}` est supprimé. Ses téléphones déjà
 * rattachés continuent de fonctionner ; sur un NOUVEAU téléphone, il en crée un nouveau.
 */
export async function reinitialiserCode(db: Firestore, g: string, m: Id): Promise<void> {
  await enLigneObligatoire(deleteDoc(doc(db, 'groups', g, 'pins', m)));
}

// ------------------------------------------------------------------ lien d'invitation

/**
 * Nouveau lien : nouvelle invitation active, ancienne désactivée, `groups.inviteCode` mis à jour,
 * en un seul lot. Les téléphones déjà admis restent admis. Renvoie le nouveau code.
 */
/**
 * Document du groupe relu sur le serveur : le code d'invitation affiché peut dater (un autre
 * organisateur vient de changer le lien) ; désactiver un code périmé laisserait le vrai actif.
 */
async function groupeServeur(db: Firestore, g: string, groupe: GroupDoc): Promise<GroupDoc> {
  const s = await enLigneObligatoire(getDocFromServer(doc(db, 'groups', g)));
  return s.exists() ? (s.data() as GroupDoc) : groupe;
}

export async function changerLien(db: Firestore, g: string, auteur: Auteur, groupeAffiche: GroupDoc): Promise<string> {
  const groupe = await groupeServeur(db, g, groupeAffiche);
  const nouveau = genererCodeInvitation();
  const ancienne = doc(db, 'invites', groupe.inviteCode);
  const existe = (await enLigneObligatoire(getDocFromServer(ancienne))).exists();
  await enLigneObligatoire(
    ecrire(db, g, auteur, [modificationAudit('groups', { ...groupe, id: g }, { inviteCode: nouveau }, auteur)], (lot) => {
      lot.set(doc(db, 'invites', nouveau), { groupId: g, active: true, createdAt: serverTimestamp() });
      if (existe) lot.update(ancienne, { active: false });
    }),
  );
  return nouveau;
}

/** Désactive (ou réactive) le lien d'invitation actuel. */
export async function definirLienActif(db: Firestore, code: string, actif: boolean): Promise<void> {
  await enLigneObligatoire(updateDoc(doc(db, 'invites', code), { active: actif }));
}

// ------------------------------------------------------------------ suppression du groupe

/** Passe le groupe en « suppression » (lecture seule) et désactive l'invitation, dans le même lot. */
export async function demarrerSuppression(db: Firestore, g: string, groupeAffiche: GroupDoc): Promise<void> {
  const groupe = await groupeServeur(db, g, groupeAffiche);
  const invitation = doc(db, 'invites', groupe.inviteCode);
  const existe = (await enLigneObligatoire(getDocFromServer(invitation))).exists();
  const lot = writeBatch(db);
  lot.update(doc(db, 'groups', g), {
    status: 'suppression',
    updatedAt: serverTimestamp(),
    rev: groupe.rev + 1,
  });
  if (existe) lot.update(invitation, { active: false });
  await enLigneObligatoire(lot.commit());
}

export interface Progression {
  etape: string;
  /** Documents supprimés jusqu'ici. */
  supprimes: number;
}

/** Supprime les références par lots d'au plus 400. */
async function supprimerParLots(db: Firestore, refs: readonly DocumentReference[], apres?: (n: number) => void): Promise<void> {
  for (const morceau of decouper(refs)) {
    const lot = writeBatch(db);
    for (const r of morceau) lot.delete(r);
    await enLigneObligatoire(lot.commit());
    apres?.(morceau.length);
  }
}

/** Supprime une sous-collection entière, 400 documents à la fois, jusqu'à ce qu'elle soit vide. */
async function viderCollection(db: Firestore, g: string, nom: string, apres?: (n: number) => void, taille = TAILLE_LOT): Promise<void> {
  for (;;) {
    const s = await enLigneObligatoire(getDocsFromServer(query(collection(db, 'groups', g, nom), limit(taille))));
    if (s.empty) return;
    await supprimerParLots(db, s.docs.map((d) => d.ref), apres);
  }
}

/**
 * Purge côté client d'un groupe en 'suppression' (les règles ne l'acceptent que pour un
 * organisateur). Reprenable : chaque étape relit le serveur et ne supprime que ce qui reste.
 * Ordre : tickets, codes, historique, opérations, virements, groupes réutilisables, familles,
 * membres, téléphones (le sien en dernier), puis, dans un dernier lot, son téléphone, le document
 * du groupe et le retrait du groupe de « Mes groupes ».
 */
export async function purgerGroupe(db: Firestore, g: string, monUid: string, progression?: (p: Progression) => void): Promise<void> {
  let supprimes = 0;
  const suivre = (etape: string) => (n: number) => {
    supprimes += n;
    progression?.({ etape, supprimes });
  };
  const annoncer = (etape: string) => progression?.({ etape, supprimes });

  // Tickets (documents de même identifiant que leur dépense) : avant les dépenses.
  annoncer('Tickets');
  const operations = await enLigneObligatoire(getDocsFromServer(collection(db, 'groups', g, 'operations')));
  const tickets = operations.docs.filter((d) => d.data().hasReceipt === true).map((d) => doc(db, 'groups', g, 'receipts', d.id));
  await supprimerParLots(db, tickets, suivre('Tickets'));
  // Photos restantes sans dépense « hasReceipt » (créées à part) : lues par petits paquets
  // (jusqu'à 900 Ko chacune) ; d'ordinaire il n'y en a aucune et une seule lecture vide suffit.
  await viderCollection(db, g, 'receipts', suivre('Tickets'), 20);

  // Codes à 4 chiffres (non listables) : un par membre, avant les membres.
  annoncer('Codes');
  const membres = await enLigneObligatoire(getDocsFromServer(collection(db, 'groups', g, 'members')));
  await supprimerParLots(db, membres.docs.map((d) => doc(db, 'groups', g, 'pins', d.id)), suivre('Codes'));

  for (const [nom, etape] of [
    ['history', 'Historique'],
    ['operations', 'Dépenses'],
    ['settlements', 'Virements'],
    ['presets', 'Groupes réutilisables'],
    ['families', 'Familles'],
    ['members', 'Membres'],
  ] as const) {
    annoncer(etape);
    await viderCollection(db, g, nom, suivre(etape));
  }

  // Autres téléphones d'abord : le sien sert aux règles jusqu'au dernier lot.
  annoncer('Téléphones');
  const telephones = await enLigneObligatoire(getDocsFromServer(collection(db, 'groups', g, 'devices')));
  await supprimerParLots(db, telephones.docs.filter((d) => d.id !== monUid).map((d) => d.ref), suivre('Téléphones'));

  annoncer('Groupe');
  const dernier = writeBatch(db);
  dernier.delete(doc(db, 'groups', g, 'devices', monUid));
  dernier.delete(doc(db, 'groups', g));
  dernier.set(doc(db, 'users', monUid), { groups: arrayRemove(g) }, { merge: true });
  await enLigneObligatoire(dernier.commit());
  progression?.({ etape: 'Terminé', supprimes: supprimes + 2 });
}
