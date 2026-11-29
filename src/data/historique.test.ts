import { describe, expect, it } from 'vitest';
import {
  actionEnClair,
  autresAuteurs,
  champsChanges,
  champsRetour,
  compterNouveautes,
  conflitsActifs,
  detecterConflits,
  enMs,
  estErreurIndex,
  estNouveau,
  formaterInstant,
  ligneHistorique,
  resumeChangements,
  texteNouveautes,
  versionRetablissable,
  type ContexteHistorique,
  type EntreeHistorique,
} from './historique';
import { etatSynchro, DELAI_CACHE_MS } from './synchro';
import { CATEGORIES_PAR_DEFAUT } from './depenses';

const NOMS: Record<string, string> = { M: 'Marc', A: 'Alice', B: 'Bruno', E: 'Emma' };
const ctx: ContexteHistorique = {
  nomMembre: (id) => NOMS[id] ?? 'un membre',
  nomFamille: (id) => (id === 'F' ? 'Martin' : 'famille supprimée'),
  categories: CATEGORIES_PAR_DEFAUT,
};

/** Samedi 12 juillet 2025, 14:32 (heure locale : le test ne dépend pas du fuseau). */
const SAM = new Date(2025, 6, 12, 14, 32).getTime();
const ts = (ms: number) => ({ toMillis: () => ms });

const depense = { type: 'depense', amountCents: 4500, date: '2025-07-12', label: 'Courses', categoryId: 'courses', payers: [{ who: 'M', amountCents: 4500 }], beneficiaries: [{ memberId: 'M', weightCenti: 100 }, { memberId: 'E', weightCenti: 50 }], from: null, to: null, subtype: null, rev: 1, deleted: false };

function entree(p: Partial<EntreeHistorique>): EntreeHistorique {
  return { id: 'h', coll: 'operations', targetId: 'op1', action: 'update', before: null, after: null, baseRev: null, by: 'M', byUid: 'u-m', at: ts(SAM), ...p };
}

describe('photo du ticket (étape 8)', () => {
  const sans = { ...depense, hasReceipt: false };
  const avec = { ...depense, hasReceipt: true };
  const nbsp = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
  it('ajout et retrait : une phrase dédiée, sans octets', () => {
    expect(actionEnClair(entree({ before: sans, after: avec }), ctx)).toBe('a ajouté la photo du ticket de la dépense Courses');
    expect(actionEnClair(entree({ before: avec, after: sans }), ctx)).toBe('a retiré la photo du ticket de la dépense Courses');
  });
  it('anciennes dépenses sans champ hasReceipt : rien à signaler', () => {
    expect(champsChanges('operations', depense, sans, ctx)).toEqual([]);
  });
  it('avec un autre changement : listé parmi les champs', () => {
    const t = nbsp(actionEnClair(entree({ before: sans, after: { ...avec, label: 'Marché' } }), ctx));
    expect(t).toContain('libellé : Courses → Marché');
    expect(t).toContain('photo du ticket : aucune → ajoutée');
  });
  it('création avec photo', () => {
    expect(nbsp(actionEnClair(entree({ action: 'create', after: avec }), ctx))).toBe('a ajouté la dépense Courses (45,00 €) avec la photo du ticket');
  });
});

