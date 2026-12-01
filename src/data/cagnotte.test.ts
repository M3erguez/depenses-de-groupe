import { describe, expect, it } from 'vitest';
import { computeBalances, POT, type MemberInput, type OperationInput } from '../calc';
import {
  ajusterALaCagnotte,
  ajusterSortie,
  apercuContribution,
  contributionParts,
  donneesVersementContribution,
  etatNouvelleContribution,
  LIBELLE_CONTRIBUTION,
  regrouperContributions,
  texteParticipants,
  totauxCagnotte,
  verifierContribution,
  controleCaisseDepense,
  controleCaisseSortie,
  deNom,
  descriptionOperation,
  donneesReglement,
  etatDepuisApport,
  etatDepuisMouvement,
  etatDepuisTransfert,
  etatNouveauMouvement,
  etatNouveauTransfert,
  etatNouvelApport,
  libelleSousType,
  mouvementsCagnotte,
  nomOperation,
  planProvisoire,
  texteProposition,
  texteTransfert,
  verifierApport,
  verifierMouvement,
  verifierTransfert,
} from './cagnotte';
import {
  basculerBenef,
  changerPart,
  changerMontantPayeur,
  changerPayeur,
  CAGNOTTE_PAYEUR_ACTIVE,
  etatNouvelleDepense,
  groupesParJour,
  optionsPayeurs,
  ajouterPayeur,
  verifierDepense,
  selectionnerMembres,
  type EtatDepense,
} from './depenses';

const m = (id: string, name: string, order: number, extra: Partial<MemberInput> = {}): MemberInput => ({
  id,
  name,
  weightCenti: 100,
  familyId: null,
  periods: [{ from: '2026-07-01', to: null }],
  removed: false,
  order,
  ...extra,
});
const alice = m('A', 'Alice', 0);
const bruno = m('B', 'Bruno', 1);
const chloe = m('C', 'Chloé', 2);
const membres = [alice, bruno, chloe];
const JOUR = '2026-07-10';
const norm = (t: string | null) => (t ?? '').replace(/[  ]/g, ' ');

/** Données d'un formulaire validé, converties en opération du moteur. */
function operation(id: string, r: { ok: boolean; donnees?: unknown; erreurs?: string[] }): OperationInput {
  if (!r.ok) throw new Error(r.erreurs!.join());
  return { id, ...(r.donnees as object) } as OperationInput;
}

const versement = (id: string, membre: string, montant: string) =>
  operation(id, verifierMouvement({ ...etatNouveauMouvement('versement', membres, membre, JOUR), montant }, membres));

describe('caisse vide', () => {
  it('vaut 0 et non -0 (affichage « 0,00 € » et non « -0,00 € »)', () => {
    expect(Object.is(computeBalances({ members: membres, operations: [] }).caisseCents, 0)).toBe(true);
  });
});

describe('cagnotte payeur possible', () => {
  it('« Cagnotte » est proposée dans « Payé par », seule ou en complément', () => {
    expect(CAGNOTTE_PAYEUR_ACTIVE).toBe(true);
    const e = etatNouvelleDepense(membres, 'A', JOUR);
    expect(optionsPayeurs(membres, e).map((o) => o.who)).toEqual(['A', 'B', 'C', POT]);
  });
  it('« + Ajouter un payeur » finit par proposer la cagnotte', () => {
    let e = etatNouvelleDepense(membres, 'A', JOUR);
    for (let i = 0; i < 3; i++) e = ajouterPayeur(e, membres);
    expect(e.payeurs.map((p) => p.who)).toEqual(['A', 'B', 'C', POT]);
  });
});

