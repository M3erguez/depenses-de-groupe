import { describe, expect, it } from 'vitest';
import { computeBalances, planSettlements, settlementEntities, type MemberInput, type OperationInput } from '../calc';
import {
  ajouterPayeur,
  apercu,
  avertissementPresence,
  basculerBenef,
  categoriesEffectives,
  CATEGORIES_PAR_DEFAUT,
  changerDate,
  changerMontantPayeur,
  changerPart,
  doitEcrireCategories,
  ecartPayeurs,
  etatDepuisOperation,
  etatNouvelleDepense,
  groupesParJour,
  idsFamille,
  libelleDepense,
  membresProposes,
  messageEcartPayeurs,
  repartirPayeurs,
  retirerPayeur,
  selectionnerMembres,
  selectionnerPresents,
  textePayeurs,
  texteBeneficiaires,
  totalSejour,
  verifierDepense,
  type EtatDepense,
} from './depenses';

const m = (id: string, name: string, extra: Partial<MemberInput> = {}): MemberInput => ({
  id,
  name,
  weightCenti: 100,
  familyId: null,
  periods: [{ from: '2026-07-01', to: null }],
  removed: false,
  order: 0,
  ...extra,
});
const alice = m('A', 'Alice', { order: 0, familyId: 'F' });
const bruno = m('B', 'Bruno', { order: 1, familyId: 'F' });
const chloe = m('C', 'Chloé', { order: 2 });
const emma = m('E', 'Emma', { order: 3, weightCenti: 50, familyId: 'F' });
const tous = [alice, bruno, chloe, emma];

const coches = (e: EtatDepense) => e.benefs.filter((l) => l.coche).map((l) => l.memberId);

describe('état initial', () => {
  it('date, payeur = membre du téléphone, présents cochés avec leur part par défaut', () => {
    const e = etatNouvelleDepense(tous, 'C', '2026-07-10');
    expect(e.date).toBe('2026-07-10');
    expect(e.payeurs).toEqual([{ who: 'C', montant: '' }]);
    expect(coches(e)).toEqual(['A', 'B', 'C', 'E']);
    expect(e.benefs.find((l) => l.memberId === 'E')!.part).toBe('0,5');
    expect(e.selectionManuelle).toBe(false);
  });

  it('un membre retiré n’est pas coché ni proposé', () => {
    const e = etatNouvelleDepense([alice, m('R', 'Rémi', { removed: true })], 'A', '2026-07-10');
    expect(e.benefs.map((l) => l.memberId)).toEqual(['A']);
  });

  it('personne de présent : rien de coché + avertissement', () => {
    const e = etatNouvelleDepense(tous, 'A', '2026-06-01');
    expect(coches(e)).toEqual([]);
    expect(avertissementPresence(tous, '2026-06-01')).toMatch(/Personne n’est présent/);
    expect(avertissementPresence(tous, '2026-07-10')).toBeNull();
  });
});