describe('formatage des lignes d’historique', () => {
  it('modification d’un montant : « Marc a modifié la dépense Courses (45,00 € → 52,30 €) – sam. 12/07 14:32 »', () => {
    const e = entree({ before: depense, after: { ...depense, amountCents: 5230, payers: [{ who: 'M', amountCents: 5230 }], rev: 2 }, baseRev: 1 });
    expect(ligneHistorique(e, ctx).replace(/[  ]/g, ' ')).toBe('Marc a modifié la dépense Courses (45,00 € → 52,30 €) – sam. 12/07 14:32');
  });
  it('heure : jour abrégé, date et heure sur deux chiffres', () => {
    expect(formaterInstant(new Date(2025, 0, 5, 9, 7).getTime())).toBe('dim. 05/01 09:07');
  });
  it('plusieurs champs : nom du champ, avant → après', () => {
    const e = entree({ before: depense, after: { ...depense, label: 'Marché', amountCents: 5000, beneficiaries: [{ memberId: 'M', weightCenti: 100 }] } });
    expect(actionEnClair(e, ctx).replace(/[  ]/g, ' ')).toBe(
      'a modifié la dépense Courses (montant : 45,00 € → 50,00 € ; libellé : Courses → Marché ; pour qui : Marc, Emma (0,5) → Marc)',
    );
  });
  it('au-delà de 3 champs, le résumé est abrégé', () => {
    const ch = [1, 2, 3, 4].map((i) => ({ champ: `c${i}`, avant: 'a', apres: 'b' }));
    expect(resumeChangements(ch)).toBe(' (c1 : a → b ; c2 : a → b ; c3 : a → b ; …)');
    expect(resumeChangements([])).toBe('');
  });
  it('création, suppression, restauration, retour à une version', () => {
    expect(actionEnClair(entree({ action: 'create', after: depense }), ctx).replace(/ | /g, ' ')).toBe('a ajouté la dépense Courses (45,00 €)');
    expect(actionEnClair(entree({ action: 'delete', before: depense, after: { ...depense, deleted: true } }), ctx).replace(/ | /g, ' ')).toBe(
      'a supprimé la dépense Courses (45,00 €)',
    );
    expect(actionEnClair(entree({ action: 'restore', before: { ...depense, deleted: true }, after: depense }), ctx)).toMatch(/^a restauré la dépense Courses/);
    expect(actionEnClair(entree({ action: 'revert', before: { ...depense, amountCents: 5230 }, after: depense }), ctx).replace(/ | /g, ' ')).toBe(
      'a rétabli une version précédente de la dépense Courses (52,30 € → 45,00 €)',
    );
  });
  it('dépense sans libellé : nom de la catégorie, sinon « Dépense »', () => {
    expect(actionEnClair(entree({ action: 'create', after: { ...depense, label: '' } }), ctx)).toMatch(/^a ajouté la dépense Courses/);
    expect(actionEnClair(entree({ action: 'create', after: { ...depense, label: '', categoryId: null } }), ctx)).toMatch(/^a ajouté la dépense Dépense/);
    expect(actionEnClair(entree({ action: 'create', after: { ...depense, type: 'transfert', from: 'A', to: 'B', subtype: 'pret' } }), ctx)).toMatch(/^a ajouté le prêt d’Alice à Bruno/);
  });
  it('membres : ajout, retrait, rétablissement, part, présence, famille', () => {
    const m = { name: 'Chloé', weightCenti: 100, familyId: null, periods: [{ from: '2025-07-01', to: null }], removed: false };
    const c = (p: Partial<EntreeHistorique>) => actionEnClair(entree({ coll: 'members', ...p }), ctx);
    expect(c({ action: 'create', after: m })).toBe('a ajouté le membre Chloé');
    expect(c({ before: m, after: { ...m, removed: true } })).toBe('a retiré le membre Chloé');
    expect(c({ before: { ...m, removed: true }, after: m })).toBe('a rétabli le membre Chloé');
    expect(c({ before: m, after: { ...m, weightCenti: 50 } })).toBe('a modifié le membre Chloé (part : 1 part → 0,5 part)');
    expect(c({ before: m, after: { ...m, familyId: 'F' } })).toBe('a modifié le membre Chloé (famille : aucune → Martin)');
    expect(c({ before: m, after: { ...m, name: 'Chloe', weightCenti: 200 } })).toBe('a modifié le membre Chloé (nom : Chloé → Chloe ; part : 1 part → 2 parts)');
    expect(champsChanges('members', m, { ...m, periods: [{ from: '2025-07-01', to: '2025-07-03' }] }, ctx)[0]).toMatchObject({ champ: 'présence' });
  });
  it('familles, groupes réutilisables, groupe', () => {
    expect(actionEnClair(entree({ coll: 'families', action: 'create', after: { name: 'Martin', referentId: 'A' } }), ctx)).toBe('a créé la famille Martin');
    expect(actionEnClair(entree({ coll: 'families', before: { name: 'Martin', referentId: 'A' }, after: { name: 'Martin', referentId: 'B' } }), ctx)).toBe(
      'a modifié la famille Martin (référent : Alice → Bruno)',
    );
    expect(actionEnClair(entree({ coll: 'presets', action: 'delete', before: { name: 'Cuisiniers', memberIds: ['A'] } }), ctx)).toBe(
      'a supprimé le groupe réutilisable Cuisiniers',
    );
    expect(actionEnClair(entree({ coll: 'presets', before: { name: 'C', memberIds: ['A'] }, after: { name: 'C', memberIds: ['A', 'B'] } }), ctx)).toBe(
      'a modifié le groupe réutilisable C (membres : Alice → Alice, Bruno)',
    );
    expect(actionEnClair(entree({ coll: 'groups', before: { name: 'Vacances', categories: [] }, after: { name: 'Vacances', categories: CATEGORIES_PAR_DEFAUT.slice(0, 2) } }), ctx)).toBe(
      'a modifié le groupe Vacances (catégories : aucune → Courses, Repas)',
    );
    expect(actionEnClair(entree({ coll: 'groups', action: 'close', before: { name: 'Vacances' } }), ctx)).toBe('a clos le groupe Vacances');
    expect(actionEnClair(entree({ coll: 'groups', action: 'reopen', before: { name: 'Vacances' } }), ctx)).toBe('a rouvert le groupe Vacances');
  });
  it('payeurs multiples et cagnotte', () => {
    const ch = champsChanges('operations', depense, { ...depense, payers: [{ who: 'M', amountCents: 2500 }, { who: 'POT', amountCents: 2000 }] }, ctx);
    expect(ch[0]!.apres.replace(/ | /g, ' ')).toBe('Marc 25,00 €, la cagnotte 20,00 €');
    expect(ch[0]!.avant).toBe('Marc');
  });
  it('les champs d’audit ne sont jamais listés', () => {
    expect(champsChanges('operations', depense, { ...depense, rev: 2, updatedAt: 5, updatedBy: 'B' }, ctx)).toEqual([]);
  });
  it('horodatages : Timestamp, {seconds}, Date, nombre ; date du téléphone en attendant le serveur', () => {
    expect(enMs(ts(5))).toBe(5);
    expect(enMs({ seconds: 2, nanoseconds: 3_000_000 })).toBe(2003);
    expect(enMs(new Date(7))).toBe(7);
    expect(enMs(9)).toBe(9);
    expect(enMs(null)).toBeNull();
    expect(enMs('x')).toBeNull();
    expect(ligneHistorique(entree({ at: null, clientAt: SAM, before: depense, after: depense }), ctx)).toMatch(/– sam\. 12\/07 14:32$/);
  });
});

