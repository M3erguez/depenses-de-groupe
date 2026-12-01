/**
 * Cagnotte et transferts (étape 6). TypeScript pur, sans Firebase ni DOM : tout est testable
 * directement avec Vitest.
 *
 * - versement / sortie : un membre et la cagnotte ;
 * - apport sans provenance : de l'argent dans la cagnotte au profit de bénéficiaires (parts) ;
 * - transfert entre membres : prêt, remboursement ou règlement (virement « fait ») ;
 * - contrôle « jamais négative » (`checkOperationPot`) et plan de virements provisoire.
 */
import {
  adjustPayersToPot,
  applyPotDecision,
  centsToInput,
  checkOperationPot,
  computeBalances,
  formatEuros,
  isValidDate,
  parseAmount,
  planSettlements,
  POT,
  settlementEntities,
  type BalancesResult,
  type CalcInput,
  type Category,
  type Cents,
  type DateStr,
  type Id,
  type MemberInput,
  type OperationData,
  type OperationInput,
  type Payer,
  type PlannedSettlement,
  type PotCheck,
  type SettlementEntity,
} from '../calc';
import {
  beneficiairesSaisis,
  etatDepuisOperation,
  etatNouvelleDepense,
  libelleDepense,
  LIBELLE_MAX,
  membresProposes,
  verifierDepense,
  type DonneesDepense,
  type EtatDepense,
  type Operation,
  type ResultatVerification,
} from './depenses';

// ---------------------------------------------------------------- textes

/** « de Paul », « d’Alice » (élision devant une voyelle ou un h). */
export function deNom(nom: string): string {
  return /^[aeiouyhàâäéèêëîïôöùûüœæ]/i.test(nom) ? `d’${nom}` : `de ${nom}`;
}

export type SousTypeTransfert = 'pret' | 'remboursement' | 'reglement';

/** « Prêt », « Remboursement », « Règlement », sinon « Transfert ». */
export function libelleSousType(subtype: string | null | undefined): string {
  switch (subtype) {
    case 'pret':
      return 'Prêt';
    case 'remboursement':
      return 'Remboursement';
    case 'reglement':
      return 'Règlement';
    default:
      return 'Transfert';
  }
}

/**
 * Phrase d'un transfert : « Marie donne 50,00 € à Paul » (prêt), « Paul rembourse 70,00 € à Marie »,
 * « Paul règle 17,00 € à Bruno » (virement marqué « fait »).
 */
export function texteTransfert(
  op: Pick<OperationData, 'amountCents' | 'from' | 'to' | 'subtype'>,
  nomDe: (id: Id) => string,
): string {
  const a = op.from ? nomDe(op.from) : 'personne';
  const b = op.to ? nomDe(op.to) : 'personne';
  const m = formatEuros(op.amountCents);
  switch (op.subtype) {
    case 'pret':
      return `${a} donne ${m} à ${b}`;
    case 'remboursement':
      return `${a} rembourse ${m} à ${b}`;
    case 'reglement':
      return `${a} règle ${m} à ${b}`;
    default:
      return `${a} → ${b} ${m}`;
  }
}

/**
 * Désignation d'une opération qui n'est pas une dépense, pour l'historique et la corbeille :
 * « le prêt d’Alice à Bruno », « le versement de Paul dans la cagnotte », « la sortie de la cagnotte vers Alice ».
 */
