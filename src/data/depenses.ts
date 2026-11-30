/**
 * Dépenses : préparation du formulaire et de la liste (étape 4). TypeScript pur,
 * sans Firebase ni DOM : tout est testable directement avec Vitest.
 *
 * Le formulaire garde des TEXTES saisis (montants, parts) ; `verifierDepense` les convertit en
 * centimes / centièmes de part et produit les données d'une opération `depense` (architecture §2).
 */
import {
  centsToInput,
  defaultBeneficiaries,
  formatEuros,
  isValidDate,
  parseAmount,
  POT,
  split,
  type Beneficiary,
  type Category,
  type Cents,
  type DateStr,
  type Id,
  type MemberInput,
  type OperationData,
  type OperationDoc,
  type Payer,
  type PotId,
  type WithId,
} from '../calc';
import { lirePart } from './codes';

export type Operation = WithId<OperationDoc>;

/** Étape 6 : la cagnotte apparaît comme payeur possible dans « Payé par » (seule ou en complément). */
export const CAGNOTTE_PAYEUR_ACTIVE = true;

/** Longueur maximale du libellé (règles Firestore). */
export const LIBELLE_MAX = 120;

/** Catégories écrites dans `groups.categories` quand le groupe n'en a pas encore. */
export const CATEGORIES_PAR_DEFAUT: Category[] = [
  { id: 'courses', name: 'Courses', emoji: '🛒' },
  { id: 'repas', name: 'Repas', emoji: '🍽️' },
  { id: 'logement', name: 'Logement', emoji: '🏠' },
  { id: 'transport', name: 'Transport', emoji: '🚗' },
  { id: 'activites', name: 'Activités', emoji: '🎟️' },
  { id: 'autre', name: 'Autre', emoji: '📦' },
];

/** Catégories à proposer : celles du groupe, ou la liste par défaut si le groupe n'en a pas. */
export function categoriesEffectives(categories: readonly Category[] | null | undefined): Category[] {
  return categories && categories.length > 0 ? [...categories] : CATEGORIES_PAR_DEFAUT;
}

/** Le groupe doit-il recevoir la liste par défaut (`categories` absente ou vide) ? */
export function doitEcrireCategories(categories: readonly Category[] | null | undefined): boolean {
  return !categories || categories.length === 0;
}

// ---------------------------------------------------------------- état du formulaire

export interface LigneBenef {
  memberId: Id;
  coche: boolean;
  /** Part saisie (« 1 », « 0,5 »). */
  part: string;
}

export interface LignePayeur {
  who: Id | PotId;
  /** Montant saisi ; ignoré quand il n'y a qu'un payeur (il paie tout). */
  montant: string;
}

export interface EtatDepense {
  montant: string;
  date: DateStr;
  libelle: string;
  categoryId: Id | null;
  payeurs: LignePayeur[];
  benefs: LigneBenef[];
  /**
   * Faux tant que l'utilisateur n'a pas touché à la sélection : changer la date recoche alors
   * selon la présence à la nouvelle date.
   */
  selectionManuelle: boolean;
}

/** « 0,5 » pour 50, « 1 » pour 100. */
export function partVersTexte(centi: number): string {
  return String(centi / 100).replace('.', ',');
}

const parMembre = (a: MemberInput, b: MemberInput) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Membres proposés dans le formulaire : les membres actifs, plus les membres retirés (ou supprimés)
 * qui figurent déjà dans la dépense modifiée (ils restent visibles pour ne pas perdre leur part).
 */
export function membresProposes(membres: readonly MemberInput[], deja: readonly Id[] = []): MemberInput[] {
  const dejaSet = new Set(deja);
  return membres.filter((m) => (!m.removed && !m.deleted) || dejaSet.has(m.id)).sort(parMembre);
}

/**
 * Lignes « Pour qui » cochées selon la présence à `date`. Les parts déjà saisies (`avant`) sont
 * conservées : seul le cochage suit la date.
 */
