/**
 * Tests des règles Firestore (architecture §3 et §5 « Règles ») contre l'émulateur.
 * Lancement : `npm run test:rules` (démarre l'émulateur via `firebase emulators:exec`).
 *
 * Les parcours d'inscription utilisent les VRAIES fonctions de `src/data/inscription.ts`
 * (mêmes lots que l'application).
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  Timestamp,
  where,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  ajouterMoi,
  creerGroupe,
  etatCode,
  inscrireTelephone,
  rattacherAvecCode,
  rattacherNouveauCode,
  rejoindre,
  MSG_CODE_INCORRECT,
  MSG_INVITE_DESACTIVEE,
  MSG_INVITE_INCONNUE,
} from '../src/data/inscription';
import { genererCodeInvitation, hacherPin } from '../src/data/codes';
import { ajouterAuLot, champsCreation, champsModification } from '../src/data/write';
import {
  ajouterMembre,
  aUnTelephone,
  creerFamille,
  creerPreset,
  modifierFamille,
  modifierMembre,
  modifierPreset,
  retirerMembre,
  supprimerFamille,
  supprimerPreset,
  type Famille,
  type Membre,
  type Preset,
} from '../src/data/membres';
import { aujourdhui } from '../src/data/dates';
import { CATEGORIES_PAR_DEFAUT, type DonneesDepense, type Operation } from '../src/data/depenses';
import { changerPorteur, creerContribution, creerDepense, modifierDepense, nouvelIdOperation, supprimerDepense } from '../src/data/operations';
import { creerTicketDansLot, refTicket, supprimerTicketDansLot, lireTicket } from '../src/data/tickets';
import type { PhotoCompressee } from '../src/data/photo';
import { donneesReglement } from '../src/data/cagnotte';
import { marquerVuServeur, restaurer, restaurerFamille, revenirAVersion } from '../src/data/versions';
import { detecterConflits, type EntreeHistorique } from '../src/data/historique';
import {
  apercuCloture,
  cocherVirement,
  ecrireLots,
  nbEcritures,
  operationsPourCloture,
  planFigeCoherent,
  prefixeResteCagnotte,
  preparerCloture,
  preparerReouverture,
  separerOrphelines,
  type Virement,
} from '../src/data/cloture';
import {
  ajouterOrganisateur,
  changerLien,
  definirLienActif,
  definirOrganisateurs,
  demarrerSuppression,
  purgerGroupe,
  reinitialiserCode,
  renommerSejour,
  retablirMembreEtTelephones,
  retirerMembreEtTelephones,
  retirerOrganisateur,
  revoquerTelephone,
  transmettreRole,
} from '../src/data/roles';
import { MSG_GROUPE_CLOS, MSG_TELEPHONE_RETIRE } from '../src/data/inscription';
import type { GroupDoc } from '../src/calc/types';
import { computeBalances, settlementEntities, type CalcInput, type MemberInput, type OperationInput } from '../src/calc';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-depenses-de-groupe',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
});

/** Firestore d'un téléphone (uid anonyme). Instance compat : acceptée par l'API modulaire. */
function tel(uid: string): Firestore {
  return env.authenticatedContext(uid).firestore() as unknown as Firestore;
}
function anonyme(): Firestore {
  return env.unauthenticatedContext().firestore() as unknown as Firestore;
}
/** Lecture/écriture sans règles (mise en place des cas). */
async function admin<T>(f: (db: Firestore) => Promise<T>): Promise<T> {
  let r!: T;
  await env.withSecurityRulesDisabled(async (ctx) => {
    r = await f(ctx.firestore() as unknown as Firestore);
  });
  return r;
}

const PIN_ALICE = '1234';

/** Alice crée « Vacances » ; Bruno rejoint et se rattache comme nouveau membre. */
async function groupeAvecBruno() {
  const alice = tel('alice');
  const bruno = tel('bruno');
  const { groupId: g, inviteCode, memberId: mAlice } = await creerGroupe(alice, 'alice', {
    nomSejour: 'Vacances',
    nomOrganisateur: 'Alice',
    pin: PIN_ALICE,
    weightCenti: 100,
  });
  await rejoindre(bruno, 'bruno', inviteCode);
  const mBruno = await ajouterMoi(bruno, 'bruno', g, 'Bruno', '5678', 1);
  return { alice, bruno, g, inviteCode, mAlice, mBruno };
}

function membreModifie(base: Record<string, unknown>, memberId: string, uid: string, extra: Record<string, unknown>) {
  return { ...base, ...extra, ...champsModification({ memberId, uid }, (base.rev as number) ?? 1) };
}

describe('création de groupe (deux lots)', () => {
  it('crée groupe, téléphone, membre, code, historique, index personnel puis invitation', async () => {
    const alice = tel('alice');
    const r = await creerGroupe(alice, 'alice', {
      nomSejour: 'Vacances',
      nomOrganisateur: 'Alice',
      pin: PIN_ALICE,
      weightCenti: 50,
    });
    await admin(async (db) => {
      const g = (await getDoc(doc(db, 'groups', r.groupId))).data()!;
      expect(g.name).toBe('Vacances');
      expect(g.organizers).toEqual([r.memberId]);
      expect(g.inviteCode).toBe(r.inviteCode);
      const m = (await getDoc(doc(db, 'groups', r.groupId, 'members', r.memberId))).data()!;
      expect(m.name).toBe('Alice');
      expect(m.weightCenti).toBe(50);
      const d = (await getDoc(doc(db, 'groups', r.groupId, 'devices', 'alice'))).data()!;
      expect(d.memberId).toBe(r.memberId);
      expect(d.pinHash).toBeNull();
      const inv = (await getDoc(doc(db, 'invites', r.inviteCode))).data()!;
      expect(inv).toMatchObject({ groupId: r.groupId, active: true });
      const pin = (await getDoc(doc(db, 'groups', r.groupId, 'pins', r.memberId))).data()!;
      expect(pin.pinHash).toBe(await hacherPin(r.groupId, r.memberId, PIN_ALICE));
      const h = await getDocs(collection(db, 'groups', r.groupId, 'history'));
      expect(h.docs.map((x) => `${x.data().coll}:${x.data().action}`).sort()).toEqual(['groups:create', 'members:create']);
      const u = (await getDoc(doc(db, 'users', 'alice'))).data()!;
      expect(u.groups).toEqual([r.groupId]);
    });
    await assertSucceeds(getDoc(doc(alice, 'groups', r.groupId)));
  });

  it("refuse un groupe dont createdByUid n'est pas l'auteur", async () => {
    const bruno = tel('bruno');
    const lot = writeBatch(bruno);
    const g = 'g1';
    lot.set(doc(bruno, 'groups', g, 'pins', 'm1'), { pinHash: 'a'.repeat(64), createdAt: serverTimestamp() });
    lot.set(doc(bruno, 'groups', g, 'devices', 'bruno'), {
      inviteCode: genererCodeInvitation(), memberId: 'm1', pinHash: 'a'.repeat(64), revoked: false,
    });
    lot.set(doc(bruno, 'groups', g), {
      name: 'X', createdByUid: 'alice', status: 'ouvert', organizers: ['m1'], inviteCode: genererCodeInvitation(),
    });
    await assertFails(lot.commit());
  });

  it("refuse de s'inscrire comme créateur dans un groupe existant", async () => {
    const { g, mAlice } = await groupeAvecBruno();
    const carole = tel('carole');
    await assertFails(
      setDoc(doc(carole, 'groups', g, 'devices', 'carole'), {
        inviteCode: genererCodeInvitation(), memberId: mAlice, pinHash: await hacherPin(g, mAlice, PIN_ALICE), revoked: false,
      }),
    );
  });

  it("refuse l'invitation créée par un non-organisateur", async () => {
    const { bruno, g } = await groupeAvecBruno();
    await assertFails(setDoc(doc(bruno, 'invites', genererCodeInvitation()), { groupId: g, active: true }));
  });
});

describe('lecture', () => {
  it('un non-membre ne lit rien', async () => {
    const { g, mAlice } = await groupeAvecBruno();
    const carole = tel('carole');
    await assertFails(getDoc(doc(carole, 'groups', g)));
    await assertFails(getDocs(collection(carole, 'groups', g, 'members')));
    await assertFails(getDoc(doc(carole, 'groups', g, 'members', mAlice)));
    await assertFails(getDocs(collection(carole, 'groups', g, 'history')));
    await assertFails(getDocs(collection(carole, 'groups', g, 'operations')));
    await assertFails(getDoc(doc(carole, 'groups', g, 'devices', 'alice')));
    await assertFails(getDoc(doc(carole, 'users', 'alice')));
    await assertFails(getDoc(doc(anonyme(), 'groups', g)));
  });

  it('list des invitations refusé, get autorisé', async () => {
    const { inviteCode } = await groupeAvecBruno();
    const carole = tel('carole');
    await assertFails(getDocs(collection(carole, 'invites')));
    await assertSucceeds(getDoc(doc(carole, 'invites', inviteCode)));
    await assertFails(getDoc(doc(anonyme(), 'invites', inviteCode)));
  });

  it('pins jamais lisible (même par l’organisateur) ; seule la lecture d’un code absent passe', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    await assertFails(getDoc(doc(alice, 'groups', g, 'pins', mAlice)));
    await assertFails(getDocs(collection(alice, 'groups', g, 'pins')));
    await assertSucceeds(getDoc(doc(alice, 'groups', g, 'pins', 'inexistant')));
    await assertFails(getDoc(doc(tel('carole'), 'groups', g, 'pins', 'inexistant')));
  });

  it('un téléphone ne lit que son propre document devices ; l’organisateur lit tout', async () => {
    const { alice, bruno, g } = await groupeAvecBruno();
    await assertSucceeds(getDoc(doc(bruno, 'groups', g, 'devices', 'bruno')));
    await assertFails(getDoc(doc(bruno, 'groups', g, 'devices', 'alice')));
    await assertSucceeds(getDoc(doc(alice, 'groups', g, 'devices', 'bruno')));
  });
});

describe('rejoindre', () => {
  it('par le code : inscription sans membre, lecture du groupe et des membres', async () => {
    const alice = tel('alice');
    const { groupId: g, inviteCode } = await creerGroupe(alice, 'alice', {
      nomSejour: 'Vacances', nomOrganisateur: 'Alice', pin: PIN_ALICE, weightCenti: 100,
    });
    const bruno = tel('bruno');
    expect(await rejoindre(bruno, 'bruno', inviteCode)).toEqual({ groupId: g, memberId: null });
    await assertSucceeds(getDoc(doc(bruno, 'groups', g)));
    await assertSucceeds(getDocs(collection(bruno, 'groups', g, 'members')));
    const u = await getDoc(doc(bruno, 'users', 'bruno'));
    expect(u.data()?.groups).toEqual([g]);
    // Deuxième passage : rien n'est recréé.
    expect(await rejoindre(bruno, 'bruno', inviteCode)).toEqual({ groupId: g, memberId: null });
  });

  it('non identifié : ne peut ni écrire de membre ni d’historique', async () => {
    const alice = tel('alice');
    const { groupId: g, inviteCode } = await creerGroupe(alice, 'alice', {
      nomSejour: 'V', nomOrganisateur: 'Alice', pin: PIN_ALICE, weightCenti: 100,
    });
    const bruno = tel('bruno');
    await rejoindre(bruno, 'bruno', inviteCode);
    const auteur = { memberId: 'mb', uid: 'bruno' };
    await assertFails(
      setDoc(doc(bruno, 'groups', g, 'members', 'mb'), {
        name: 'Bruno', weightCenti: 100, periods: [], removed: false, ...champsCreation(auteur),
      }),
    );
  });

  it('code faux refusé (inexistant ou d’un autre groupe)', async () => {
    const alice = tel('alice');
    const a = await creerGroupe(alice, 'alice', { nomSejour: 'A', nomOrganisateur: 'Alice', pin: '1111', weightCenti: 100 });
    const b = await creerGroupe(alice, 'alice', { nomSejour: 'B', nomOrganisateur: 'Alice', pin: '1111', weightCenti: 100 });
    const bruno = tel('bruno');
    await expect(rejoindre(bruno, 'bruno', 'ABCDEFGHJK')).rejects.toThrow(MSG_INVITE_INCONNUE);
    // Contourner l'application : code inexistant, puis code du groupe B pour le groupe A.
    const tente = (code: string) =>
      setDoc(doc(bruno, 'groups', a.groupId, 'devices', 'bruno'), {
        inviteCode: code, memberId: null, pinHash: null, revoked: false,
      });
    await assertFails(tente('ABCDEFGHJK'));
    await assertFails(tente(b.inviteCode));
    await assertSucceeds(tente(a.inviteCode));
  });

  it('invitation inactive refusée ; seul un organisateur la désactive', async () => {
    const { alice, bruno, inviteCode } = await groupeAvecBruno();
    await assertFails(updateDoc(doc(bruno, 'invites', inviteCode), { active: false }));
    await assertFails(updateDoc(doc(alice, 'invites', inviteCode), { groupId: 'autre' }));
    await assertSucceeds(updateDoc(doc(alice, 'invites', inviteCode), { active: false }));
    const carole = tel('carole');
    await expect(rejoindre(carole, 'carole', inviteCode)).rejects.toThrow(MSG_INVITE_DESACTIVEE);
    const g = (await getDoc(doc(carole, 'invites', inviteCode))).data()!.groupId as string;
    // Même en contournant la vérification de l'application :
    await expect(inscrireTelephone(carole, 'carole', g, inviteCode)).rejects.toThrow(MSG_INVITE_DESACTIVEE);
  });
});