export function descriptionOperation(
  op: { type?: unknown; subtype?: unknown; from?: unknown; to?: unknown; collecteId?: unknown },
  nomMembre: (id: Id) => string,
): string {
  const nom = (v: unknown) => (typeof v === 'string' && v ? nomMembre(v) : 'personne');
  switch (op.type) {
    case 'transfert': {
      const quoi = op.subtype === 'pret' ? 'le prêt' : op.subtype === 'remboursement' ? 'le remboursement' : op.subtype === 'reglement' ? 'le règlement' : 'le transfert';
      return `${quoi} ${deNom(nom(op.from))} à ${nom(op.to)}`;
    }
    case 'versement':
      return typeof op.collecteId === 'string' && op.collecteId
        ? `la contribution ${deNom(nom(op.from))} à la cagnotte`
        : `le versement ${deNom(nom(op.from))} dans la cagnotte`;
    case 'apport':
      return 'un apport sans provenance dans la cagnotte';
    case 'sortie':
      return op.subtype === 'reste_cagnotte' ? `le reste de la cagnotte remis à ${nom(op.to)}` : `la sortie de la cagnotte vers ${nom(op.to)}`;
    default:
      return 'l’opération';
  }
}

/** Nom court d'une opération (corbeille) : libellé d'une dépense, sinon sa désignation. */
export function nomOperation(
  op: Pick<OperationData, 'type' | 'subtype' | 'from' | 'to' | 'label' | 'categoryId'>,
  categories: readonly Category[],
  nomMembre: (id: Id) => string,
): string {
  if (op.type === 'depense' || !op.type) return libelleDepense(op, categories);
  const d = descriptionOperation(op, nomMembre);
  return d.charAt(0).toUpperCase() + d.slice(1);
}

// ---------------------------------------------------------------- versement et sortie

export type TypeMouvement = 'versement' | 'sortie';

export interface EtatMouvement {
  type: TypeMouvement;
  montant: string;
  date: DateStr;
  /** Versement : le membre qui verse. Sortie : le membre qui reçoit l'argent. */
  membre: Id;
  libelle: string;
}

/** État d'un nouveau versement / d'une nouvelle sortie : date du jour, membre = celui du téléphone. */
export function etatNouveauMouvement(
  type: TypeMouvement,
  membres: readonly MemberInput[],
  moi: Id | null,
  date: DateStr,
): EtatMouvement {
  return { type, montant: '', date, membre: moi ?? membresProposes(membres)[0]?.id ?? '', libelle: '' };
}

/** État du formulaire pour modifier un versement / une sortie existant. */
export function etatDepuisMouvement(op: OperationData): EtatMouvement {
  const type: TypeMouvement = op.type === 'sortie' ? 'sortie' : 'versement';
  return {
    type,
    montant: centsToInput(op.amountCents),
    date: op.date,
    membre: (type === 'sortie' ? op.to : op.from) ?? '',
    libelle: op.label ?? '',
  };
}

/** Membres proposés pour un mouvement (les retirés restent visibles s'ils sont déjà dans l'opération). */
export function membresDuMouvement(membres: readonly MemberInput[], etat: EtatMouvement): MemberInput[] {
  return membresProposes(membres, etat.membre ? [etat.membre] : []);
}

function erreursCommunes(montant: string, date: DateStr, libelle: string): { total: Cents | null; erreurs: string[] } {
  const erreurs: string[] = [];
  const total = parseAmount(montant);
  if (total === null) erreurs.push('Indiquez un montant valide, au centime (exemple : 12,50), au maximum 100 000 €.');
  else if (total === 0) erreurs.push('Le montant doit être supérieur à 0.');
  if (!isValidDate(date)) erreurs.push('Indiquez une date valide.');
  if (libelle.trim().length > LIBELLE_MAX) erreurs.push(`Le libellé est trop long (${LIBELLE_MAX} caractères au maximum).`);
  return { total, erreurs };
}

const aucune = { payers: [] as Payer[], beneficiaries: [], categoryId: null };

