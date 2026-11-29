/**
 * Clôture et réouverture du séjour (étape 7, architecture §4.3, §4.4 et §6).
 *
 * - `apercuCloture` : opérations de reste de cagnotte + virements qui en découlent, par décision ;
 * - `preparerCloture` / `preparerReouverture` : lots d'écriture (listes d'`Ecriture`), sans Firebase
 *   autre que les valeurs spéciales (`serverTimestamp`) ; `ecrireLots` les envoie ;
 * - `cocherVirement` : seul changement permis sur un groupe clos.
 *
 * Les règles Firestore refusent de CRÉER une opération quand le groupe est clos APRÈS le lot
 * (`canEdit`). La clôture est donc découpée : d'abord les opérations de reste de cagnotte (groupe
 * encore ouvert), puis, dans le DERNIER lot, les règlements figés et `status: 'clos'`. À la
 * réouverture, le groupe repasse à `ouvert` dans le PREMIER lot (les transferts créés ensuite sont
 * acceptés).
 */
import { collection, doc, serverTimestamp, updateDoc, writeBatch, type DocumentData, type Firestore } from 'firebase/firestore';
import {
  applyPotDecision,
  CalcError,
  computeBalances,
  formatEuros,
  isValidDate,
  planSettlements,
  settlementEntities,
  type BalancesResult,
  type CalcInput,
  type Cents,
  type DateStr,
  type Id,
  type OperationInput,
  type PlannedSettlement,
  type PotDecisionMode,
  type SettlementData,
  type SettlementEntity,
} from '../calc';
import { donneesReglement } from './cagnotte';
import { aujourdhui, formaterDate } from './dates';
import { enMs } from './historique';
import { ajouterAuLot, champsCreation, modificationAudit, suppressionDouce, type Auteur, type Modification } from './write';

export const LIBELLE_REPORT = 'Report vers le séjour suivant';

/** Plafond de documents écrits par lot (Firestore : 500) : marge de sécurité. */
export const MAX_ECRITURES_PAR_LOT = 400;

// ---------------------------------------------------------------- aperçu par décision

export interface ParametresReste {
  mode: PotDecisionMode;
  potHolderId: Id | null;
  /** Dernier jour du séjour : date des opérations de reste de cagnotte, présences pour `parts` / `report`. */
  lastDay: DateStr;
  /** Préfixe des identifiants générés (fixé une fois par assistant : l'aperçu = l'écriture). */
  idPrefix: string;
  now?: number;
}

export type ApercuCloture =
  | {
      etat: 'ok';
      caisseCents: Cents;
      operations: OperationInput[];
      bilan: BalancesResult;
      entites: SettlementEntity[];
      plan: PlannedSettlement[];
    }
  | { etat: 'erreur'; message: string; caisseCents: Cents };

/** Ce qui empêche de clôturer quelle que soit la décision (dépense à corriger, caisse négative), sinon `null`. */
export function obstacleCloture(input: CalcInput): string | null {
  const brut = computeBalances(input);
  if (brut.invalid.length > 0) {
    const n = brut.invalid.length;
    return `${n} dépense${n > 1 ? 's' : ''} à corriger : ${n > 1 ? 'elles ne sont pas comptées' : 'elle n’est pas comptée'} dans les soldes. Corrigez-${n > 1 ? 'les' : 'la'} avant de clôturer.`;
  }
  if (brut.caisseCents < 0) return `La cagnotte est négative (${formatEuros(brut.caisseCents)}) : corrigez ses mouvements avant de clôturer.`;
  return null;
}

/**
 * Aperçu d'une décision de reste de cagnotte : opérations générées, soldes ensuite et virements.
 * Erreur (texte en français) si la clôture est impossible : caisse négative, dépense à corriger,
 * porteur absent, personne présent le dernier jour, mode « autre » avec une caisse non vide.
 */
