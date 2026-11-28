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
  collection,
  doc,
  getDoc,
  getDocs,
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