describe('versement, apport, sortie : préparation des formulaires', () => {
  it('versement : membre du téléphone par défaut, données de type « versement »', () => {
    const e = etatNouveauMouvement('versement', membres, 'B', JOUR);
    expect(e).toMatchObject({ type: 'versement', membre: 'B', montant: '', date: JOUR });
    const r = verifierMouvement({ ...e, montant: '50', libelle: ' Début ' }, membres);
    expect(r).toEqual({
      ok: true,
      donnees: { type: 'versement', amountCents: 5000, date: JOUR, label: 'Début', categoryId: null, payers: [], beneficiaries: [], from: 'B', to: null, subtype: null },
    });
  });
  it('sortie : le membre est le destinataire', () => {
    const r = verifierMouvement({ ...etatNouveauMouvement('sortie', membres, 'A', JOUR), montant: '12,5', membre: 'C' }, membres);
    expect(r).toMatchObject({ ok: true, donnees: { type: 'sortie', amountCents: 1250, from: null, to: 'C' } });
  });
  it('erreurs : montant, date, membre', () => {
    const e = etatNouveauMouvement('versement', membres, 'A', JOUR);
    expect(verifierMouvement(e, membres)).toMatchObject({ ok: false });
    expect(verifierMouvement({ ...e, montant: '0' }, membres)).toMatchObject({ ok: false, erreurs: ['Le montant doit être supérieur à 0.'] });
    const r = verifierMouvement({ ...e, montant: '5', date: 'x', membre: 'Z' }, membres);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.erreurs).toEqual(['Indiquez une date valide.', 'Choisissez qui verse.']);
  });
  it('aller-retour : modifier un versement / une sortie / un apport recharge la saisie', () => {
    const v = verifierMouvement({ ...etatNouveauMouvement('versement', membres, 'A', JOUR), montant: '50' }, membres);
    if (!v.ok) throw new Error();
    expect(verifierMouvement(etatDepuisMouvement(v.donnees as never), membres)).toEqual(v);
    const s = verifierMouvement({ ...etatNouveauMouvement('sortie', membres, 'A', JOUR), montant: '3' }, membres);
    if (!s.ok) throw new Error();
    expect(etatDepuisMouvement(s.donnees as never)).toMatchObject({ type: 'sortie', membre: 'A', montant: '3,00' });
  });
  it('apport : présents cochés par défaut avec leurs parts, modifiables comme une dépense', () => {
    let e = etatNouvelApport(membres, JOUR);
    expect(e.payeurs).toEqual([]);
    expect(e.benefs.filter((l) => l.coche).map((l) => l.memberId)).toEqual(['A', 'B', 'C']);
    e = basculerBenef({ ...e, montant: '9' }, 'C', false);
    const r = verifierApport(e, membres);
    expect(r).toMatchObject({ ok: true, donnees: { type: 'apport', amountCents: 900, payers: [], categoryId: null, from: null, to: null } });
    if (r.ok) expect(r.donnees.beneficiaries).toEqual([{ memberId: 'A', weightCenti: 100 }, { memberId: 'B', weightCenti: 100 }]);
    expect(etatDepuisApport(r.ok ? (r.donnees as never) : (null as never), membres)).toMatchObject({ payeurs: [], montant: '9,00' });
  });
  it('apport : personne de coché ou montant vide = erreurs en français', () => {
    const e = selectionnerMembres({ ...etatNouvelApport(membres, JOUR), montant: '9' }, []);
    expect(verifierApport(e, membres)).toMatchObject({ ok: false, erreurs: ['Cochez au moins une personne dans « Pour qui ».'] });
    expect(verifierApport(etatNouvelApport(membres, JOUR), membres)).toMatchObject({ ok: false });
  });
});

