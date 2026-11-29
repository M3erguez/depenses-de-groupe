import { describe, expect, it } from 'vitest';
import { alice, B2, B4, bruno, chloe, depense, pour } from '../demo/scenarios';
import type { Operation } from '../data/depenses';
import type { Famille, Membre } from '../data/membres';
import type { Virement } from '../data/cloture';
import {
  construireSauvegarde,
  estimerPhotos,
  euros,
  formaterTaille,
  nettoyerPdf,
  nomFichierJson,
  nomFichierPdf,
  nomPourFichier,
  photosParDefaut,
  preparerPdf,
  textePour,
  versJson,
  type DonneesPdf,
  type EntreePdf,
} from './donnees';

const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms });
const maintenant = new Date(2026, 10, 29, 9, 5); // 29/11/2026 09:05
const membres = (l: object[]) => l as unknown as Membre[];
const operations = (l: object[]) => l.map((o, i) => ({ clientCreatedAt: i, label: '', categoryId: null, ...o })) as unknown as Operation[];
const groupe = (extra: object = {}) => ({ name: 'Vacances d’été', status: 'ouvert' as const, categories: [], potHolderId: null, potDecision: null, closedAt: null, ...extra });
const entree = (e: Partial<EntreePdf> & Pick<EntreePdf, 'membres' | 'operations'>): EntreePdf => ({ groupe: groupe(), familles: [], virements: [], maintenant, ...e });

/** Toutes les chaînes d'un objet. */
function chaines(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => chaines(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => chaines(x, out));
  return out;
}

const famille = (extra: object = {}) => ({ id: 'martin', name: 'Martin', referentId: 'alice', deleted: false, ...extra }) as unknown as Famille;
const membresB4 = () => membres([{ ...alice, familyId: 'martin' }, { ...bruno, familyId: 'martin' }, chloe, { id: 'emma', name: 'Emma', weightCenti: 50, familyId: 'martin', periods: [], removed: false, order: 5 }]);
const opsB4 = () => operations(B4.input.operations.map((o) => ({ ...o })));

describe('montants et textes du PDF', () => {
  it('format français avec des espaces normales', () => {
    expect(euros(123456)).toBe('1 234,56 €');
    expect(euros(5, { signe: true })).toBe('+0,05 €');
    expect(euros(-4900, { signe: true })).toBe('-49,00 €');
    expect(euros(123456)).not.toMatch(/[  ]/);
  });

  it('nettoie les espaces spéciaux, les émojis et les retours à la ligne', () => {
    expect(nettoyerPdf('a b c')).toBe('a b c');
    expect(nettoyerPdf('Pizza 🍕 à l’été €→')).toBe('Pizza à l’été €');
    expect(nettoyerPdf('ligne 1\nligne 2')).toBe('ligne 1 ligne 2');
  });

  it('noms de fichiers', () => {
    expect(nomPourFichier('Vacances d’été à Nîmes !')).toBe('vacances-d-ete-a-nimes');
    expect(nomPourFichier('🍕🍕')).toBe('sejour');
    expect(nomFichierPdf('Vacances d’été', maintenant)).toBe('depenses-vacances-d-ete-2026-11-29.pdf');
    expect(nomFichierJson('Vacances d’été', maintenant)).toBe('sauvegarde-vacances-d-ete-2026-11-29.json');
  });

  it('parts des bénéficiaires', () => {
    const nom = (id: string) => ({ a: 'Alice', b: 'Bruno' })[id] ?? id;
    expect(textePour([{ memberId: 'a', weightCenti: 100 }, { memberId: 'b', weightCenti: 100 }], nom)).toBe('Alice, Bruno (1 part chacun)');
    expect(textePour([{ memberId: 'a', weightCenti: 100 }, { memberId: 'b', weightCenti: 50 }], nom)).toBe('Alice (1), Bruno (0,5)');
    expect(textePour([{ memberId: 'a', weightCenti: 200 }], nom)).toBe('Alice (2 parts)');
    expect(textePour([], nom)).toBe('personne');
  });
});

