import { describe, expect, it } from 'vitest';
import { applyPotDecision, computeBalances, type MemberInput } from '../calc';
import { alice, B2, B4, bruno, depense, membre, pour } from '../demo/scenarios';
import {
  apercuCloture,
  decouper,
  dernierJourParDefaut,
  MAX_ECRITURES_PAR_LOT,
  nbEcritures,
  obstacleCloture,
  poids,
  preparerCloture,
  preparerReouverture,
  texteBandeauClos,
  texteDecision,
  texteProgression,
  texteResteCagnotte,
  texteVirement,
  type Ecriture,
  type Virement,
} from './cloture';

const norm = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
const nomDe = (id: string) => ({ alice: 'Alice', bruno: 'Bruno', chloe: 'Chloé', emma: 'Emma' })[id] ?? id;
const base = { idPrefix: 'rc', now: 1 };
const plan = (a: ReturnType<typeof apercuCloture>) => {
  if (a.etat !== 'ok') throw new Error(a.message);
  return a.plan.map((v) => norm(texteVirement(v, nomDe))).sort();
};
const auteur = { memberId: 'alice', uid: 'ua' };
const groupe = { id: 'g1', rev: 4, name: 'Vacances', status: 'ouvert', potHolderId: 'alice' };

describe('aperçu de la clôture par décision (cas B2 : 49,00 € restent dans la cagnotte)', () => {
  it('porteur (Alice) : une sortie de 49 € vers Alice ; Chloé → Bruno 17,00 € et Alice → Bruno 16,00 €', () => {
    const a = apercuCloture(B2.input, { ...base, mode: 'porteur', potHolderId: 'alice', lastDay: '2026-07-04' });
    expect(a.etat).toBe('ok');
    if (a.etat !== 'ok') return;
    expect(a.caisseCents).toBe(4900);
    expect(a.operations).toHaveLength(1);
    expect(a.operations[0]).toMatchObject({ id: 'rc-porteur', type: 'sortie', amountCents: 4900, to: 'alice', subtype: 'reste_cagnotte', date: '2026-07-04' });
    expect(plan(a)).toEqual(['Alice → Bruno 16,00 €', 'Chloé → Bruno 17,00 €']);
    expect(a.bilan.caisseCents).toBe(0);
  });

  it('report : une dépense « Report vers le séjour suivant » payée par la cagnotte, partagée entre présents ; caisse à 0', () => {
    const a = apercuCloture(B2.input, { ...base, mode: 'report', potHolderId: null, lastDay: '2026-07-04' });
    if (a.etat !== 'ok') throw new Error(a.message);
    expect(a.operations).toHaveLength(1);
    expect(a.operations[0]).toMatchObject({ type: 'depense', amountCents: 4900, label: 'Report vers le séjour suivant', subtype: 'reste_cagnotte', payers: [{ who: 'POT', amountCents: 4900 }] });
    expect(a.operations[0]!.beneficiaries).toHaveLength(3);
    expect(a.bilan.caisseCents).toBe(0);
    // A +33 −16,33…, B idem, C −17 −16,33… : deux virements de Chloé, somme 33,34 € (cf. architecture B2).
    const textes = plan(a);
    expect(textes).toHaveLength(2);
    expect(a.plan.reduce((n, v) => n + v.amountCents, 0)).toBe(3334);
    expect(a.plan.every((v) => v.fromMemberId === 'chloe')).toBe(true);
  });

  it('parts : une sortie par présent le dernier jour (total 49,00 €) ; les absents ce jour-là n’en reçoivent pas', () => {
    const a = apercuCloture(B2.input, { ...base, mode: 'parts', potHolderId: null, lastDay: '2026-07-04' });
    if (a.etat !== 'ok') throw new Error(a.message);
    expect(a.operations).toHaveLength(3);
    expect(a.operations.reduce((n, o) => n + o.amountCents, 0)).toBe(4900);
    expect(a.operations.map((o) => o.amountCents).sort()).toEqual([1633, 1633, 1634]);
    expect(a.operations.every((o) => o.type === 'sortie' && o.subtype === 'reste_cagnotte')).toBe(true);
    // Bruno part le 03/07 : seuls Alice et Chloé se partagent le reste.
    const partiTot: typeof B2.input = { ...B2.input, members: B2.input.members.map((m) => (m.id === 'bruno' ? { ...m, periods: [{ from: '2026-07-01', to: '2026-07-03' }] } : m)) };
    const b = apercuCloture(partiTot, { ...base, mode: 'parts', potHolderId: null, lastDay: '2026-07-04' });
    if (b.etat !== 'ok') throw new Error(b.message);
    expect(b.operations.map((o) => o.to).sort()).toEqual(['alice', 'chloe']);
    expect(b.operations.map((o) => o.amountCents).sort()).toEqual([2450, 2450]);
  });

  it('autre : refusé tant que la caisse n’est pas vide ; sans opération une fois vide', () => {
    const a = apercuCloture(B2.input, { ...base, mode: 'autre', potHolderId: null, lastDay: '2026-07-04' });
    expect(a).toMatchObject({ etat: 'erreur' });
    expect((a as { message: string }).message).toMatch(/contient encore 49,00/);
    const vide: typeof B2.input = { ...B2.input, operations: [...B2.input.operations, { id: 'x', type: 'sortie', amountCents: 4900, date: '2026-07-04', to: 'alice' }] };
    const b = apercuCloture(vide, { ...base, mode: 'autre', potHolderId: null, lastDay: '2026-07-04' });
    if (b.etat !== 'ok') throw new Error(b.message);
    expect(b.operations).toEqual([]);
    expect(b.plan).toHaveLength(2);
  });

  it('erreurs : porteur absent, date invalide, personne présent le dernier jour, caisse négative, dépense à corriger', () => {
    const msg = (a: ReturnType<typeof apercuCloture>) => (a.etat === 'erreur' ? a.message : 'ok');
    expect(msg(apercuCloture(B2.input, { ...base, mode: 'porteur', potHolderId: null, lastDay: '2026-07-04' }))).toMatch(/porteur/);
    expect(msg(apercuCloture(B2.input, { ...base, mode: 'parts', potHolderId: null, lastDay: 'hier' }))).toMatch(/date valide/);
    expect(msg(apercuCloture(B2.input, { ...base, mode: 'parts', potHolderId: null, lastDay: '2027-01-01' }))).toMatch(/Personne/);
    const negative = { ...B2.input, operations: [...B2.input.operations, { id: 'y', type: 'sortie' as const, amountCents: 6000, date: '2026-07-04', to: 'alice' }] };
    expect(msg(apercuCloture(negative, { ...base, mode: 'porteur', potHolderId: 'alice', lastDay: '2026-07-04' }))).toMatch(/cagnotte est négative/);
    const incoherente = { ...B2.input, operations: [...B2.input.operations, depense('z', 1000, [{ who: 'alice', amountCents: 900 }], pour(alice, bruno))] };
    expect(obstacleCloture(incoherente)).toMatch(/1 dépense à corriger/);
    expect(obstacleCloture(B2.input)).toBeNull();
  });

  it('caisse vide : aucune opération, quelle que soit la décision (cas B4 : un seul virement Chloé → référent de la famille)', () => {
    for (const mode of ['porteur', 'parts', 'report'] as const) {
      const a = apercuCloture(B4.input, { ...base, mode, potHolderId: null, lastDay: '2026-07-04' });
      if (a.etat !== 'ok') throw new Error(a.message);
      expect(a.operations).toEqual([]);
      expect(a.plan).toEqual([{ fromEntity: 'M:chloe', toEntity: 'F:martin', fromMemberId: 'chloe', toMemberId: 'alice', amountCents: 4286 }]);
    }
  });

  it('même résultat que le moteur (applyPotDecision) : l’aperçu = ce qui sera écrit', () => {
    const p = { mode: 'parts' as const, potHolderId: null, lastDay: '2026-07-04', idPrefix: 'rc', now: 1 };
    const a = apercuCloture(B2.input, p);
    const m = applyPotDecision(B2.input, p);
    if (a.etat !== 'ok') throw new Error(a.message);
    expect(a.operations).toEqual(m.operations);
    expect(computeBalances({ ...B2.input, operations: [...B2.input.operations, ...a.operations] }).members).toEqual(a.bilan.members);
  });
});