describe('cas B2 : versements, apport, paiement par la cagnotte', () => {
  const apport = (() => {
    const r = verifierApport({ ...etatNouvelApport(membres, JOUR), montant: '9' }, membres);
    return operation('apport', r);
  })();
  const base = [versement('v1', 'A', '50'), versement('v2', 'B', '50'), apport];
  const entree = (ops: OperationInput[]) => ({ members: membres, operations: ops });

  it('caisse 109 € avant la dépense, puis 49 € après 60 € payés par la cagnotte', () => {
    expect(computeBalances(entree(base)).caisseCents).toBe(10900);
    let e: EtatDepense = { ...etatNouvelleDepense(membres, 'A', JOUR), montant: '60' };
    e = changerPayeur(e, 0, POT);
    const c = controleCaisseDepense(entree(base), 'd1', e);
    expect(c.ok).toBe(true);
    const r = verifierDepense(e, membres);
    const depense = operation('d1', r);
    expect(depense).toMatchObject({ payers: [{ who: POT, amountCents: 6000 }] });
    const bilan = computeBalances(entree([...base, depense]));
    expect(bilan.caisseCents).toBe(4900);
    expect(bilan.members).toEqual({ A: 3300, B: 3300, C: -1700 });
    expect(bilan.potCents).toBe(-4900);
    expect(bilan.potNegative).toBe(false);
  });

  it('paiement partiel : 60 € cagnotte + 40 € Paul (Bruno)', () => {
    let e: EtatDepense = { ...etatNouvelleDepense(membres, 'B', JOUR), montant: '100' };
    e = ajouterPayeur(e, membres);
    e = changerPayeur(e, 1, POT);
    e = changerMontantPayeur(changerMontantPayeur(e, 0, '40'), 1, '60');
    const r = verifierDepense(e, membres);
    expect(r).toMatchObject({ ok: true, donnees: { payers: [{ who: 'B', amountCents: 4000 }, { who: POT, amountCents: 6000 }] } });
    expect(controleCaisseDepense(entree(base), 'd', e).ok).toBe(true);
  });

  it('plan provisoire « porteur » (Alice) : A −16 ; B +33 ; C −17 → Chloé → Bruno 17, Alice → Bruno 16', () => {
    const e = changerPayeur({ ...etatNouvelleDepense(membres, 'A', JOUR), montant: '60' }, 0, POT);
    const ops = [...base, operation('d1', verifierDepense(e, membres))];
    const p = planProvisoire(entree(ops), 'A', JOUR);
    expect(p.etat).toBe('ok');
    if (p.etat !== 'ok') return;
    expect(p.caisseCents).toBe(4900);
    expect(p.bilan.members).toEqual({ A: -1600, B: 3300, C: -1700 });
    expect(p.plan.map((v) => [v.fromMemberId, v.toMemberId, v.amountCents])).toEqual([
      ['A', 'B', 1600],
      ['C', 'B', 1700],
    ]);
  });

  it('plan provisoire sans porteur désigné : pas de plan', () => {
    const e = changerPayeur({ ...etatNouvelleDepense(membres, 'A', JOUR), montant: '60' }, 0, POT);
    const ops = [...base, operation('d1', verifierDepense(e, membres))];
    const p = planProvisoire(entree(ops), null, JOUR);
    expect(p.etat).toBe('sans_porteur');
    expect(planProvisoire(entree(ops), 'inconnu', JOUR).etat).toBe('sans_porteur');
  });

  it('caisse vide : le plan n’a pas besoin de porteur', () => {
    expect(planProvisoire(entree([]), null, JOUR)).toMatchObject({ etat: 'ok', plan: [] });
  });

  it('caisse négative (modifications concurrentes) : alerte, pas de plan', () => {
    const sortie = operation('s', verifierMouvement({ ...etatNouveauMouvement('sortie', membres, 'A', JOUR), montant: '20' }, membres));
    const ops = [versement('v', 'A', '10'), sortie];
    const bilan = computeBalances(entree(ops));
    expect(bilan.potNegative).toBe(true);
    expect(bilan.caisseCents).toBe(-1000);
    expect(planProvisoire(entree(ops), 'A', JOUR).etat).toBe('negative');
  });
});

describe('cas B3 : caisse insuffisante', () => {
  const ops = [versement('v1', 'A', '50'), operation('d0', verifierDepense({ ...changerPayeur({ ...etatNouvelleDepense(membres, 'A', JOUR), montant: '1' }, 0, POT) }, membres))];
  // caisse = 50 − 1 = 49 €
  const entree = { members: membres, operations: ops };
  const saisie = changerPayeur({ ...etatNouvelleDepense(membres, 'C', JOUR), montant: '60' }, 0, POT);

  it('avertissement « La cagnotte ne contient que 49,00 € » et proposition 49,00 € + 11,00 €', () => {
    const c = controleCaisseDepense(entree, 'd1', saisie);
    expect(c.ok).toBe(false);
    expect(norm(c.message)).toBe('La cagnotte ne contient que 49,00 €');
    expect(c.proposal).toEqual({ potCents: 4900, memberCents: 1100 });
    expect(norm(texteProposition(c, 'Chloé'))).toBe('Mettre 49,00 € sur la cagnotte et 11,00 € sur Chloé');
  });

  it('le bouton ramène la part cagnotte au disponible et met le reste sur le membre du téléphone', () => {
    const c = controleCaisseDepense(entree, 'd1', saisie);
    const corrige = ajusterALaCagnotte(saisie, c, 'C');
    expect(corrige.payeurs).toEqual([
      { who: POT, montant: '49,00' },
      { who: 'C', montant: '11,00' },
    ]);
    expect(verifierDepense(corrige, membres)).toMatchObject({ ok: true, donnees: { payers: [{ who: POT, amountCents: 4900 }, { who: 'C', amountCents: 1100 }] } });
    expect(controleCaisseDepense(entree, 'd1', corrige).ok).toBe(true);
  });

  it('si le membre du téléphone est déjà payeur, le reste s’ajoute à sa part', () => {
    let e = ajouterPayeur({ ...etatNouvelleDepense(membres, 'B', JOUR), montant: '100' }, membres);
    e = changerPayeur(e, 1, POT);
    e = changerMontantPayeur(changerMontantPayeur(e, 0, '20'), 1, '80');
    const c = controleCaisseDepense(entree, 'd1', e);
    expect(c.proposal).toEqual({ potCents: 4900, memberCents: 3100 });
    const corrige = ajusterALaCagnotte(e, c, 'B');
    const r = verifierDepense(corrige, membres);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.donnees.payers).toEqual([{ who: 'B', amountCents: 5100 }, { who: POT, amountCents: 4900 }]);
  });

  it('cagnotte vide : tout sur le membre', () => {
    const vide = { members: membres, operations: [] };
    const c = controleCaisseDepense(vide, 'd1', saisie);
    expect(c.message).toBe('La cagnotte est vide');
    const corrige = ajusterALaCagnotte(saisie, c, 'C');
    expect(corrige.payeurs.map((p) => p.who)).toEqual(['C']);
    expect(verifierDepense(corrige, membres)).toMatchObject({ ok: true, donnees: { payers: [{ who: 'C', amountCents: 6000 }] } });
    expect(norm(texteProposition(c, 'Chloé'))).toBe('Mettre 60,00 € sur Chloé');
  });

  it('modifier une dépense déjà payée par la cagnotte ne compte pas deux fois son ancienne version', () => {
    const d = operation('d1', verifierDepense({ ...changerPayeur({ ...etatNouvelleDepense(membres, 'A', JOUR), montant: '30' }, 0, POT) }, membres));
    const e2 = { members: membres, operations: [versement('v1', 'A', '50'), d] };
    const plus = changerPayeur({ ...etatNouvelleDepense(membres, 'A', JOUR), montant: '50' }, 0, POT);
    expect(controleCaisseDepense(e2, 'd1', plus).ok).toBe(true);
    expect(controleCaisseDepense(e2, 'autre', plus).ok).toBe(false);
  });

  it('sortie : refusée au-delà de la caisse, bouton « sortir seulement » = le disponible', () => {
    const c = controleCaisseSortie(entree, 's1', '60');
    expect(norm(c.message)).toBe('La cagnotte ne contient que 49,00 €');
    expect(ajusterSortie({ ...etatNouveauMouvement('sortie', membres, 'A', JOUR), montant: '60' }, c).montant).toBe('49,00');
    expect(controleCaisseSortie(entree, 's1', '49').ok).toBe(true);
  });
});

