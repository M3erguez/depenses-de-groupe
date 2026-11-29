import { describe, expect, it } from 'vitest';
import { alice, B1, B2, B3_DEPENSE, B4, bruno, chloe, depense, JOUR, membre, pour } from '../demo/scenarios';
import {
  adjustPayersToPot,
  applyPotDecision,
  checkOperationPot,
  checkPotShare,
  computeBalances,
  potRemainderOperations,
  settlementEntities,
  type BalancesResult,
} from './balances';
import { fnv1a32 } from './split';
import { planSettlements, settle } from './settle';
import { CalcError, POT, type CalcInput, type OperationInput } from './types';

const plain = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ');

function invariant(r: BalancesResult): void {
  const sum = Object.values(r.members).reduce((a, b) => a + b, 0);
  expect(sum + r.potCents).toBe(0);
}

const abc = [alice, bruno, chloe];
const memberTransfers = (input: CalcInput, r: BalancesResult) =>
  planSettlements(settlementEntities(input, r)).map((t) => [t.fromMemberId, t.toMemberId, t.amountCents]);

describe('B1 : deux dépenses simples', () => {
  it('soldes A +45,00 ; B −15,00 ; C −30,00', () => {
    const r = computeBalances(B1.input);
    expect(r.members).toEqual({ alice: 4500, bruno: -1500, chloe: -3000 });
    expect(r.potCents).toBe(0);
    expect(r.invalid).toEqual([]);
    invariant(r);
  });
  it('virements : Chloé → Alice 30,00 ; Bruno → Alice 15,00', () => {
    const r = computeBalances(B1.input);
    expect(memberTransfers(B1.input, r)).toEqual([
      ['bruno', 'alice', 1500],
      ['chloe', 'alice', 3000],
    ]);
  });
});