/** Convertit la saisie d'un versement / d'une sortie en données d'opération, ou liste les erreurs. */
export function verifierMouvement(etat: EtatMouvement, membres: readonly MemberInput[]): ResultatVerification {
  const { total, erreurs } = erreursCommunes(etat.montant, etat.date, etat.libelle);
  if (!etat.membre || !membres.some((m) => m.id === etat.membre)) {
    erreurs.push(etat.type === 'versement' ? 'Choisissez qui verse.' : 'Choisissez qui reçoit l’argent.');
  }
  if (erreurs.length > 0 || total === null) return { ok: false, erreurs };
  return {
    ok: true,
    donnees: {
      type: etat.type,
      amountCents: total,
      date: etat.date,
      label: etat.libelle.trim(),
      ...aucune,
      from: etat.type === 'versement' ? etat.membre : null,
      to: etat.type === 'sortie' ? etat.membre : null,
      subtype: null,
    },
  };
}

// ---------------------------------------------------------------- contribution des participants

/** Libellé par défaut d'une contribution (et titre de la ligne regroupée). */
export const LIBELLE_CONTRIBUTION = 'Contribution';

/** Nombre maximal de versements écrits dans un même lot (2 écritures chacun : document + historique). */
export const VERSEMENTS_PAR_LOT = 100;

/**
 * Contribution d'un participant : montant par part × sa part, en centimes entiers, arrondi au centime
 * le plus proche (demi vers le haut) : `round(parPartCents × weightCenti / 100)`.
 * Exemples pour 50,00 € par part : 1 part → 50,00 € ; 0,5 → 25,00 € ; 1,5 → 75,00 € ;
 * pour 10,01 € par part : 0,5 → 5,01 € (5,005 arrondi vers le haut).
 */
export function contributionParts(parPartCents: Cents, weightCenti: number): Cents {
  return Math.floor((parPartCents * weightCenti + 50) / 100);
}

export interface LigneContribution {
  memberId: Id;
  amountCents: Cents;
}

export interface ApercuContribution {
  /** Montant de chaque participant coché (peut être 0 pour une part nulle). */
  parMembre: Record<Id, Cents>;
  /** Versements à créer : participants cochés dont la contribution est supérieure à 0. */
  lignes: LigneContribution[];
  /** Total qui entre dans la cagnotte. */
  totalCents: Cents;
}

/** Nouvelle contribution : date du jour, participants présents cochés avec leur part (modifiable). */
export function etatNouvelleContribution(membres: readonly MemberInput[], date: DateStr): EtatDepense {
  return { ...etatNouvelleDepense(membres, null, date), payeurs: [] };
}

/** Aperçu en direct ; `null` tant que le montant par part ou une part saisie est inexploitable. */
export function apercuContribution(etat: EtatDepense): ApercuContribution | null {
  const parPart = parseAmount(etat.montant);
  if (parPart === null) return null;
  const { list, invalide } = beneficiairesSaisis(etat);
  if (invalide !== null) return null;
  const parMembre: Record<Id, Cents> = {};
  const lignes: LigneContribution[] = [];
  let totalCents = 0;
  for (const b of list) {
    const amountCents = contributionParts(parPart, b.weightCenti);
    parMembre[b.memberId] = amountCents;
    if (amountCents > 0) lignes.push({ memberId: b.memberId, amountCents });
    totalCents += amountCents;
  }
  return { parMembre, lignes, totalCents };
}

export type ResultatContribution =
  | { ok: true; lignes: LigneContribution[]; totalCents: Cents; date: DateStr; label: string }
  | { ok: false; erreurs: string[] };

/** Valide la saisie d'une contribution, ou liste les erreurs. */
export function verifierContribution(etat: EtatDepense, membres: readonly MemberInput[]): ResultatContribution {
  const { erreurs } = erreursCommunes(etat.montant, etat.date, etat.libelle);
  const { list, invalide } = beneficiairesSaisis(etat);
  if (invalide !== null) erreurs.push('Une part est invalide (exemples : 1 ; 0,5 ; 1,5).');
  else if (list.length === 0) erreurs.push('Cochez au moins un participant.');
  else if (list.some((b) => !membres.some((m) => m.id === b.memberId))) erreurs.push('Un participant n’existe plus.');
  const apercu = apercuContribution(etat);
  if (erreurs.length === 0 && (!apercu || apercu.lignes.length === 0)) erreurs.push('Aucun participant ne verse de montant : vérifiez le montant par part et les parts.');
  if (erreurs.length > 0 || !apercu) return { ok: false, erreurs };
  return { ok: true, lignes: apercu.lignes, totalCents: apercu.totalCents, date: etat.date, label: etat.libelle.trim() || LIBELLE_CONTRIBUTION };
}