describe('rattachement (nom + code à 4 chiffres)', () => {
  it('membre existant avec code : code incorrect refusé, code correct accepté, pinHash vidé', async () => {
    const alice = tel('alice');
    const { groupId: g, inviteCode, memberId: mAlice } = await creerGroupe(alice, 'alice', {
      nomSejour: 'V', nomOrganisateur: 'Alice', pin: PIN_ALICE, weightCenti: 100,
    });
    // Deuxième téléphone d'Alice.
    const alice2 = tel('alice2');
    await rejoindre(alice2, 'alice2', inviteCode);
    expect(await etatCode(alice2, g, mAlice)).toBe('a-saisir');
    await expect(rattacherAvecCode(alice2, 'alice2', g, mAlice, '0000')).rejects.toThrow(MSG_CODE_INCORRECT);
    await rattacherAvecCode(alice2, 'alice2', g, mAlice, PIN_ALICE);
    const d = (await getDoc(doc(alice2, 'groups', g, 'devices', 'alice2'))).data()!;
    expect(d.memberId).toBe(mAlice);
    expect(d.pinHash).toBeNull();
  });

  it('membre sans code : le premier crée le code, le suivant doit le saisir', async () => {
    const { alice, g, inviteCode, mAlice } = await groupeAvecBruno();
    // L'organisateur ajoute « Chloé » (sans code), avec son historique.
    const auteur = { memberId: mAlice, uid: 'alice' };
    const lot = writeBatch(alice);
    ajouterAuLot(lot, alice, g, auteur, {
      coll: 'members', id: 'mc', action: 'create',
      data: { name: 'Chloé', weightCenti: 100, familyId: null, periods: [], removed: false, order: 2, ...champsCreation(auteur) },
    });
    await assertSucceeds(lot.commit());

    const chloe = tel('chloe');
    await rejoindre(chloe, 'chloe', inviteCode);
    expect(await etatCode(chloe, g, 'mc')).toBe('a-creer');
    await rattacherNouveauCode(chloe, 'chloe', g, 'mc', '4321');
    expect(await etatCode(chloe, g, 'mc')).toBe('a-saisir');

    const intrus = tel('intrus');
    await rejoindre(intrus, 'intrus', inviteCode);
    await expect(rattacherNouveauCode(intrus, 'intrus', g, 'mc', '9999')).rejects.toThrow();
    await expect(rattacherAvecCode(intrus, 'intrus', g, 'mc', '9999')).rejects.toThrow(MSG_CODE_INCORRECT);
    await rattacherAvecCode(intrus, 'intrus', g, 'mc', '4321');
  });

  it('« Je ne suis pas dans la liste » : membre + code + rattachement + historique en un lot', async () => {
    const { bruno, g, mBruno } = await groupeAvecBruno();
    const m = (await getDoc(doc(bruno, 'groups', g, 'members', mBruno))).data()!;
    expect(m).toMatchObject({ name: 'Bruno', weightCenti: 100, removed: false, createdBy: mBruno, rev: 1 });
    const d = (await getDoc(doc(bruno, 'groups', g, 'devices', 'bruno'))).data()!;
    expect(d).toMatchObject({ memberId: mBruno, pinHash: null });
    const h = await getDocs(collection(bruno, 'groups', g, 'history'));
    expect(h.docs.some((x) => x.data().targetId === mBruno && x.data().by === mBruno)).toBe(true);
  });

  it('refuse le rattachement à un membre inexistant ou retiré', async () => {
    const { g, inviteCode } = await groupeAvecBruno();
    const carole = tel('carole');
    await rejoindre(carole, 'carole', inviteCode);
    const h = await hacherPin(g, 'fantome', '1111');
    await assertFails(updateDoc(doc(carole, 'groups', g, 'devices', 'carole'), { memberId: 'fantome', pinHash: h }));
    // Membre retiré (par l'organisateur), avec code connu.
    await admin(async (db) => {
      await setDoc(doc(db, 'groups', g, 'members', 'mr'), { name: 'R', weightCenti: 100, periods: [], removed: true, rev: 1, deleted: false });
      await setDoc(doc(db, 'groups', g, 'pins', 'mr'), { pinHash: await hacherPin(g, 'mr', '1111') });
    });
    await assertFails(
      updateDoc(doc(carole, 'groups', g, 'devices', 'carole'), { memberId: 'mr', pinHash: await hacherPin(g, 'mr', '1111') }),
    );
  });

  it('un téléphone ne peut ni se dé-révoquer ni changer revoked ; l’organisateur révoque', async () => {
    const { alice, bruno, g } = await groupeAvecBruno();
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { revoked: true }));
    await assertSucceeds(updateDoc(doc(alice, 'groups', g, 'devices', 'bruno'), { revoked: true }));
    await assertFails(getDoc(doc(bruno, 'groups', g)));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { revoked: false }));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { lastSeenAt: serverTimestamp() }));
  });

  it('pin : ni modification ni empreinte invalide', async () => {
    const { bruno, g, mBruno } = await groupeAvecBruno();
    await assertFails(setDoc(doc(bruno, 'groups', g, 'pins', mBruno), { pinHash: 'b'.repeat(64) }));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'pins', 'autre'), { pinHash: 'court' }));
  });
});

describe('membres, opérations, historique', () => {
  it('un membre ne change pas `removed` ; un organisateur oui', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const base = (await getDoc(doc(bruno, 'groups', g, 'members', mAlice))).data()!;
    await assertFails(setDoc(doc(bruno, 'groups', g, 'members', mAlice), membreModifie(base, mBruno, 'bruno', { removed: true })));
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'members', mAlice), membreModifie(base, mBruno, 'bruno', { weightCenti: 50 })));
    const base2 = (await getDoc(doc(alice, 'groups', g, 'members', mBruno))).data()!;
    await assertSucceeds(setDoc(doc(alice, 'groups', g, 'members', mBruno), membreModifie(base2, mAlice, 'alice', { removed: true })));
  });

  it('un membre ne peut pas écrire en se faisant passer pour un autre (updatedBy)', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const base = (await getDoc(doc(bruno, 'groups', g, 'members', mBruno))).data()!;
    await assertFails(setDoc(doc(bruno, 'groups', g, 'members', mBruno), membreModifie(base, mAlice, 'bruno', { weightCenti: 50 })));
  });

  it('historique avec `by` usurpé refusé ; correct accepté ; jamais modifiable', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const entree = (by: string) => ({
      coll: 'members', targetId: mBruno, action: 'update', before: null, after: null, baseRev: 1,
      by, byUid: 'bruno', at: serverTimestamp(), clientAt: Date.now(),
    });
    await assertFails(setDoc(doc(bruno, 'groups', g, 'history', 'h1'), entree(mAlice)));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'history', 'h2'), { ...entree(mBruno), byUid: 'alice' }));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'history', 'h3'), { ...entree(mBruno), at: new Date(0) }));
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'history', 'h4'), entree(mBruno)));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'history', 'h4'), { by: mAlice }));
  });

  it('groupe clos : opération refusée, cochage d’un virement accepté', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    const op = {
      type: 'depense', amountCents: 1000, date: '2026-07-04', label: 'Pain', categoryId: null,
      payers: [{ who: mBruno, amountCents: 1000 }], beneficiaries: [{ memberId: mBruno, weightCenti: 100 }],
      hasReceipt: false, clientCreatedAt: Date.now(), ...champsCreation(auteur),
    };
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'operations', 'o1'), op));
    await admin(async (db) => {
      await updateDoc(doc(db, 'groups', g), { status: 'clos' });
      await setDoc(doc(db, 'groups', g, 'settlements', 's1'), {
        fromEntity: `M:${mBruno}`, toEntity: `M:${mAlice}`, fromMemberId: mBruno, toMemberId: mAlice,
        amountCents: 500, done: false, doneAt: null, doneBy: null, doneByUid: null,
      });
    });
    await assertFails(setDoc(doc(bruno, 'groups', g, 'operations', 'o2'), op));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'operations', 'o1'), { amountCents: 2000 }));
    await assertFails(
      updateDoc(doc(bruno, 'groups', g, 'settlements', 's1'), { done: true, doneAt: serverTimestamp(), doneBy: mAlice, doneByUid: 'bruno' }),
    );
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'settlements', 's1'), { amountCents: 1 }));
    await assertSucceeds(
      updateDoc(doc(bruno, 'groups', g, 'settlements', 's1'), { done: true, doneAt: serverTimestamp(), doneBy: mBruno, doneByUid: 'bruno' }),
    );
  });
});

describe('limite des appels get/exists dans les lots', () => {
  it('lot de 10 membres + 10 entrées d’historique accepté (accès au même document comptés une fois)', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const lot = writeBatch(alice);
    for (let i = 0; i < 10; i++) {
      ajouterAuLot(lot, alice, g, auteur, {
        coll: 'members', id: `m${i}`, action: 'create',
        data: { name: `M${i}`, weightCenti: 100, familyId: null, periods: [], removed: false, order: 10 + i, ...champsCreation(auteur) },
      });
    }
    await assertSucceeds(lot.commit());
  });

  it('un lot qui dépasse 20 appels get/exists est refusé', async () => {
    // Alice est organisatrice de 7 groupes. Chaque invitation évalue organizerAfter :
    // existsAfter(téléphone) + getAfter(téléphone) + getAfter(groupe) = 3 appels
    // (existsAfter et getAfter d'un même document comptent séparément).
    // 6 invitations = 18 appels : accepté ; 7 = 21 > 20 : refusé.
    const alice = tel('alice');
    const groupes: string[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await creerGroupe(alice, 'alice', { nomSejour: `G${i}`, nomOrganisateur: 'Alice', pin: '1111', weightCenti: 100 });
      groupes.push(r.groupId);
    }
    const lot = (n: number) => {
      const b = writeBatch(alice);
      for (const g of groupes.slice(0, n)) b.set(doc(alice, 'invites', genererCodeInvitation()), { groupId: g, active: true });
      return b.commit();
    };
    await assertSucceeds(lot(6));
    await assertFails(lot(7));
  });
});