describe('B2 : cagnotte', () => {
  it('A +33 ; B +33 ; C −17 ; POT −49 (caisse 49)', () => {
    const r = computeBalances(B2.input);
    expect(r.members).toEqual({ alice: 3300, bruno: 3300, chloe: -1700 });
    expect(r.potCents).toBe(-4900);
    expect(r.caisseCents).toBe(4900);
    expect(r.potNegative).toBe(false);
    invariant(r);
  });

  it('porteur (Alice) : A −16 ; B +33 ; C −17 → Chloé → Bruno 17,00 ; Alice → Bruno 16,00', () => {
    const { operations, balances } = applyPotDecision(B2.input, {
      mode: 'porteur',
      potHolderId: 'alice',
      lastDay: '2026-07-10',
    });
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      id: 'reste_cagnotte-porteur',
      type: 'sortie',
      amountCents: 4900,
      to: 'alice',
      date: '2026-07-10',
      subtype: 'reste_cagnotte',
    });
    expect(balances.members).toEqual({ alice: -1600, bruno: 3300, chloe: -1700 });
    expect(balances.potCents).toBe(0);
    expect(memberTransfers(B2.input, balances)).toEqual([
      ['alice', 'bruno', 1600],
      ['chloe', 'bruno', 1700],
    ]);
  });

  it('report : 49 € partagés 1633/1633/1634 selon le hash', () => {
    const { operations, balances } = applyPotDecision(B2.input, {
      mode: 'report',
      potHolderId: 'alice',
      lastDay: '2026-07-10',
      idPrefix: 'clos',
      now: 42,
    });
    expect(operations).toHaveLength(1);
    const op = operations[0]!;
    expect(op).toMatchObject({
      id: 'clos-report',
      type: 'depense',
      label: 'Report vers le séjour suivant',
      payers: [{ who: POT, amountCents: 4900 }],
      clientCreatedAt: 42,
    });
    // 4900 / 3 = 1633 reste 1 : le centime va au plus petit fnv1a32(id|membre)
    const winner = ['alice', 'bruno', 'chloe'].sort((a, b) => fnv1a32(`${op.id}|${a}`) - fnv1a32(`${op.id}|${b}`))[0]!;
    const part = (m: string) => (m === winner ? 1634 : 1633);
    expect(balances.members).toEqual({
      alice: 3300 - part('alice'),
      bruno: 3300 - part('bruno'),
      chloe: -1700 - part('chloe'),
    });
    expect(balances.potCents).toBe(0);
    invariant(balances);
  });

  it('report, exemple du document : A +16,67 ; B +16,67 ; C −33,34 quand Chloé reçoit le centime', () => {
    const op: OperationInput = depense('x', 4900, [{ who: POT, amountCents: 4900 }], pour(alice, bruno, chloe));
    // on cherche un id d'opération pour lequel Chloé a le plus petit hash
    let id = 0;
    const h = (m: string) => fnv1a32(`r${id}|${m}`);
    while (!(h('chloe') < h('alice') && h('chloe') < h('bruno'))) id++;
    const r = computeBalances({ ...B2.input, operations: [...B2.input.operations, { ...op, id: `r${id}` }] });
    expect(r.members).toEqual({ alice: 1667, bruno: 1667, chloe: -3334 });
  });

  it('parts : sorties vers chaque membre selon les parts du dernier jour', () => {
    const { operations, balances } = applyPotDecision(B2.input, {
      mode: 'parts',
      potHolderId: null,
      lastDay: '2026-07-10',
    });
    expect(operations.map((o) => o.type)).toEqual(['sortie', 'sortie', 'sortie']);
    expect(operations.reduce((a, o) => a + o.amountCents, 0)).toBe(4900);
    expect(operations.map((o) => o.id)).toEqual([
      'reste_cagnotte-parts-alice',
      'reste_cagnotte-parts-bruno',
      'reste_cagnotte-parts-chloe',
    ]);
    expect(balances.potCents).toBe(0);
    invariant(balances);
  });

  it('parts : un membre à 0 part ne reçoit pas de sortie', () => {
    const input: CalcInput = { ...B2.input, members: [...abc, membre('bebe', 'Bébé', 0)] };
    const ops = potRemainderOperations(input, { mode: 'parts', potHolderId: null, lastDay: '2026-07-10' });
    expect(ops.map((o) => o.to)).toEqual(['alice', 'bruno', 'chloe']);
  });

  it('autre : aucune opération générée', () => {
    const { operations, balances } = applyPotDecision(B2.input, {
      mode: 'autre',
      potHolderId: 'alice',
      lastDay: '2026-07-10',
    });
    expect(operations).toEqual([]);
    expect(balances.caisseCents).toBe(4900);
  });

  it('caisse nulle : rien à faire', () => {
    expect(potRemainderOperations(B1.input, { mode: 'porteur', potHolderId: null, lastDay: JOUR })).toEqual([]);
  });

  it('erreurs explicites', () => {
    const p = { lastDay: '2026-07-10' };
    expect(() => potRemainderOperations(B2.input, { ...p, mode: 'porteur', potHolderId: null })).toThrow(/porteur/);
    expect(() => potRemainderOperations(B2.input, { ...p, mode: 'porteur', potHolderId: 'zoe' })).toThrow(CalcError);
    expect(() =>
      potRemainderOperations(B2.input, { mode: 'parts', potHolderId: null, lastDay: '2027-01-01' }),
    ).toThrow(/Personne/);
    expect(() =>
      potRemainderOperations(B2.input, { mode: 'report', potHolderId: null, lastDay: '2027-01-01' }),
    ).toThrow(/Personne/);
    const negatif: CalcInput = {
      members: abc,
      operations: [{ id: 's', type: 'sortie', amountCents: 100, date: JOUR, to: 'alice' }],
    };
    expect(() => potRemainderOperations(negatif, { ...p, mode: 'porteur', potHolderId: 'alice' })).toThrow(
      /négative/,
    );
  });
});