describe('PDF d’un séjour ouvert (cas B4 : famille Martin)', () => {
  const d = preparerPdf(entree({ membres: membresB4(), familles: [famille()], operations: opsB4() }));

  it('en-tête, total et nom de fichier', () => {
    expect(d.titre).toBe('Vacances d’été');
    expect(d.entete).toEqual(['Dates : du 04/07/2026 au 04/07/2026', 'Exporté le 29/11/2026 à 09:05', 'Statut : ouvert']);
    expect(d.totalSejourCents).toBe(29000);
    expect(d.totalSejour).toBe('290,00 €');
    expect(d.depenses.pied).toEqual(['', 'Total du séjour (2 dépenses)', '290,00 €', '', '']);
    expect(d.nomFichier).toBe('depenses-vacances-d-ete-2026-11-29.pdf');
  });

  it('membres : part, présence, famille', () => {
    expect(d.membres.lignes.map((l) => l.cells)).toEqual([
      ['Alice', '1 part', 'du 01/07/2026 au 10/07/2026', 'Martin'],
      ['Bruno', '1 part', 'du 01/07/2026 au 10/07/2026', 'Martin'],
      ['Chloé', '1 part', 'du 01/07/2026 au 10/07/2026', ''],
      ['Emma', '0,5 part', 'présence non renseignée', 'Martin'],
    ]);
  });

  it('dépenses : date, libellé, montant, payeur, bénéficiaires avec parts', () => {
    expect(d.depenses.lignes).toHaveLength(2);
    expect(d.depenses.lignes[0]!.cells).toEqual(['04/07/2026', 'Dépense', '250,00 €', 'Alice', 'Alice (1), Bruno (1), Chloé (1), Emma (0,5)']);
    expect(d.depenses.lignes[1]!.cells[3]).toBe('Chloé');
  });

  it('soldes : famille (total + détail) puis membre seul ; plan provisoire', () => {
    const l = d.soldes.lignes;
    expect(l[0]).toMatchObject({ gras: true });
    expect(l[0]!.cells[0]).toBe('Famille Martin');
    expect(l.slice(1, 4).every((x) => x.retrait)).toBe(true);
    expect(l[4]!.cells[0]).toBe('Chloé');
    expect(l[4]!.cells[1]).toBe('doit 42,86 €');
    expect(l[0]!.cells[1]).toBe('doit recevoir 42,86 €');
    expect(d.titreVirements).toBe('Virements (plan provisoire)');
    expect(d.virements.lignes.map((x) => x.cells)).toEqual([['Chloé', 'Alice', '42,86 €', 'provisoire']]);
    expect(d.remarqueVirements).toBeNull();
  });

  it('aucune espace insécable ni fine dans tout le contenu', () => {
    const toutes = chaines(d);
    expect(toutes.length).toBeGreaterThan(40);
    expect(toutes.filter((s) => /[   ]/.test(s))).toEqual([]);
  });
});

