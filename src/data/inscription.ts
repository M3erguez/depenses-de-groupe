/**
 * Groupes et accès (architecture §2 « Inscription ») : création d'un groupe,
 * invitation, rejoindre, choix du nom et rattachement par code à 4 chiffres.
 *
 * Toutes les fonctions reçoivent l'instance Firestore : elles servent à la fois
 * à l'application et aux tests des règles (émulateur).
 */
import {
  arrayUnion,
  collection,
  doc,
  getDocFromServer,
  serverTimestamp,
  updateDoc,
  writeBatch,
  FirestoreError,
  type Firestore,
} from 'firebase/firestore';
import { genererCodeInvitation, hacherPin } from './codes';
import { aujourdhui } from './dates';
import { ajouterAuLot, champsCreation, type Auteur } from './write';

/** Erreur avec un message prêt à afficher. */
export class ErreurInscription extends Error {}

export const MSG_HORS_LIGNE = 'Connexion Internet nécessaire pour rejoindre un groupe';
export const MSG_HORS_LIGNE_CREATION = 'Connexion Internet nécessaire pour créer un groupe';
export const MSG_CODE_INCORRECT = 'Code incorrect';
export const MSG_INVITE_INCONNUE = 'Code d’invitation inconnu';
export const MSG_INVITE_DESACTIVEE = 'Lien d’invitation désactivé';
export const MSG_TELEPHONE_RETIRE = 'Ce téléphone a été retiré du groupe';
export const MSG_GROUPE_CLOS = 'Le séjour est clôturé : impossible d’ajouter un membre';
export const MSG_GROUPE_SUPPRESSION = 'Le séjour est en cours de suppression : impossible d’ajouter un membre';

/** Message à afficher quand on ne peut pas ajouter de membre à un groupe qui n'est plus ouvert (sinon null). */
export function messageAjoutImpossible(statut: string | undefined): string | null {
  if (statut === 'clos') return MSG_GROUPE_CLOS;
  if (statut === 'suppression') return MSG_GROUPE_SUPPRESSION;
  return null;
}

const DELAI_MS = 20000;

function code(e: unknown): string | undefined {
  return e instanceof FirestoreError ? e.code : (e as { code?: string } | null)?.code;
}

/** Attend une promesse « en ligne » : au-delà du délai, on considère la connexion absente. */
export async function enLigne<T>(p: Promise<T>, msgHorsLigne = MSG_HORS_LIGNE): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<never>((_, rej) => {
    minuteur = setTimeout(() => rej(new ErreurInscription(msgHorsLigne)), DELAI_MS);
  });
  try {
    return await Promise.race([p, delai]);
  } catch (e) {
    if (code(e) === 'unavailable' || code(e) === 'deadline-exceeded') throw new ErreurInscription(msgHorsLigne);
    throw e;
  } finally {
    clearTimeout(minuteur);
  }
}

function refTelephone(db: Firestore, g: string, uid: string) {
  return doc(db, 'groups', g, 'devices', uid);
}

/** Données du membre créé à l'inscription. */
export function nouveauMembre(nom: string, weightCenti: number, order: number, auteur: Auteur) {
  return {
    name: nom.trim(),
    weightCenti,
    familyId: null,
    // Présent dès aujourd'hui, sans date de départ (modifiable dans l'écran Membres).
    periods: [{ from: aujourdhui(), to: null }],
    removed: false,
    order,
    ...champsCreation(auteur),
  };
}

export interface NouveauGroupe {
  nomSejour: string;
  nomOrganisateur: string;
  pin: string;
  /** Part par défaut de l'organisateur, en centièmes (100 = 1 part). */
  weightCenti: number;
}

/**
 * Crée un groupe en DEUX lots (limite des appels `get` des règles) :
 * 1. groupe + téléphone du créateur + membre + code à 4 chiffres (+ historique, + index personnel) ;
 * 2. invitation + vidage du pinHash du téléphone.
 */