describe('dernier jour et textes', () => {
  it('dernier jour = date de la dernière dépense (reste de cagnotte et supprimées ignorés), sinon aujourd’hui', () => {
    const ops = [
      { type: 'depense' as const, date: '2026-07-04', deleted: false },
      { type: 'depense' as const, date: '2026-07-09', deleted: false },
      { type: 'depense' as const, date: '2026-07-20', deleted: true },
      { type: 'depense' as const, date: '2026-07-25', subtype: 'reste_cagnotte' as const },
      { type: 'transfert' as const, date: '2026-08-01' },
    ];
    expect(dernierJourParDefaut(ops, '2026-12-01')).toBe('2026-07-09');
    expect(dernierJourParDefaut([], '2026-12-01')).toBe('2026-12-01');
  });
  it('phrases : reste de cagnotte, virement, progression, bandeau, décision', () => {
    expect(norm(texteResteCagnotte({ type: 'sortie', amountCents: 1633, to: 'alice' }, nomDe))).toBe('Alice reçoit 16,33 € de la cagnotte');
    expect(texteResteCagnotte({ type: 'depense', amountCents: 4900, beneficiaries: pour(alice, bruno) }, nomDe)).toMatch(/^Report vers le séjour suivant : 49,00.€ pris sur la cagnotte, partagés entre 2 personnes$/);
    expect(texteProgression(3, 5)).toBe('3 virements sur 5 faits');
    expect(texteProgression(1, 5)).toBe('1 virement sur 5 fait');
    expect(texteProgression(0, 2)).toBe('0 virement sur 2 fait');
    expect(texteBandeauClos(new Date(2026, 10, 29, 12).getTime())).toBe('Séjour clôturé le 29/11/2026 — lecture seule');
    expect(texteBandeauClos(null)).toBe('Séjour clôturé — lecture seule');
    expect(texteDecision('porteur', 'Alice')).toMatch(/Alice/);
    expect(texteDecision('autre', null)).toMatch(/à la main/);
  });
});