describe('changement de date', () => {
  const arrive = [alice, m('B', 'Bruno', { order: 1, periods: [{ from: '2026-07-05', to: null }] })];

  it('recoche selon la présence tant que la sélection n’est pas modifiée à la main', () => {
    const e = etatNouvelleDepense(arrive, 'A', '2026-07-01');
    expect(coches(e)).toEqual(['A']);
    expect(coches(changerDate(e, arrive, '2026-07-06'))).toEqual(['A', 'B']);
  });

  it('conserve la sélection une fois modifiée à la main', () => {
    let e = etatNouvelleDepense(arrive, 'A', '2026-07-06');
    e = basculerBenef(e, 'B', false);
    expect(coches(changerDate(e, arrive, '2026-07-01'))).toEqual(['A']);
    expect(coches(changerDate(e, arrive, '2026-07-07'))).toEqual(['A']);
  });

  it('modifier une part compte comme une modification à la main', () => {
    let e = etatNouvelleDepense(arrive, 'A', '2026-07-06');
    e = changerPart(e, 'A', '2');
    const e2 = changerDate(e, arrive, '2026-07-01');
    expect(e2.benefs.find((l) => l.memberId === 'A')!.part).toBe('2');
    expect(coches(e2)).toEqual(['A', 'B']);
  });

  it('« Tous les présents » rétablit la sélection automatique', () => {
    let e = etatNouvelleDepense(arrive, 'A', '2026-07-06');
    e = selectionnerMembres(e, []);
    expect(coches(e)).toEqual([]);
    e = selectionnerPresents(e, arrive);
    expect(coches(e)).toEqual(['A', 'B']);
    expect(e.selectionManuelle).toBe(false);
  });

  it('« Tous les présents » puis changement de date : les parts saisies sont conservées', () => {
    let e = etatNouvelleDepense(arrive, 'A', '2026-07-06');
    e = changerPart(e, 'A', '0,5');
    e = selectionnerPresents(e, arrive);
    const e2 = changerDate(e, arrive, '2026-07-01');
    expect(coches(e2)).toEqual(['A']);
    expect(e2.benefs.find((l) => l.memberId === 'A')!.part).toBe('0,5');
    expect(apercu({ ...changerDate(e2, arrive, '2026-07-06'), montant: '15' }, 'x')).toEqual({ A: 500, B: 1000 });
  });

  it('date invalide en cours de saisie : pas de recalcul', () => {
    const e = etatNouvelleDepense(arrive, 'A', '2026-07-06');
    const e2 = changerDate(e, arrive, '');
    expect(e2.date).toBe('');
    expect(coches(e2)).toEqual(['A', 'B']);
  });
});

describe('raccourcis', () => {
  const e0 = etatNouvelleDepense(tous, 'A', '2026-07-10');
  it('famille : ses membres non retirés', () => {
    expect(idsFamille('F', tous, e0)).toEqual(['A', 'B', 'E']);
    expect(coches(selectionnerMembres(e0, idsFamille('F', tous, e0)))).toEqual(['A', 'B', 'E']);
  });
  it('un membre retiré n’est pas dans le raccourci famille', () => {
    const avecRetire = [alice, m('B', 'Bruno', { familyId: 'F', removed: true, order: 1 })];
    const e = etatNouvelleDepense(avecRetire, 'A', '2026-07-10');
    expect(idsFamille('F', avecRetire, e)).toEqual(['A']);
  });
  it('groupe réutilisable : ignore les membres qui ne sont pas proposés', () => {
    expect(coches(selectionnerMembres(e0, ['B', 'inconnu']))).toEqual(['B']);
  });
  it('raccourci = remplacement, puis cocher / décocher à la main sans remise à zéro ni recochage par date', () => {
    let e = selectionnerMembres(e0, idsFamille('F', tous, e0));
    expect(coches(e)).toEqual(['A', 'B', 'E']);
    e = basculerBenef(e, 'C', true);
    expect(coches(e)).toEqual(['A', 'B', 'C', 'E']);
    e = basculerBenef(e, 'B', false);
    expect(coches(e)).toEqual(['A', 'C', 'E']);
    e = changerDate(e, tous, '2026-07-11');
    expect(coches(e)).toEqual(['A', 'C', 'E']);
    // un second raccourci remplace de nouveau la sélection
    expect(coches(selectionnerMembres(e, ['B']))).toEqual(['B']);
  });
  it('personne puis un seul bénéficiaire', () => {
    const e = basculerBenef(selectionnerMembres(e0, []), 'C', true);
    expect(coches(e)).toEqual(['C']);
    expect(apercu({ ...e, montant: '12,50' }, 'x')).toEqual({ C: 1250 });
  });
});