/** Données du versement d'un participant dans une contribution (document `operations`, type `versement`). */
export function donneesVersementContribution(
  ligne: LigneContribution,
  date: DateStr,
  label: string,
  collecteId: Id,
): DonneesDepense & { collecteId: Id } {
  return {
    type: 'versement',
    amountCents: ligne.amountCents,
    date,
    label,
    ...aucune,
    from: ligne.memberId,
    to: null,
    subtype: null,
    collecteId,
  };
}

/** Phrase d'accompagnement d'une contribution, pour l'écran (« 12 participants »). */
export function texteParticipants(n: number): string {
  return `${n} participant${n > 1 ? 's' : ''}`;
}

// ---------------------------------------------------------------- apport sans provenance

/**
 * Nouvel apport : même état que le formulaire de dépense (date, bénéficiaires présents cochés avec
 * leurs parts, modifiables) mais sans payeur : l'argent vient « de nulle part ».
 */
export function etatNouvelApport(membres: readonly MemberInput[], date: DateStr): EtatDepense {
  return { ...etatNouvelleDepense(membres, null, date), payeurs: [] };
}

/** État du formulaire pour modifier un apport existant. */
export function etatDepuisApport(op: OperationData, membres: readonly MemberInput[]): EtatDepense {
  return { ...etatDepuisOperation(op, membres), payeurs: [] };
}

/** Convertit la saisie d'un apport en données d'opération, ou liste les erreurs. */
export function verifierApport(etat: EtatDepense, membres: readonly MemberInput[]): ResultatVerification {
  // Même contrôle que pour une dépense (montant, date, parts) ; le payeur fictif n'est pas gardé.
  const r = verifierDepense({ ...etat, payeurs: [{ who: membres[0]?.id ?? 'x', montant: '' }] }, membres);
  if (!r.ok) return r;
  const donnees: DonneesDepense = { ...r.donnees, type: 'apport', payers: [], categoryId: null };
  return { ok: true, donnees };
}

// ---------------------------------------------------------------- transferts entre membres

export interface EtatTransfert {
  subtype: SousTypeTransfert;
  montant: string;
  date: DateStr;
  /** Celui qui donne / rembourse / règle. */
  de: Id;
  /** Celui qui reçoit. */
  vers: Id;
  libelle: string;
}

/** Nouveau transfert : date du jour, émetteur = membre du téléphone, destinataire à choisir. */
export function etatNouveauTransfert(
  membres: readonly MemberInput[],
  moi: Id | null,
  date: DateStr,
  subtype: SousTypeTransfert = 'pret',
): EtatTransfert {
  return { subtype, montant: '', date, de: moi ?? membresProposes(membres)[0]?.id ?? '', vers: '', libelle: '' };
}

/** État du formulaire pour modifier un transfert existant. */
export function etatDepuisTransfert(op: OperationData): EtatTransfert {
  const subtype: SousTypeTransfert = op.subtype === 'remboursement' || op.subtype === 'reglement' ? op.subtype : 'pret';
  return { subtype, montant: centsToInput(op.amountCents), date: op.date, de: op.from ?? '', vers: op.to ?? '', libelle: op.label ?? '' };
}