describe('étape 3 : membres, familles, groupes réutilisables', () => {
  const lireMembre = async (db: Firestore, g: string, id: string) =>
    ({ ...(await getDoc(doc(db, 'groups', g, 'members', id))).data(), id }) as unknown as Membre;
  const lireTous = async (db: Firestore, g: string) =>
    (await getDocs(collection(db, 'groups', g, 'members'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Membre);
  const historique = async (db: Firestore, g: string, targetId: string) =>
    (await getDocs(collection(db, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.targetId === targetId);

  it('un membre créé à l’inscription a une période ouverte à la date du jour', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const periodes = [{ from: aujourdhui(), to: null }];
    expect((await lireMembre(alice, g, mAlice)).periods).toEqual(periodes);
    expect((await lireMembre(alice, g, mBruno)).periods).toEqual(periodes);
  });

  it('ajout d’un membre sans téléphone : accepté, avec historique ; un téléphone non identifié est refusé', async () => {
    const { alice, bruno, g, mAlice, inviteCode } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    await assertSucceeds(
      ajouterMembre(alice, g, auteur, { name: 'Chloé', weightCenti: 50, periods: [{ from: '2026-07-12', to: '2026-07-18' }], order: 2 }),
    );
    const tous = await lireTous(bruno, g);
    const chloe = tous.find((m) => m.name === 'Chloé')!;
    expect(chloe).toMatchObject({ weightCenti: 50, familyId: null, removed: false, rev: 1, createdBy: mAlice, updatedBy: mAlice, deleted: false });
    expect(chloe.periods).toEqual([{ from: '2026-07-12', to: '2026-07-18' }]);
    const h = await historique(alice, g, chloe.id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ action: 'create', coll: 'members', by: mAlice, before: null });

    // Téléphone inscrit mais pas encore rattaché à un membre : aucune écriture.
    const visiteur = tel('visiteur');
    await rejoindre(visiteur, 'visiteur', inviteCode);
    await assertFails(
      ajouterMembre(visiteur, g, { memberId: mAlice, uid: 'visiteur' }, { name: 'X', weightCenti: 100, periods: [], order: 9 }),
    );
  });

  it('refuse un membre invalide (nom vide, part négative ou trop grande)', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const n = { name: 'Z', weightCenti: 100, periods: [], order: 5 };
    await assertFails(ajouterMembre(alice, g, auteur, { ...n, name: '' }));
    await assertFails(ajouterMembre(alice, g, auteur, { ...n, weightCenti: -1 }));
    await assertFails(ajouterMembre(alice, g, auteur, { ...n, weightCenti: 1001 }));
    await assertSucceeds(ajouterMembre(alice, g, auteur, { ...n, weightCenti: 0 }));
  });

  it('modification (nom, part, périodes) : rev + 1, historique avant/après', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    const avant = await lireMembre(bruno, g, mAlice);
    await assertSucceeds(
      modifierMembre(bruno, g, auteur, avant, { name: 'Alice M.', weightCenti: 150, periods: [{ from: '2026-07-01', to: '2026-07-10' }] }),
    );
    const apres = await lireMembre(bruno, g, mAlice);
    expect(apres).toMatchObject({ name: 'Alice M.', weightCenti: 150, rev: avant.rev + 1, updatedBy: mBruno });
    const h = (await historique(bruno, g, mAlice)).find((x) => x.action === 'update')!;
    expect(h.before.name).toBe('Alice');
    expect(h.after.name).toBe('Alice M.');
    expect(h.baseRev).toBe(avant.rev);
  });

  it('retrait d’un membre : refusé à un non-organisateur, accepté à l’organisateur (et rétablissement)', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    await assertFails(retirerMembre(bruno, g, { memberId: mBruno, uid: 'bruno' }, await lireMembre(bruno, g, mAlice)));
    expect((await lireMembre(bruno, g, mAlice)).removed).toBe(false);
    // Le refus n'a pas laissé d'historique (lot atomique).
    expect((await historique(bruno, g, mAlice)).filter((h) => h.action !== 'create')).toHaveLength(0);

    const auteur = { memberId: mAlice, uid: 'alice' };
    await assertSucceeds(retirerMembre(alice, g, auteur, await lireMembre(alice, g, mBruno)));
    expect((await lireMembre(alice, g, mBruno)).removed).toBe(true);
    await assertSucceeds(retirerMembre(alice, g, auteur, await lireMembre(alice, g, mBruno), false));
    expect((await lireMembre(alice, g, mBruno)).removed).toBe(false);
  });

  it('familles : création (membres rattachés dans le même lot), modification, suppression douce', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    await ajouterMembre(alice, g, { memberId: mAlice, uid: 'alice' }, { name: 'Emma', weightCenti: 50, periods: [], order: 2 });
    let tous = await lireTous(bruno, g);
    const emma = tous.find((m) => m.name === 'Emma')!;

    await assertSucceeds(creerFamille(bruno, g, auteur, { name: 'Martin', referentId: mAlice, memberIds: [mAlice, emma.id] }, tous));
    const familles = (await getDocs(collection(bruno, 'groups', g, 'families'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Famille);
    expect(familles).toHaveLength(1);
    const f = familles[0]!;
    expect(f).toMatchObject({ name: 'Martin', referentId: mAlice, rev: 1, deleted: false, createdBy: mBruno });
    tous = await lireTous(bruno, g);
    expect(tous.filter((m) => m.familyId === f.id).map((m) => m.id).sort()).toEqual([mAlice, emma.id].sort());
    expect((await historique(bruno, g, f.id))[0]).toMatchObject({ action: 'create', coll: 'families' });

    // Renommer, changer de référent, retirer Alice de la famille.
    await assertSucceeds(modifierFamille(bruno, g, auteur, f, { name: 'Les Martin', referentId: emma.id, memberIds: [emma.id] }, tous));
    tous = await lireTous(bruno, g);
    expect(tous.find((m) => m.id === mAlice)!.familyId).toBeNull();
    expect(tous.find((m) => m.id === emma.id)!.familyId).toBe(f.id);
    const f2 = { ...(await getDoc(doc(bruno, 'groups', g, 'families', f.id))).data(), id: f.id } as unknown as Famille;
    expect(f2).toMatchObject({ name: 'Les Martin', referentId: emma.id, rev: 2 });

    // Un membre = une seule famille.
    expect(() => creerFamille(bruno, g, auteur, { name: 'Autre', referentId: emma.id, memberIds: [emma.id] }, tous)).toThrow('déjà');
    // Référent hors famille / famille vide : refusé côté application.
    expect(() => creerFamille(bruno, g, auteur, { name: 'X', referentId: mBruno, memberIds: [mAlice] }, tous)).toThrow('référent');

    // Suppression douce : détache les membres.
    await assertSucceeds(supprimerFamille(bruno, g, auteur, f2, tous));
    const f3 = (await getDoc(doc(bruno, 'groups', g, 'families', f.id))).data()!;
    expect(f3).toMatchObject({ deleted: true, deletedBy: mBruno, rev: 3 });
    expect((await lireTous(bruno, g)).every((m) => m.familyId === null)).toBe(true);
  });

  it('famille de 20 membres : un seul lot (40 écritures) accepté malgré la limite des appels get', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    await admin(async (db) => {
      for (let i = 0; i < 19; i++) {
        await setDoc(doc(db, 'groups', g, 'members', `x${i}`), {
          name: `M${i}`, weightCenti: 100, familyId: null, periods: [], removed: false, order: 10 + i,
          ...champsCreation({ memberId: mAlice, uid: 'alice' }),
        });
      }
    });
    const tous = await lireTous(alice, g);
    expect(tous).toHaveLength(21);
    await assertSucceeds(
      creerFamille(alice, g, { memberId: mAlice, uid: 'alice' }, { name: 'Tribu', referentId: mAlice, memberIds: tous.map((m) => m.id) }, tous),
    );
    expect((await lireTous(alice, g)).every((m) => m.familyId !== null)).toBe(true);
  });

  it('groupes réutilisables : création, renommage, membres, suppression douce', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    await assertSucceeds(creerPreset(bruno, g, auteur, { name: 'Cuisiniers', memberIds: [mAlice] }));
    const lire = async () =>
      (await getDocs(collection(alice, 'groups', g, 'presets'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Preset);
    const p = (await lire())[0]!;
    expect(p).toMatchObject({ name: 'Cuisiniers', memberIds: [mAlice], rev: 1, deleted: false });
    await assertSucceeds(modifierPreset(bruno, g, auteur, p, { name: 'Équipe cuisine', memberIds: [mAlice, mBruno] }));
    const p2 = (await lire())[0]!;
    expect(p2).toMatchObject({ name: 'Équipe cuisine', memberIds: [mAlice, mBruno], rev: 2 });
    await assertSucceeds(supprimerPreset(bruno, g, auteur, p2));
    expect((await lire())[0]).toMatchObject({ deleted: true, deletedBy: mBruno, rev: 3 });
    expect((await historique(alice, g, p.id)).map((h) => h.action).sort()).toEqual(['create', 'delete', 'update']);
  });

  it('groupe clos : ajout de membre, famille et groupe réutilisable refusés', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const tous = await lireTous(alice, g);
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(ajouterMembre(alice, g, auteur, { name: 'Z', weightCenti: 100, periods: [], order: 5 }));
    await assertFails(creerFamille(alice, g, auteur, { name: 'F', referentId: mAlice, memberIds: [mAlice] }, tous));
    await assertFails(creerPreset(alice, g, auteur, { name: 'P', memberIds: [mAlice] }));
  });

  it('présence d’un téléphone : lecture du code refusée = a un téléphone ; code absent = sans téléphone', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    await ajouterMembre(alice, g, { memberId: mAlice, uid: 'alice' }, { name: 'Chloé', weightCenti: 100, periods: [], order: 2 });
    const chloe = (await lireTous(alice, g)).find((m) => m.name === 'Chloé')!;
    expect(await aUnTelephone(bruno, g, mAlice)).toBe(true);
    expect(await aUnTelephone(bruno, g, mBruno)).toBe(true);
    expect(await aUnTelephone(bruno, g, chloe.id)).toBe(false);
    // Un non-membre ne sait rien (refus aussi, mais il n'a de toute façon accès à rien d'autre).
    await assertFails(getDoc(doc(anonyme(), 'groups', g, 'pins', chloe.id)));
  });
});

describe('étape 4 : dépenses (opérations)', () => {
  const donnees = (mAlice: string, mBruno: string, extra: Partial<DonneesDepense> = {}): DonneesDepense => ({
    type: 'depense',
    amountCents: 25000,
    date: aujourdhui(),
    label: 'Courses',
    categoryId: 'courses',
    payers: [{ who: mAlice, amountCents: 25000 }],
    beneficiaries: [
      { memberId: mAlice, weightCenti: 100 },
      { memberId: mBruno, weightCenti: 50 },
    ],
    from: null,
    to: null,
    subtype: null,
    ...extra,
  });
  const lireOps = async (db: Firestore, g: string) =>
    (await getDocs(collection(db, 'groups', g, 'operations'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Operation);
  const historique = async (db: Firestore, g: string, targetId: string) =>
    (await getDocs(collection(db, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.targetId === targetId);
  const lireGroupe = async (db: Firestore, g: string) => (await getDoc(doc(db, 'groups', g))).data()!;

  it('création : document complet (audit, rev 1, clientCreatedAt) + historique ; catégories par défaut écrites dans le même lot', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    const id = nouvelIdOperation(bruno, g);
    const groupe = await lireGroupe(bruno, g);
    expect(groupe.categories).toEqual([]);
    await assertSucceeds(creerDepense(bruno, g, auteur, id, donnees(mAlice, mBruno), groupe as never));

    const [op] = await lireOps(alice, g);
    expect(op).toMatchObject({
      id,
      type: 'depense',
      amountCents: 25000,
      label: 'Courses',
      rev: 1,
      deleted: false,
      createdBy: mBruno,
      updatedBy: mBruno,
      updatedByUid: 'bruno',
      hasReceipt: false,
      payers: [{ who: mAlice, amountCents: 25000 }],
    });
    expect(typeof op!.clientCreatedAt).toBe('number');
    expect((await historique(alice, g, id)).map((h) => h.action)).toEqual(['create']);

    const apres = await lireGroupe(alice, g);
    expect(apres.categories).toEqual(CATEGORIES_PAR_DEFAUT);
    expect(apres.rev).toBe(groupe.rev + 1);
    expect(apres.updatedBy).toBe(mBruno);
    expect((await historique(alice, g, g)).filter((h) => h.action === 'update')).toHaveLength(1);

    // Une deuxième dépense ne touche plus au groupe (catégories déjà présentes).
    const id2 = nouvelIdOperation(bruno, g);
    await assertSucceeds(creerDepense(bruno, g, auteur, id2, donnees(mAlice, mBruno, { amountCents: 100, payers: [{ who: mAlice, amountCents: 100 }] }), apres as never));
    expect((await lireGroupe(alice, g)).rev).toBe(apres.rev);
  });

  it('modification : rev + 1, historique avant/après ; sans changement, rien n’est écrit', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const id = nouvelIdOperation(alice, g);
    await assertSucceeds(creerDepense(alice, g, auteur, id, donnees(mAlice, mBruno)));
    const avant = (await lireOps(alice, g))[0]!;

    await assertSucceeds(modifierDepense(alice, g, auteur, avant, donnees(mAlice, mBruno)));
    expect((await lireOps(alice, g))[0]!.rev).toBe(1);

    // Bruno corrige le montant et les payeurs.
    const parBruno = { memberId: mBruno, uid: 'bruno' };
    const nouv = donnees(mAlice, mBruno, {
      amountCents: 30000,
      label: 'Courses du marché',
      payers: [{ who: mAlice, amountCents: 20000 }, { who: mBruno, amountCents: 10000 }],
    });
    await assertSucceeds(modifierDepense(bruno, g, parBruno, avant, nouv));
    const apres = (await lireOps(alice, g))[0]!;
    expect(apres).toMatchObject({ amountCents: 30000, label: 'Courses du marché', rev: 2, updatedBy: mBruno, createdBy: mAlice });
    const hist = (await historique(alice, g, id)).find((h) => h.action === 'update')!;
    expect(hist).toMatchObject({ baseRev: 1, by: mBruno });
    expect(hist.before.amountCents).toBe(25000);
    expect(hist.after.amountCents).toBe(30000);
  });

  it('suppression douce : deleted, deletedBy, rev + 1, historique « delete » ; le document reste lisible', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const id = nouvelIdOperation(alice, g);
    await assertSucceeds(creerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, id, donnees(mAlice, mBruno)));
    const avant = (await lireOps(alice, g))[0]!;
    await assertSucceeds(supprimerDepense(bruno, g, { memberId: mBruno, uid: 'bruno' }, avant));
    const [op] = await lireOps(alice, g);
    expect(op).toMatchObject({ deleted: true, deletedBy: mBruno, rev: 2, amountCents: 25000 });
    expect((await historique(alice, g, id)).map((h) => h.action).sort()).toEqual(['create', 'delete']);
  });

  it('refus : opération invalide (montant, date, type), auteur usurpé, non-membre, téléphone non identifié', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno, { amountCents: 10_000_001 })));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno, { amountCents: -1 })));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno, { date: '10/07/2026' })));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno, { label: 'x'.repeat(121) })));
    // Se faire passer pour Bruno.
    await assertFails(creerDepense(alice, g, { memberId: mBruno, uid: 'alice' }, nouvelIdOperation(alice, g), donnees(mAlice, mBruno)));
    // Un étranger n'écrit rien ; un téléphone rejoint mais sans nom non plus.
    const etranger = tel('etranger');
    await assertFails(creerDepense(etranger, g, auteur, nouvelIdOperation(etranger, g), donnees(mAlice, mBruno)));
    const { inviteCode } = (await getDoc(doc(alice, 'groups', g))).data() as { inviteCode: string };
    const sansNom = tel('sansnom');
    await rejoindre(sansNom, 'sansnom', inviteCode);
    await assertFails(creerDepense(sansNom, g, { memberId: mAlice, uid: 'sansnom' }, nouvelIdOperation(sansNom, g), donnees(mAlice, mBruno)));
    expect(await lireOps(alice, g)).toHaveLength(0);
  });

  it('groupe clos : création, modification et suppression refusées', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    await assertSucceeds(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno)));
    const avant = (await lireOps(alice, g))[0]!;
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donnees(mAlice, mBruno)));
    await assertFails(modifierDepense(alice, g, auteur, avant, donnees(mAlice, mBruno, { amountCents: 1, payers: [{ who: mAlice, amountCents: 1 }] })));
    await assertFails(supprimerDepense(alice, g, auteur, avant));
    expect((await lireOps(alice, g))[0]).toMatchObject({ rev: 1, deleted: false, amountCents: 25000 });
  });

  it('un non-membre ne lit aucune opération', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    await creerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, nouvelIdOperation(alice, g), donnees(mAlice, mBruno));
    await assertFails(getDocs(collection(tel('etranger'), 'groups', g, 'operations')));
  });
});