describe('PDF : cagnotte, transferts, séjour clos', () => {
  const ops = operations(B2.input.operations.map((o) => ({ ...o })));
  const ms = membres(B2.input.members);

  it('séjour ouvert avec cagnotte : caisse, porteur, mouvements ; sans porteur, pas de plan', () => {
    const avec = preparerPdf(entree({ membres: ms, operations: ops, groupe: groupe({ potHolderId: 'alice' }) }));
    expect(avec.cagnotte).toEqual(['Caisse : 49,00 €', 'Porteur de la cagnotte : Alice']);
    expect(avec.mouvements.lignes.map((l) => l.cells.slice(1))).toEqual([
      ['Cagnotte', 'Versement d’Alice', '+50,00 €'],
      ['Cagnotte', 'Versement de Bruno', '+50,00 €'],
      ['Cagnotte', 'Apport sans provenance : pour 3 personnes', '+9,00 €'],
      ['Cagnotte', 'Dépense : payé par la cagnotte', '-60,00 €'],
    ]);
    expect(avec.depenses.lignes[0]!.cells[3]).toBe('Cagnotte');
    expect(avec.virements.lignes.length).toBeGreaterThan(0);

    const sans = preparerPdf(entree({ membres: ms, operations: ops }));
    expect(sans.cagnotte[1]).toBe('Porteur de la cagnotte : non désigné');
    expect(sans.virements.lignes).toEqual([]);
    expect(sans.remarqueVirements).toMatch(/pas désignée/);
  });

  it('transferts : nature et détail', () => {
    const d = preparerPdf(
      entree({
        membres: ms,
        operations: operations([
          ...B2.input.operations.slice(0, 0),
          { id: 't1', type: 'transfert', amountCents: 7000, date: '2026-07-05', from: 'alice', to: 'bruno', subtype: 'remboursement', label: 'Essence' },
          { id: 't2', type: 'transfert', amountCents: 1000, date: '2026-07-06', from: 'bruno', to: 'chloe', subtype: null, deleted: true },
        ]),
      }),
    );
    expect(d.mouvements.lignes.map((l) => l.cells)).toEqual([['05/07/2026', 'Remboursement', 'Alice vers Bruno : Essence', '70,00 €']]);
  });

  it('séjour clos : statut, décision, plan figé avec l’état « fait »', () => {
    const virements = [
      { id: 'v1', fromEntity: 'M:chloe', toEntity: 'M:bruno', fromMemberId: 'chloe', toMemberId: 'bruno', amountCents: 1700, done: true, doneAt: null, doneBy: 'bruno', doneByUid: null },
      { id: 'v2', fromEntity: 'M:alice', toEntity: 'M:bruno', fromMemberId: 'alice', toMemberId: 'bruno', amountCents: 1600, done: false, doneAt: null, doneBy: null, doneByUid: null },
    ] as unknown as Virement[];
    const d = preparerPdf(
      entree({
        membres: ms,
        operations: ops,
        virements,
        groupe: groupe({
          status: 'clos',
          closedAt: ts(Date.UTC(2026, 10, 28, 12)),
          potHolderId: 'alice',
          potDecision: { mode: 'porteur', note: '', decidedBy: 'alice', decidedAt: null },
        }),
      }),
    );
    expect(d.entete[2]).toBe('Statut : clôturé le 28/11/2026');
    expect(d.cagnotte).toEqual(['Caisse à la clôture : 49,00 €', 'Porteur de la cagnotte : Alice', 'Décision pour le reste : La cagnotte restante a été laissée à Alice']);
    expect(d.titreVirements).toBe('Virements (plan figé à la clôture)');
    expect(d.virements.lignes.map((l) => l.cells)).toEqual([
      ['Alice', 'Bruno', '16,00 €', 'à faire'],
      ['Chloé', 'Bruno', '17,00 €', 'fait'],
    ]);
  });

  it('dépense incohérente signalée, supprimée ignorée, texte nettoyé', () => {
    const d = preparerPdf(
      entree({
        membres: ms,
        operations: operations([
          depense('ok', 3000, [{ who: 'alice', amountCents: 3000 }], pour(...B2.input.members as never[]), { label: 'Pizza 🍕' }),
          depense('mauvais', 1000, [{ who: 'alice', amountCents: 400 }], pour(...B2.input.members as never[]), { label: 'Cassée' }),
          depense('suppr', 9999, [{ who: 'alice', amountCents: 9999 }], pour(...B2.input.members as never[]), { deleted: true }),
        ]),
      }),
    );
    expect(d.depenses.lignes.map((l) => l.cells[1])).toEqual(['Pizza', 'Cassée (à corriger, non comptée)']);
    expect(d.totalSejourCents).toBe(3000);
    expect(d.entete.at(-1)).toBe('Attention : 1 dépense à corriger n’est pas comptée.');
  });

  it('séjour vide', () => {
    const d: DonneesPdf = preparerPdf(entree({ membres: [], operations: [] }));
    expect(d.entete[0]).toBe('Dates : aucune opération');
    expect(d.totalSejour).toBe('0,00 €');
    expect(d.remarqueVirements).toBe('Tout le monde est à jour.');
  });
});