function lignesPourDate(
  propose: readonly MemberInput[],
  membres: readonly MemberInput[],
  date: DateStr,
  avant: readonly LigneBenef[] = [],
): LigneBenef[] {
  const coches = new Set(defaultBeneficiaries(membres, date).beneficiaries.map((b) => b.memberId));
  const parts = new Map(avant.map((l) => [l.memberId, l.part]));
  return propose.map((m) => ({ memberId: m.id, coche: coches.has(m.id), part: parts.get(m.id) ?? partVersTexte(m.weightCenti) }));
}

/** État d'une nouvelle dépense : date du jour, payeur = membre du téléphone, présents cochés. */
export function etatNouvelleDepense(membres: readonly MemberInput[], moi: Id | null, date: DateStr): EtatDepense {
  const propose = membresProposes(membres);
  const payeur = moi ?? propose[0]?.id ?? '';
  return {
    montant: '',
    date,
    libelle: '',
    categoryId: null,
    payeurs: [{ who: payeur, montant: '' }],
    benefs: lignesPourDate(propose, membres, date),
    selectionManuelle: false,
  };
}

/** État du formulaire pour modifier une dépense existante. */
export function etatDepuisOperation(op: OperationData, membres: readonly MemberInput[]): EtatDepense {
  const ids = [...op.beneficiaries.map((b) => b.memberId), ...op.payers.map((p) => p.who).filter((w) => w !== POT)];
  const propose = membresProposes(membres, ids);
  const parts = new Map(op.beneficiaries.map((b) => [b.memberId, b.weightCenti]));
  return {
    montant: centsToInput(op.amountCents),
    date: op.date,
    libelle: op.label ?? '',
    categoryId: op.categoryId ?? null,
    payeurs: op.payers.map((p) => ({ who: p.who, montant: op.payers.length > 1 ? centsToInput(p.amountCents) : '' })),
    benefs: propose.map((m) => ({
      memberId: m.id,
      coche: parts.has(m.id),
      part: partVersTexte(parts.get(m.id) ?? m.weightCenti),
    })),
    selectionManuelle: true,
  };
}

/** Change la date ; recoche selon la présence tant que la sélection n'a pas été modifiée à la main. */
export function changerDate(etat: EtatDepense, membres: readonly MemberInput[], date: DateStr): EtatDepense {
  if (etat.selectionManuelle || !isValidDate(date)) return { ...etat, date };
  const propose = membresProposes(membres);
  return { ...etat, date, benefs: lignesPourDate(propose, membres, date, etat.benefs) };
}

function majBenef(etat: EtatDepense, id: Id, f: (l: LigneBenef) => LigneBenef): EtatDepense {
  return { ...etat, selectionManuelle: true, benefs: etat.benefs.map((l) => (l.memberId === id ? f(l) : l)) };
}

export const basculerBenef = (etat: EtatDepense, id: Id, coche: boolean): EtatDepense => majBenef(etat, id, (l) => ({ ...l, coche }));
export const changerPart = (etat: EtatDepense, id: Id, part: string): EtatDepense => majBenef(etat, id, (l) => ({ ...l, part }));

/** Raccourci « tous les présents » : retour à la sélection automatique de la date. */
export function selectionnerPresents(etat: EtatDepense, membres: readonly MemberInput[]): EtatDepense {
  const coches = new Set(defaultBeneficiaries(membres, etat.date).beneficiaries.map((b) => b.memberId));
  return { ...etat, selectionManuelle: false, benefs: etat.benefs.map((l) => ({ ...l, coche: coches.has(l.memberId) })) };
}

/** Raccourci famille / groupe réutilisable / personne : coche exactement ces membres (parmi ceux proposés). */
export function selectionnerMembres(etat: EtatDepense, ids: readonly Id[]): EtatDepense {
  const s = new Set(ids);
  return { ...etat, selectionManuelle: true, benefs: etat.benefs.map((l) => ({ ...l, coche: s.has(l.memberId) })) };
}