describe('payeurs', () => {
  let e = etatNouvelleDepense(tous, 'A', '2026-07-10');
  e = { ...e, montant: '100' };

  it('ajoute un payeur : le premier garde le montant, un membre non déjà payeur est proposé', () => {
    const e2 = ajouterPayeur(e, tous);
    expect(e2.payeurs).toEqual([
      { who: 'A', montant: '100' },
      { who: 'B', montant: '' },
    ]);
  });

  it('répartit également (plus grand reste, déterministe) ; somme = montant', () => {
    let e2 = ajouterPayeur(ajouterPayeur(e, tous), tous);
    e2 = repartirPayeurs({ ...e2, montant: '100' }, 'op1');
    const cents = e2.payeurs.map((p) => Math.round(Number(p.montant.replace(',', '.')) * 100));
    expect(cents.reduce((a, b) => a + b, 0)).toBe(10000);
    expect([...cents].sort()).toEqual([3333, 3333, 3334]);
    expect(repartirPayeurs({ ...e2, montant: '100' }, 'op1')).toEqual(e2);
    expect(ecartPayeurs(e2).ecart).toBe(0);
    expect(messageEcartPayeurs(e2)).toBeNull();
  });

  it('message clair quand la somme ne correspond pas', () => {
    let e2 = ajouterPayeur(e, tous);
    e2 = changerMontantPayeur(changerMontantPayeur(e2, 0, '60'), 1, '30');
    expect(messageEcartPayeurs(e2)).toMatch(/il manque 10,00/);
    e2 = changerMontantPayeur(e2, 1, '50');
    expect(messageEcartPayeurs(e2)).toMatch(/10,00.+en trop/);
  });

  it('retirer un payeur (jamais le dernier)', () => {
    const e2 = ajouterPayeur(e, tous);
    expect(retirerPayeur(e2, 1).payeurs).toHaveLength(1);
    expect(retirerPayeur(retirerPayeur(e2, 1), 0).payeurs).toHaveLength(1);
  });
});

describe('aperçu et vérification', () => {
  const base = (): EtatDepense => ({ ...etatNouvelleDepense(tous, 'A', '2026-07-10'), montant: '250' });

  it('aperçu = split avec la graine de l’opération (cas R10 : 7143/7143/7143/3571)', () => {
    const a = apercu(base(), 'op');
    expect(Object.values(a!).reduce((x, y) => x + y, 0)).toBe(25000);
    expect(a!.E).toBe(3571);
    expect(a!.A).toBeGreaterThanOrEqual(7143);
  });

  it('aperçu absent si montant invalide ou parts invalides ou toutes nulles', () => {
    expect(apercu({ ...base(), montant: 'abc' }, 'op')).toBeNull();
    expect(apercu(changerPart(base(), 'A', 'x'), 'op')).toBeNull();
    expect(apercu(selectionnerMembres(base(), []), 'op')).toBeNull();
  });

  it('accepte « , » et « . » ; un seul payeur paie tout', () => {
    for (const saisie of ['12,5', '12.5', ' 12,50 € ']) {
      const r = verifierDepense({ ...base(), montant: saisie }, tous);
      expect(r.ok && r.donnees.amountCents).toBe(1250);
    }
    const r = verifierDepense(base(), tous);
    expect(r.ok && r.donnees).toMatchObject({
      type: 'depense',
      amountCents: 25000,
      payers: [{ who: 'A', amountCents: 25000 }],
      label: '',
      categoryId: null,
      from: null,
      to: null,
      subtype: null,
    });
    expect(r.ok && r.donnees.beneficiaries).toEqual([
      { memberId: 'A', weightCenti: 100 },
      { memberId: 'B', weightCenti: 100 },
      { memberId: 'C', weightCenti: 100 },
      { memberId: 'E', weightCenti: 50 },
    ]);
  });

  it('erreurs : montant, date, bénéficiaires, parts', () => {
    const err = (e: EtatDepense) => {
      const r = verifierDepense(e, tous);
      return r.ok ? [] : r.erreurs.join(' | ');
    };
    expect(err({ ...base(), montant: '' })).toMatch(/montant valide/);
    expect(err({ ...base(), montant: '0' })).toMatch(/supérieur à 0/);
    expect(err({ ...base(), montant: '1,234' })).toMatch(/montant valide/);
    expect(err({ ...base(), montant: '100001' })).toMatch(/montant valide/);
    expect(err({ ...base(), date: '' })).toMatch(/date valide/);
    expect(err(selectionnerMembres(base(), []))).toMatch(/Cochez au moins une personne/);
    expect(err(changerPart(base(), 'B', '11'))).toMatch(/Part invalide pour Bruno/);
    expect(err({ ...base(), libelle: 'x'.repeat(121) })).toMatch(/libellé est trop long/);
    const zero = ['A', 'B', 'C', 'E'].reduce((e, id) => changerPart(e, id, '0'), base());
    expect(err(zero)).toMatch(/valent 0/);
  });

  it('plusieurs payeurs : somme obligatoire, doublon refusé, montant manquant', () => {
    let e = ajouterPayeur(base(), tous);
    let r = verifierDepense(e, tous);
    expect(r.ok).toBe(false);
    e = changerMontantPayeur(changerMontantPayeur(e, 0, '200'), 1, '50');
    r = verifierDepense(e, tous);
    expect(r.ok && r.donnees.payers).toEqual([
      { who: 'A', amountCents: 20000 },
      { who: 'B', amountCents: 5000 },
    ]);
    e = changerMontantPayeur(e, 1, '40');
    r = verifierDepense(e, tous);
    expect(!r.ok && r.erreurs.join()).toMatch(/il manque 10,00/);
    const doublon = { ...e, payeurs: [e.payeurs[0]!, { who: 'A', montant: '50' }] };
    r = verifierDepense(doublon, tous);
    expect(!r.ok && r.erreurs.join()).toMatch(/plusieurs fois/);
  });

  it('libellé nettoyé, catégorie conservée', () => {
    const r = verifierDepense({ ...base(), libelle: '  Marché  ', categoryId: 'courses' }, tous);
    expect(r.ok && r.donnees).toMatchObject({ label: 'Marché', categoryId: 'courses' });
  });
});