describe('B3 : contrôle de caisse', () => {
  it('caisse 49,00, dépense 60 € tout cagnotte → avertissement, 49,00 + 11,00 membre', () => {
    const input: CalcInput = { ...B2.input, operations: [...B2.input.operations] };
    const c = checkOperationPot(input, B3_DEPENSE);
    expect(c.ok).toBe(false);
    expect(c.caisseCents).toBe(4900);
    expect(plain(c.message)).toBe('La cagnotte ne contient que 49,00 €');
    expect(c.proposal).toEqual({ potCents: 4900, memberCents: 1100 });
    expect(adjustPayersToPot(B3_DEPENSE.payers!, c.availableCents, 'chloe')).toEqual([
      { who: POT, amountCents: 4900 },
      { who: 'chloe', amountCents: 1100 },
    ]);
  });

  it('modification : la version précédente de l’opération n’est pas comptée', () => {
    // la dépense b2-4 (60 € payés par la cagnotte) passe à 109 € : 109 ≤ 100 + 9 disponible
    const modif = { ...B2.input.operations[3]!, amountCents: 10900, payers: [{ who: POT, amountCents: 10900 }] };
    expect(checkOperationPot(B2.input, modif).ok).toBe(true);
    expect(checkOperationPot(B2.input, { ...modif, amountCents: 11000, payers: [{ who: POT, amountCents: 11000 }] }).ok).toBe(false);
  });

  it('paiement mixte : seule la part cagnotte est contrôlée', () => {
    const op = depense('n', 8000, [{ who: 'alice', amountCents: 3000 }, { who: POT, amountCents: 5000 }], pour(alice));
    expect(checkOperationPot(B2.input, op)).toMatchObject({ ok: false, potShareCents: 5000 });
  });

  it('sortie et opérations sans part cagnotte', () => {
    expect(checkOperationPot(B2.input, { id: 'n', type: 'sortie', amountCents: 5000, date: JOUR, to: 'alice' }).ok).toBe(
      false,
    );
    expect(checkOperationPot(B2.input, { id: 'n', type: 'sortie', amountCents: 4900, date: JOUR, to: 'alice' }).ok).toBe(
      true,
    );
    expect(checkOperationPot(B1.input, { id: 'n', type: 'transfert', amountCents: 1, date: JOUR, from: 'alice', to: 'bruno' }).ok).toBe(true);
    expect(checkOperationPot(B1.input, { id: 'n', type: 'depense', amountCents: 1, date: JOUR }).ok).toBe(true);
  });

  it('cagnotte vide ou négative', () => {
    expect(checkPotShare(0, 1000)).toMatchObject({
      ok: false,
      availableCents: 0,
      message: 'La cagnotte est vide',
      proposal: { potCents: 0, memberCents: 1000 },
    });
    expect(checkPotShare(-500, 1000).proposal).toEqual({ potCents: 0, memberCents: 1000 });
    expect(checkPotShare(1000, 1000).ok).toBe(true);
  });

  it('adjustPayersToPot : fusion avec le membre déjà payeur, cagnotte vide retirée', () => {
    expect(
      adjustPayersToPot(
        [
          { who: 'alice', amountCents: 1000 },
          { who: POT, amountCents: 3000 },
          { who: POT, amountCents: 1000 },
        ],
        2500,
        'alice',
      ),
    ).toEqual([
      { who: 'alice', amountCents: 2500 },
      { who: POT, amountCents: 2500 },
    ]);
    expect(adjustPayersToPot([{ who: POT, amountCents: 3000 }], 0, 'bruno')).toEqual([
      { who: 'bruno', amountCents: 3000 },
    ]);
    const same = [{ who: POT, amountCents: 3000 }];
    const r = adjustPayersToPot(same, 5000, 'bruno');
    expect(r).toEqual(same);
    expect(r[0]).not.toBe(same[0]);
  });

  it('alerte rouge si la caisse passe sous 0', () => {
    const r = computeBalances({
      ...B2.input,
      operations: [...B2.input.operations, depense('conc', 5000, [{ who: POT, amountCents: 5000 }], pour(alice))],
    });
    expect(r.caisseCents).toBe(-100);
    expect(r.potNegative).toBe(true);
  });
});