describe('détection des conflits', () => {
  const a = entree({ id: 'a', baseRev: 1, by: 'A', at: ts(1000), before: depense, after: { ...depense, amountCents: 1200 } });
  const b = entree({ id: 'b', baseRev: 1, by: 'B', at: ts(2000), before: depense, after: { ...depense, amountCents: 1500 } });
  const autre = entree({ id: 'c', targetId: 'op2', baseRev: 1, at: ts(1500) });
  const creation = entree({ id: 'z', action: 'create', baseRev: null, at: ts(10) });

  it('même élément, même baseRev : la première appliquée est « écrasée », la dernière gagne', () => {
    const { ecrasees, conflits } = detecterConflits([b, autre, a, creation]);
    expect([...ecrasees]).toEqual(['a']);
    expect(conflits.get('a')!.auteurs).toEqual(['A', 'B']);
    expect(conflits.get('b')!.entrees.map((e) => e.id)).toEqual(['a', 'b']);
    expect(conflits.has('c')).toBe(false);
    expect(conflits.has('z')).toBe(false);
  });
  it('une écriture pas encore synchronisée (at inconnu) est la dernière appliquée', () => {
    const enAttente = entree({ id: 'p', baseRev: 1, by: 'E', at: null, clientAt: 1 });
    expect([...detecterConflits([a, enAttente]).ecrasees]).toEqual(['a']);
  });
  it('même baseRev sur deux éléments différents, ou deux collections : pas de conflit', () => {
    expect(detecterConflits([a, { ...b, targetId: 'op9' }]).ecrasees.size).toBe(0);
    expect(detecterConflits([a, { ...b, coll: 'members' }]).ecrasees.size).toBe(0);
  });
  it('conflit actif tant que personne n’a repris l’élément ; un retour à une version le clôt', () => {
    expect(conflitsActifs([a, b, autre]).get('op1')).toEqual(['A', 'B']);
    const retour = entree({ id: 'r', action: 'revert', baseRev: 2, by: 'A', at: ts(3000) });
    expect(conflitsActifs([a, b, retour]).has('op1')).toBe(false);
    expect(conflitsActifs([a, b], 'members').size).toBe(0);
  });
  it('« modifiée en même temps par » : les autres auteurs', () => {
    expect(autresAuteurs(['A', 'B'], 'A')).toEqual(['B']);
    expect(autresAuteurs(['A'], 'A')).toEqual(['A']);
  });
});