describe('modification d’une dépense existante', () => {
  const op = {
    type: 'depense' as const,
    amountCents: 4000,
    date: '2026-07-10',
    label: 'Pizza',
    categoryId: 'repas',
    payers: [
      { who: 'A', amountCents: 3000 },
      { who: 'R', amountCents: 1000 },
    ],
    beneficiaries: [
      { memberId: 'A', weightCenti: 100 },
      { memberId: 'R', weightCenti: 50 },
    ],
    from: null,
    to: null,
    subtype: null,
    hasReceipt: false,
    clientCreatedAt: 1,
  };
  const retire = m('R', 'Rémi', { removed: true, order: 5 });
  const membres = [alice, bruno, retire];

  it('recharge la saisie ; le membre retiré reste visible et coché', () => {
    const e = etatDepuisOperation(op, membres);
    expect(e).toMatchObject({ montant: '40,00', date: '2026-07-10', libelle: 'Pizza', categoryId: 'repas', selectionManuelle: true });
    expect(e.payeurs).toEqual([
      { who: 'A', montant: '30,00' },
      { who: 'R', montant: '10,00' },
    ]);
    expect(e.benefs.map((l) => [l.memberId, l.coche, l.part])).toEqual([
      ['A', true, '1'],
      ['B', false, '1'],
      ['R', true, '0,5'],
    ]);
  });

  it('aller-retour : la vérification redonne les mêmes données', () => {
    const r = verifierDepense(etatDepuisOperation(op, membres), membres);
    expect(r.ok && r.donnees).toMatchObject({ amountCents: 4000, payers: op.payers, beneficiaries: op.beneficiaries });
  });

  it('membresProposes : retirés visibles seulement s’ils figurent déjà dans la dépense', () => {
    expect(membresProposes(membres).map((x) => x.id)).toEqual(['A', 'B']);
    expect(membresProposes(membres, ['R']).map((x) => x.id)).toEqual(['A', 'B', 'R']);
  });
});

describe('catégories', () => {
  it('liste par défaut quand le groupe n’en a pas', () => {
    expect(CATEGORIES_PAR_DEFAUT.map((c) => c.name)).toEqual(['Courses', 'Repas', 'Logement', 'Transport', 'Activités', 'Autre']);
    expect(categoriesEffectives([])).toBe(CATEGORIES_PAR_DEFAUT);
    expect(categoriesEffectives(undefined)).toBe(CATEGORIES_PAR_DEFAUT);
    expect(categoriesEffectives([{ id: 'x', name: 'X', emoji: '🙂' }])).toHaveLength(1);
    expect(doitEcrireCategories([])).toBe(true);
    expect(doitEcrireCategories(undefined)).toBe(true);
    expect(doitEcrireCategories(CATEGORIES_PAR_DEFAUT)).toBe(false);
  });
});