/** Convertit la saisie d'un transfert en données d'opération, ou liste les erreurs. */
export function verifierTransfert(etat: EtatTransfert, membres: readonly MemberInput[]): ResultatVerification {
  const { total, erreurs } = erreursCommunes(etat.montant, etat.date, etat.libelle);
  const connu = (id: Id) => membres.some((m) => m.id === id);
  const verbe = etat.subtype === 'pret' ? 'donne' : etat.subtype === 'remboursement' ? 'rembourse' : 'règle';
  if (!etat.de || !connu(etat.de)) erreurs.push(`Choisissez qui ${verbe}.`);
  if (!etat.vers || !connu(etat.vers)) erreurs.push('Choisissez qui reçoit.');
  if (etat.de && etat.de === etat.vers) erreurs.push('Les deux personnes doivent être différentes.');
  if (erreurs.length > 0 || total === null) return { ok: false, erreurs };
  return {
    ok: true,
    donnees: {
      type: 'transfert',
      amountCents: total,
      date: etat.date,
      label: etat.libelle.trim(),
      ...aucune,
      from: etat.de,
      to: etat.vers,
      subtype: etat.subtype,
    },
  };
}

/** Données du transfert « règlement » créé en cochant « fait » sur un virement proposé. */
export function donneesReglement(v: Pick<PlannedSettlement, 'fromMemberId' | 'toMemberId' | 'amountCents'>, date: DateStr): DonneesDepense {
  return {
    type: 'transfert',
    amountCents: v.amountCents,
    date,
    label: '',
    ...aucune,
    from: v.fromMemberId,
    to: v.toMemberId,
    subtype: 'reglement',
  };
}

// ---------------------------------------------------------------- contrôle « jamais négative »

/** Payeurs tels que saisis (montants illisibles ou vides comptés pour 0), pour le contrôle en direct. */
function payeursSaisis(etat: EtatDepense): Payer[] {
  if (etat.payeurs.length === 1) {
    const p = etat.payeurs[0]!;
    return [{ who: p.who, amountCents: parseAmount(etat.montant) ?? 0 }];
  }
  return etat.payeurs.map((p) => ({ who: p.who, amountCents: parseAmount(p.montant) ?? 0 }));
}

/**
 * Contrôle de caisse d'une dépense en cours de saisie : la part « cagnotte » rend-elle la caisse
 * négative ? (`checkOperationPot` ; l'ancienne version de la dépense modifiée n'est pas comptée.)
 */
export function controleCaisseDepense(input: CalcInput, opId: Id, etat: EtatDepense): PotCheck {
  const op: OperationInput = { id: opId, type: 'depense', amountCents: parseAmount(etat.montant) ?? 0, date: etat.date, payers: payeursSaisis(etat) };
  return checkOperationPot(input, op);
}

/** Contrôle de caisse d'une sortie en cours de saisie. */
export function controleCaisseSortie(input: CalcInput, opId: Id, montant: string): PotCheck {
  return checkOperationPot(input, { id: opId, type: 'sortie', amountCents: parseAmount(montant) ?? 0, date: '2000-01-01' });
}

/**
 * Applique la proposition à une dépense : part cagnotte ramenée au disponible, le reste au membre
 * du téléphone (`adjustPayersToPot`).
 */
export function ajusterALaCagnotte(etat: EtatDepense, controle: PotCheck, moi: Id): EtatDepense {
  if (controle.ok) return etat;
  const payeurs = adjustPayersToPot(payeursSaisis(etat), controle.availableCents, moi);
  return {
    ...etat,
    payeurs: payeurs.map((p) => ({ who: p.who, montant: payeurs.length > 1 ? centsToInput(p.amountCents) : '' })),
  };
}

/** Applique la proposition à une sortie : montant ramené à ce que contient la caisse. */
export function ajusterSortie(etat: EtatMouvement, controle: PotCheck): EtatMouvement {
  return controle.ok ? etat : { ...etat, montant: centsToInput(controle.availableCents) };
}