describe('B4 : famille', () => {
  it('A +167,14 ; B −82,86 ; E −41,42 ; C −42,86 ; Martin +42,86', () => {
    const r = computeBalances(B4.input);
    expect(r.members).toEqual({ alice: 16714, bruno: -8286, chloe: -4286, emma: -4142 });
    expect(r.families).toEqual([
      {
        familyId: 'martin',
        name: 'Famille Martin',
        referentId: 'alice',
        balanceCents: 4286,
        members: [
          { memberId: 'alice', balanceCents: 16714 },
          { memberId: 'bruno', balanceCents: -8286 },
          { memberId: 'emma', balanceCents: -4142 },
        ],
      },
    ]);
    invariant(r);
  });

  it('un seul virement : Chloé → Alice 42,86', () => {
    const r = computeBalances(B4.input);
    expect(planSettlements(settlementEntities(B4.input, r))).toEqual([
      { fromEntity: 'M:chloe', toEntity: 'F:martin', fromMemberId: 'chloe', toMemberId: 'alice', amountCents: 4286 },
    ]);
  });

  it('référent absent : premier membre de la famille ; famille vide ou supprimée ignorée', () => {
    const input: CalcInput = {
      ...B4.input,
      families: [
        { id: 'martin', name: 'Martin', referentId: 'parti' },
        { id: 'vide', name: 'Vide', referentId: 'alice' },
        { id: 'old', name: 'Ancienne', referentId: 'chloe', deleted: true },
      ],
      members: B4.input.members.map((m) => (m.id === 'chloe' ? { ...m, familyId: 'old' } : m)),
    };
    const r = computeBalances(input);
    expect(r.families.map((f) => f.familyId)).toEqual(['martin', 'vide']);
    expect(settlementEntities(input, r)).toEqual([
      { id: 'F:martin', memberId: 'alice', balanceCents: 4286 },
      { id: 'M:chloe', memberId: 'chloe', balanceCents: -4286 },
    ]);
  });
});

describe('référent hors de sa famille (modifications concurrentes)', () => {
  it('les virements de la famille passent par un de ses membres, pas par le référent sorti', () => {
    const input: CalcInput = {
      ...B4.input,
      // Chloé est indiquée comme référente de Martin mais n'en fait plus partie.
      families: [{ id: 'martin', name: 'Martin', referentId: 'chloe' }],
    };
    const r = computeBalances(input);
    const ents = settlementEntities(input, r);
    expect(ents.find((e) => e.id === 'F:martin')!.memberId).not.toBe('chloe');
    expect(planSettlements(ents).every((t) => t.fromMemberId !== t.toMemberId)).toBe(true);
  });
});

describe('B5 : prêt et remboursement', () => {
  const pret: OperationInput = {
    id: 'p',
    type: 'transfert',
    subtype: 'pret',
    amountCents: 2000,
    date: JOUR,
    from: 'alice',
    to: 'bruno',
  };
  it('prêt Alice → Bruno 20 € : A +20, B −20', () => {
    expect(computeBalances({ members: abc, operations: [pret] }).members).toEqual({ alice: 2000, bruno: -2000, chloe: 0 });
  });
  it('remboursement Bruno → Alice 20 € : 0', () => {
    const remb: OperationInput = { ...pret, id: 'r', subtype: 'remboursement', from: 'bruno', to: 'alice' };
    expect(computeBalances({ members: abc, operations: [pret, remb] }).members).toEqual({ alice: 0, bruno: 0, chloe: 0 });
  });
});

describe('B6 : suppression douce', () => {
  it('supprimée : ne compte plus ; restaurée : recompte', () => {
    const ops = B1.input.operations.map((o) => ({ ...o }));
    ops[0]!.deleted = true;
    expect(computeBalances({ ...B1.input, operations: ops }).members).toEqual({ alice: -1500, bruno: 1500, chloe: 0 });
    ops[0]!.deleted = false;
    expect(computeBalances({ ...B1.input, operations: ops }).members).toEqual({ alice: 4500, bruno: -1500, chloe: -3000 });
  });
});