describe('étape 5 : historique, versions, corbeille, dernière visite', () => {
  const depense = (mAlice: string, extra: Partial<DonneesDepense> = {}): DonneesDepense => ({
    type: 'depense', amountCents: 1000, date: aujourdhui(), label: 'Pain', categoryId: null,
    payers: [{ who: mAlice, amountCents: 1000 }], beneficiaries: [{ memberId: mAlice, weightCenti: 100 }],
    from: null, to: null, subtype: null, ...extra,
  });
  const lireOp = async (db: Firestore, g: string, id: string) =>
    ({ ...(await getDoc(doc(db, 'groups', g, 'operations', id))).data(), id }) as unknown as Operation;
  const versions = async (db: Firestore, g: string, id: string) =>
    (await getDocs(query(collection(db, 'groups', g, 'history'), where('targetId', '==', id), orderBy('at')))).docs.map(
      (d) => ({ ...d.data(), id: d.id }) as unknown as EntreeHistorique,
    );

  it('conflit : deux modifications parties de la même version, puis « Revenir à cette version » (revert)', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const parAlice = { memberId: mAlice, uid: 'alice' };
    const parBruno = { memberId: mBruno, uid: 'bruno' };
    const id = nouvelIdOperation(alice, g);
    await assertSucceeds(creerDepense(alice, g, parAlice, id, depense(mAlice)));
    const base = await lireOp(alice, g, id);
    // Les deux téléphones partent de rev 1 (hors ligne) : Alice d'abord, Bruno ensuite (il gagne).
    await assertSucceeds(modifierDepense(alice, g, parAlice, base, depense(mAlice, { amountCents: 1200, payers: [{ who: mAlice, amountCents: 1200 }] })));
    await assertSucceeds(modifierDepense(bruno, g, parBruno, base, depense(mAlice, { amountCents: 1500, payers: [{ who: mAlice, amountCents: 1500 }] })));
    expect(await lireOp(alice, g, id)).toMatchObject({ amountCents: 1500, rev: 2 });

    const v = await versions(alice, g, id);
    expect(v.map((e) => e.action)).toEqual(['create', 'update', 'update']);
    const { ecrasees } = detecterConflits(v);
    const ecrasee = v.find((e) => ecrasees.has(e.id))!;
    expect(ecrasee).toMatchObject({ by: mAlice, baseRev: 1 });

    await assertSucceeds(revenirAVersion(alice, g, parAlice, await lireOp(alice, g, id), ecrasee, { organisateur: true })!);
    expect(await lireOp(alice, g, id)).toMatchObject({ amountCents: 1200, rev: 3, updatedBy: mAlice, updatedByUid: 'alice' });
    const apres = await versions(alice, g, id);
    expect(apres[apres.length - 1]).toMatchObject({ action: 'revert', baseRev: 2, by: mAlice });
    expect(detecterConflits(apres).ecrasees.size).toBe(1);
    // Déjà dans cet état : rien à écrire.
    expect(revenirAVersion(alice, g, parAlice, await lireOp(alice, g, id), ecrasee, { organisateur: true })).toBeNull();
  });

  it('revert d’un membre par un non-organisateur : `removed` n’est pas réécrit, le reste oui', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const m0 = { ...(await getDoc(doc(alice, 'groups', g, 'members', mBruno))).data(), id: mBruno } as unknown as Membre;
    await assertSucceeds(modifierMembre(alice, g, { memberId: mAlice, uid: 'alice' }, m0, { weightCenti: 50 }));
    const m1 = { ...(await getDoc(doc(alice, 'groups', g, 'members', mBruno))).data(), id: mBruno } as unknown as Membre;
    await assertSucceeds(retirerMembre(alice, g, { memberId: mAlice, uid: 'alice' }, m1));
    const v = await versions(bruno, g, mBruno);
    const premiere = v.find((e) => e.action === 'create')!;
    const actuel = { ...(await getDoc(doc(bruno, 'groups', g, 'members', mBruno))).data(), id: mBruno } as never;
    await assertSucceeds(revenirAVersion(bruno, g, { memberId: mBruno, uid: 'bruno' }, actuel, premiere, { organisateur: false })!);
    const apres = (await getDoc(doc(alice, 'groups', g, 'members', mBruno))).data()!;
    expect(apres).toMatchObject({ weightCenti: 100, removed: true });
  });

  it('corbeille : restauration d’une dépense (restore) ; refusée si le groupe est clos', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const id = nouvelIdOperation(alice, g);
    await assertSucceeds(creerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, id, depense(mAlice)));
    await assertSucceeds(supprimerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, await lireOp(alice, g, id)));
    await assertSucceeds(restaurer(bruno, g, { memberId: mBruno, uid: 'bruno' }, 'operations', await lireOp(bruno, g, id)));
    expect(await lireOp(alice, g, id)).toMatchObject({ deleted: false, deletedAt: null, deletedBy: null, rev: 3, updatedBy: mBruno });
    expect((await versions(alice, g, id)).map((e) => e.action)).toEqual(['create', 'delete', 'restore']);

    await assertSucceeds(supprimerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, await lireOp(alice, g, id)));
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(restaurer(bruno, g, { memberId: mBruno, uid: 'bruno' }, 'operations', await lireOp(bruno, g, id)));
  });

  it('corbeille : une famille restaurée retrouve ses membres ; un groupe réutilisable aussi', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const tous = async () => (await getDocs(collection(alice, 'groups', g, 'members'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Membre);
    await assertSucceeds(creerFamille(alice, g, auteur, { name: 'Martin', referentId: mAlice, memberIds: [mAlice, mBruno] }, await tous()));
    const lireF = async () => {
      const s = (await getDocs(collection(alice, 'groups', g, 'families'))).docs[0]!;
      return { ...s.data(), id: s.id } as unknown as Famille;
    };
    await assertSucceeds(supprimerFamille(alice, g, auteur, await lireF(), await tous()));
    expect((await lireF()) as unknown as Record<string, unknown>).toMatchObject({ deleted: true, memberIdsSupprimes: expect.arrayContaining([mAlice, mBruno]) });
    expect((await tous()).every((m) => m.familyId === null)).toBe(true);
    await assertSucceeds(restaurerFamille(alice, g, auteur, await lireF(), await tous()));
    const f = await lireF();
    expect(f).toMatchObject({ deleted: false });
    expect((await tous()).filter((m) => m.familyId === f.id)).toHaveLength(2);

    await assertSucceeds(creerPreset(alice, g, auteur, { name: 'Cuisiniers', memberIds: [mBruno] }));
    const lireP = async () => {
      const s = (await getDocs(collection(alice, 'groups', g, 'presets'))).docs[0]!;
      return { ...s.data(), id: s.id } as unknown as Preset;
    };
    await assertSucceeds(supprimerPreset(alice, g, auteur, await lireP()));
    await assertSucceeds(restaurer(alice, g, auteur, 'presets', await lireP()));
    expect(await lireP()).toMatchObject({ deleted: false, rev: 3 });
  });

  it('entrées d’historique revert / restore acceptées ; jamais modifiées ni supprimées (même par l’organisateur)', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    const entree = (action: string) => ({
      coll: 'operations', targetId: 'x', action, before: null, after: null, baseRev: 2,
      by: mAlice, byUid: 'alice', at: serverTimestamp(), clientAt: Date.now(),
    });
    await assertSucceeds(setDoc(doc(alice, 'groups', g, 'history', 'r1'), entree('revert')));
    await assertSucceeds(setDoc(doc(alice, 'groups', g, 'history', 'r2'), entree('restore')));
    await assertFails(updateDoc(doc(alice, 'groups', g, 'history', 'r1'), { action: 'update' }));
    await assertFails(setDoc(doc(alice, 'groups', g, 'history', 'r1'), entree('delete')));
    await assertFails(deleteDoc(doc(alice, 'groups', g, 'history', 'r1')));
    expect((await getDoc(doc(alice, 'groups', g, 'history', 'r1'))).data()!.action).toBe('revert');
  });

  it('lastSeenAt : chaque téléphone met à jour le sien, jamais celui d’un autre ni avec d’autres champs', async () => {
    const { alice, bruno, g } = await groupeAvecBruno();
    await assertSucceeds(marquerVuServeur(bruno, g, 'bruno'));
    const d = (await getDoc(doc(bruno, 'groups', g, 'devices', 'bruno'))).data()!;
    expect(d.lastSeenAt).toBeInstanceOf(Timestamp);
    await assertFails(marquerVuServeur(bruno, g, 'alice'));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { lastSeenAt: serverTimestamp(), revoked: true }));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { lastSeenAt: serverTimestamp(), inviteCode: 'X' }));
    // Groupe clos : la dernière visite reste enregistrable.
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertSucceeds(marquerVuServeur(alice, g, 'alice'));
    // Téléphone révoqué : refusé.
    await admin((db) => updateDoc(doc(db, 'groups', g, 'devices', 'bruno'), { revoked: true }));
    await assertFails(marquerVuServeur(bruno, g, 'bruno'));
  });

  it('nouveautés : un membre lit les documents modifiés après sa dernière visite (where updatedAt >)', async () => {
    const { alice, bruno, g, mAlice } = await groupeAvecBruno();
    const avant = Timestamp.fromMillis(Date.now() - 60_000);
    await creerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, nouvelIdOperation(alice, g), depense(mAlice));
    const s = await assertSucceeds(getDocs(query(collection(bruno, 'groups', g, 'operations'), where('updatedAt', '>', avant))));
    expect(s.docs.map((x) => x.data().updatedByUid)).toEqual(['alice']);
    await assertFails(getDocs(query(collection(tel('etranger'), 'groups', g, 'operations'), where('updatedAt', '>', avant))));
  });
});

describe('étape 6 : cagnotte et transferts', () => {
  const base = (extra: Partial<DonneesDepense>): DonneesDepense => ({
    type: 'versement', amountCents: 5000, date: aujourdhui(), label: '', categoryId: null,
    payers: [], beneficiaries: [], from: null, to: null, subtype: null, ...extra,
  });
  const lireOps = async (db: Firestore, g: string) =>
    (await getDocs(collection(db, 'groups', g, 'operations'))).docs.map((d) => ({ ...d.data(), id: d.id }) as unknown as Operation);

  it('versement, apport, sortie, prêt, remboursement et règlement : acceptés pour un membre, avec historique', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const parBruno = { memberId: mBruno, uid: 'bruno' };
    const cas: DonneesDepense[] = [
      base({ type: 'versement', from: mBruno }),
      base({ type: 'apport', amountCents: 900, beneficiaries: [{ memberId: mAlice, weightCenti: 100 }, { memberId: mBruno, weightCenti: 50 }] }),
      base({ type: 'sortie', amountCents: 1000, to: mAlice }),
      base({ type: 'transfert', subtype: 'pret', amountCents: 2000, from: mAlice, to: mBruno }),
      base({ type: 'transfert', subtype: 'remboursement', amountCents: 2000, from: mBruno, to: mAlice }),
      { ...donneesReglement({ fromMemberId: mBruno, toMemberId: mAlice, amountCents: 1700 }, aujourdhui()) },
    ];
    for (const c of cas) await assertSucceeds(creerDepense(bruno, g, parBruno, nouvelIdOperation(bruno, g), c));
    const ops = await lireOps(alice, g);
    expect(ops.map((o) => o.type).sort()).toEqual(['apport', 'sortie', 'transfert', 'transfert', 'transfert', 'versement']);
    expect(ops.find((o) => o.subtype === 'reglement')).toMatchObject({ from: mBruno, to: mAlice, amountCents: 1700, rev: 1, createdBy: mBruno });
    const hist = (await getDocs(collection(alice, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.coll === 'operations');
    expect(hist).toHaveLength(6);
  });

  it('contribution des participants : un lot de 20 versements (avec collecteId) + historique est accepté, puis modifiable et supprimable', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const parBruno = { memberId: mBruno, uid: 'bruno' };
    const lignes = Array.from({ length: 20 }, (_, i) => ({ memberId: i % 2 ? mBruno : mAlice, amountCents: 2500 + i }));
    await assertSucceeds(creerContribution(bruno, g, parBruno, 'collecte-1', lignes, aujourdhui(), 'Contribution'));
    const ops = await lireOps(alice, g);
    expect(ops).toHaveLength(20);
    expect(ops.every((o) => o.type === 'versement' && o.collecteId === 'collecte-1' && o.rev === 1 && o.createdBy === mBruno)).toBe(true);
    const hist = (await getDocs(collection(alice, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.coll === 'operations');
    expect(hist).toHaveLength(20);
    // Chaque versement reste modifiable et supprimable individuellement ; collecteId est conservé.
    const un = ops[0]!;
    await assertSucceeds(modifierDepense(bruno, g, parBruno, un, base({ type: 'versement', from: un.from, amountCents: 3000, label: 'Contribution' })));
    const apres = (await lireOps(alice, g)).find((o) => o.id === un.id)!;
    expect(apres).toMatchObject({ amountCents: 3000, rev: 2, collecteId: 'collecte-1' });
    await assertSucceeds(supprimerDepense(bruno, g, parBruno, apres));
  });

  it('contribution : un lot de 100 versements (le maximum par lot) passe les règles ; refusé pour un non-membre ou un groupe clos', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const parBruno = { memberId: mBruno, uid: 'bruno' };
    const lignes = Array.from({ length: 100 }, (_, i) => ({ memberId: i % 2 ? mBruno : mAlice, amountCents: 100 + i }));
    await assertSucceeds(creerContribution(bruno, g, parBruno, 'collecte-2', lignes, aujourdhui(), 'Contribution'));
    expect(await lireOps(bruno, g)).toHaveLength(100);
    const etranger = tel('etranger');
    await assertFails(creerContribution(etranger, g, parBruno, 'collecte-3', lignes.slice(0, 3), aujourdhui(), 'Contribution'));
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(creerContribution(bruno, g, parBruno, 'collecte-4', lignes.slice(0, 3), aujourdhui(), 'Contribution'));
    expect(await lireOps(bruno, g)).toHaveLength(100);
  });

  it('un transfert se modifie, se supprime et se restaure comme une dépense', async () => {
    const { bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    const id = nouvelIdOperation(bruno, g);
    await assertSucceeds(creerDepense(bruno, g, auteur, id, base({ type: 'transfert', subtype: 'pret', from: mAlice, to: mBruno })));
    const avant = (await lireOps(bruno, g))[0]!;
    await assertSucceeds(modifierDepense(bruno, g, auteur, avant, base({ type: 'transfert', subtype: 'remboursement', from: mBruno, to: mAlice, amountCents: 7000 })));
    const apres = (await lireOps(bruno, g))[0]!;
    expect(apres).toMatchObject({ subtype: 'remboursement', amountCents: 7000, rev: 2 });
    await assertSucceeds(supprimerDepense(bruno, g, auteur, apres));
    await assertSucceeds(restaurer(bruno, g, auteur, 'operations', (await lireOps(bruno, g))[0]!));
    expect((await lireOps(bruno, g))[0]).toMatchObject({ deleted: false, rev: 4 });
  });

  it('refus : montant ou date invalides, groupe clos, non-membre', async () => {
    const { alice, g, mAlice } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), base({ amountCents: -5, from: mAlice })));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), base({ date: 'hier', from: mAlice })));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), base({ type: 'virement' as never, from: mAlice })));
    const etranger = tel('etranger');
    await assertFails(creerDepense(etranger, g, auteur, nouvelIdOperation(etranger, g), base({ from: mAlice })));
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), base({ from: mAlice })));
    expect(await lireOps(alice, g)).toHaveLength(0);
  });

  it('porteur de la cagnotte : un membre (non organisateur) le désigne, avec historique ; pas les autres champs du groupe', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const groupe = (await getDoc(doc(bruno, 'groups', g))).data() as never;
    expect((groupe as { potHolderId: unknown }).potHolderId).toBeNull();
    await assertSucceeds(changerPorteur(bruno, g, { memberId: mBruno, uid: 'bruno' }, groupe, mAlice));
    const apres = (await getDoc(doc(alice, 'groups', g))).data()!;
    expect(apres).toMatchObject({ potHolderId: mAlice, updatedBy: mBruno });
    const hist = (await getDocs(collection(alice, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.coll === 'groups' && h.action === 'update');
    expect(hist.at(-1)).toMatchObject({ before: expect.objectContaining({ potHolderId: null }), after: expect.objectContaining({ potHolderId: mAlice }) });
    // Un membre ne change pas la décision de reste de cagnotte ni le statut.
    await assertFails(updateDoc(doc(bruno, 'groups', g), { potDecision: { mode: 'parts' }, rev: apres.rev + 1, updatedBy: mBruno, updatedByUid: 'bruno' }));
    await assertFails(updateDoc(doc(bruno, 'groups', g), { status: 'clos', rev: apres.rev + 1, updatedBy: mBruno, updatedByUid: 'bruno' }));
    // Un étranger ne désigne personne.
    await assertFails(changerPorteur(tel('etranger'), g, { memberId: mAlice, uid: 'etranger' }, apres as never, mAlice));
    // Groupe clos : refusé à un membre (seul l'organisateur garde la main sur le groupe, pour le rouvrir).
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(changerPorteur(bruno, g, { memberId: mBruno, uid: 'bruno' }, (await getDoc(doc(bruno, 'groups', g))).data() as never, null));
  });
});