export function apercuCloture(input: CalcInput, p: ParametresReste): ApercuCloture {
  const caisseCents = computeBalances(input).caisseCents;
  const erreur = (message: string): ApercuCloture => ({ etat: 'erreur', message, caisseCents });
  const obstacle = obstacleCloture(input);
  if (obstacle) return erreur(obstacle);
  if (p.mode === 'autre' && caisseCents !== 0) {
    return erreur(`La cagnotte contient encore ${formatEuros(caisseCents)} : saisissez vos propres mouvements (sorties, dépenses…) jusqu’à 0,00 €, puis revenez clôturer.`);
  }
  if (p.mode !== 'autre' && caisseCents > 0 && !isValidDate(p.lastDay)) return erreur('Indiquez une date valide pour le dernier jour du séjour.');
  try {
    const { operations, balances } = applyPotDecision(input, {
      mode: p.mode,
      potHolderId: p.potHolderId,
      lastDay: p.lastDay,
      idPrefix: p.idPrefix,
      now: p.now ?? 0,
    });
    const entites = settlementEntities(input, balances);
    return { etat: 'ok', caisseCents, operations, bilan: balances, entites, plan: planSettlements(entites) };
  } catch (e) {
    if (e instanceof CalcError) return erreur(`${e.message}.`);
    throw e;
  }
}

/** Dernier jour proposé : date de la dernière dépense (reste de cagnotte exclu), sinon aujourd'hui. */
export function dernierJourParDefaut(operations: ReadonlyArray<Pick<OperationInput, 'type' | 'date' | 'subtype' | 'deleted'>>, aujourdhuiStr: DateStr = aujourdhui()): DateStr {
  let max: DateStr | null = null;
  for (const o of operations) {
    if (o.deleted || o.type !== 'depense' || o.subtype === 'reste_cagnotte') continue;
    if (max === null || o.date > max) max = o.date;
  }
  return max ?? aujourdhuiStr;
}

/** Phrase d'une opération de reste de cagnotte : « Alice reçoit 16,33 € de la cagnotte ». */
export function texteResteCagnotte(op: Pick<OperationInput, 'type' | 'amountCents' | 'to' | 'beneficiaries'>, nomDe: (id: Id) => string): string {
  const m = formatEuros(op.amountCents);
  if (op.type === 'sortie') return `${op.to ? nomDe(op.to) : 'personne'} reçoit ${m} de la cagnotte`;
  const n = (op.beneficiaries ?? []).length;
  return `${LIBELLE_REPORT} : ${m} pris sur la cagnotte, partagés entre ${n} personne${n > 1 ? 's' : ''}`;
}

/** « Alice → Bruno 16,00 € » (même forme que les virements de l'écran Soldes). */
export function texteVirement(v: Pick<PlannedSettlement, 'fromMemberId' | 'toMemberId' | 'amountCents'>, nomDe: (id: Id) => string): string {
  return `${nomDe(v.fromMemberId)} → ${nomDe(v.toMemberId)} ${formatEuros(v.amountCents)}`;
}

// ---------------------------------------------------------------- lots

/** Élément d'un lot : document historisé (2 écritures), document seul (1) ou suppression (1). */
export type Ecriture =
  | { genre: 'historise'; mod: Modification }
  | { genre: 'document'; coll: string; id: string; data: DocumentData }
  | { genre: 'suppression'; coll: string; id: string };

/** Nombre d'écritures Firestore d'un élément. */
export function poids(e: Ecriture): number {
  return e.genre === 'historise' ? 2 : 1;
}

/** Découpe en lots de `max` écritures au plus (ordre conservé). */
export function decouper(elements: readonly Ecriture[], max: number = MAX_ECRITURES_PAR_LOT): Ecriture[][] {
  const lots: Ecriture[][] = [];
  let courant: Ecriture[] = [];
  let n = 0;
  for (const e of elements) {
    if (n + poids(e) > max && courant.length > 0) {
      lots.push(courant);
      courant = [];
      n = 0;
    }
    courant.push(e);
    n += poids(e);
  }
  if (courant.length > 0) lots.push(courant);
  return lots;
}

/** Document d'opération complet (champs métier + audit de création). */
function documentOperation(op: Pick<OperationInput, 'type' | 'amountCents' | 'date' | 'label' | 'categoryId' | 'payers' | 'beneficiaries' | 'from' | 'to' | 'subtype'>, auteur: Auteur, now: number): DocumentData {
  return {
    type: op.type,
    amountCents: op.amountCents,
    date: op.date,
    label: op.label ?? '',
    categoryId: op.categoryId ?? null,
    payers: op.payers ?? [],
    beneficiaries: op.beneficiaries ?? [],
    from: op.from ?? null,
    to: op.to ?? null,
    subtype: op.subtype ?? null,
    hasReceipt: false,
    clientCreatedAt: now,
    ...champsCreation(auteur),
  };
}