export async function creerGroupe(
  db: Firestore,
  uid: string,
  n: NouveauGroupe,
): Promise<{ groupId: string; inviteCode: string; memberId: string }> {
  const g = doc(collection(db, 'groups')).id;
  const m = doc(collection(db, 'groups', g, 'members')).id;
  const inviteCode = genererCodeInvitation();
  const pinHash = await hacherPin(g, m, n.pin);
  const auteur: Auteur = { memberId: m, uid };

  const lot1 = writeBatch(db);
  lot1.set(doc(db, 'groups', g, 'pins', m), { pinHash, createdAt: serverTimestamp() });
  lot1.set(refTelephone(db, g, uid), {
    inviteCode,
    memberId: m,
    pinHash,
    revoked: false,
    createdAt: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
  });
  ajouterAuLot(lot1, db, g, auteur, {
    coll: 'groups',
    id: g,
    action: 'create',
    data: {
      name: n.nomSejour.trim(),
      createdAt: serverTimestamp(),
      createdByUid: uid,
      organizers: [m],
      status: 'ouvert',
      inviteCode,
      categories: [],
      potHolderId: null,
      potDecision: null,
      closedAt: null,
      closedBy: null,
      schemaVersion: 1,
      updatedAt: serverTimestamp(),
      updatedBy: m,
      updatedByUid: uid,
      rev: 1,
    },
  });
  ajouterAuLot(lot1, db, g, auteur, {
    coll: 'members',
    id: m,
    action: 'create',
    data: nouveauMembre(n.nomOrganisateur, n.weightCenti, 0, auteur),
  });
  lot1.set(doc(db, 'users', uid), { groups: arrayUnion(g) }, { merge: true });
  await enLigne(lot1.commit(), MSG_HORS_LIGNE_CREATION);

  const lot2 = writeBatch(db);
  lot2.set(doc(db, 'invites', inviteCode), { groupId: g, active: true, createdAt: serverTimestamp() });
  lot2.update(refTelephone(db, g, uid), { pinHash: null });
  await enLigne(lot2.commit(), MSG_HORS_LIGNE_CREATION);

  return { groupId: g, inviteCode, memberId: m };
}

/** Lit l'invitation sur le serveur et renvoie le groupe visé. */
export async function lireInvitation(db: Firestore, inviteCode: string): Promise<string> {
  const snap = await enLigne(getDocFromServer(doc(db, 'invites', inviteCode)));
  if (!snap.exists()) throw new ErreurInscription(MSG_INVITE_INCONNUE);
  const d = snap.data();
  if (d.active !== true) throw new ErreurInscription(MSG_INVITE_DESACTIVEE);
  return d.groupId as string;
}

/**
 * Inscrit ce téléphone dans le groupe (document `devices/{uid}`, membre non choisi)
 * et l'ajoute à l'index personnel « Mes groupes ». Sans effet si le téléphone est déjà inscrit.
 * Renvoie le membre déjà rattaché, ou null.
 */
export async function inscrireTelephone(
  db: Firestore,
  uid: string,
  g: string,
  inviteCode: string,
): Promise<{ memberId: string | null }> {
  const ref = refTelephone(db, g, uid);
  const existant = await enLigne(getDocFromServer(ref));
  if (existant.exists()) {
    const d = existant.data();
    if (d.revoked) throw new ErreurInscription(MSG_TELEPHONE_RETIRE);
    return { memberId: (d.memberId as string | null) ?? null };
  }
  const lot = writeBatch(db);
  lot.set(ref, {
    inviteCode,
    memberId: null,
    pinHash: null,
    revoked: false,
    createdAt: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
  });
  lot.set(doc(db, 'users', uid), { groups: arrayUnion(g) }, { merge: true });
  try {
    await enLigne(lot.commit());
  } catch (e) {
    if (code(e) === 'permission-denied') throw new ErreurInscription(MSG_INVITE_DESACTIVEE);
    throw e;
  }
  return { memberId: null };
}