describe('cas B5 : prêt puis remboursement', () => {
  it('prêt Alice → Bruno 20 € : A +20, B −20 ; remboursement Bruno → Alice 20 € : tout à 0', () => {
    const pret = operation('p', verifierTransfert({ ...etatNouveauTransfert(membres, 'A', JOUR, 'pret'), vers: 'B', montant: '20' }, membres));
    expect(pret).toMatchObject({ type: 'transfert', subtype: 'pret', from: 'A', to: 'B', amountCents: 2000 });
    expect(computeBalances({ members: membres, operations: [pret] }).members).toEqual({ A: 2000, B: -2000, C: 0 });
    const rembt = operation('r', verifierTransfert({ ...etatNouveauTransfert(membres, 'B', JOUR, 'remboursement'), vers: 'A', montant: '20' }, membres));
    expect(rembt).toMatchObject({ subtype: 'remboursement', from: 'B', to: 'A' });
    const bilan = computeBalances({ members: membres, operations: [pret, rembt] });
    expect(bilan.members).toEqual({ A: 0, B: 0, C: 0 });
  });
  it('un remboursement est possible à tout moment, même sans prêt préalable', () => {
    const r = operation('r', verifierTransfert({ ...etatNouveauTransfert(membres, 'B', JOUR, 'remboursement'), vers: 'A', montant: '70' }, membres));
    expect(computeBalances({ members: membres, operations: [r] }).members).toMatchObject({ B: 7000, A: -7000 });
  });
  it('erreurs : destinataire manquant, même personne, montant', () => {
    const e = etatNouveauTransfert(membres, 'A', JOUR);
    expect(e).toMatchObject({ de: 'A', vers: '', subtype: 'pret' });
    expect(verifierTransfert({ ...e, montant: '5' }, membres)).toMatchObject({ ok: false, erreurs: ['Choisissez qui reçoit.'] });
    expect(verifierTransfert({ ...e, montant: '5', vers: 'A' }, membres)).toMatchObject({ ok: false, erreurs: ['Les deux personnes doivent être différentes.'] });
    expect(verifierTransfert({ ...e, vers: 'B' }, membres)).toMatchObject({ ok: false });
  });
  it('aller-retour de la modification', () => {
    const r = verifierTransfert({ ...etatNouveauTransfert(membres, 'A', JOUR, 'remboursement'), vers: 'B', montant: '70', libelle: 'Essence' }, membres);
    if (!r.ok) throw new Error();
    expect(verifierTransfert(etatDepuisTransfert(r.donnees as never), membres)).toEqual(r);
  });
  it('phrases : « Marie donne 50 € à Paul », « Paul rembourse 70 € à Marie », « Paul règle 17 € à Bruno »', () => {
    const nom = (id: string) => ({ M: 'Marie', P: 'Paul', B: 'Bruno' })[id] ?? '?';
    expect(norm(texteTransfert({ amountCents: 5000, from: 'M', to: 'P', subtype: 'pret' }, nom))).toBe('Marie donne 50,00 € à Paul');
    expect(norm(texteTransfert({ amountCents: 7000, from: 'P', to: 'M', subtype: 'remboursement' }, nom))).toBe('Paul rembourse 70,00 € à Marie');
    expect(norm(texteTransfert({ amountCents: 1700, from: 'P', to: 'B', subtype: 'reglement' }, nom))).toBe('Paul règle 17,00 € à Bruno');
    expect(libelleSousType('pret')).toBe('Prêt');
    expect(libelleSousType('reglement')).toBe('Règlement');
    expect(libelleSousType(null)).toBe('Transfert');
  });
});