/** Membres d'une famille proposés dans le formulaire (non retirés, sauf s'ils sont déjà dans la dépense). */
export function idsFamille(familyId: Id, membres: readonly MemberInput[], etat: EtatDepense): Id[] {
  const lignes = new Set(etat.benefs.map((l) => l.memberId));
  return membres.filter((m) => m.familyId === familyId && !m.deleted && !m.removed && lignes.has(m.id)).map((m) => m.id);
}

// ---------------------------------------------------------------- payeurs

/** Options de « Payé par » : les membres proposés (+ la cagnotte à l'étape 6). */
export function optionsPayeurs(membres: readonly MemberInput[], etat: EtatDepense): Array<{ who: Id | PotId; nom: string }> {
  const utilises = etat.payeurs.map((p) => p.who).filter((w) => w !== POT);
  const opts: Array<{ who: Id | PotId; nom: string }> = membresProposes(membres, utilises).map((m) => ({ who: m.id, nom: m.name }));
  if (CAGNOTTE_PAYEUR_ACTIVE) opts.push({ who: POT, nom: 'Cagnotte' });
  return opts;
}

/** Ajoute un payeur (le premier membre pas encore payeur) ; le premier garde tout le montant tant que rien n'est saisi. */
export function ajouterPayeur(etat: EtatDepense, membres: readonly MemberInput[]): EtatDepense {
  const pris = new Set(etat.payeurs.map((p) => p.who));
  const suivant = optionsPayeurs(membres, etat).find((o) => !pris.has(o.who));
  if (!suivant) return etat;
  const payeurs = [...etat.payeurs];
  if (payeurs.length === 1 && !payeurs[0]!.montant) payeurs[0] = { ...payeurs[0]!, montant: etat.montant };
  return { ...etat, payeurs: [...payeurs, { who: suivant.who, montant: '' }] };
}

export function retirerPayeur(etat: EtatDepense, index: number): EtatDepense {
  if (etat.payeurs.length <= 1) return etat;
  return { ...etat, payeurs: etat.payeurs.filter((_, i) => i !== index) };
}

export function changerPayeur(etat: EtatDepense, index: number, who: Id | PotId): EtatDepense {
  return { ...etat, payeurs: etat.payeurs.map((p, i) => (i === index ? { ...p, who } : p)) };
}

export function changerMontantPayeur(etat: EtatDepense, index: number, montant: string): EtatDepense {
  return { ...etat, payeurs: etat.payeurs.map((p, i) => (i === index ? { ...p, montant } : p)) };
}

/** « Répartir également » entre les payeurs (plus grand reste, `seed` = id de l'opération). */
export function repartirPayeurs(etat: EtatDepense, seed: string): EtatDepense {
  const total = parseAmount(etat.montant);
  if (total === null || etat.payeurs.length === 0) return etat;
  const parts = split(total, etat.payeurs.map((_p, i) => ({ id: String(i), w: 100 })), seed);
  return { ...etat, payeurs: etat.payeurs.map((p, i) => ({ ...p, montant: centsToInput(parts[i]!.amountCents) })) };
}

export interface EcartPayeurs {
  /** Somme des montants saisis (centimes), `null` si l'un est invalide. */
  somme: Cents | null;
  total: Cents | null;
  /** `somme − total` ; `null` si inconnu. */
  ecart: Cents | null;
}

/** Contrôle « somme des payeurs = montant » (sans objet pour un seul payeur). */
export function ecartPayeurs(etat: EtatDepense): EcartPayeurs {
  const total = parseAmount(etat.montant);
  let somme: Cents | null = 0;
  for (const p of etat.payeurs) {
    const c = parseAmount(p.montant);
    if (c === null) {
      somme = null;
      break;
    }
    somme += c;
  }
  return { somme, total, ecart: somme !== null && total !== null ? somme - total : null };
}