describe('étape 7 : clôture, lecture seule et réouverture', () => {
  const lire = async (db: Firestore, g: string, coll: string) =>
    (await getDocs(collection(db, 'groups', g, coll))).docs.map((d) => ({ ...d.data(), id: d.id }) as Record<string, unknown> & { id: string });
  const groupeLu = async (db: Firestore, g: string) => ({ ...(await getDoc(doc(db, 'groups', g))).data()!, id: g }) as { id: string; rev: number; status: string };
  const entree = async (db: Firestore, g: string): Promise<CalcInput> => ({
    members: (await lire(db, g, 'members')) as unknown as MemberInput[],
    families: (await lire(db, g, 'families')) as never,
    operations: (await lire(db, g, 'operations')) as unknown as OperationInput[],
  });
  const verser = (db: Firestore, g: string, auteur: { memberId: string; uid: string }, de: string, montant: number) =>
    creerDepense(db, g, auteur, nouvelIdOperation(db, g), {
      type: 'versement', amountCents: montant, date: '2026-07-04', label: '', categoryId: null,
      payers: [], beneficiaries: [], from: de, to: null, subtype: null,
    });
  const depenseDe = (payeur: string, montant: number, pour: string[]): DonneesDepense => ({
    type: 'depense', amountCents: montant, date: '2026-07-04', label: 'Courses', categoryId: null,
    payers: [{ who: payeur, amountCents: montant }], beneficiaries: pour.map((memberId) => ({ memberId, weightCenti: 100 })),
    from: null, to: null, subtype: null,
  });
  /** Alice paie 60 € pour elle et Bruno, Bruno verse 40 € à la cagnotte (caisse 40 €, tenue par Alice) : Alice doit 10 € à Bruno. */
  async function sejour() {
    const c = await groupeAvecBruno();
    const parAlice = { memberId: c.mAlice, uid: 'alice' };
    const parBruno = { memberId: c.mBruno, uid: 'bruno' };
    await creerDepense(c.alice, c.g, parAlice, nouvelIdOperation(c.alice, c.g), depenseDe(c.mAlice, 6000, [c.mAlice, c.mBruno]));
    await verser(c.bruno, c.g, parBruno, c.mBruno, 4000);
    return { ...c, parAlice, parBruno };
  }
  /** Lots de clôture (décision « porteur » = Alice) calculés comme l'application. */
  async function lotsCloture(db: Firestore, g: string, auteur: { memberId: string; uid: string }, mode: 'porteur' | 'parts' | 'report' = 'porteur') {
    const brut = await entree(db, g);
    const groupe = await groupeLu(db, g);
    const virementsRestants = (await lire(db, g, 'settlements')) as unknown as Virement[];
    const { comptees, orphelines } = separerOrphelines(brut.operations, groupe.status);
    const input = { ...brut, operations: operationsPourCloture(comptees, virementsRestants, aujourdhui()) };
    const apercu = apercuCloture(input, { mode, potHolderId: auteur.memberId, lastDay: aujourdhui(), idPrefix: prefixeResteCagnotte(groupe.rev), now: 1 });
    if (apercu.etat !== 'ok') throw new Error(apercu.message);
    return preparerCloture({
      groupe, auteur, apercu, mode, note: '', now: Date.now(),
      orphelines: orphelines as never, virementsRestants, idsOperations: brut.operations.map((o) => o.id), aujourdhuiStr: aujourdhui(),
    });
  }

  it('l’organisateur clôture : opérations de reste de cagnotte, plan figé, status clos, potDecision et historique `close`', async () => {
    const { alice, g, mAlice, mBruno, parAlice } = await sejour();
    const lots = await lotsCloture(alice, g, parAlice);
    expect(lots).toHaveLength(2);
    await assertSucceeds(ecrireLots(alice, g, parAlice, lots));
    const groupe = (await getDoc(doc(alice, 'groups', g))).data()!;
    expect(groupe).toMatchObject({ status: 'clos', closedBy: mAlice, potDecision: { mode: 'porteur', note: '', decidedBy: mAlice } });
    expect(groupe.closedAt).toBeTruthy();
    const ops = (await lire(alice, g, 'operations')).filter((o) => o.subtype === 'reste_cagnotte');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ type: 'sortie', amountCents: 4000, to: mAlice, deleted: false });
    const virements = await lire(alice, g, 'settlements');
    expect(virements).toHaveLength(1);
    // Bruno doit 30 € à Alice pour les courses, mais lui a versé 40 € dans la cagnotte que garde Alice : Alice lui doit 10 €.
    expect(virements[0]).toMatchObject({ fromMemberId: mAlice, toMemberId: mBruno, amountCents: 1000, done: false, doneAt: null });
    const hist = (await lire(alice, g, 'history')).filter((h) => h.action === 'close');
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ coll: 'groups', targetId: g });
  });

  it('une clôture dans un SEUL lot (opérations + status clos) est refusée : d’où les deux lots', async () => {
    const { alice, g, parAlice } = await sejour();
    const lots = await lotsCloture(alice, g, parAlice);
    await assertFails(ecrireLots(alice, g, parAlice, [lots.flat()]));
    expect((await getDoc(doc(alice, 'groups', g))).data()!.status).toBe('ouvert');
  });

  it('un membre non organisateur ne peut pas clôturer', async () => {
    const { bruno, g, parBruno, parAlice, alice } = await sejour();
    const lots = await lotsCloture(alice, g, parAlice);
    // Le dernier lot (plan figé + status clos) est refusé à Bruno.
    await assertFails(ecrireLots(bruno, g, parBruno, [lots.at(-1)!]));
    expect((await getDoc(doc(bruno, 'groups', g))).data()!.status).toBe('ouvert');
    expect(await lire(bruno, g, 'settlements')).toHaveLength(0);
    await assertFails(updateDoc(doc(bruno, 'groups', g), { status: 'clos', rev: 99, updatedBy: parBruno.memberId, updatedByUid: 'bruno' }));
  });

  it('groupe clos : le cochage « fait » (et le décochage) est permis à un membre identifié ; rien d’autre', async () => {
    const { alice, bruno, g, mAlice, mBruno, parAlice, parBruno } = await sejour();
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
    const [v] = await lire(alice, g, 'settlements');
    // Cochage par Bruno (autre téléphone que l'organisateur).
    await assertSucceeds(cocherVirement(bruno, g, parBruno, v!.id, true));
    expect(await lire(bruno, g, 'settlements')).toEqual([expect.objectContaining({ done: true, doneBy: mBruno, doneByUid: 'bruno' })]);
    // Décochage par Alice.
    await assertSucceeds(cocherVirement(alice, g, parAlice, v!.id, false));
    expect((await lire(alice, g, 'settlements'))[0]).toMatchObject({ done: false, doneAt: null, doneBy: mAlice });
    // Se faire passer pour un autre ou changer le plan : refusé.
    await assertFails(cocherVirement(bruno, g, { memberId: mAlice, uid: 'bruno' }, v!.id, true));
    await assertFails(cocherVirement(bruno, g, { memberId: mBruno, uid: 'alice' }, v!.id, true));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'settlements', v!.id), { amountCents: 1 }));
    await assertFails(deleteDoc(doc(bruno, 'groups', g, 'settlements', v!.id)));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'settlements', 'nouveau'), { fromEntity: 'M:x', toEntity: 'M:y', fromMemberId: 'x', toMemberId: 'y', amountCents: 1, done: false }));
    // Autres écritures refusées, y compris pour l'organisateur : dépense, versement, porteur, membre, historique de dépense.
    await assertFails(creerDepense(alice, g, parAlice, nouvelIdOperation(alice, g), depenseDe(mAlice, 100, [mAlice])));
    await assertFails(verser(bruno, g, parBruno, mBruno, 100));
    const ops = await lire(alice, g, 'operations');
    await assertFails(supprimerDepense(alice, g, parAlice, ops.find((o) => o.label === 'Courses') as unknown as Operation));
    await assertFails(changerPorteur(bruno, g, parBruno, (await groupeLu(bruno, g)) as never, null));
    await assertFails(ajouterMembre(alice, g, parAlice, { name: 'Zoé', weightCenti: 100, familyId: null, periods: [], removed: false, order: 9 } as never));
    // Un téléphone sans nom (non identifié) ne coche rien.
    const inconnu = tel('inconnu');
    await rejoindre(inconnu, 'inconnu', (await getDoc(doc(alice, 'groups', g))).data()!.inviteCode);
    await assertFails(cocherVirement(inconnu, g, { memberId: mBruno, uid: 'inconnu' }, v!.id, true));
  });

  it('un étranger ne coche pas', async () => {
    const { alice, g, parAlice } = await sejour();
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
    const [v] = await lire(alice, g, 'settlements');
    await assertFails(cocherVirement(tel('etranger'), g, { memberId: 'x', uid: 'etranger' }, v!.id, true));
  });

  it('réouverture par l’organisateur : « fait » → transfert règlement, plan supprimé, reste de cagnotte supprimé, status ouvert', async () => {
    const { alice, bruno, g, mAlice, mBruno, parAlice, parBruno } = await sejour();
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
    const [v] = await lire(alice, g, 'settlements');
    await assertSucceeds(cocherVirement(bruno, g, parBruno, v!.id, true));
    // Un membre ne rouvre pas.
    const virements = (await lire(alice, g, 'settlements')) as unknown as Virement[];
    const operations = (await lire(alice, g, 'operations')) as never;
    const lotsOuv = (db: Firestore, auteur: { memberId: string; uid: string }) =>
      groupeLu(db, g).then((groupe) =>
        preparerReouverture({ groupe, auteur, virements, operations, now: Date.now(), aujourdhuiStr: aujourdhui() }),
      );
    await assertFails(ecrireLots(bruno, g, parBruno, await lotsOuv(bruno, parBruno)));
    expect((await getDoc(doc(alice, 'groups', g))).data()!.status).toBe('clos');
    // L'organisateur oui.
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsOuv(alice, parAlice)));
    const groupe = (await getDoc(doc(alice, 'groups', g))).data()!;
    expect(groupe).toMatchObject({ status: 'ouvert', potDecision: null, closedAt: null, closedBy: null });
    expect(await lire(alice, g, 'settlements')).toHaveLength(0);
    const ops = await lire(alice, g, 'operations');
    expect(ops.find((o) => o.subtype === 'reglement')).toMatchObject({ type: 'transfert', from: mAlice, to: mBruno, amountCents: 1000, deleted: false });
    expect(ops.find((o) => o.subtype === 'reste_cagnotte')).toMatchObject({ deleted: true, deletedBy: mAlice });
    expect((await lire(alice, g, 'history')).filter((h) => h.action === 'reopen')).toHaveLength(1);
    // Le séjour est de nouveau modifiable par tous.
    await assertSucceeds(creerDepense(bruno, g, parBruno, nouvelIdOperation(bruno, g), depenseDe(mBruno, 500, [mBruno])));
  });

  const restesActifs = async (db: Firestore, g: string) => (await lire(db, g, 'operations')).filter((o) => o.subtype === 'reste_cagnotte' && o.deleted === false);
  const planCoherentServeur = async (db: Firestore, g: string) => {
    const input = await entree(db, g);
    const bilan = computeBalances(input);
    return planFigeCoherent(settlementEntities(input, bilan), (await lire(db, g, 'settlements')) as unknown as Virement[]);
  };

  it('clôture interrompue après le premier lot : le nouvel essai réutilise ou supprime les restes orphelins, sans doublon', async () => {
    const { alice, g, mAlice, parAlice } = await sejour();
    // Premier essai « parts » : seul le premier lot (opérations de reste de cagnotte) arrive au serveur.
    const essai1 = await lotsCloture(alice, g, parAlice, 'parts');
    await assertSucceeds(ecrireLots(alice, g, parAlice, [essai1[0]!]));
    expect((await groupeLu(alice, g)).status).toBe('ouvert');
    expect(await restesActifs(alice, g)).toHaveLength(2);
    // Elles sont orphelines : les soldes du séjour les ignorent (caisse de 40 € toujours là).
    const brut = await entree(alice, g);
    const { comptees, orphelines } = separerOrphelines(brut.operations, 'ouvert');
    expect(orphelines).toHaveLength(2);
    expect(computeBalances({ ...brut, operations: comptees }).caisseCents).toBe(4000);
    // Nouvel essai, décision « porteur » : les orphelines sont supprimées en douceur dans le premier lot.
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice, 'porteur')));
    expect((await groupeLu(alice, g)).status).toBe('clos');
    const restes = await restesActifs(alice, g);
    expect(restes).toHaveLength(1);
    expect(restes[0]).toMatchObject({ type: 'sortie', amountCents: 4000, to: mAlice });
    expect(computeBalances(await entree(alice, g)).caisseCents).toBe(0);
    expect(await lire(alice, g, 'settlements')).toHaveLength(1);
    expect(await planCoherentServeur(alice, g)).toBe(true);
  });

  it('clôture interrompue puis même décision : les mêmes documents sont réécrits (identifiants fixés par la version du groupe)', async () => {
    const { alice, g, parAlice } = await sejour();
    const essai1 = await lotsCloture(alice, g, parAlice, 'parts');
    await assertSucceeds(ecrireLots(alice, g, parAlice, [essai1[0]!]));
    const ids1 = (await restesActifs(alice, g)).map((o) => o.id).sort();
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice, 'parts')));
    const restes = await restesActifs(alice, g);
    expect(restes.map((o) => o.id).sort()).toEqual(ids1);
    expect(restes.reduce((n, o) => n + (o.amountCents as number), 0)).toBe(4000);
    expect(await planCoherentServeur(alice, g)).toBe(true);
  });

  it('deux clôtures préparées en même temps (deux téléphones) : la seconde est refusée en entier, rien n’est doublé', async () => {
    const { alice, g, parAlice } = await sejour();
    const a = await lotsCloture(alice, g, parAlice, 'porteur');
    const b = await lotsCloture(alice, g, parAlice, 'porteur');
    await assertSucceeds(ecrireLots(alice, g, parAlice, a));
    await assertFails(ecrireLots(alice, g, parAlice, [b.at(-1)!]));
    await assertFails(ecrireLots(alice, g, parAlice, b));
    expect(await restesActifs(alice, g)).toHaveLength(1);
    expect(await lire(alice, g, 'settlements')).toHaveLength(1);
    expect((await lire(alice, g, 'history')).filter((h) => h.action === 'close')).toHaveLength(1);
    expect(await planCoherentServeur(alice, g)).toBe(true);
  });

  it('clôturer / rouvrir deux fois, réouverture envoyée deux fois : chaque virement « fait » ne devient qu’un seul règlement', async () => {
    const { alice, bruno, g, parAlice, parBruno } = await sejour();
    const rouvrir = async () => {
      const groupe = await groupeLu(alice, g);
      const virements = (await lire(alice, g, 'settlements')) as unknown as Virement[];
      const operations = (await lire(alice, g, 'operations')) as never;
      return preparerReouverture({ groupe, auteur: parAlice, virements, operations, now: Date.now(), aujourdhuiStr: aujourdhui() });
    };
    for (let tour = 0; tour < 2; tour++) {
      await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
      expect(await planCoherentServeur(alice, g)).toBe(true);
      const virements = await lire(alice, g, 'settlements');
      if (tour === 0) {
        expect(virements).toHaveLength(1);
        await assertSucceeds(cocherVirement(bruno, g, parBruno, virements[0]!.id, true));
      } else {
        // Le règlement de la première clôture est compté : plus rien à faire.
        expect(virements).toHaveLength(0);
      }
      // Deux téléphones de l'organisateur envoient la même réouverture.
      const l1 = await rouvrir();
      const l2 = await rouvrir();
      await assertSucceeds(ecrireLots(alice, g, parAlice, l1));
      await assertSucceeds(ecrireLots(alice, g, parAlice, l2));
      const ops = await lire(alice, g, 'operations');
      expect(ops.filter((o) => o.subtype === 'reglement' && o.deleted === false)).toHaveLength(1);
      expect(ops.filter((o) => o.subtype === 'reste_cagnotte' && o.deleted === false)).toHaveLength(0);
      expect(await lire(alice, g, 'settlements')).toHaveLength(0);
      expect(computeBalances(await entree(alice, g)).caisseCents).toBe(4000);
    }
  });

  it('réouverture interrompue (virements figés restés sur le groupe ouvert) : la clôture suivante les convertit, sans double plan', async () => {
    const { alice, bruno, g, parAlice, parBruno } = await sejour();
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
    const [v] = await lire(alice, g, 'settlements');
    await assertSucceeds(cocherVirement(bruno, g, parBruno, v!.id, true));
    // Seul le passage à « ouvert » arrive (le reste du lot est perdu).
    const lots = preparerReouverture({
      groupe: await groupeLu(alice, g), auteur: parAlice, virements: [], operations: (await lire(alice, g, 'operations')) as never, now: Date.now(), aujourdhuiStr: aujourdhui(),
    });
    await assertSucceeds(ecrireLots(alice, g, parAlice, lots));
    expect(await lire(alice, g, 'settlements')).toHaveLength(1);
    // Nouvelle clôture : le virement « fait » devient un règlement, l'ancien plan disparaît, le nouveau est vide.
    await assertSucceeds(ecrireLots(alice, g, parAlice, await lotsCloture(alice, g, parAlice)));
    expect(await lire(alice, g, 'settlements')).toHaveLength(0);
    expect((await lire(alice, g, 'operations')).filter((o) => o.subtype === 'reglement')).toHaveLength(1);
    expect(await restesActifs(alice, g)).toHaveLength(1);
    expect(await planCoherentServeur(alice, g)).toBe(true);
  });

  it('20 membres, famille, 19 virements : clôture (20 opérations de reste de cagnotte) puis réouverture, limites de lot et d’appels get respectées', async () => {
    const { alice, g, mAlice, parAlice } = await groupeAvecBruno().then((c) => ({ ...c, parAlice: { memberId: c.mAlice, uid: 'alice' } }));
    const ids = Array.from({ length: 18 }, (_, i) => `x${String(i).padStart(2, '0')}`);
    await admin(async (db) => {
      for (const [i, id] of ids.entries()) {
        await setDoc(doc(db, 'groups', g, 'members', id), {
          name: `Membre ${i}`, weightCenti: 100, familyId: i === 0 ? 'solo' : null, periods: [{ from: '2026-01-01', to: null }], removed: false, order: 10 + i,
          createdAt: new Date(), createdBy: mAlice, updatedAt: new Date(), updatedBy: mAlice, updatedByUid: 'alice', rev: 1, deleted: false, deletedAt: null, deletedBy: null,
        });
      }
      await setDoc(doc(db, 'groups', g, 'families', 'solo'), {
        name: 'Solo', referentId: ids[0], createdAt: new Date(), createdBy: mAlice, updatedAt: new Date(), updatedBy: mAlice, updatedByUid: 'alice', rev: 1, deleted: false, deletedAt: null, deletedBy: null,
      });
    });
    const membres = (await lire(alice, g, 'members')) as unknown as MemberInput[];
    expect(membres).toHaveLength(20);
    // Alice paie 200 € pour les 20 (10 € chacun) : 19 débiteurs, un créancier, donc 19 virements ; la cagnotte reçoit 100 €.
    await creerDepense(alice, g, parAlice, nouvelIdOperation(alice, g), {
      ...depenseDe(mAlice, 20000, membres.map((m) => m.id)),
    });
    await verser(alice, g, parAlice, mAlice, 10000);
    const lots = await lotsCloture(alice, g, parAlice, 'parts');
    expect(lots).toHaveLength(2);
    expect(nbEcritures(lots[0]!)).toBe(40); // 20 opérations + 20 entrées d'historique
    expect(lots[1]!.filter((e) => e.genre === 'document')).toHaveLength(19);
    await assertSucceeds(ecrireLots(alice, g, parAlice, lots));
    expect((await lire(alice, g, 'settlements')).length).toBe(19);
    expect((await lire(alice, g, 'operations')).filter((o) => o.subtype === 'reste_cagnotte')).toHaveLength(20);
    expect((await getDoc(doc(alice, 'groups', g))).data()!.status).toBe('clos');
    // Réouverture : 19 suppressions + 20 suppressions douces + groupe, en un lot.
    const virements = (await lire(alice, g, 'settlements')) as unknown as Virement[];
    const operations = (await lire(alice, g, 'operations')) as never;
    const ouv = preparerReouverture({ groupe: await groupeLu(alice, g), auteur: parAlice, virements, operations, now: Date.now(), aujourdhuiStr: aujourdhui() });
    expect(ouv).toHaveLength(1);
    await assertSucceeds(ecrireLots(alice, g, parAlice, ouv));
    expect((await lire(alice, g, 'settlements'))).toHaveLength(0);
    expect((await lire(alice, g, 'operations')).filter((o) => o.subtype === 'reste_cagnotte' && o.deleted === false)).toHaveLength(0);
    expect((await getDoc(doc(alice, 'groups', g))).data()!.status).toBe('ouvert');
  });
});