describe('sauvegarde JSON', () => {
  const brut = {
    g: 'g1',
    groupe: { name: 'Vacances', status: 'ouvert', inviteCode: 'SECRETCODE', createdAt: ts(1_700_000_000_000), organizers: ['alice'] },
    membres: [{ id: 'alice', name: 'Alice', pinHash: 'abc', updatedAt: ts(1_700_000_001_000) }],
    familles: [{ id: 'f1', name: 'Martin', deleted: true }],
    presets: [{ id: 'p1', name: 'Tous', memberIds: ['alice'] }],
    operations: [
      { id: 'o1', type: 'depense', amountCents: 1000, deleted: false, hasReceipt: true },
      { id: 'o2', type: 'depense', amountCents: 500, deleted: true },
    ],
    virements: [{ id: 'v1', amountCents: 100, done: false, doneAt: null }],
    historique: [{ id: 'h1', coll: 'operations', targetId: 'o1', action: 'create', before: null, after: { amountCents: 1000 }, at: ts(1_700_000_002_000), undefinedChamp: undefined }],
    maintenant,
  };

  it('contient schemaVersion, date d’export, groupe, membres, familles, presets, opérations (supprimées marquées), virements, historique', () => {
    const s = construireSauvegarde(brut);
    expect(s.schemaVersion).toBe(1);
    expect(s.exportedAt).toBe(maintenant.toISOString());
    expect(s.group).toMatchObject({ id: 'g1', name: 'Vacances', organizers: ['alice'], createdAt: '2023-11-14T22:13:20.000Z' });
    expect(s.members).toHaveLength(1);
    expect(s.families).toEqual([{ id: 'f1', name: 'Martin', deleted: true }]);
    expect(s.presets).toHaveLength(1);
    expect(s.operations).toHaveLength(2);
    expect(s.operations[1]).toMatchObject({ id: 'o2', deleted: true });
    expect(s.settlements).toHaveLength(1);
    expect(s.history[0]).toMatchObject({ id: 'h1', at: '2023-11-14T22:13:22.000Z' });
    expect(s.history[0]).not.toHaveProperty('undefinedChamp');
    expect(s.receipts).toBeUndefined();
  });

  it('exclut codes d’invitation, empreintes de code et devices', () => {
    const txt = JSON.stringify(construireSauvegarde({ ...brut, groupe: { ...brut.groupe, devices: [{ uid: 'x' }], pins: { a: 1 } } }));
    expect(txt).not.toMatch(/SECRETCODE|inviteCode|pinHash|abc"|devices|pins/);
    expect(JSON.parse(txt).schemaVersion).toBe(1);
  });

  it('photos incluses seulement si demandées', () => {
    const photos = { o1: { mime: 'image/jpeg', width: 10, height: 10, base64: 'AAAA' } };
    expect(construireSauvegarde({ ...brut, photos }).receipts).toEqual(photos);
  });

  it('versJson : horodatages, tableaux, valeurs absentes', () => {
    expect(versJson({ a: new Date(0), b: [1, undefined, ts(1000)], c: undefined, d: null })).toEqual({ a: '1970-01-01T00:00:00.000Z', b: [1, null, '1970-01-01T00:00:01.000Z'], d: null });
  });

  it('taille estimée des photos : cochées par défaut si raisonnable', () => {
    expect(photosParDefaut(0)).toBe(false);
    expect(photosParDefaut(10)).toBe(true);
    expect(photosParDefaut(100)).toBe(false);
    expect(estimerPhotos(10)).toBeGreaterThan(2_000_000);
    expect(formaterTaille(512)).toBe('512 o');
    expect(formaterTaille(340 * 1024)).toBe('340 Ko');
    expect(formaterTaille(1_500_000)).toBe('1,4 Mo');
    expect(formaterTaille(3 * 1024 * 1024)).not.toMatch(/[  ]/);
  });
});