describe('« fait » sur un virement proposé', () => {
  it('crée un transfert « règlement » et le plan se recalcule', () => {
    const ops: OperationInput[] = [
      { id: 'd', type: 'depense', amountCents: 9000, date: JOUR, payers: [{ who: 'A', amountCents: 9000 }], beneficiaries: membres.map((x) => ({ memberId: x.id, weightCenti: 100 })) },
    ];
    const avant = planProvisoire({ members: membres, operations: ops }, null, JOUR);
    if (avant.etat !== 'ok') throw new Error();
    expect(avant.plan.map((v) => [v.fromMemberId, v.toMemberId, v.amountCents])).toEqual([
      ['B', 'A', 3000],
      ['C', 'A', 3000],
    ]);
    const reglement = { id: 'r', ...donneesReglement(avant.plan[0]!, JOUR) } as OperationInput;
    expect(reglement).toMatchObject({ type: 'transfert', subtype: 'reglement', from: 'B', to: 'A', amountCents: 3000, payers: [], beneficiaries: [] });
    const apres = planProvisoire({ members: membres, operations: [...ops, reglement] }, null, JOUR);
    if (apres.etat !== 'ok') throw new Error();
    expect(apres.plan.map((v) => [v.fromMemberId, v.toMemberId, v.amountCents])).toEqual([['C', 'A', 3000]]);
    const tout = planProvisoire({ members: membres, operations: [...ops, reglement, { id: 'r2', ...donneesReglement(apres.plan[0]!, JOUR) } as OperationInput] }, null, JOUR);
    expect(tout).toMatchObject({ etat: 'ok', plan: [] });
  });
});

describe('mouvements de la cagnotte', () => {
  const nom = (id: string) => membres.find((x) => x.id === id)?.name ?? '?';
  const dep = (id: string, payers: Array<{ who: string; amountCents: number }>, extra: object = {}) =>
    ({ id, type: 'depense', amountCents: payers.reduce((a, p) => a + p.amountCents, 0), date: JOUR, label: 'Courses', categoryId: null, payers, beneficiaries: [{ memberId: 'A', weightCenti: 100 }], from: null, to: null, subtype: null, clientCreatedAt: 3, ...extra }) as never;
  it('versements, apports, paiements (totaux ou partiels) et sorties ; supprimés et dépenses sans cagnotte exclus', () => {
    const ops = [
      { ...versement('v', 'A', '50'), label: '', clientCreatedAt: 1 },
      { ...operation('a', verifierApport({ ...etatNouvelApport(membres, JOUR), montant: '9' }, membres)), clientCreatedAt: 2 },
      dep('d1', [{ who: POT, amountCents: 6000 }]),
      dep('d2', [{ who: 'B', amountCents: 4000 }, { who: POT, amountCents: 1000 }]),
      dep('d3', [{ who: 'B', amountCents: 4000 }]),
      dep('d4', [{ who: POT, amountCents: 500 }], { deleted: true }),
      { ...operation('s', verifierMouvement({ ...etatNouveauMouvement('sortie', membres, 'C', JOUR), montant: '5' }, membres)), clientCreatedAt: 4 },
    ] as never[];
    const l = mouvementsCagnotte(ops, nom, []);
    expect(l.map((x) => [x.id, x.type, x.deltaCents])).toEqual([
      ['v', 'versement', 5000],
      ['a', 'apport', 900],
      ['d1', 'depense', -6000],
      ['d2', 'depense', -1000],
      ['s', 'sortie', -500],
    ]);
    expect(l.find((x) => x.id === 'v')!.titre).toBe('Versement d’Alice');
    expect(l.find((x) => x.id === 'a')!.detail).toBe('pour 3 personnes');
    expect(l.find((x) => x.id === 'd1')!.detail).toBe('payé par la cagnotte');
    expect(norm(l.find((x) => x.id === 'd2')!.detail)).toBe('payé en partie par la cagnotte (total 50,00 €)');
    expect(l.find((x) => x.id === 's')!.titre).toBe('Sortie vers Chloé');
    expect(mouvementsCagnotte(ops, nom, [], new Map([['v', 'Montant invalide']])).find((x) => x.id === 'v')!.probleme).toBe('Montant invalide');
    const jours = groupesParJour(l, ['versement', 'apport', 'depense', 'sortie']);
    expect(jours).toHaveLength(1);
    expect(jours[0]!.operations[0]!.id).toBe('s');
  });
});