describe('étape 8 : photos de tickets (receipts)', () => {
  const photo = (n: number, v = 7): PhotoCompressee => ({ octets: new Uint8Array(n).fill(v), mime: 'image/jpeg', width: 640, height: 480 });
  const donnees = (mAlice: string, mBruno: string): DonneesDepense => ({
    type: 'depense', amountCents: 2000, date: aujourdhui(), label: 'Restaurant', categoryId: null,
    payers: [{ who: mAlice, amountCents: 2000 }], beneficiaries: [{ memberId: mAlice, weightCenti: 100 }, { memberId: mBruno, weightCenti: 100 }],
    from: null, to: null, subtype: null,
  });
  const brut = (n: number) => ({ data: Bytes.fromUint8Array(new Uint8Array(n)), mime: 'image/jpeg', width: 1, height: 1, createdBy: 'x', createdAt: serverTimestamp() });
  const lireOp = async (db: Firestore, g: string, id: string) => ({ ...(await getDoc(doc(db, 'groups', g, 'operations', id))).data()!, id }) as unknown as Operation;
  const historique = async (db: Firestore, g: string, id: string) =>
    (await getDocs(collection(db, 'groups', g, 'history'))).docs.map((d) => d.data()).filter((h) => h.targetId === id);

  it('création : 900 000 octets acceptés, 900 001 refusés', async () => {
    const { bruno, g } = await groupeAvecBruno();
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'receipts', 'ok'), brut(900000)));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'receipts', 'trop'), brut(900001)));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'receipts', 'texte'), { ...brut(10), data: 'pas des octets' }));
  });

  it('modification refusée ; suppression acceptée', async () => {
    const { bruno, g } = await groupeAvecBruno();
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'receipts', 'r1'), brut(1000)));
    await assertFails(updateDoc(doc(bruno, 'groups', g, 'receipts', 'r1'), { mime: 'image/png' }));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'receipts', 'r1'), brut(2000)));
    await assertSucceeds(deleteDoc(doc(bruno, 'groups', g, 'receipts', 'r1')));
    expect((await getDoc(doc(bruno, 'groups', g, 'receipts', 'r1'))).exists()).toBe(false);
  });

  it('lecture : membres seulement', async () => {
    const { alice, g } = await groupeAvecBruno();
    await assertSucceeds(setDoc(doc(alice, 'groups', g, 'receipts', 'r1'), brut(100)));
    await assertSucceeds(getDoc(doc(tel('bruno'), 'groups', g, 'receipts', 'r1')));
    await assertFails(getDoc(doc(tel('etranger'), 'groups', g, 'receipts', 'r1')));
    await assertFails(getDoc(doc(anonyme(), 'groups', g, 'receipts', 'r1')));
  });

  it('groupe clos : photo lisible, création et suppression refusées', async () => {
    const { alice, bruno, g } = await groupeAvecBruno();
    await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'receipts', 'r1'), brut(100)));
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertSucceeds(getDoc(doc(alice, 'groups', g, 'receipts', 'r1')));
    await assertFails(setDoc(doc(bruno, 'groups', g, 'receipts', 'r2'), brut(100)));
    await assertFails(deleteDoc(doc(bruno, 'groups', g, 'receipts', 'r1')));
  });

  it('dépense + photo dans le même lot ; hasReceipt vrai ; historique sans octets', async () => {
    const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mBruno, uid: 'bruno' };
    const id = nouvelIdOperation(bruno, g);
    await assertSucceeds(creerDepense(bruno, g, auteur, id, donnees(mAlice, mBruno), null, photo(5000)));
    expect((await lireOp(alice, g, id)).hasReceipt).toBe(true);
    const t = await lireTicket(alice, g, id);
    expect(t).toMatchObject({ width: 640, height: 480 });
    expect(t!.blob.size).toBe(5000);
    expect(t!.blob.type).toBe('image/jpeg');
    const doc1 = (await getDoc(refTicket(alice, g, id))).data()!;
    expect(doc1).toMatchObject({ mime: 'image/jpeg', createdBy: mBruno });
    const h = await historique(alice, g, id);
    expect(h.map((x) => x.action)).toEqual(['create']);
    expect(JSON.stringify(h)).not.toContain('Bytes');
    expect(h.every((x) => !Object.values({ ...x.before, ...x.after }).some((v) => v instanceof Bytes))).toBe(true);
    // Rien de lié à la photo dans l'historique (un seul document par élément).
    expect((await getDocs(collection(alice, 'groups', g, 'history'))).docs.filter((d) => d.data().coll === 'receipts')).toHaveLength(0);
  });

  it('photo refusée (> 900 000 octets) : la dépense du même lot est refusée aussi', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const id = nouvelIdOperation(alice, g);
    await assertFails(creerDepense(alice, g, { memberId: mAlice, uid: 'alice' }, id, donnees(mAlice, mBruno), null, photo(900001)));
    expect((await getDoc(doc(alice, 'groups', g, 'operations', id))).exists()).toBe(false);
  });

  it('ajout puis retrait sur une dépense existante : hasReceipt, historique, rev', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const id = nouvelIdOperation(alice, g);
    await assertSucceeds(creerDepense(alice, g, auteur, id, donnees(mAlice, mBruno)));
    const v1 = await lireOp(alice, g, id);
    expect(v1.hasReceipt).toBe(false);
    await assertSucceeds(modifierDepense(alice, g, auteur, v1, donnees(mAlice, mBruno), { action: 'ajouter', photo: photo(3000) }));
    const v2 = await lireOp(alice, g, id);
    expect(v2).toMatchObject({ hasReceipt: true, rev: 2 });
    expect((await lireTicket(alice, g, id))!.blob.size).toBe(3000);
    await assertSucceeds(modifierDepense(alice, g, auteur, v2, donnees(mAlice, mBruno), { action: 'retirer' }));
    const v3 = await lireOp(alice, g, id);
    expect(v3).toMatchObject({ hasReceipt: false, rev: 3 });
    expect(await lireTicket(alice, g, id)).toBeNull();
    const h = (await historique(alice, g, id)).sort((a, b) => a.baseRev === null ? -1 : (a.baseRev ?? 0) - (b.baseRev ?? 0));
    expect(h.map((x) => [x.action, x.before?.hasReceipt ?? null, x.after?.hasReceipt])).toEqual([
      ['create', null, false],
      ['update', false, true],
      ['update', true, false],
    ]);
  });

  it('remplacement : suppression puis création (deux lots), la nouvelle photo remplace l’ancienne', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const id = nouvelIdOperation(alice, g);
    await creerDepense(alice, g, auteur, id, donnees(mAlice, mBruno), null, photo(1000, 1));
    const v = await lireOp(alice, g, id);
    await assertSucceeds(modifierDepense(alice, g, auteur, v, donnees(mAlice, mBruno), { action: 'remplacer', photo: photo(2000, 2) }));
    const t = await lireTicket(alice, g, id);
    expect(t!.blob.size).toBe(2000);
    expect((await lireOp(alice, g, id)).hasReceipt).toBe(true);
  });

  it('supprimer et recréer le même document dans UN seul lot est refusé (d’où les deux lots)', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const id = nouvelIdOperation(alice, g);
    await creerDepense(alice, g, auteur, id, donnees(mAlice, mBruno), null, photo(1000));
    const b = writeBatch(alice);
    supprimerTicketDansLot(b, alice, g, id);
    creerTicketDansLot(b, alice, g, auteur, id, photo(1500));
    await assertFails(b.commit());
  });

  it('groupe clos : ajout, retrait et remplacement de photo refusés, la photo reste lisible', async () => {
    const { alice, g, mAlice, mBruno } = await groupeAvecBruno();
    const auteur = { memberId: mAlice, uid: 'alice' };
    const avec = nouvelIdOperation(alice, g);
    const sans = nouvelIdOperation(alice, g);
    await creerDepense(alice, g, auteur, avec, donnees(mAlice, mBruno), null, photo(1000));
    await creerDepense(alice, g, auteur, sans, donnees(mAlice, mBruno));
    const vAvec = await lireOp(alice, g, avec);
    const vSans = await lireOp(alice, g, sans);
    await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
    await assertFails(modifierDepense(alice, g, auteur, vSans, donnees(mAlice, mBruno), { action: 'ajouter', photo: photo(500) }));
    await assertFails(modifierDepense(alice, g, auteur, vAvec, donnees(mAlice, mBruno), { action: 'retirer' }));
    await assertFails(modifierDepense(alice, g, auteur, vAvec, donnees(mAlice, mBruno), { action: 'remplacer', photo: photo(500) }));
    // Le second lot (création) est lui aussi rejeté : on lui laisse le temps avant de relire.
    await new Promise((r) => setTimeout(r, 1000));
    expect((await lireTicket(alice, g, avec))!.blob.size).toBe(1000);
    expect((await lireOp(alice, g, avec)).hasReceipt).toBe(true);
    expect(await lireTicket(alice, g, sans)).toBeNull();
  });
});

