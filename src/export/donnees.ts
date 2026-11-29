/**
 * Préparation des exports (étape 9) : TypeScript pur, sans Firebase ni DOM ni jsPDF.
 *
 * - `preparerPdf` : tout le contenu du PDF sous forme de tableaux de chaînes déjà formatées ;
 * - `construireSauvegarde` : objet JSON complet (sans devices, codes secrets ni invitations) ;
 * - noms de fichiers, nettoyage du texte pour les polices standard du PDF.
 */
import {
  computeBalances,
  formatEuros,
  POT,
  settlementEntities,
  type BalancesResult,
  type Cents,
  type DateStr,
  type GroupDoc,
  type Id,
  type PlannedSettlement,
  type SettlementEntity,
} from '../calc';
import { libelleSousType, mouvementsCagnotte, planProvisoire } from '../data/cagnotte';
import { operationsPourCloture, texteDecision, type Virement } from '../data/cloture';
import { aujourdhui, formaterDate, libellePresence } from '../data/dates';
import { libelleDepense, partVersTexte, totalSejour, type Operation } from '../data/depenses';
import { enMs } from '../data/historique';
import type { Famille, Membre } from '../data/membres';

// ---------------------------------------------------------------- texte

const ESPACES_SPECIAUX = /[    ]/g;
/** Caractères des polices PDF standard (WinAnsi) : Latin-1 imprimable + quelques signes du bloc 0x80–0x9F. */
const NON_AFFICHABLE = /[^ -~¡-ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g;

/**
 * Texte sûr pour le PDF : espaces insécables / fines remplacées par une espace normale, caractères que
 * les polices standard ne savent pas dessiner (émojis, flèches…) supprimés.
 */
export function nettoyerPdf(s: string): string {
  return s
    .replace(ESPACES_SPECIAUX, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(NON_AFFICHABLE, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** « 1 234,56 € » avec des espaces normales (pas de U+202F ni U+00A0). */
export function euros(cents: Cents, opts: { signe?: boolean } = {}): string {
  return formatEuros(cents, opts).replace(ESPACES_SPECIAUX, ' ');
}

/** Date complète « 28/11/2026 ». */
export function dateComplete(d: DateStr): string {
  return formaterDate(d, '0000-00-00');
}

/** « aaaa-mm-jj » de la date d'export (fuseau du téléphone). */
export function dateFichier(d: Date): string {
  return aujourdhui(d);
}

/** Nom de séjour utilisable dans un nom de fichier : minuscules, sans accents ni caractères spéciaux. */
export function nomPourFichier(nom: string): string {
  const s = nom
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'sejour';
}

export const nomFichierPdf = (nomSejour: string, d: Date) => `depenses-${nomPourFichier(nomSejour)}-${dateFichier(d)}.pdf`;
export const nomFichierJson = (nomSejour: string, d: Date) => `sauvegarde-${nomPourFichier(nomSejour)}-${dateFichier(d)}.json`;

// ---------------------------------------------------------------- PDF

export interface LignePdf {
  cells: string[];
  /** Ligne de groupe (famille) : en gras. */
  gras?: boolean;
  /** Détail d'une ligne de groupe : décalé. */
  retrait?: boolean;
}

export interface TablePdf {
  colonnes: string[];
  lignes: LignePdf[];
  /** Colonnes alignées à droite (indices). */
  droite: number[];
  /** Ligne de total éventuelle. */
  pied?: string[];
}

export interface DonneesPdf {
  titre: string;
  /** Lignes de l'en-tête : dates du séjour, date d'export, statut. */
  entete: string[];
  membres: TablePdf;
  depenses: TablePdf;
  mouvements: TablePdf;
  totalSejourCents: Cents;
  totalSejour: string;
  soldes: TablePdf;
  /** Phrases de la cagnotte : caisse, porteur, décision de reste. */
  cagnotte: string[];
  /** Titre de la section des virements : « Virements (plan figé à la clôture) » ou « (plan provisoire) ». */
  titreVirements: string;
  virements: TablePdf;
  /** Phrase quand aucun virement n'est affiché (à jour, pas de porteur…). */
  remarqueVirements: string | null;
  nomFichier: string;
}

export interface EntreePdf {
  groupe: Pick<GroupDoc, 'name' | 'status' | 'categories' | 'potHolderId' | 'potDecision' | 'closedAt'>;
  membres: readonly Membre[];
  familles: readonly Famille[];
  /** Opérations comptées (supprimées comprises : elles sont ignorées). */
  operations: readonly Operation[];
  virements: readonly Virement[];
  maintenant: Date;
}

const trier = <T,>(l: readonly T[], f: (a: T, b: T) => number) => [...l].sort(f);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function texteSolde(c: Cents): string {
  if (c > 0) return `doit recevoir ${euros(c)}`;
  if (c < 0) return `doit ${euros(-c)}`;
  return 'à jour';
}

/** « Alice, Bruno (1 part chacun) » ou « Alice (1), Bruno (0,5) » : parts de chaque bénéficiaire. */
export function textePour(beneficiaires: ReadonlyArray<{ memberId: Id; weightCenti: number }>, nom: (id: Id) => string): string {
  if (beneficiaires.length === 0) return 'personne';
  const parts = new Set(beneficiaires.map((b) => b.weightCenti));
  const noms = beneficiaires.map((b) => nom(b.memberId));
  if (parts.size === 1) {
    const p = beneficiaires[0]!.weightCenti;
    return `${noms.join(', ')} (${partVersTexte(p)} part${p > 100 ? 's' : ''}${beneficiaires.length > 1 ? ' chacun' : ''})`;
  }
  return beneficiaires.map((b, i) => `${noms[i]} (${partVersTexte(b.weightCenti)})`).join(', ');
}

/** « Alice » ou « Alice 30,00 €, Bruno 20,00 € » ; la cagnotte compte comme payeur. */
export function textePayeurPdf(payers: ReadonlyArray<{ who: Id; amountCents: Cents }>, nom: (id: Id) => string): string {
  if (payers.length === 0) return 'inconnu';
  const n = (who: Id) => (who === POT ? 'Cagnotte' : nom(who));
  if (payers.length === 1) return n(payers[0]!.who);
  return payers.map((p) => `${n(p.who)} ${euros(p.amountCents)}`).join(', ');
}

/**
 * Contenu du PDF. Les soldes et le plan suivent l'écran Soldes : séjour ouvert → plan provisoire
 * (caisse au porteur) ; séjour clos → soldes finaux et virements figés avec leur état.
 */
export function preparerPdf(e: EntreePdf): DonneesPdf {
  const clos = e.groupe.status === 'clos';
  const nomMembre = (id: Id) => nettoyerPdf(e.membres.find((m) => m.id === id)?.name ?? 'membre inconnu');
  const nomFamille = (id: Id) => nettoyerPdf(e.familles.find((f) => f.id === id)?.name ?? 'famille inconnue');
  const categories = e.groupe.categories ?? [];
  const vivantes = e.operations.filter((o) => !o.deleted);
  const maintenantStr = aujourdhui(e.maintenant);

  // ---- calcul des soldes (même logique que l'écran Soldes)
  let bilan: BalancesResult;
  let entites: SettlementEntity[];
  let plan: PlannedSettlement[] = [];
  let remarqueVirements: string | null = null;
  let caisseCents: Cents;
  if (clos) {
    const entree = { members: [...e.membres], families: [...e.familles], operations: [...e.operations] };
    bilan = computeBalances(entree);
    entites = settlementEntities(entree, bilan);
    // Caisse « à la clôture » : avant les opérations de reste de cagnotte écrites par la clôture.
    caisseCents = computeBalances({ ...entree, operations: entree.operations.filter((o) => o.subtype !== 'reste_cagnotte') }).caisseCents;
  } else {
    const entree = {
      members: [...e.membres],
      families: [...e.familles],
      operations: operationsPourCloture(e.operations, e.virements, maintenantStr),
    };
    const r = planProvisoire(entree, e.groupe.potHolderId ?? null, maintenantStr);
    bilan = r.bilan;
    entites = r.entites;
    caisseCents = r.caisseCents;
    if (r.etat === 'ok') plan = r.plan;
    else if (r.etat === 'sans_porteur') remarqueVirements = 'Aucun virement calculé : la personne qui tient la cagnotte n’est pas désignée.';
    else remarqueVirements = 'Aucun virement calculé : la cagnotte est négative.';
  }
  const a1 = bilan.invalid.length;
  const invalides = new Set(bilan.invalid.map((i) => i.operationId));

  // ---- en-tête
  const datesOps = vivantes.map((o) => o.date).sort();
  const datesSejour = datesOps.length > 0 ? `Dates : du ${dateComplete(datesOps[0]!)} au ${dateComplete(datesOps[datesOps.length - 1]!)}` : 'Dates : aucune opération';
  const heure = `${String(e.maintenant.getHours()).padStart(2, '0')}:${String(e.maintenant.getMinutes()).padStart(2, '0')}`;
  const msClos = enMs(e.groupe.closedAt);
  const statut = clos ? `Statut : clôturé${msClos !== null ? ` le ${dateComplete(aujourdhui(new Date(msClos)))}` : ''}` : 'Statut : ouvert';
  const entete = [datesSejour, `Exporté le ${dateComplete(maintenantStr)} à ${heure}`, statut];
  if (a1 > 0) entete.push(a1 > 1 ? `Attention : ${a1} dépenses à corriger ne sont pas comptées.` : 'Attention : 1 dépense à corriger n’est pas comptée.');

  // ---- membres
  const membres: TablePdf = {
    colonnes: ['Nom', 'Part', 'Présence', 'Famille'],
    droite: [],
    lignes: trier(e.membres.filter((m) => !m.deleted), (a, b) => a.order - b.order || cmp(a.id, b.id)).map((m) => ({
      cells: [
        `${nettoyerPdf(m.name)}${m.removed ? ' (retiré)' : ''}`,
        `${partVersTexte(m.weightCenti)} part${m.weightCenti >= 200 ? 's' : ''}`,
        libellePresence(m.periods ?? [], '0000-00-00'),
        m.familyId ? nomFamille(m.familyId) : '',
      ],
    })),
  };

  // ---- dépenses, par date
  const depenses: TablePdf = {
    colonnes: ['Date', 'Dépense', 'Montant', 'Payé par', 'Pour qui (parts)'],
    droite: [2],
    lignes: trier(
      vivantes.filter((o) => o.type === 'depense'),
      (a, b) => cmp(a.date, b.date) || (a.clientCreatedAt ?? 0) - (b.clientCreatedAt ?? 0) || cmp(a.id, b.id),
    ).map((o) => ({
      cells: [
        dateComplete(o.date),
        `${nettoyerPdf(libelleDepense(o, categories))}${invalides.has(o.id) ? ' (à corriger, non comptée)' : ''}`,
        euros(o.amountCents),
        textePayeurPdf(o.payers ?? [], nomMembre),
        textePour(o.beneficiaries ?? [], nomMembre),
      ],
    })),
  };
  const total = totalSejour(vivantes, invalides);

  // ---- transferts et mouvements de cagnotte
  const lignesMouv: Array<{ date: DateStr; cree: number; id: string; cells: string[] }> = [];
  for (const o of vivantes) {
    if (o.type !== 'transfert') continue;
    lignesMouv.push({
      date: o.date,
      cree: o.clientCreatedAt ?? 0,
      id: o.id,
      cells: [
        dateComplete(o.date),
        libelleSousType(o.subtype),
        `${o.from ? nomMembre(o.from) : 'personne'} vers ${o.to ? nomMembre(o.to) : 'personne'}${o.label?.trim() ? ` : ${nettoyerPdf(o.label)}` : ''}`,
        euros(o.amountCents),
      ],
    });
  }
  for (const m of mouvementsCagnotte(vivantes, nomMembre, categories)) {
    lignesMouv.push({
      date: m.date,
      cree: m.clientCreatedAt,
      id: m.id,
      cells: [
        dateComplete(m.date),
        'Cagnotte',
        nettoyerPdf(`${m.titre}${m.detail ? ` : ${m.detail}` : ''}`),
        euros(m.deltaCents, { signe: true }),
      ],
    });
  }
  const mouvements: TablePdf = {
    colonnes: ['Date', 'Nature', 'Détail', 'Montant'],
    droite: [3],
    lignes: trier(lignesMouv, (a, b) => cmp(a.date, b.date) || a.cree - b.cree || cmp(a.id, b.id)).map((l) => ({ cells: l.cells })),
  };

  // ---- soldes par famille puis par membre
  const retire = (id: Id) => e.membres.find((m) => m.id === id)?.removed === true;
  const lignesSoldes: LignePdf[] = [];
  for (const en of entites) {
    const f = en.id.startsWith('F:') ? bilan.families.find((x) => x.familyId === en.id.slice(2)) : undefined;
    if (f) {
      lignesSoldes.push({ cells: [`Famille ${nomFamille(f.familyId)}`, texteSolde(f.balanceCents)], gras: true });
      for (const m of f.members) lignesSoldes.push({ cells: [nomMembre(m.memberId), texteSolde(m.balanceCents)], retrait: true });
      continue;
    }
    const id = en.id.slice(2);
    if (en.balanceCents === 0 && retire(id)) continue;
    lignesSoldes.push({ cells: [nomMembre(id), texteSolde(en.balanceCents)] });
  }
  const soldes: TablePdf = { colonnes: ['Famille / membre', 'Solde'], droite: [1], lignes: lignesSoldes };

  // ---- cagnotte
  const porteurId = e.groupe.potHolderId ?? null;
  const cagnotte = [`Caisse${clos ? ' à la clôture' : ''} : ${euros(caisseCents)}`, `Porteur de la cagnotte : ${porteurId ? nomMembre(porteurId) : 'non désigné'}`];
  if (clos && e.groupe.potDecision) {
    const d = e.groupe.potDecision;
    cagnotte.push(`Décision pour le reste : ${texteDecision(d.mode, porteurId ? nomMembre(porteurId) : null)}${d.note ? ` (${nettoyerPdf(d.note)})` : ''}`);
  }

  // ---- virements
  let virements: TablePdf;
  if (clos) {
    const figes = trier(e.virements, (a, b) => cmp(a.fromMemberId + a.toMemberId, b.fromMemberId + b.toMemberId) || cmp(a.id, b.id));
    virements = {
      colonnes: ['De', 'À', 'Montant', 'État'],
      droite: [2],
      lignes: figes.map((v) => ({ cells: [nomMembre(v.fromMemberId), nomMembre(v.toMemberId), euros(v.amountCents), v.done ? 'fait' : 'à faire'] })),
    };
    if (figes.length === 0) remarqueVirements = 'Tout le monde est à jour.';
  } else {
    virements = {
      colonnes: ['De', 'À', 'Montant', 'État'],
      droite: [2],
      lignes: plan.map((v) => ({ cells: [nomMembre(v.fromMemberId), nomMembre(v.toMemberId), euros(v.amountCents), 'provisoire'] })),
    };
    if (remarqueVirements === null && plan.length === 0) remarqueVirements = 'Tout le monde est à jour.';
  }

  return {
    titre: nettoyerPdf(e.groupe.name),
    entete,
    membres,
    depenses: { ...depenses, pied: ['', `Total du séjour (${depenses.lignes.length} dépense${depenses.lignes.length > 1 ? 's' : ''})`, euros(total), '', ''] },
    mouvements,
    totalSejourCents: total,
    totalSejour: euros(total),
    soldes,
    cagnotte,
    titreVirements: clos ? 'Virements (plan figé à la clôture)' : 'Virements (plan provisoire)',
    virements,
    remarqueVirements,
    nomFichier: nomFichierPdf(e.groupe.name, e.maintenant),
  };
}

// ---------------------------------------------------------------- JSON

export const SCHEMA_SAUVEGARDE = 1;

/** Au-delà de cette taille estimée, les photos ne sont pas cochées par défaut. */
export const PHOTOS_RAISONNABLES_OCTETS = 20 * 1024 * 1024;
/** Une photo (≤ 250 Ko, architecture §2) pèse environ 1/3 de plus une fois en base64. */
export const OCTETS_PAR_PHOTO_ESTIMES = 340 * 1024;

export function estimerPhotos(nbPhotos: number): number {
  return nbPhotos * OCTETS_PAR_PHOTO_ESTIMES;
}

/** « 1,2 Mo », « 340 Ko ». */
export function formaterTaille(octets: number): string {
  if (octets < 1024) return `${octets} o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / (1024 * 1024)).toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} Mo`.replace(ESPACES_SPECIAUX, ' ');
}

/** Cochée par défaut si la taille estimée reste raisonnable. */
export function photosParDefaut(nbPhotos: number): boolean {
  return nbPhotos > 0 && estimerPhotos(nbPhotos) <= PHOTOS_RAISONNABLES_OCTETS;
}

/** Champs qui ne quittent jamais l'appli : accès au groupe. */
const CHAMPS_EXCLUS = new Set(['inviteCode', 'pinHash', 'pin', 'pins', 'devices', 'invites']);

/** Données Firestore → JSON : horodatages en texte ISO, `undefined` retiré, champs d'accès exclus. */
export function versJson(v: unknown): unknown {
  if (v === undefined || typeof v === 'function') return undefined;
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => versJson(x) ?? null);
  const ms = enMs(v);
  if (ms !== null && (v instanceof Date || typeof (v as { toMillis?: unknown }).toMillis === 'function' || typeof (v as { seconds?: unknown }).seconds === 'number')) {
    return new Date(ms).toISOString();
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (CHAMPS_EXCLUS.has(k)) continue;
    const j = versJson(x);
    if (j !== undefined) out[k] = j;
  }
  return out;
}

export interface PhotoSauvegarde {
  mime: string;
  width: number;
  height: number;
  /** Octets de la photo en base64. */
  base64: string;
}

export interface EntreeSauvegarde {
  g: string;
  groupe: object;
  membres: readonly object[];
  familles: readonly object[];
  presets: readonly object[];
  /** Toutes les opérations, supprimées comprises (`deleted: true`). */
  operations: readonly object[];
  virements: readonly object[];
  historique: readonly object[];
  /** Photos par identifiant d'opération ; absent = non incluses. */
  photos?: Readonly<Record<string, PhotoSauvegarde>>;
  maintenant: Date;
}

export interface Sauvegarde {
  schemaVersion: number;
  exportedAt: string;
  group: unknown;
  members: unknown[];
  families: unknown[];
  presets: unknown[];
  operations: unknown[];
  settlements: unknown[];
  history: unknown[];
  receipts?: Record<string, PhotoSauvegarde>;
}

/** Objet de la sauvegarde complète. Ni devices, ni codes secrets, ni invitations. */
export function construireSauvegarde(e: EntreeSauvegarde): Sauvegarde {
  const liste = (l: readonly object[]) => l.map((x) => versJson(x)).filter((x) => x !== undefined) as unknown[];
  const s: Sauvegarde = {
    schemaVersion: SCHEMA_SAUVEGARDE,
    exportedAt: e.maintenant.toISOString(),
    group: versJson({ id: e.g, ...e.groupe }),
    members: liste(e.membres),
    families: liste(e.familles),
    presets: liste(e.presets),
    operations: liste(e.operations),
    settlements: liste(e.virements),
    history: liste(e.historique),
  };
  if (e.photos) s.receipts = { ...e.photos };
  return s;
}