describe('préparation du lot de clôture', () => {
  let n = 0;
  const entree = (input: typeof B2.input, mode: 'porteur' | 'parts' | 'report' | 'autre', extra: { note?: string } = {}) => {
    const apercu = apercuCloture(input, { ...base, mode, potHolderId: 'alice', lastDay: '2026-07-04' });
    if (apercu.etat !== 'ok') throw new Error(apercu.message);
    n = 0;
    return { groupe, auteur, apercu, mode, note: extra.note ?? '', nouvelId: () => `s${++n}`, now: 1000 };
  };

  it('reste de cagnotte : deux lots ; opérations (groupe ouvert) puis plan figé + status clos dans le DERNIER lot', () => {
    const lots = preparerCloture(entree(B2.input, 'porteur'));
    expect(lots).toHaveLength(2);
    const [ops, fin] = lots as [Ecriture[], Ecriture[]];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ genre: 'historise', mod: { coll: 'operations', id: 'rc-porteur', action: 'create' } });
    const doc = (ops[0] as { mod: { data: Record<string, unknown> } }).mod.data;
    expect(doc).toMatchObject({ type: 'sortie', amountCents: 4900, to: 'alice', subtype: 'reste_cagnotte', rev: 1, deleted: false, createdBy: 'alice', updatedByUid: 'ua', hasReceipt: false });
    // Plan figé : 2 documents `settlements` (tous « à faire »), puis le groupe en dernier.
    expect(fin.slice(0, -1).every((e) => e.genre === 'document' && e.coll === 'settlements')).toBe(true);
    expect(fin.filter((e) => e.genre === 'document')).toHaveLength(2);
    expect(fin.filter((e) => e.genre === 'document').map((e) => (e as { id: string }).id)).toEqual(['s1', 's2']);
    expect((fin[0] as { data: unknown }).data).toMatchObject({ done: false, doneAt: null, doneBy: null, doneByUid: null, amountCents: expect.any(Number) });
    const dernier = fin.at(-1) as { genre: string; mod: { coll: string; id: string; action: string; baseRev: number; data: Record<string, unknown> } };
    expect(dernier).toMatchObject({ genre: 'historise', mod: { coll: 'groups', id: 'g1', action: 'close', baseRev: 4 } });
    expect(dernier.mod.data).toMatchObject({ status: 'clos', closedBy: 'alice', rev: 5, updatedBy: 'alice', updatedByUid: 'ua', potDecision: { mode: 'porteur', note: '', decidedBy: 'alice' } });
    // `status: 'clos'` n'apparaît que dans le dernier lot.
    const avecClos = lots.filter((l) => l.some((e) => e.genre === 'historise' && (e.mod.data as { status?: string }).status === 'clos'));
    expect(avecClos).toEqual([fin]);
  });

  it('familles : le virement figé va au référent (B4) et la caisse vide donne un seul lot, sans décision', () => {
    const lots = preparerCloture(entree(B4.input, 'porteur'));
    expect(lots).toHaveLength(1);
    const lot = lots[0]!;
    expect(lot).toHaveLength(2);
    expect(lot[0]).toMatchObject({ genre: 'document', coll: 'settlements', data: { fromEntity: 'M:chloe', toEntity: 'F:martin', fromMemberId: 'chloe', toMemberId: 'alice', amountCents: 4286, done: false } });
    expect((lot[1] as { mod: { data: Record<string, unknown> } }).mod.data.potDecision).toBeNull();
  });

  it('mode « autre » : la décision (avec sa note) est gardée même sans opération', () => {
    const vide: typeof B2.input = { ...B2.input, operations: [...B2.input.operations, { id: 'x', type: 'sortie', amountCents: 4900, date: '2026-07-04', to: 'alice' }] };
    const lots = preparerCloture(entree(vide, 'autre', { note: ' Cadeau commun ' }));
    expect(lots).toHaveLength(1);
    const g = lots[0]!.at(-1) as { mod: { data: Record<string, unknown> } };
    expect(g.mod.data.potDecision).toMatchObject({ mode: 'autre', note: 'Cadeau commun' });
  });

  it('20 membres en mode « parts » : 20 opérations (40 écritures) puis 19 virements : chaque lot reste sous 500 écritures', () => {
    const membres: MemberInput[] = Array.from({ length: 20 }, (_, i) => membre(`m${String(i).padStart(2, '0')}`, `M${i}`, 100, { order: i }));
    // Chaque membre i paie une dépense de (i+1) € pour tous : 20 soldes distincts non nuls ; la cagnotte reçoit 100 €.
    const operations = [
      ...membres.map((m, i) => depense(`d${i}`, (i + 1) * 100 + 7, [{ who: m.id, amountCents: (i + 1) * 100 + 7 }], pour(...membres))),
      { id: 'v', type: 'versement' as const, amountCents: 10000, date: '2026-07-04', from: 'm00' },
    ];
    const lots = preparerCloture(entree({ members: membres, operations }, 'parts'));
    expect(lots.length).toBeGreaterThanOrEqual(2);
    for (const l of lots) expect(nbEcritures(l)).toBeLessThanOrEqual(MAX_ECRITURES_PAR_LOT);
    expect(lots[0]).toHaveLength(20);
    expect(nbEcritures(lots[0]!)).toBe(40);
    const virements = lots.flat().filter((e) => e.genre === 'document');
    expect(virements.length).toBeGreaterThan(5);
    expect(virements.length).toBeLessThanOrEqual(19);
    expect(lots.at(-1)!.at(-1)).toMatchObject({ mod: { coll: 'groups', action: 'close' } });
  });

  it('découpage : plus de 400 écritures → plusieurs lots, ordre conservé, clôture dans le dernier', () => {
    const docs: Ecriture[] = Array.from({ length: 450 }, (_, i) => ({ genre: 'document', coll: 'settlements', id: `s${i}`, data: {} }));
    const lots = decouper(docs);
    expect(lots.map((l) => l.length)).toEqual([400, 50]);
    expect(lots.flat().map((e) => (e as { id: string }).id)).toEqual(docs.map((e) => (e as { id: string }).id));
    expect(poids({ genre: 'suppression', coll: 'settlements', id: 'x' })).toBe(1);
    // 300 dépenses historisées = 600 écritures → 3 lots.
    const hist: Ecriture[] = Array.from({ length: 300 }, (_, i) => ({ genre: 'historise', mod: { coll: 'operations', id: `o${i}`, action: 'create', data: {} } }));
    expect(decouper(hist).map(nbEcritures)).toEqual([400, 200]);
  });
});