describe('textes de l’historique pour les nouveaux types', () => {
  const nom = (id: string) => ({ A: 'Alice', B: 'Bruno' })[id] ?? '?';
  it('élision « d’Alice » / « de Bruno »', () => {
    expect(deNom('Alice')).toBe('d’Alice');
    expect(deNom('Bruno')).toBe('de Bruno');
    expect(deNom('Élodie')).toBe('d’Élodie');
  });
  it('désignations claires', () => {
    expect(descriptionOperation({ type: 'transfert', subtype: 'pret', from: 'A', to: 'B' }, nom)).toBe('le prêt d’Alice à Bruno');
    expect(descriptionOperation({ type: 'transfert', subtype: 'remboursement', from: 'B', to: 'A' }, nom)).toBe('le remboursement de Bruno à Alice');
    expect(descriptionOperation({ type: 'transfert', subtype: 'reglement', from: 'B', to: 'A' }, nom)).toBe('le règlement de Bruno à Alice');
    expect(descriptionOperation({ type: 'versement', from: 'B' }, nom)).toBe('le versement de Bruno dans la cagnotte');
    expect(descriptionOperation({ type: 'apport' }, nom)).toBe('un apport sans provenance dans la cagnotte');
    expect(descriptionOperation({ type: 'sortie', to: 'A' }, nom)).toBe('la sortie de la cagnotte vers Alice');
    expect(descriptionOperation({ type: 'sortie', subtype: 'reste_cagnotte', to: 'A' }, nom)).toBe('le reste de la cagnotte remis à Alice');
    expect(nomOperation({ type: 'transfert', subtype: 'pret', from: 'A', to: 'B', label: '', categoryId: null }, [], nom)).toBe('Le prêt d’Alice à Bruno');
    expect(nomOperation({ type: 'depense', subtype: null, from: null, to: null, label: 'Pain', categoryId: null }, [], nom)).toBe('Pain');
  });
});