describe('revenir à une version', () => {
  it('ne réécrit que les champs métier qui diffèrent', () => {
    expect(champsRetour('operations', { ...depense, amountCents: 1500, rev: 3 }, { ...depense, amountCents: 1200, rev: 2, updatedBy: 'X' }, { organisateur: false })).toEqual({
      amountCents: 1200,
    });
    expect(champsRetour('operations', depense, { ...depense }, { organisateur: false })).toBeNull();
  });
  it('un élément supprimé est aussi restauré', () => {
    expect(champsRetour('operations', { ...depense, deleted: true }, depense, { organisateur: false })).toEqual({ deleted: false, deletedAt: null, deletedBy: null });
  });
  it('`removed` (membre) seulement pour un organisateur ; le groupe n’a pas de suppression douce', () => {
    const m = { name: 'C', weightCenti: 100, familyId: null, periods: [], removed: true };
    expect(champsRetour('members', m, { ...m, removed: false }, { organisateur: false })).toBeNull();
    expect(champsRetour('members', m, { ...m, removed: false }, { organisateur: true })).toEqual({ removed: false });
    expect(champsRetour('groups', { name: 'A', deleted: true }, { name: 'B' }, { organisateur: false })).toEqual({ name: 'B' });
  });
  it('une suppression n’est pas une version à rétablir', () => {
    expect(versionRetablissable({ action: 'delete', after: { deleted: true } })).toBe(false);
    expect(versionRetablissable({ action: 'update', after: null })).toBe(false);
    expect(versionRetablissable({ action: 'update', after: depense })).toBe(true);
  });
});

describe('badge « nouveautés »', () => {
  const docs = [
    { updatedAt: ts(2000), updatedByUid: 'autre' },
    { updatedAt: ts(3000), updatedByUid: 'moi' },
    { updatedAt: ts(500), updatedByUid: 'autre' },
    { updatedAt: { seconds: 4, nanoseconds: 0 }, updatedByUid: 'autre2' },
    { updatedAt: null, updatedByUid: 'autre' },
    { updatedAt: ts(5000) },
  ];
  it('compte les documents modifiés après la dernière visite par un autre téléphone', () => {
    expect(compterNouveautes(docs, 1000, 'moi')).toBe(2);
    expect(compterNouveautes(docs, 0, 'moi')).toBe(3);
  });
  it('première visite (aucun repère) : rien n’est nouveau', () => {
    expect(compterNouveautes(docs, null, 'moi')).toBe(0);
    expect(estNouveau(docs[0]!, null, 'moi')).toBe(false);
  });
  it('texte : singulier, pluriel, rien pour 0', () => {
    expect(texteNouveautes(3)).toBe('3 nouveautés depuis votre dernière visite');
    expect(texteNouveautes(1)).toBe('1 nouveauté depuis votre dernière visite');
    expect(texteNouveautes(0)).toBe('');
  });
});

describe('index manquant', () => {
  it('reconnaît l’erreur « failed-precondition » de Firestore', () => {
    expect(estErreurIndex({ code: 'failed-precondition', message: 'The query requires an index. You can create it here: https://…' })).toBe(true);
    expect(estErreurIndex({ code: 'permission-denied', message: 'index' })).toBe(false);
    expect(estErreurIndex(null)).toBe(false);
  });
});

describe('indicateur de synchronisation', () => {
  const base = { enLigne: true, cache: false, cacheDepuisMs: 0, enAttente: 0 };
  it('Synchronisé / En attente (n) / Hors ligne', () => {
    expect(etatSynchro(base)).toEqual({ niveau: 'ok', texte: 'Synchronisé' });
    expect(etatSynchro({ ...base, enAttente: 2 }).texte).toBe('En attente (2)');
    expect(etatSynchro({ ...base, enLigne: false }).texte).toBe('Hors ligne');
    expect(etatSynchro({ ...base, enLigne: false, enAttente: 1 }).texte).toBe('Hors ligne · En attente (1)');
  });
  it('données du cache : « Connexion… » puis « Hors ligne » si cela dure', () => {
    expect(etatSynchro({ ...base, cache: true, cacheDepuisMs: 100 }).niveau).toBe('connexion');
    expect(etatSynchro({ ...base, cache: true, cacheDepuisMs: DELAI_CACHE_MS }).niveau).toBe('hors-ligne');
  });
});