/** Texte du bouton de la proposition pour une dépense. */
export function texteProposition(controle: PotCheck, nomMoi: string): string | null {
  const p = controle.proposal;
  if (!p) return null;
  return p.potCents > 0
    ? `Mettre ${formatEuros(p.potCents)} sur la cagnotte et ${formatEuros(p.memberCents)} sur ${nomMoi}`
    : `Mettre ${formatEuros(p.memberCents)} sur ${nomMoi}`;
}

// ---------------------------------------------------------------- mouvements de la cagnotte

export interface Mouvement {
  id: Id;
  type: 'versement' | 'apport' | 'depense' | 'sortie';
  date: DateStr;
  clientCreatedAt: number;
  titre: string;
  detail: string | null;
  /** Effet sur la caisse (positif = entrée, négatif = sortie). */
  deltaCents: Cents;
  /** Raison pour laquelle l'opération n'est pas comptée (« à corriger »), sinon `null`. */
  probleme: string | null;
  /** Versement : identifiant de la contribution des participants dont il fait partie (absent pour les anciens versements). */
  collecteId?: Id;
  /** Versement : nom de la personne qui verse. */
  de?: string;
}

/** Contribution des participants : ses versements regroupés sur une seule ligne dépliable. */
export interface ContributionGroupee {
  groupe: true;
  collecteId: Id;
  date: DateStr;
  /** Libellé saisi (« Contribution » par défaut). */
  libelle: string;
  /** Total qui est entré dans la cagnotte (versements comptés, à corriger exclus). */
  totalCents: Cents;
  versements: Mouvement[];
}

/** Ligne affichée : mouvement seul ou contribution regroupée. */
export type LigneCagnotte = Mouvement | ContributionGroupee;

/**
 * Regroupe les versements qui portent le même `collecteId` (et la même date) en une ligne
 * « Contribution – 12 participants – 575,00 € » ; les autres mouvements, dont les anciens
 * versements sans `collecteId`, restent tels quels. L'ordre est conservé (place du premier versement).
 */
export function regrouperContributions(mouvements: readonly Mouvement[]): LigneCagnotte[] {
  const sortie: LigneCagnotte[] = [];
  const groupes = new Map<string, ContributionGroupee>();
  for (const m of mouvements) {
    if (m.type !== 'versement' || !m.collecteId) {
      sortie.push(m);
      continue;
    }
    const cle = `${m.collecteId}|${m.date}`;
    let g = groupes.get(cle);
    if (!g) {
      g = { groupe: true, collecteId: m.collecteId, date: m.date, libelle: m.detail ?? LIBELLE_CONTRIBUTION, totalCents: 0, versements: [] };
      groupes.set(cle, g);
      sortie.push(g);
    }
    g.versements.push(m);
    if (m.probleme === null) g.totalCents += m.deltaCents;
  }
  return sortie;
}

/**
 * Mouvements de la caisse : versements, apports, paiements (totaux ou partiels) par la cagnotte
 * et sorties. Les opérations supprimées n'y figurent pas ; les incohérentes sont signalées.
 */