/** Message clair sur l'écart entre payeurs et montant, ou `null` si tout est juste. */
export function messageEcartPayeurs(etat: EtatDepense): string | null {
  if (etat.payeurs.length <= 1) return null;
  const { somme, total, ecart } = ecartPayeurs(etat);
  if (somme === null || total === null || ecart === null) return null;
  if (ecart === 0) return null;
  return ecart < 0
    ? `Les payeurs ont payé ${formatEuros(somme)} sur ${formatEuros(total)} : il manque ${formatEuros(-ecart)}.`
    : `Les payeurs ont payé ${formatEuros(somme)} pour ${formatEuros(total)} : ${formatEuros(ecart)} en trop.`;
}

// ---------------------------------------------------------------- aperçu et validation

/** Parts des bénéficiaires cochés ; `null` si une part est invalide. */
export function beneficiairesSaisis(etat: EtatDepense): { list: Beneficiary[]; invalide: Id | null } {
  const list: Beneficiary[] = [];
  for (const l of etat.benefs) {
    if (!l.coche) continue;
    const w = lirePart(l.part);
    if (w === null) return { list, invalide: l.memberId };
    list.push({ memberId: l.memberId, weightCenti: w });
  }
  return { list, invalide: null };
}

/** Aperçu en direct : montant de chaque bénéficiaire coché ; `null` tant que le montant ou les parts sont inexploitables. */
export function apercu(etat: EtatDepense, seed: string): Record<Id, Cents> | null {
  const total = parseAmount(etat.montant);
  if (total === null) return null;
  const { list, invalide } = beneficiairesSaisis(etat);
  if (invalide !== null || list.every((b) => b.weightCenti === 0)) return null;
  const out: Record<Id, Cents> = {};
  for (const r of split(total, list.map((b) => ({ id: b.memberId, w: b.weightCenti })), seed)) out[r.id] = r.amountCents;
  return out;
}

/** Avertissement de présence (personne de présent à la date), ou `null`. */
export function avertissementPresence(membres: readonly MemberInput[], date: DateStr): string | null {
  if (!isValidDate(date)) return null;
  return defaultBeneficiaries(membres, date).warning;
}

export type DonneesDepense = Pick<
  OperationData,
  'type' | 'amountCents' | 'date' | 'label' | 'categoryId' | 'payers' | 'beneficiaries' | 'from' | 'to' | 'subtype'
>;

export type ResultatVerification = { ok: true; donnees: DonneesDepense } | { ok: false; erreurs: string[] };

/** Convertit la saisie en données d'opération, ou liste les erreurs (messages en français). */
export function verifierDepense(etat: EtatDepense, membres: readonly MemberInput[]): ResultatVerification {
  const erreurs: string[] = [];
  const nom = (id: Id) => membres.find((m) => m.id === id)?.name ?? 'ce membre';

  const total = parseAmount(etat.montant);
  if (total === null) erreurs.push('Indiquez un montant valide, au centime (exemple : 12,50), au maximum 100 000 €.');
  else if (total === 0) erreurs.push('Le montant doit être supérieur à 0.');

  if (!isValidDate(etat.date)) erreurs.push('Indiquez une date valide.');
  const libelle = etat.libelle.trim();
  if (libelle.length > LIBELLE_MAX) erreurs.push(`Le libellé est trop long (${LIBELLE_MAX} caractères au maximum).`);

  // Payeurs
  const payers: Payer[] = [];
  if (etat.payeurs.length === 0 || etat.payeurs.some((p) => !p.who)) {
    erreurs.push('Choisissez qui a payé.');
  } else {
    const vus = new Set<string>();
    for (const p of etat.payeurs) {
      if (vus.has(p.who)) erreurs.push(`${p.who === POT ? 'La cagnotte' : nom(p.who)} est indiquée plusieurs fois comme payeur.`);
      vus.add(p.who);
    }
    if (etat.payeurs.length === 1) {
      if (total !== null) payers.push({ who: etat.payeurs[0]!.who, amountCents: total });
    } else {
      for (const p of etat.payeurs) {
        const c = parseAmount(p.montant);
        if (c === null) {
          erreurs.push(`Indiquez le montant payé par ${p.who === POT ? 'la cagnotte' : nom(p.who)}.`);
        } else {
          payers.push({ who: p.who, amountCents: c });
        }
      }
      const ecart = messageEcartPayeurs(etat);
      if (ecart) erreurs.push(ecart);
    }
  }

  // Bénéficiaires
  const { list, invalide } = beneficiairesSaisis(etat);
  if (invalide !== null) {
    erreurs.push(`Part invalide pour ${nom(invalide)} (exemples : 1 ; 0,5 ; maximum 10).`);
  } else if (list.length === 0) {
    erreurs.push('Cochez au moins une personne dans « Pour qui ».');
  } else if (list.every((b) => b.weightCenti === 0)) {
    erreurs.push('Toutes les parts cochées valent 0 : donnez une part à au moins une personne.');
  }

  if (erreurs.length > 0 || total === null) return { ok: false, erreurs };
  return {
    ok: true,
    donnees: {
      type: 'depense',
      amountCents: total,
      date: etat.date,
      label: libelle,
      categoryId: etat.categoryId,
      payers,
      beneficiaries: list,
      from: null,
      to: null,
      subtype: null,
    },
  };
}