describe('B7 : paiement mixte et opération incohérente', () => {
  it('100 € payés Alice 60 + cagnotte 40 : valide', () => {
    const op = depense('m', 10000, [{ who: 'alice', amountCents: 6000 }, { who: POT, amountCents: 4000 }], pour(alice, bruno));
    const r = computeBalances({ members: abc, operations: [op] });
    expect(r.invalid).toEqual([]);
    expect(r.members).toEqual({ alice: 1000, bruno: -5000, chloe: 0 });
    expect(r.potCents).toBe(4000);
    invariant(r);
  });
  it('somme des payeurs (60 + 30) ≠ montant (100) : incohérente, exclue', () => {
    const op = depense('m', 10000, [{ who: 'alice', amountCents: 6000 }, { who: POT, amountCents: 3000 }], pour(alice, bruno));
    const r = computeBalances({ members: abc, operations: [op, ...B1.input.operations] });
    expect(r.invalid).toHaveLength(1);
    expect(r.invalid[0]!.operationId).toBe('m');
    expect(plain(r.invalid[0]!.reason)).toBe('La somme des payeurs (90,00 €) diffère du montant (100,00 €)');
    expect(r.members).toEqual({ alice: 4500, bruno: -1500, chloe: -3000 });
    expect(r.potCents).toBe(0);
  });
});

describe('opérations incohérentes : autres cas', () => {
  const base = { date: JOUR };
  const cas: [string, OperationInput, RegExp][] = [
    ['montant négatif', { ...base, id: '1', type: 'transfert', amountCents: -1, from: 'alice', to: 'bruno' }, /Montant invalide/],
    ['montant décimal', { ...base, id: '2', type: 'versement', amountCents: 1.5, from: 'alice' }, /Montant invalide/],
    ['date invalide', { id: '3', type: 'versement', amountCents: 1, date: '04/07/2026', from: 'alice' }, /Date invalide/],
    ['sans payeur', { ...base, id: '4', type: 'depense', amountCents: 100, beneficiaries: pour(alice) }, /Aucun payeur/],
    ['payeur inconnu', depense('5', 100, [{ who: 'zoe', amountCents: 100 }], pour(alice)), /Payeur inconnu/],
    ['part payeur invalide', depense('6', 100, [{ who: 'alice', amountCents: -100 }], pour(alice)), /payeur invalide/],
    ['dépense sans champ bénéficiaires', { ...base, id: '7b', type: 'depense', amountCents: 1, payers: [{ who: 'alice', amountCents: 1 }] }, /Aucun bénéficiaire/],
    ['sans bénéficiaire', depense('7', 100, [{ who: 'alice', amountCents: 100 }], []), /Aucun bénéficiaire/],
    ['bénéficiaire inconnu', depense('8', 100, [{ who: 'alice', amountCents: 100 }], [{ memberId: 'zoe', weightCenti: 100 }]), /Bénéficiaire inconnu/],
    ['parts nulles', depense('9', 100, [{ who: 'alice', amountCents: 100 }], [{ memberId: 'alice', weightCenti: 0 }]), /Aucune part/],
    ['bénéficiaire en double', depense('10', 100, [{ who: 'alice', amountCents: 100 }], [...pour(alice), ...pour(alice)]), /en double/],
    ['transfert sans émetteur', { ...base, id: '11', type: 'transfert', amountCents: 1, to: 'bruno' }, /Émetteur manquant/],
    ['transfert vers inconnu', { ...base, id: '12', type: 'transfert', amountCents: 1, from: 'alice', to: 'zoe' }, /Destinataire inconnu/],
    ['transfert vers soi-même', { ...base, id: '13', type: 'transfert', amountCents: 1, from: 'alice', to: 'alice' }, /identiques/],
    ['versement sans émetteur', { ...base, id: '14', type: 'versement', amountCents: 1, from: null }, /Émetteur manquant/],
    ['sortie sans destinataire', { ...base, id: '15', type: 'sortie', amountCents: 1 }, /Destinataire manquant/],
    ['apport sans personne présente', { id: '16', type: 'apport', amountCents: 1, date: '2027-01-01' }, /Aucun bénéficiaire/],
    ['type inconnu', { ...base, id: '17', type: 'cadeau' as OperationInput['type'], amountCents: 1 }, /Type d’opération inconnu/],
  ];
  it.each(cas)('%s', (_nom, op, motif) => {
    const r = computeBalances({ members: abc, operations: [op] });
    expect(r.invalid).toHaveLength(1);
    expect(r.invalid[0]!.reason).toMatch(motif);
    expect(r.members).toEqual({ alice: 0, bruno: 0, chloe: 0 });
    expect(r.potCents).toBe(0);
  });

  it('membre supprimé (deleted) : inconnu du calcul', () => {
    const r = computeBalances({
      members: [alice, { ...bruno, deleted: true }],
      operations: [depense('d', 100, [{ who: 'bruno', amountCents: 100 }], pour(alice))],
    });
    expect(r.members).toEqual({ alice: 0 });
    expect(r.invalid[0]!.reason).toMatch(/Payeur inconnu/);
  });

  it('les erreurs autres que CalcError ne sont pas avalées', () => {
    const piege = { id: 'x', type: 'depense', amountCents: 1, date: JOUR, payers: null } as unknown as OperationInput;
    // payers null est toléré (vide) ; un getter qui lève une autre erreur remonte
    expect(computeBalances({ members: abc, operations: [piege] }).invalid[0]!.reason).toMatch(/Aucun payeur/);
    const bombe = {
      id: 'y',
      type: 'versement',
      amountCents: 1,
      date: JOUR,
      get from(): string {
        throw new TypeError('boum');
      },
    } as unknown as OperationInput;
    expect(() => computeBalances({ members: abc, operations: [bombe] })).toThrow(TypeError);
  });
});