describe('contribution des participants', () => {
  const enfant = m('E', 'Emma', 3, { weightCenti: 50 });
  const adulteEtDemi = m('D', 'David', 4, { weightCenti: 150 });
  const groupe = [alice, bruno, enfant, adulteEtDemi];
  const saisie = (montant: string) => ({ ...etatNouvelleContribution(groupe, JOUR), montant });

  it('arrondi au centime le plus proche, demi vers le haut : round(montant × part / 100)', () => {
    expect(contributionParts(5000, 100)).toBe(5000);
    expect(contributionParts(5000, 50)).toBe(2500);
    expect(contributionParts(5000, 150)).toBe(7500);
    expect(contributionParts(1001, 50)).toBe(501); // 5,005 → 5,01
    expect(contributionParts(1001, 100)).toBe(1001);
    expect(contributionParts(1001, 150)).toBe(1502); // 15,015 → 15,02
    expect(contributionParts(333, 50)).toBe(167); // 1,665 → 1,67
    expect(contributionParts(1, 40)).toBe(0); // 0,4 → 0
    expect(contributionParts(1, 50)).toBe(1); // 0,5 → 1
    expect(contributionParts(5000, 0)).toBe(0);
  });

  it('50 € par part : adulte 50,00 € ; enfant 25,00 € ; 1,5 part 75,00 € ; total des quatre', () => {
    const a = apercuContribution(saisie('50'))!;
    expect(a.parMembre).toEqual({ A: 5000, B: 5000, E: 2500, D: 7500 });
    expect(a.totalCents).toBe(20000);
    expect(a.lignes.map((l) => l.memberId)).toEqual(['A', 'B', 'E', 'D']);
  });

  it('un participant décoché ne verse rien et n’entre pas dans le total', () => {
    const etat = basculerBenef(saisie('50'), 'B', false);
    const a = apercuContribution(etat)!;
    expect(a.parMembre).toEqual({ A: 5000, E: 2500, D: 7500 });
    expect(a.totalCents).toBe(15000);
    expect(a.lignes.some((l) => l.memberId === 'B')).toBe(false);
  });

  it('la part se modifie par personne', () => {
    const a = apercuContribution(changerPart(saisie('50'), 'A', '2'))!;
    expect(a.parMembre.A).toBe(10000);
    expect(apercuContribution(changerPart(saisie('50'), 'A', 'x'))).toBeNull();
    expect(apercuContribution(saisie('abc'))).toBeNull();
  });

  it('les présents à la date sont cochés par défaut (un arrivé plus tard est décoché)', () => {
    const tard = m('T', 'Tom', 5, { periods: [{ from: '2026-08-01', to: null }] });
    const etat = etatNouvelleContribution([alice, tard], JOUR);
    expect(etat.benefs.map((l) => [l.memberId, l.coche])).toEqual([['A', true], ['T', false]]);
    expect(etat.payeurs).toEqual([]);
  });

  it('un participant dont la contribution est nulle ne génère pas de versement', () => {
    const zero = m('Z', 'Zoé', 6, { weightCenti: 0 });
    const a = apercuContribution({ ...etatNouvelleContribution([alice, zero], JOUR), montant: '10' })!;
    expect(a.parMembre).toEqual({ A: 1000, Z: 0 });
    expect(a.lignes).toEqual([{ memberId: 'A', amountCents: 1000 }]);
  });

  it('vérification : libellé par défaut « Contribution », erreurs en français', () => {
    const ok = verifierContribution(saisie('50'), groupe);
    expect(ok).toMatchObject({ ok: true, totalCents: 20000, label: LIBELLE_CONTRIBUTION, date: JOUR });
    expect(verifierContribution({ ...saisie('50'), libelle: ' Cagnotte du mardi ' }, groupe)).toMatchObject({ ok: true, label: 'Cagnotte du mardi' });
    const err = (e: ReturnType<typeof saisie>) => {
      const r = verifierContribution(e, groupe);
      return r.ok ? [] : r.erreurs.map(norm);
    };
    expect(err(saisie(''))[0]).toMatch(/montant valide/);
    expect(err(saisie('0'))[0]).toMatch(/supérieur à 0/);
    expect(err({ ...saisie('50'), date: 'hier' })[0]).toMatch(/date valide/);
    expect(err(selectionnerMembres(saisie('50'), []))).toEqual(['Cochez au moins un participant.']);
    expect(err(changerPart(saisie('50'), 'A', 'x'))[0]).toMatch(/part est invalide/);
    expect(err({ ...saisie('50'), benefs: [...saisie('50').benefs, { memberId: 'inconnu', coche: true, part: '1' }] })).toEqual(['Un participant n’existe plus.']);
    expect(err({ ...saisie('0,01'), benefs: saisie('0,01').benefs.map((l) => ({ ...l, part: '0,4' })) })[0]).toMatch(/Aucun participant ne verse/);
  });

  it('données d’un versement : type existant `versement`, collecteId facultatif, aucun nouveau type', () => {
    const d = donneesVersementContribution({ memberId: 'A', amountCents: 5000 }, JOUR, 'Contribution', 'C1');
    expect(d).toMatchObject({ type: 'versement', amountCents: 5000, from: 'A', to: null, subtype: null, collecteId: 'C1', payers: [], beneficiaries: [] });
  });

  it('le moteur compte chaque versement : caisse = total, chacun créditeur de sa contribution', () => {
    const r = verifierContribution(saisie('50'), groupe);
    if (!r.ok) throw new Error('refusé');
    const ops = r.lignes.map((l, i) => ({ id: `op${i}`, ...donneesVersementContribution(l, JOUR, r.label, 'C1') }) as unknown as OperationInput);
    const bilan = computeBalances({ members: groupe, operations: ops });
    expect(bilan.caisseCents).toBe(20000);
    expect(bilan.invalid).toEqual([]);
    expect(bilan.members['E']).toBe(2500);
    expect(bilan.members['D']).toBe(7500);
  });

  it('même solde qu’avec des versements individuels de mêmes montants (anciens documents sans collecteId)', () => {
    const avec = [5000, 2500].map((c, i) => ({ id: `n${i}`, ...donneesVersementContribution({ memberId: i ? 'E' : 'A', amountCents: c }, JOUR, '', 'C1') }) as unknown as OperationInput);
    const vers = (id: string, membre: string, montant: string) => operation(id, verifierMouvement({ ...etatNouveauMouvement('versement', groupe, membre, JOUR), montant }, groupe));
    const sans = [vers('v1', 'A', '50'), vers('v2', 'E', '25')];
    const a = computeBalances({ members: groupe, operations: avec });
    const b = computeBalances({ members: groupe, operations: sans });
    expect(a.caisseCents).toBe(b.caisseCents);
    expect(a.members).toEqual(b.members);
  });

  it('affichage : une contribution = une ligne regroupée ; les anciens versements restent seuls', () => {
    const nomDe = (id: string) => groupe.find((x) => x.id === id)?.name ?? '?';
    const doc = (id: string, from: string, montant: number, extra = {}) =>
      ({ id, type: 'versement', amountCents: montant, date: JOUR, label: 'Contribution', from, to: null, subtype: null, payers: [], beneficiaries: [], categoryId: null, clientCreatedAt: 1, ...extra }) as never;
    const mouvements = mouvementsCagnotte(
      [doc('1', 'A', 5000, { collecteId: 'C1' }), doc('2', 'E', 2500, { collecteId: 'C1' }), doc('3', 'B', 1000, { label: '' }), doc('4', 'D', 7500, { collecteId: 'C1', deleted: true })],
      nomDe,
      [],
    );
    const lignes = regrouperContributions(mouvements);
    expect(lignes).toHaveLength(2);
    const g = lignes[0]!;
    expect('groupe' in g && g.versements.map((v) => v.de)).toEqual(['Alice', 'Emma']);
    expect('groupe' in g && g.totalCents).toBe(7500);
    expect('groupe' in g && g.libelle).toBe('Contribution');
    expect('groupe' in lignes[1]!).toBe(false);
    expect((lignes[1] as { titre: string }).titre).toBe('Versement de Bruno');
    expect(texteParticipants(1)).toBe('1 participant');
    expect(texteParticipants(12)).toBe('12 participants');
  });

  it('un versement « à corriger » d’une contribution n’entre pas dans le total regroupé', () => {
    const mouvements = mouvementsCagnotte(
      [
        { id: '1', type: 'versement', amountCents: 5000, date: JOUR, label: 'Contribution', from: 'A', collecteId: 'C1', clientCreatedAt: 1 } as never,
        { id: '2', type: 'versement', amountCents: 2500, date: JOUR, label: 'Contribution', from: 'Z', collecteId: 'C1', clientCreatedAt: 1 } as never,
      ],
      (id) => id,
      [],
      new Map([['2', 'Émetteur inconnu']]),
    );
    const g = regrouperContributions(mouvements)[0]!;
    expect('groupe' in g && g.totalCents).toBe(5000);
  });

  it('historique : « la contribution de Bruno à la cagnotte » ; l’ancien versement garde sa phrase', () => {
    const nom = (id: string) => ({ A: 'Alice', B: 'Bruno' })[id] ?? '?';
    expect(descriptionOperation({ type: 'versement', from: 'B', collecteId: 'C1' }, nom)).toBe('la contribution de Bruno à la cagnotte');
    expect(descriptionOperation({ type: 'versement', from: 'B' }, nom)).toBe('le versement de Bruno dans la cagnotte');
  });
});