/** Document `settlements` d'un virement figé (familles via leur référent : `fromMemberId`, `toMemberId`). */
export function documentVirement(v: PlannedSettlement): SettlementData {
  return {
    fromEntity: v.fromEntity,
    toEntity: v.toEntity,
    fromMemberId: v.fromMemberId,
    toMemberId: v.toMemberId,
    amountCents: v.amountCents,
    done: false,
    doneAt: null,
    doneBy: null,
    doneByUid: null,
  };
}

export interface GroupeAClore {
  id: Id;
  rev: number;
  [k: string]: unknown;
}

export interface EntreeCloture {
  groupe: GroupeAClore;
  auteur: Auteur;
  /** Aperçu validé (`etat: 'ok'`) de la décision choisie. */
  apercu: Extract<ApercuCloture, { etat: 'ok' }>;
  mode: PotDecisionMode;
  note: string;
  /** Nouvel identifiant de document `settlements`. */
  nouvelId: () => string;
  now: number;
}

/**
 * Lots de la clôture, dans l'ordre d'écriture :
 * 1. opérations de reste de cagnotte + historique (groupe encore ouvert) ;
 * 2. le DERNIER lot : documents `settlements` (plan figé) puis le groupe (`status: 'clos'`,
 *    `potDecision`, `closedAt`, `closedBy`) + historique `close`.
 */
export function preparerCloture(e: EntreeCloture): Ecriture[][] {
  const { groupe, auteur, apercu } = e;
  const ops: Ecriture[] = apercu.operations.map((op, i) => ({
    genre: 'historise' as const,
    mod: {
      coll: 'operations',
      id: op.id,
      action: 'create' as const,
      data: documentOperation(op as never, auteur, e.now + i),
    },
  }));
  const virements: Ecriture[] = apercu.plan.map((v) => ({ genre: 'document' as const, coll: 'settlements', id: e.nouvelId(), data: documentVirement(v) }));
  const decision =
    apercu.caisseCents > 0 || e.mode === 'autre'
      ? { mode: e.mode, note: e.note.trim(), decidedBy: auteur.memberId, decidedAt: serverTimestamp() }
      : null;
  const cloture: Ecriture = {
    genre: 'historise',
    mod: modificationAudit(
      'groups',
      groupe,
      { status: 'clos', potDecision: decision, closedAt: serverTimestamp(), closedBy: auteur.memberId },
      auteur,
      'close',
    ),
  };
  const lots = decouper(ops);
  // Dernier lot : plan figé, puis la clôture (jamais avant les opérations, qui exigent un groupe ouvert).
  const fin = decouper(virements, MAX_ECRITURES_PAR_LOT - poids(cloture));
  if (fin.length === 0) fin.push([]);
  fin[fin.length - 1]!.push(cloture);
  return [...lots, ...fin];
}

/** Règlement lu (document `settlements` + identifiant). */
export type Virement = SettlementData & { id: Id };

export interface EntreeReouverture {
  groupe: GroupeAClore;
  auteur: Auteur;
  virements: readonly Virement[];
  /** Opérations du groupe (seules les `reste_cagnotte` non supprimées sont touchées). */
  operations: ReadonlyArray<{ id: Id; rev: number; subtype?: unknown; deleted?: boolean } & DocumentData>;
  nouvelIdOperation: () => string;
  now: number;
  aujourdhuiStr: DateStr;
}

/**
 * Lots de la réouverture : groupe `ouvert` d'abord (historique `reopen`), puis chaque virement
 * « fait » devient un transfert `reglement`, tous les `settlements` sont supprimés et les
 * opérations de reste de cagnotte passent en suppression douce.
 */