describe('préparation du lot de réouverture', () => {
  const virements: Virement[] = [
    { id: 's1', fromEntity: 'M:chloe', toEntity: 'M:bruno', fromMemberId: 'chloe', toMemberId: 'bruno', amountCents: 1700, done: true, doneAt: new Date(2026, 6, 12, 10).getTime(), doneBy: 'bruno', doneByUid: 'ub' },
    { id: 's2', fromEntity: 'M:alice', toEntity: 'M:bruno', fromMemberId: 'alice', toMemberId: 'bruno', amountCents: 1600, done: false, doneAt: null, doneBy: null, doneByUid: null },
  ];
  const operations = [
    { id: 'o1', rev: 1, type: 'depense', subtype: null, deleted: false },
    { id: 'rc-porteur', rev: 1, type: 'sortie', subtype: 'reste_cagnotte', deleted: false, amountCents: 4900 },
    { id: 'rc-vieux', rev: 3, type: 'sortie', subtype: 'reste_cagnotte', deleted: true },
  ];

  it('groupe rouvert en premier ; « fait » → transfert règlement ; settlements supprimés ; reste de cagnotte en suppression douce', () => {
    let k = 0;
    const lots = preparerReouverture({
      groupe: { ...groupe, status: 'clos' },
      auteur,
      virements,
      operations,
      nouvelIdOperation: () => `r${++k}`,
      now: 5000,
      aujourdhuiStr: '2026-12-01',
    });
    expect(lots).toHaveLength(1);
    const lot = lots[0]!;
    expect(lot[0]).toMatchObject({ genre: 'historise', mod: { coll: 'groups', id: 'g1', action: 'reopen', data: { status: 'ouvert', potDecision: null, closedAt: null, closedBy: null, rev: 5 } } });
    const reglements = lot.filter((e) => e.genre === 'historise' && e.mod.coll === 'operations' && e.mod.action === 'create');
    expect(reglements).toHaveLength(1);
    expect((reglements[0] as { mod: { id: string; data: Record<string, unknown> } }).mod).toMatchObject({
      id: 'r1',
      data: { type: 'transfert', subtype: 'reglement', from: 'chloe', to: 'bruno', amountCents: 1700, date: '2026-07-12', rev: 1, createdBy: 'alice' },
    });
    expect(lot.filter((e) => e.genre === 'suppression').map((e) => (e as { id: string }).id)).toEqual(['s1', 's2']);
    const supprimees = lot.filter((e) => e.genre === 'historise' && e.mod.action === 'delete');
    expect(supprimees).toHaveLength(1);
    expect(supprimees[0]).toMatchObject({ mod: { coll: 'operations', id: 'rc-porteur', data: { deleted: true, deletedBy: 'alice', rev: 2 } } });
  });

  it('sans virement fait, le règlement n’est pas créé ; la date manquante devient celle du jour', () => {
    const lots = preparerReouverture({
      groupe: { ...groupe, status: 'clos' },
      auteur,
      virements: [{ ...virements[0]!, doneAt: null }],
      operations: [],
      nouvelIdOperation: () => 'r1',
      now: 1,
      aujourdhuiStr: '2026-12-01',
    });
    const r = lots[0]!.find((e) => e.genre === 'historise' && e.mod.coll === 'operations') as unknown as { mod: { data: { date: string } } };
    expect(r.mod.data.date).toBe('2026-12-01');
  });
});