describe('totaux de l’onglet Cagnotte', () => {
  it('total versé = entrées, total utilisé = dépenses payées par la cagnotte + sorties ; à corriger exclus ; versé − utilisé = caisse', () => {
    const ops = [
      { id: '1', type: 'versement', amountCents: 5000, date: JOUR, label: '', from: 'A', clientCreatedAt: 1 },
      { id: '2', type: 'apport', amountCents: 900, date: JOUR, label: '', beneficiaries: [], clientCreatedAt: 2 },
      { id: '3', type: 'sortie', amountCents: 1000, date: JOUR, label: '', to: 'B', clientCreatedAt: 3 },
      { id: '4', type: 'depense', amountCents: 2000, date: JOUR, label: 'Pain', payers: [{ who: POT, amountCents: 1500 }, { who: 'A', amountCents: 500 }], clientCreatedAt: 4 },
      { id: '5', type: 'versement', amountCents: 700, date: JOUR, label: '', from: 'Z', clientCreatedAt: 5 },
    ] as never[];
    const t = totauxCagnotte(mouvementsCagnotte(ops, (id) => id, [], new Map([['5', 'Émetteur inconnu']])));
    expect(t).toEqual({ verseCents: 5900, utiliseCents: 2500 });
    expect(totauxCagnotte([])).toEqual({ verseCents: 0, utiliseCents: 0 });
  });
});