export function preparerReouverture(e: EntreeReouverture): Ecriture[][] {
  const { groupe, auteur } = e;
  const ouverture: Ecriture = {
    genre: 'historise',
    mod: modificationAudit('groups', groupe, { status: 'ouvert', potDecision: null, closedAt: null, closedBy: null }, auteur, 'reopen'),
  };
  const reglements: Ecriture[] = e.virements
    .filter((v) => v.done)
    .map((v) => {
      const ms = enMs(v.doneAt);
      const date = ms !== null ? aujourdhui(new Date(ms)) : e.aujourdhuiStr;
      const d = donneesReglement(v, date);
      return { genre: 'historise' as const, mod: { coll: 'operations', id: e.nouvelIdOperation(), action: 'create' as const, data: documentOperation(d, auteur, e.now) } };
    });
  const suppressions: Ecriture[] = e.virements.map((v) => ({ genre: 'suppression' as const, coll: 'settlements', id: v.id }));
  const restes: Ecriture[] = e.operations
    .filter((o) => o.subtype === 'reste_cagnotte' && !o.deleted)
    .map((o) => ({ genre: 'historise' as const, mod: suppressionDouce('operations', o, auteur) }));
  const [premier = [], ...suite] = decouper([...reglements, ...suppressions, ...restes], MAX_ECRITURES_PAR_LOT - poids(ouverture));
  return [[ouverture, ...premier], ...suite];
}

/** Total d'écritures Firestore d'un lot. */
export function nbEcritures(lot: readonly Ecriture[]): number {
  return lot.reduce((n, x) => n + poids(x), 0);
}

/**
 * Envoie les lots dans l'ordre. Les promesses ne sont pas enchaînées : hors ligne, un lot ne se
 * résout qu'à la synchronisation, et la file d'écriture de Firestore respecte l'ordre d'envoi.
 */
export function ecrireLots(db: Firestore, g: string, auteur: Auteur, lots: readonly (readonly Ecriture[])[]): Promise<void> {
  const promesses = lots.map((lot) => {
    const batch = writeBatch(db);
    for (const x of lot) {
      if (x.genre === 'historise') ajouterAuLot(batch, db, g, auteur, x.mod);
      else if (x.genre === 'document') batch.set(doc(db, 'groups', g, x.coll, x.id), x.data);
      else batch.delete(doc(db, 'groups', g, x.coll, x.id));
    }
    return batch.commit();
  });
  return Promise.all(promesses).then(() => undefined);
}

export function nouvelIdVirement(db: Firestore, g: string): string {
  return doc(collection(db, 'groups', g, 'settlements')).id;
}

/** Cochage (ou décochage) d'un virement figé : seul changement permis dans un groupe clos. */
export function cocherVirement(db: Firestore, g: string, auteur: Auteur, virementId: Id, fait: boolean): Promise<void> {
  return updateDoc(doc(db, 'groups', g, 'settlements', virementId), {
    done: fait,
    doneAt: fait ? serverTimestamp() : null,
    doneBy: auteur.memberId,
    doneByUid: auteur.uid,
  });
}

// ---------------------------------------------------------------- textes

/** « 3 virements sur 5 faits », « 1 virement sur 5 fait », « 0 virement sur 2 fait ». */
export function texteProgression(faits: number, total: number): string {
  return `${faits} virement${faits > 1 ? 's' : ''} sur ${total} fait${faits > 1 ? 's' : ''}`;
}

/** « Séjour clôturé le 29/11/2026 — lecture seule » (date de `closedAt`, sinon sans date). */
export function texteBandeauClos(closedAt: unknown): string {
  const ms = enMs(closedAt);
  if (ms === null) return 'Séjour clôturé — lecture seule';
  const d = new Date(ms);
  return `Séjour clôturé le ${formaterDate(aujourdhui(d), '0000-00-00')} — lecture seule`;
}

/** Libellé de la décision, pour l'écran Soldes d'un groupe clos. */
export function texteDecision(mode: PotDecisionMode, porteur: string | null): string {
  switch (mode) {
    case 'porteur':
      return porteur ? `La cagnotte restante a été laissée à ${porteur}` : 'La cagnotte restante a été laissée au porteur';
    case 'parts':
      return 'La cagnotte restante a été partagée selon les parts';
    case 'report':
      return 'La cagnotte restante est gardée pour le séjour suivant';
    default:
      return 'La cagnotte restante a été réglée à la main';
  }
}
