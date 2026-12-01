/**
 * Types partagés (architecture §2). Montants en centimes entiers, parts en
 * centièmes entiers (`weightCenti` 100 = 1 part). Aucun type Firebase ici :
 * les horodatages sont décrits de façon neutre.
 */

/** Identifiant de document (généré côté client). */
export type Id = string;
/** Date de séjour `'AAAA-MM-JJ'`. */
export type DateStr = string;
/** Montant en centimes entiers. */
export type Cents = number;
/** Parts en centièmes entiers (100 = 1 part). */
export type WeightCenti = number;

/** Horodatage tel que lu depuis Firestore (Timestamp), une date JS ou un nombre (ms). */
export type TimestampLike = { seconds: number; nanoseconds: number } | Date | number | null;

/** Entité « cagnotte ». */
export const POT = 'POT' as const;
export type PotId = typeof POT;

/** Champs d'audit communs à tout document modifiable. */
export interface Audit {
  createdAt: TimestampLike;
  createdBy: Id;
  updatedAt: TimestampLike;
  updatedBy: Id;
  updatedByUid: string;
  rev: number;
  deleted: boolean;
  deletedAt: TimestampLike;
  deletedBy: Id | null;
}

/** Ajoute l'identifiant du document à ses données. */
export type WithId<T> = T & { id: Id };

// ---------------------------------------------------------------- groupe

export type GroupStatus = 'ouvert' | 'clos' | 'suppression';
export type PotDecisionMode = 'porteur' | 'parts' | 'report' | 'autre';

export interface Category {
  id: Id;
  name: string;
  emoji: string;
}

export interface PotDecision {
  mode: PotDecisionMode;
  note: string;
  decidedBy: Id;
  decidedAt: TimestampLike;
}

export interface GroupDoc {
  name: string;
  createdAt: TimestampLike;
  createdByUid: string;
  organizers: Id[];
  status: GroupStatus;
  inviteCode: string;
  categories: Category[];
  potHolderId: Id | null;
  potDecision: PotDecision | null;
  closedAt: TimestampLike;
  closedBy: Id | null;
  schemaVersion: number;
  updatedAt: TimestampLike;
  updatedBy: Id;
  rev: number;
}

// ---------------------------------------------------------------- membres

/** Période de présence, bornes incluses ; `to: null` = période ouverte. */
export interface Period {
  from: DateStr;
  to: DateStr | null;
}

export interface MemberData {
  name: string;
  weightCenti: WeightCenti;
  familyId: Id | null;
  periods: Period[];
  removed: boolean;
  order: number;
}
export type MemberDoc = MemberData & Audit;

export interface FamilyData {
  name: string;
  referentId: Id;
}
export type FamilyDoc = FamilyData & Audit;

export interface PresetData {
  name: string;
  memberIds: Id[];
}
export type PresetDoc = PresetData & Audit;

// ---------------------------------------------------------------- opérations

export type OperationType = 'depense' | 'transfert' | 'versement' | 'apport' | 'sortie';
export type OperationSubtype = 'pret' | 'remboursement' | 'reglement' | 'reste_cagnotte' | null;

export interface Payer {
  who: Id | PotId;
  amountCents: Cents;
}

export interface Beneficiary {
  memberId: Id;
  weightCenti: WeightCenti;
}

export interface OperationData {
  type: OperationType;
  amountCents: Cents;
  date: DateStr;
  label: string;
  categoryId: Id | null;
  /** depense : somme = amountCents. */
  payers: Payer[];
  /** depense, apport. */
  beneficiaries: Beneficiary[];
  /** transfert, versement. */
  from: Id | null;
  /** transfert, sortie. */
  to: Id | null;
  subtype: OperationSubtype;
  hasReceipt: boolean;
  clientCreatedAt: number;
  /**
   * Facultatif (versement) : identifiant commun aux versements créés par une même « Contribution des
   * participants ». Absent des versements individuels plus anciens ; n'a aucun effet sur le calcul.
   */
  collecteId?: Id;
}
export type OperationDoc = OperationData & Audit;

// ---------------------------------------------------------------- règlements

/** Entité de règlement : membre `M:<id>` ou famille `F:<id>`. */
export type EntityRef = `M:${string}` | `F:${string}`;

export interface SettlementData {
  fromEntity: EntityRef;
  toEntity: EntityRef;
  fromMemberId: Id;
  toMemberId: Id;
  amountCents: Cents;
  done: boolean;
  doneAt: TimestampLike;
  doneBy: Id | null;
  doneByUid: string | null;
}

// ---------------------------------------------------------------- entrées du calcul

/**
 * Entrées minimales du moteur de calcul : les champs d'audit sont facultatifs
 * (seul `deleted` est utilisé).
 */
export type MemberInput = WithId<MemberData> & { deleted?: boolean };
export type FamilyInput = WithId<FamilyData> & { deleted?: boolean };
export type OperationInput = WithId<Pick<OperationData, 'type' | 'amountCents' | 'date'>> &
  Partial<Omit<OperationData, 'type' | 'amountCents' | 'date'>> & { deleted?: boolean };

export interface CalcInput {
  members: MemberInput[];
  families?: FamilyInput[];
  operations: OperationInput[];
}

/** Comparaison de chaînes déterministe (indépendante de la langue du système). */
export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Erreur explicite du moteur de calcul (message en français). */
export class CalcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CalcError';
    this.code = code;
  }
}