export function mouvementsCagnotte(
  ops: ReadonlyArray<Operation | (OperationData & { id: Id; deleted?: boolean })>,
  nomDe: (id: Id) => string,
  categories: readonly Category[],
  incoherentes: ReadonlyMap<Id, string> = new Map(),
): Mouvement[] {
  const out: Mouvement[] = [];
  for (const op of ops) {
    if (op.deleted) continue;
    const base = { id: op.id, date: op.date, clientCreatedAt: op.clientCreatedAt ?? 0, probleme: incoherentes.get(op.id) ?? null };
    const label = (op.label ?? '').trim();
    switch (op.type) {
      case 'versement':
        out.push({
          ...base,
          type: 'versement',
          titre: `Versement ${deNom(op.from ? nomDe(op.from) : 'personne')}`,
          detail: label || null,
          deltaCents: op.amountCents,
          de: op.from ? nomDe(op.from) : 'personne',
          ...(op.collecteId ? { collecteId: op.collecteId } : {}),
        });
        break;
      case 'apport': {
        const n = (op.beneficiaries ?? []).length;
        out.push({
          ...base,
          type: 'apport',
          titre: 'Apport sans provenance',
          detail: [label, n > 0 ? `pour ${n} personne${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ') || null,
          deltaCents: op.amountCents,
        });
        break;
      }
      case 'sortie':
        out.push({
          ...base,
          type: 'sortie',
          titre: op.subtype === 'reste_cagnotte' ? `Reste de la cagnotte remis à ${op.to ? nomDe(op.to) : 'personne'}` : `Sortie vers ${op.to ? nomDe(op.to) : 'personne'}`,
          detail: op.subtype === 'reste_cagnotte' ? null : label || null,
          deltaCents: -op.amountCents,
        });
        break;
      case 'depense': {
        const part = (op.payers ?? []).filter((p) => p.who === POT).reduce((a, p) => a + p.amountCents, 0);
        if (part === 0) break;
        const seule = (op.payers ?? []).every((p) => p.who === POT);
        out.push({
          ...base,
          type: 'depense',
          titre: libelleDepense(op, categories),
          detail: seule ? 'payé par la cagnotte' : `payé en partie par la cagnotte (total ${formatEuros(op.amountCents)})`,
          deltaCents: -part,
        });
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/**
 * Totaux de l'onglet Cagnotte : « Total versé » (tout ce qui est entré : versements, contributions,
 * apports) et « Total utilisé » (dépenses payées par la cagnotte et sorties). Les opérations
 * « à corriger » ne comptent pas ; versé − utilisé = caisse.
 */
export function totauxCagnotte(mouvements: readonly Pick<Mouvement, 'deltaCents' | 'probleme'>[]): { verseCents: Cents; utiliseCents: Cents } {
  let verseCents = 0;
  let utiliseCents = 0;
  for (const m of mouvements) {
    if (m.probleme !== null) continue;
    if (m.deltaCents >= 0) verseCents += m.deltaCents;
    else utiliseCents -= m.deltaCents;
  }
  return { verseCents, utiliseCents };
}

// ---------------------------------------------------------------- plan provisoire

export type PlanProvisoire =
  | {
      etat: 'ok';
      /** Caisse de la cagnotte avant la décision par défaut (ce que tient le porteur). */
      caisseCents: Cents;
      /** Soldes après la décision par défaut « porteur » (la caisse va au porteur). */
      bilan: BalancesResult;
      entites: SettlementEntity[];
      plan: PlannedSettlement[];
    }
  | { etat: 'sans_porteur' | 'negative'; caisseCents: Cents; bilan: BalancesResult; entites: SettlementEntity[] };

/**
 * Plan de virements provisoire pendant le séjour (architecture §4.3) : la caisse est attribuée au
 * porteur (décision par défaut). Sans porteur désigné alors que la caisse n'est pas vide, ou si la
 * caisse est négative, aucun plan n'est calculé.
 */
export function planProvisoire(input: CalcInput, potHolderId: Id | null, lastDay: DateStr): PlanProvisoire {
  const brut = computeBalances(input);
  const sans = (etat: 'sans_porteur' | 'negative'): PlanProvisoire => ({ etat, caisseCents: brut.caisseCents, bilan: brut, entites: settlementEntities(input, brut) });
  if (brut.caisseCents < 0) return sans('negative');
  const porteurConnu = potHolderId !== null && input.members.some((m) => m.id === potHolderId && !m.deleted);
  if (brut.caisseCents > 0 && !porteurConnu) return sans('sans_porteur');
  const { balances } = applyPotDecision(input, { mode: 'porteur', potHolderId, lastDay });
  const entites = settlementEntities(input, balances);
  return { etat: 'ok', caisseCents: brut.caisseCents, bilan: balances, entites, plan: planSettlements(entites) };
}