/** Rejoindre en une fois : invitation → inscription du téléphone. */
export async function rejoindre(
  db: Firestore,
  uid: string,
  inviteCode: string,
): Promise<{ groupId: string; memberId: string | null }> {
  const groupId = await lireInvitation(db, inviteCode);
  const { memberId } = await inscrireTelephone(db, uid, groupId, inviteCode);
  return { groupId, memberId };
}

/**
 * Le membre a-t-il déjà un code à 4 chiffres ? Les règles n'autorisent que la lecture
 * d'un code ABSENT : un refus signifie donc « code existant, à saisir ».
 */
export async function etatCode(db: Firestore, g: string, m: string): Promise<'a-creer' | 'a-saisir'> {
  try {
    const snap = await enLigne(getDocFromServer(doc(db, 'groups', g, 'pins', m)));
    return snap.exists() ? 'a-saisir' : 'a-creer';
  } catch (e) {
    if (code(e) === 'permission-denied') return 'a-saisir';
    throw e;
  }
}

/** Vide le pinHash du téléphone une fois rattaché. */
async function viderPin(db: Firestore, uid: string, g: string): Promise<void> {
  await enLigne(updateDoc(refTelephone(db, g, uid), { pinHash: null }));
}

/** Rattache ce téléphone à un membre existant qui a déjà un code. */
export async function rattacherAvecCode(db: Firestore, uid: string, g: string, m: string, pin: string): Promise<void> {
  const pinHash = await hacherPin(g, m, pin);
  try {
    await enLigne(updateDoc(refTelephone(db, g, uid), { memberId: m, pinHash }));
  } catch (e) {
    if (code(e) === 'permission-denied') throw new ErreurInscription(MSG_CODE_INCORRECT);
    throw e;
  }
  await viderPin(db, uid, g);
}

/** Rattache ce téléphone à un membre existant SANS code : crée le code dans le même lot. */
export async function rattacherNouveauCode(db: Firestore, uid: string, g: string, m: string, pin: string): Promise<void> {
  const pinHash = await hacherPin(g, m, pin);
  const lot = writeBatch(db);
  lot.set(doc(db, 'groups', g, 'pins', m), { pinHash, createdAt: serverTimestamp() });
  lot.update(refTelephone(db, g, uid), { memberId: m, pinHash });
  try {
    await enLigne(lot.commit());
  } catch (e) {
    // Quelqu'un a créé le code entre-temps : il faut le saisir.
    if (code(e) === 'permission-denied') throw new ErreurInscription('Ce nom a déjà un code : saisissez-le');
    throw e;
  }
  await viderPin(db, uid, g);
}

/** « Je ne suis pas dans la liste » : crée le membre, son code et rattache le téléphone (un lot). */
export async function ajouterMoi(
  db: Firestore,
  uid: string,
  g: string,
  nom: string,
  pin: string,
  order: number,
  weightCenti = 100,
): Promise<string> {
  const m = doc(collection(db, 'groups', g, 'members')).id;
  const pinHash = await hacherPin(g, m, pin);
  const auteur: Auteur = { memberId: m, uid };
  const lot = writeBatch(db);
  ajouterAuLot(lot, db, g, auteur, {
    coll: 'members',
    id: m,
    action: 'create',
    data: nouveauMembre(nom, weightCenti, order, auteur),
  });
  lot.set(doc(db, 'groups', g, 'pins', m), { pinHash, createdAt: serverTimestamp() });
  lot.update(refTelephone(db, g, uid), { memberId: m, pinHash });
  try {
    await enLigne(lot.commit());
  } catch (e) {
    // Refus des règles : le plus souvent, le séjour a été clôturé (ou est en cours de suppression).
    if (code(e) === 'permission-denied') {
      let statut: string | undefined;
      try {
        statut = (await getDocFromServer(doc(db, 'groups', g))).data()?.status as string | undefined;
      } catch {
        /* statut inconnu : on garde l'erreur d'origine */
      }
      const msg = messageAjoutImpossible(statut);
      if (msg) throw new ErreurInscription(msg);
    }
    throw e;
  }
  await viderPin(db, uid, g);
  return m;
}