describe('apport', () => {
  it('sans bénéficiaires : présents à la date par défaut', () => {
    const r = computeBalances({
      members: [alice, bruno, membre('loin', 'Loin', 100, { periods: [] })],
      operations: [{ id: 'a', type: 'apport', amountCents: 1000, date: JOUR }],
    });
    expect(r.members).toEqual({ alice: 500, bruno: 500, loin: 0 });
    expect(r.potCents).toBe(-1000);
    expect(r.caisseCents).toBe(1000);
  });
});

describe('options', () => {
  it('excludeOperationIds', () => {
    const r = computeBalances(B1.input, { excludeOperationIds: ['b1-2'] });
    expect(r.members).toEqual({ alice: 6000, bruno: -3000, chloe: -3000 });
  });
  it('ordre identique : membres triés par id', () => {
    const x = membre('x', 'X', 100, { familyId: 'f' });
    const w = membre('w', 'W', 100, { familyId: 'f' });
    const r = computeBalances({ members: [x, w], families: [{ id: 'f', name: 'F', referentId: 'x' }], operations: [] });
    expect(r.families[0]!.members.map((m) => m.memberId)).toEqual(['w', 'x']);
  });
  it('settlementEntities : membre absent du résultat → 0', () => {
    const r = computeBalances({ members: [alice], operations: [] });
    expect(settlementEntities({ members: [alice, bruno], operations: [] }, r)).toEqual([
      { id: 'M:alice', memberId: 'alice', balanceCents: 0 },
      { id: 'M:bruno', memberId: 'bruno', balanceCents: 0 },
    ]);
  });
  it('soldes cohérents avec settle()', () => {
    const r = computeBalances(B1.input);
    expect(settle(Object.entries(r.members).map(([id, balanceCents]) => ({ id, balanceCents })))).toEqual([
      { from: 'bruno', to: 'alice', amountCents: 1500 },
      { from: 'chloe', to: 'alice', amountCents: 3000 },
    ]);
  });
});