describe('étape 10 : rôles, téléphones, lien, suppression', () => {
  const lireGroupe = async (db: Firestore, g: string) => (await getDoc(doc(db, 'groups', g))).data() as unknown as GroupDoc;
  const lireMembre = async (db: Firestore, g: string, m: string) =>
    ({ ...(await getDoc(doc(db, 'groups', g, 'members', m))).data()!, id: m }) as unknown as Membre;
  const existe = (db: Firestore, chemin: string) => getDoc(doc(db, chemin)).then((s) => s.exists());
  const nbDocs = (db: Firestore, g: string, c: string) => getDocs(collection(db, 'groups', g, c)).then((s) => s.size);
  const COLLECTIONS = ['operations', 'receipts', 'history', 'settlements', 'presets', 'families', 'members', 'devices'];

  describe('co-organisateurs', () => {
    it('un organisateur ajoute et retire un co-organisateur ; un membre ne le peut pas', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const auteurB = { memberId: mBruno, uid: 'bruno' };
      await assertFails(definirOrganisateurs(bruno, g, auteurB, await lireGroupe(bruno, g), [mAlice, mBruno]));
      await assertFails(updateDoc(doc(bruno, 'groups', g), { organizers: [mAlice, mBruno] }));
      expect((await lireGroupe(alice, g)).organizers).toEqual([mAlice]);

      const auteurA = { memberId: mAlice, uid: 'alice' };
      await definirOrganisateurs(alice, g, auteurA, await lireGroupe(alice, g), ajouterOrganisateur([mAlice], mBruno));
      expect((await lireGroupe(bruno, g)).organizers).toEqual([mAlice, mBruno]);

      // Le co-organisateur agit comme organisateur : il révoque un téléphone et retire l'autre organisateur.
      await assertSucceeds(updateDoc(doc(bruno, 'groups', g, 'devices', 'alice'), { revoked: true }));
      await admin((db) => updateDoc(doc(db, 'groups', g, 'devices', 'alice'), { revoked: false }));
      await definirOrganisateurs(bruno, g, auteurB, await lireGroupe(bruno, g), retirerOrganisateur([mAlice, mBruno], mAlice));
      expect((await lireGroupe(bruno, g)).organizers).toEqual([mBruno]);
      // Alice n'est plus organisatrice.
      await assertFails(definirOrganisateurs(alice, g, auteurA, await lireGroupe(alice, g), [mAlice]));
      await assertFails(updateDoc(doc(alice, 'groups', g, 'devices', 'bruno'), { revoked: true }));
      // L'historique garde la trace.
      const h = (await getDocs(collection(alice, 'groups', g, 'history'))).docs.map((x) => x.data()).filter((x) => x.coll === 'groups');
      expect(h.some((x) => x.action === 'update' && JSON.stringify(x.after?.organizers) === JSON.stringify([mAlice, mBruno]))).toBe(true);
    });

    it('jamais zéro organisateur (règles) ; transmettre son rôle fonctionne', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const auteurA = { memberId: mAlice, uid: 'alice' };
      const gd = await lireGroupe(alice, g);
      await assertFails(updateDoc(doc(alice, 'groups', g), { organizers: [] }));
      await assertFails(updateDoc(doc(alice, 'groups', g), { organizers: 'alice' }));
      await assertFails(updateDoc(doc(alice, 'groups', g), { organizers: Array.from({ length: 21 }, (_, i) => `m${i}`) }));
      await expect(definirOrganisateurs(alice, g, auteurA, gd, [])).rejects.toThrow('au moins un organisateur');
      await definirOrganisateurs(alice, g, auteurA, gd, transmettreRole([mAlice], mAlice, mBruno));
      expect((await lireGroupe(bruno, g)).organizers).toEqual([mBruno]);
      await assertFails(updateDoc(doc(bruno, 'groups', g), { organizers: [] }));
      expect((await lireGroupe(bruno, g)).organizers).toEqual([mBruno]);
    });

    it('un organisateur ne peut pas être retiré du groupe (règles) : d’abord lui retirer son rôle', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const auteurA = { memberId: mAlice, uid: 'alice' };
      const auteurB = { memberId: mBruno, uid: 'bruno' };
      await definirOrganisateurs(alice, g, auteurA, await lireGroupe(alice, g), [mAlice, mBruno]);
      // Bruno (co-organisateur) tente de retirer Alice, encore organisatrice : refusé, ses téléphones restent.
      await assertFails(retirerMembreEtTelephones(bruno, g, auteurB, await lireMembre(bruno, g, mAlice)));
      expect((await lireMembre(alice, g, mAlice)).removed).toBe(false);
      await assertSucceeds(getDoc(doc(alice, 'groups', g)));
      // Ni lui-même.
      await assertFails(retirerMembreEtTelephones(bruno, g, auteurB, await lireMembre(bruno, g, mBruno)));
      // Rôle retiré d'abord : le retrait passe.
      await definirOrganisateurs(bruno, g, auteurB, await lireGroupe(bruno, g), [mBruno]);
      expect(await retirerMembreEtTelephones(bruno, g, auteurB, await lireMembre(bruno, g, mAlice))).toBe(1);
      expect((await lireMembre(bruno, g, mAlice)).removed).toBe(true);
    });

    it('nom du séjour : chaîne de 1 à 60 caractères, pour un membre comme pour l’organisateur', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const stamp = (memberId: string, uid: string) => ({ updatedAt: serverTimestamp(), updatedBy: memberId, updatedByUid: uid, rev: 5 });
      for (const name of ['', 'x'.repeat(61), 42, null]) {
        await assertFails(updateDoc(doc(bruno, 'groups', g), { name, ...stamp(mBruno, 'bruno') }));
        await assertFails(updateDoc(doc(alice, 'groups', g), { name, ...stamp(mAlice, 'alice') }));
      }
      await assertSucceeds(updateDoc(doc(bruno, 'groups', g), { name: 'x'.repeat(60), ...stamp(mBruno, 'bruno') }));
    });

    it('renommer : tout membre sur un séjour ouvert ; clos : l’organisateur seulement', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const auteurA = { memberId: mAlice, uid: 'alice' };
      const auteurB = { memberId: mBruno, uid: 'bruno' };
      await assertSucceeds(renommerSejour(bruno, g, auteurB, await lireGroupe(bruno, g), 'Été 2027'));
      expect((await lireGroupe(alice, g)).name).toBe('Été 2027');
      await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
      await assertFails(renommerSejour(bruno, g, auteurB, await lireGroupe(bruno, g), 'Autre'));
      await assertSucceeds(renommerSejour(alice, g, auteurA, await lireGroupe(alice, g), 'Corrigé'));
      expect((await lireGroupe(alice, g)).name).toBe('Corrigé');
    });
  });

  describe('retrait et téléphones', () => {
    it('retirer un membre révoque ses téléphones dans le même lot ; rétablir les rend', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      const auteurA = { memberId: mAlice, uid: 'alice' };
      // Un second téléphone de Bruno.
      const bruno2 = tel('bruno2');
      await rejoindre(bruno2, 'bruno2', (await lireGroupe(alice, g)).inviteCode);
      await rattacherAvecCode(bruno2, 'bruno2', g, mBruno, '5678');
      await assertSucceeds(getDoc(doc(bruno2, 'groups', g)));

      expect(await retirerMembreEtTelephones(alice, g, auteurA, await lireMembre(alice, g, mBruno))).toBe(2);
      expect((await lireMembre(alice, g, mBruno)).removed).toBe(true);
      for (const t of ['bruno', 'bruno2']) {
        expect((await getDoc(doc(alice, 'groups', g, 'devices', t))).data()!.revoked).toBe(true);
      }
      await assertFails(getDoc(doc(bruno, 'groups', g)));
      await assertFails(getDocs(collection(bruno, 'groups', g, 'members')));
      await assertFails(getDocs(collection(bruno, 'groups', g, 'operations')));
      await assertFails(getDocs(collection(bruno2, 'groups', g, 'history')));
      // Alice n'est pas touchée.
      await assertSucceeds(getDoc(doc(alice, 'groups', g)));

      expect(await retablirMembreEtTelephones(alice, g, auteurA, await lireMembre(alice, g, mBruno))).toBe(2);
      expect((await lireMembre(alice, g, mBruno)).removed).toBe(false);
      await assertSucceeds(getDoc(doc(bruno, 'groups', g)));
      await assertSucceeds(getDoc(doc(bruno2, 'groups', g)));
    });

    it('un membre ne peut ni retirer un membre ni révoquer un téléphone', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupeAvecBruno();
      await assertFails(retirerMembreEtTelephones(bruno, g, { memberId: mBruno, uid: 'bruno' }, await lireMembre(bruno, g, mAlice)));
      await assertFails(revoquerTelephone(bruno, g, 'alice'));
      expect((await lireMembre(alice, g, mAlice)).removed).toBe(false);
      await assertSucceeds(getDoc(doc(alice, 'groups', g)));
    });

    it('téléphone révoqué : plus aucune lecture ni écriture du groupe, ne peut plus rejoindre, ne peut pas se dé-révoquer', async () => {
      const { alice, bruno, g, mAlice, mBruno, inviteCode } = await groupeAvecBruno();
      await revoquerTelephone(alice, g, 'bruno');
      await assertFails(getDoc(doc(bruno, 'groups', g)));
      await assertFails(getDocs(collection(bruno, 'groups', g, 'members')));
      await assertFails(getDocs(collection(bruno, 'groups', g, 'settlements')));
      await assertFails(getDoc(doc(bruno, 'groups', g, 'receipts', 'x')));
      await assertFails(getDoc(doc(bruno, 'groups', g, 'pins', 'inexistant')));
      await assertFails(ajouterMembre(bruno, g, { memberId: mBruno, uid: 'bruno' }, { name: 'Zoé', weightCenti: 100, periods: [], order: 5 }));
      await assertFails(updateDoc(doc(bruno, 'groups', g), { name: 'Piraté' }));
      await assertFails(updateDoc(doc(bruno, 'groups', g, 'devices', 'bruno'), { revoked: false }));
      await expect(rejoindre(bruno, 'bruno', inviteCode)).rejects.toThrow(MSG_TELEPHONE_RETIRE);
      // Il lit encore son propre document (pour savoir qu'il est révoqué), rien d'autre.
      expect((await getDoc(doc(bruno, 'groups', g, 'devices', 'bruno'))).data()!.revoked).toBe(true);
      // L'organisateur le rétablit.
      await revoquerTelephone(alice, g, 'bruno', false);
      await assertSucceeds(getDoc(doc(bruno, 'groups', g)));
      expect(mAlice).toBeTruthy();
    });

    it('l’organisateur liste les téléphones, pas un membre', async () => {
      const { alice, bruno, g } = await groupeAvecBruno();
      expect((await getDocs(collection(alice, 'groups', g, 'devices'))).size).toBe(2);
      await assertFails(getDocs(collection(bruno, 'groups', g, 'devices')));
    });
  });

  describe('lien d’invitation', () => {
    it('changer le lien : nouvelle invitation active, ancienne désactivée, groupe mis à jour ; les admis restent', async () => {
      const { alice, bruno, g, mAlice, inviteCode } = await groupeAvecBruno();
      const nouveau = await changerLien(alice, g, { memberId: mAlice, uid: 'alice' }, await lireGroupe(alice, g));
      expect(nouveau).not.toBe(inviteCode);
      expect((await lireGroupe(alice, g)).inviteCode).toBe(nouveau);
      expect((await getDoc(doc(alice, 'invites', inviteCode))).data()!.active).toBe(false);
      expect((await getDoc(doc(alice, 'invites', nouveau))).data()).toMatchObject({ groupId: g, active: true });
      // Bruno, déjà admis, garde son accès.
      await assertSucceeds(getDoc(doc(bruno, 'groups', g)));
      // Ancien lien : refusé (même en écrivant directement le document du téléphone).
      const carole = tel('carole');
      await expect(rejoindre(carole, 'carole', inviteCode)).rejects.toThrow(MSG_INVITE_DESACTIVEE);
      await assertFails(
        setDoc(doc(carole, 'groups', g, 'devices', 'carole'), {
          inviteCode, memberId: null, pinHash: null, revoked: false, createdAt: serverTimestamp(), lastSeenAt: serverTimestamp(),
        }),
      );
      // Nouveau lien : accepté.
      await expect(rejoindre(carole, 'carole', nouveau)).resolves.toMatchObject({ groupId: g });
    });

    it('changer le lien est refusé à un membre ; désactiver / réactiver par l’organisateur', async () => {
      const { alice, bruno, g, mBruno, inviteCode } = await groupeAvecBruno();
      await assertFails(changerLien(bruno, g, { memberId: mBruno, uid: 'bruno' }, await lireGroupe(bruno, g)));
      await assertFails(definirLienActif(bruno, inviteCode, false));
      expect((await getDoc(doc(alice, 'invites', inviteCode))).data()!.active).toBe(true);

      await definirLienActif(alice, inviteCode, false);
      await expect(rejoindre(tel('carole'), 'carole', inviteCode)).rejects.toThrow(MSG_INVITE_DESACTIVEE);
      await definirLienActif(alice, inviteCode, true);
      await expect(rejoindre(tel('carole'), 'carole', inviteCode)).resolves.toMatchObject({ groupId: g });
    });
  });

  describe('code à 4 chiffres', () => {
    it('l’organisateur réinitialise le code : un nouveau téléphone en crée un autre ; un membre ne le peut pas', async () => {
      const { alice, bruno, g, mAlice, mBruno, inviteCode } = await groupeAvecBruno();
      await assertFails(reinitialiserCode(bruno, g, mAlice));
      await reinitialiserCode(alice, g, mBruno);
      // Le téléphone actuel de Bruno fonctionne toujours.
      await assertSucceeds(getDoc(doc(bruno, 'groups', g)));
      // Nouveau téléphone : plus de code → il en crée un.
      const bruno2 = tel('bruno2');
      await rejoindre(bruno2, 'bruno2', inviteCode);
      expect(await etatCode(bruno2, g, mBruno)).toBe('a-creer');
      await rattacherNouveauCode(bruno2, 'bruno2', g, mBruno, '9999');
      expect((await getDoc(doc(bruno2, 'groups', g, 'devices', 'bruno2'))).data()!.memberId).toBe(mBruno);
      // L'ancien code ne passe plus, le nouveau oui.
      const bruno3 = tel('bruno3');
      await rejoindre(bruno3, 'bruno3', inviteCode);
      expect(await etatCode(bruno3, g, mBruno)).toBe('a-saisir');
      await expect(rattacherAvecCode(bruno3, 'bruno3', g, mBruno, '5678')).rejects.toThrow(MSG_CODE_INCORRECT);
      await expect(rattacherAvecCode(bruno3, 'bruno3', g, mBruno, '9999')).resolves.toBeUndefined();
    });
  });

  describe('séjour clôturé', () => {
    it('« Je ne suis pas dans la liste » : message clair au lieu d’un échec générique', async () => {
      const { alice, g, inviteCode } = await groupeAvecBruno();
      await admin((db) => updateDoc(doc(db, 'groups', g), { status: 'clos' }));
      const carole = tel('carole');
      await rejoindre(carole, 'carole', inviteCode);
      await expect(ajouterMoi(carole, 'carole', g, 'Carole', '4321', 5)).rejects.toThrow(MSG_GROUPE_CLOS);
      expect((await getDoc(doc(alice, 'groups', g, 'devices', 'carole'))).data()!.memberId).toBeNull();
    });
  });

  describe('suppression du groupe', () => {
    /** Groupe peuplé : dépenses (dont une avec photo), famille, groupe réutilisable, virement, historique. */
    async function groupePeuple(extraHistorique = 0) {
      const base = await groupeAvecBruno();
      const { alice, g, mAlice, mBruno } = base;
      const auteur = { memberId: mAlice, uid: 'alice' };
      const donneesDepense = (label: string): DonneesDepense => ({
        type: 'depense', amountCents: 2000, date: aujourdhui(), label, categoryId: null,
        payers: [{ who: mAlice, amountCents: 2000 }],
        beneficiaries: [{ memberId: mAlice, weightCenti: 100 }, { memberId: mBruno, weightCenti: 100 }],
        from: null, to: null, subtype: null,
      });
      const photo: PhotoCompressee = { octets: new Uint8Array(500).fill(3), mime: 'image/jpeg', width: 10, height: 10 };
      await creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donneesDepense('Avec photo'), null, photo);
      await creerDepense(alice, g, auteur, nouvelIdOperation(alice, g), donneesDepense('Sans photo'));
      const membres = await Promise.all([mAlice, mBruno].map((m) => lireMembre(alice, g, m)));
      await creerFamille(alice, g, auteur, { name: 'Les A', referentId: mAlice, memberIds: [mAlice] }, membres);
      await creerPreset(alice, g, auteur, { name: 'Tous', memberIds: [mAlice, mBruno] });
      await admin(async (db) => {
        await setDoc(doc(db, 'groups', g, 'settlements', 'v1'), { amountCents: 100, done: false });
        for (let i = 0; i < extraHistorique; i += 450) {
          const lot = writeBatch(db);
          for (let j = i; j < Math.min(extraHistorique, i + 450); j++) lot.set(doc(db, 'groups', g, 'history', `h${j}`), { coll: 'operations', targetId: 'x', action: 'update' });
          await lot.commit();
        }
      });
      return base;
    }

    it('l’organisateur purge tout (groupe, sous-collections, téléphones, invitation désactivée, index personnel)', async () => {
      const { alice, bruno, g, mAlice, inviteCode } = await groupePeuple();
      expect(await nbDocs(alice, g, 'receipts')).toBe(1);
      await demarrerSuppression(alice, g, await lireGroupe(alice, g));
      expect((await lireGroupe(alice, g)).status).toBe('suppression');
      expect((await getDoc(doc(alice, 'invites', inviteCode))).data()!.active).toBe(false);
      // Plus aucune écriture normale pendant la suppression.
      await assertFails(ajouterMembre(alice, g, { memberId: mAlice, uid: 'alice' }, { name: 'Zoé', weightCenti: 100, periods: [], order: 9 }));
      await assertSucceeds(getDoc(doc(bruno, 'groups', g)));

      const etapes: string[] = [];
      await purgerGroupe(alice, g, 'alice', (p) => etapes.push(p.etape));
      expect(etapes).toContain('Dépenses');
      expect(etapes.at(-1)).toBe('Terminé');

      await admin(async (db) => {
        expect(await existe(db, `groups/${g}`)).toBe(false);
        for (const c of COLLECTIONS) expect(await nbDocs(db, g, c), c).toBe(0);
        for (const m of [mAlice]) expect(await existe(db, `groups/${g}/pins/${m}`)).toBe(false);
        expect((await getDoc(doc(db, 'users', 'alice'))).data()!.groups).toEqual([]);
        expect((await getDoc(doc(db, 'users', 'bruno'))).data()!.groups).toEqual([g]);
        expect((await getDoc(doc(db, 'invites', inviteCode))).data()!.active).toBe(false);
      });
    });

    it('plus de 400 documents : purge par lots', async () => {
      const { alice, g } = await groupePeuple(950);
      await demarrerSuppression(alice, g, await lireGroupe(alice, g));
      await purgerGroupe(alice, g, 'alice');
      await admin(async (db) => {
        expect(await existe(db, `groups/${g}`)).toBe(false);
        expect(await nbDocs(db, g, 'history')).toBe(0);
      });
    }, 60_000);

    it('reprise après interruption : on termine avec ce qui reste', async () => {
      const { alice, g } = await groupePeuple();
      await demarrerSuppression(alice, g, await lireGroupe(alice, g));
      // Interruption simulée : une partie seulement a été supprimée.
      await admin(async (db) => {
        for (const c of ['history', 'operations', 'receipts']) {
          for (const d of (await getDocs(collection(db, 'groups', g, c))).docs) await deleteDoc(d.ref);
        }
      });
      expect((await lireGroupe(alice, g)).status).toBe('suppression');
      await purgerGroupe(alice, g, 'alice');
      await admin(async (db) => {
        expect(await existe(db, `groups/${g}`)).toBe(false);
        for (const c of COLLECTIONS) expect(await nbDocs(db, g, c), c).toBe(0);
      });
    });

    it('refusée à un membre (même en suppression) et à un organisateur tant que le groupe n’est pas en suppression', async () => {
      const { alice, bruno, g } = await groupePeuple();
      // Groupe ouvert : l'organisateur ne peut rien supprimer en masse.
      await assertFails(deleteDoc(doc(alice, 'groups', g)));
      await assertFails(deleteDoc(doc(alice, 'groups', g, 'members', (await getDocs(collection(alice, 'groups', g, 'members'))).docs[0]!.id)));
      await assertFails(purgerGroupe(alice, g, 'alice'));
      // Un membre ne peut pas passer le groupe en suppression…
      await assertFails(updateDoc(doc(bruno, 'groups', g), { status: 'suppression' }));
      await assertFails(demarrerSuppression(bruno, g, await lireGroupe(bruno, g)));
      // … ni purger quand l'organisateur l'a fait.
      await demarrerSuppression(alice, g, await lireGroupe(alice, g));
      await assertFails(purgerGroupe(bruno, g, 'bruno'));
      await assertFails(deleteDoc(doc(bruno, 'groups', g)));
      await assertFails(deleteDoc(doc(bruno, 'groups', g, 'operations', (await getDocs(collection(alice, 'groups', g, 'operations'))).docs[0]!.id)));
      await admin(async (db) => {
        expect(await existe(db, `groups/${g}`)).toBe(true);
        expect(await nbDocs(db, g, 'members')).toBe(2);
        expect(await nbDocs(db, g, 'operations')).toBe(2);
      });
    });

    it('pendant la suppression, un membre ne crée ni historique ni code (rien ne survivrait à la purge) ; photo orpheline purgée aussi', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupePeuple();
      const auteurA = { memberId: mAlice, uid: 'alice' };
      await ajouterMembre(alice, g, auteurA, { name: 'Zoé', weightCenti: 100, periods: [], order: 7 });
      const mZoe = (await getDocs(query(collection(alice, 'groups', g, 'members'), where('name', '==', 'Zoé')))).docs[0]!.id;
      // Photo sans dépense « hasReceipt » (n'importe quel membre peut en créer une).
      await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'receipts', 'orpheline'), { data: Bytes.fromUint8Array(new Uint8Array(10)) }));
      const entree = () => ({ coll: 'operations', targetId: 'x', action: 'update', by: mBruno, byUid: 'bruno', at: serverTimestamp() });
      await assertSucceeds(setDoc(doc(bruno, 'groups', g, 'history', 'h-ouvert'), entree()));

      await demarrerSuppression(alice, g, await lireGroupe(alice, g));
      await assertFails(setDoc(doc(bruno, 'groups', g, 'history', 'h-suppr'), entree()));
      await assertFails(setDoc(doc(bruno, 'groups', g, 'pins', mZoe), { pinHash: 'a'.repeat(64), createdAt: serverTimestamp() }));

      await purgerGroupe(alice, g, 'alice');
      await admin(async (db) => {
        expect(await existe(db, `groups/${g}`)).toBe(false);
        for (const c of COLLECTIONS) expect(await nbDocs(db, g, c), c).toBe(0);
        expect(await existe(db, `groups/${g}/pins/${mZoe}`)).toBe(false);
      });
    });

    it('lien périmé à l’écran (un autre organisateur vient de le changer) : aucun lien actif oublié', async () => {
      const { alice, bruno, g, mAlice, mBruno, inviteCode } = await groupeAvecBruno();
      await definirOrganisateurs(alice, g, { memberId: mAlice, uid: 'alice' }, await lireGroupe(alice, g), [mAlice, mBruno]);
      const perime = await lireGroupe(alice, g);
      const codeBruno = await changerLien(bruno, g, { memberId: mBruno, uid: 'bruno' }, await lireGroupe(bruno, g));
      const codeAlice = await changerLien(alice, g, { memberId: mAlice, uid: 'alice' }, perime);
      expect((await lireGroupe(alice, g)).inviteCode).toBe(codeAlice);
      for (const c of [inviteCode, codeBruno]) expect((await getDoc(doc(alice, 'invites', c))).data()!.active, c).toBe(false);
      // Suppression lancée depuis un écran périmé : c'est bien le lien actuel qui est désactivé.
      await demarrerSuppression(bruno, g, perime);
      expect((await getDoc(doc(alice, 'invites', codeAlice))).data()!.active).toBe(false);
    });

    it('un co-organisateur peut aussi purger', async () => {
      const { alice, bruno, g, mAlice, mBruno } = await groupePeuple();
      await definirOrganisateurs(alice, g, { memberId: mAlice, uid: 'alice' }, await lireGroupe(alice, g), [mAlice, mBruno]);
      await demarrerSuppression(bruno, g, await lireGroupe(bruno, g));
      await purgerGroupe(bruno, g, 'bruno');
      await admin(async (db) => expect(await existe(db, `groups/${g}`)).toBe(false));
    });
  });
});