// ---------------------------------------------------------------- liste

/** Libellé affiché : libellé saisi, sinon catégorie, sinon « Dépense ». */
export function libelleDepense(op: Pick<OperationData, 'label' | 'categoryId'>, categories: readonly Category[]): string {
  const l = (op.label ?? '').trim();
  if (l) return l;
  const c = op.categoryId ? categories.find((x) => x.id === op.categoryId) : undefined;
  return c ? c.name : 'Dépense';
}

/** « payé par Alice », « payé par Alice et Bruno », « payé par la cagnotte ». */
export function textePayeurs(payers: readonly Payer[], nomDe: (id: Id) => string): string {
  const noms = (payers ?? []).map((p) => (p.who === POT ? 'la cagnotte' : nomDe(p.who)));
  if (noms.length === 0) return 'payeur inconnu';
  const fin = noms.length > 1 ? `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}` : noms[0]!;
  return `payé par ${fin}`;
}

/** « pour 3 personnes », « pour 1 personne ». */
export function texteBeneficiaires(n: number): string {
  return `pour ${n} personne${n > 1 ? 's' : ''}`;
}

export interface GroupeJour<T> {
  date: DateStr;
  operations: T[];
}

/**
 * Opérations (non supprimées) des types demandés (par défaut les dépenses seules) groupées par jour,
 * jours du plus récent au plus ancien, puis les plus récemment saisies d'abord.
 */
export function groupesParJour<T extends { id: string; type: string; date: string; deleted?: boolean; clientCreatedAt?: number }>(
  ops: readonly T[],
  types: readonly string[] = ['depense'],
): GroupeJour<T>[] {
  const jours = new Map<DateStr, T[]>();
  for (const op of ops) {
    if (op.deleted || !types.includes(op.type)) continue;
    const l = jours.get(op.date) ?? [];
    l.push(op);
    jours.set(op.date, l);
  }
  return [...jours.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([date, operations]) => ({
      date,
      operations: operations.sort((a, b) => (b.clientCreatedAt ?? 0) - (a.clientCreatedAt ?? 0) || (a.id < b.id ? -1 : 1)),
    }));
}

/** Total du séjour : somme des dépenses non supprimées et cohérentes. */
export function totalSejour(
  ops: ReadonlyArray<{ id: string; type: string; amountCents: number; deleted?: boolean }>,
  incoherentes: ReadonlySet<string> = new Set(),
): Cents {
  return ops.reduce((acc, op) => (op.deleted || op.type !== 'depense' || incoherentes.has(op.id) ? acc : acc + op.amountCents), 0);
}

/** « samedi 28 novembre » (date de séjour, sans fuseau). */
export function libelleJour(date: DateStr): string {
  const [a, m, j] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, j)).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}