describe('liste', () => {
  const o = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'depense',
    date,
    amountCents: 1000,
    clientCreatedAt: 0,
    ...extra,
  });

  it('libellé, sinon catégorie, sinon « Dépense »', () => {
    expect(libelleDepense({ label: 'Marché', categoryId: 'courses' }, CATEGORIES_PAR_DEFAUT)).toBe('Marché');
    expect(libelleDepense({ label: '', categoryId: 'courses' }, CATEGORIES_PAR_DEFAUT)).toBe('Courses');
    expect(libelleDepense({ label: '  ', categoryId: 'inconnue' }, CATEGORIES_PAR_DEFAUT)).toBe('Dépense');
    expect(libelleDepense({ label: '', categoryId: null }, CATEGORIES_PAR_DEFAUT)).toBe('Dépense');
  });

  it('groupée par jour, plus récent en haut, supprimées et autres types exclus', () => {
    const jours = groupesParJour([
      o('1', '2026-07-09', { clientCreatedAt: 1 }),
      o('2', '2026-07-10', { clientCreatedAt: 1 }),
      o('3', '2026-07-10', { clientCreatedAt: 5 }),
      o('4', '2026-07-10', { deleted: true }),
      o('5', '2026-07-11', { type: 'transfert' }),
    ]);
    expect(jours.map((j) => [j.date, j.operations.map((x) => x.id)])).toEqual([
      ['2026-07-10', ['3', '2']],
      ['2026-07-09', ['1']],
    ]);
  });

  it('total du séjour : sans supprimées ni incohérentes', () => {
    const ops = [o('1', '2026-07-09', { amountCents: 500 }), o('2', '2026-07-09', { amountCents: 700, deleted: true }), o('3', '2026-07-09', { amountCents: 300 })];
    expect(totalSejour(ops)).toBe(800);
    expect(totalSejour(ops, new Set(['3']))).toBe(500);
  });

  it('textes « payé par » et « pour N personnes »', () => {
    const nom = (id: string) => ({ A: 'Alice', B: 'Bruno' })[id] ?? '?';
    expect(textePayeurs([{ who: 'A', amountCents: 1 }], nom)).toBe('payé par Alice');
    expect(textePayeurs([{ who: 'A', amountCents: 1 }, { who: 'B', amountCents: 1 }], nom)).toBe('payé par Alice et Bruno');
    expect(textePayeurs([{ who: 'POT', amountCents: 1 }], nom)).toBe('payé par la cagnotte');
    expect(texteBeneficiaires(1)).toBe('pour 1 personne');
    expect(texteBeneficiaires(3)).toBe('pour 3 personnes');
  });
});

describe('cas B4 de bout en bout (formulaire → moteur → virements)', () => {
  it('Alice paie 250 €, Chloé paie 40 € pour tous : un seul virement Chloé → Alice 42,86 €', () => {
    const membres = [
      m('A', 'Alice', { order: 0, familyId: 'F' }),
      m('B', 'Bruno', { order: 1, familyId: 'F' }),
      m('E', 'Emma', { order: 2, familyId: 'F', weightCenti: 50 }),
      m('C', 'Chloé', { order: 3 }),
    ];
    const operations: OperationInput[] = [];
    for (const [id, payeur, montant] of [['op1', 'A', '250'], ['op2', 'C', '40']] as const) {
      const e = { ...etatNouvelleDepense(membres, payeur, '2026-07-10'), montant };
      const r = verifierDepense(e, membres);
      if (!r.ok) throw new Error(r.erreurs.join());
      operations.push({ id, ...r.donnees });
    }
    const entree = { members: membres, families: [{ id: 'F', name: 'Martin', referentId: 'A' }], operations };
    const bilan = computeBalances(entree);
    expect(bilan.invalid).toEqual([]);
    expect(bilan.families[0]!.balanceCents).toBe(4286);
    const plan = planSettlements(settlementEntities(entree, bilan));
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ fromMemberId: 'C', toMemberId: 'A', amountCents: 4286 });
  });
});
