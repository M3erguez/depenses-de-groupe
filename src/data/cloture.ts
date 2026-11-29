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
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp, updateDoc, writeBatch, type DocumentData, type Firestore } from 'firebase/firestore';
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

/**
 * Découpe des BLOCS en lots de `max` écritures au plus (ordre conservé) : un bloc n'est jamais
 * coupé (ex. « règlement créé + virement figé supprimé » : l'un ne va pas sans l'autre).
 */
export function decouperBlocs(blocs: readonly (readonly Ecriture[])[], max: number = MAX_ECRITURES_PAR_LOT): Ecriture[][] {
  const lots: Ecriture[][] = [];
  let courant: Ecriture[] = [];
  let n = 0;
  for (const b of blocs) {
    const p = b.reduce((s, e) => s + poids(e), 0);
    if (n + p > max && courant.length > 0) {
      lots.push(courant);
      courant = [];
      n = 0;
    }
    courant.push(...b);
    n += p;
  }
  if (courant.length > 0) lots.push(courant);
  return lots;
}

/** Découpe en lots de `max` écritures au plus (ordre conservé). */
export function decouper(elements: readonly Ecriture[], max: number = MAX_ECRITURES_PAR_LOT): Ecriture[][] {
  return decouperBlocs(
    elements.map((e) => [e]),
    max,
  );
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

// ---------------------------------------------------------------- identifiants déterministes

/**
 * Identifiants fixés par la version (`rev`) du groupe au moment de la clôture : deux essais de
 * clôture depuis le même état (nouvel essai après un échec, deux téléphones en même temps)
 * écrivent les MÊMES documents au lieu d'en ajouter. Chaque clôture / réouverture augmente `rev` :
 * pas de collision avec les opérations d'une clôture précédente.
 */
export function prefixeResteCagnotte(revGroupe: number): string {
  return `reste_cagnotte-r${revGroupe}`;
}

/** Identifiant du document `settlements` d'un virement figé (une paire n'apparaît qu'une fois par plan). */
export function idVirement(revGroupe: number, v: Pick<PlannedSettlement, 'fromEntity' | 'toEntity'>): string {
  return `virement-r${revGroupe}-${v.fromEntity}-${v.toEntity}`;
}

/** Identifiant du transfert « règlement » issu d'un virement figé coché « fait » : jamais deux fois. */
export function idReglement(virementId: Id): string {
  return `reglement-${virementId}`;
}

// ---------------------------------------------------------------- restes d'une clôture ou d'une réouverture interrompue

/** Opérations lues (champs utiles ici). */
type OperationLue = { id: Id; rev: number; subtype?: unknown; deleted?: boolean } & DocumentData;

/**
 * Opération de reste de cagnotte « orpheline » : non supprimée alors que le groupe est OUVERT.
 * Une réouverture les supprime toutes ; il n'en reste que si une clôture s'est arrêtée après son
 * premier lot (ou si l'on en a restauré une). Elles ne comptent pas pendant le séjour et la
 * clôture suivante les supprime (ou les réécrit, même identifiant).
 */
export function estResteOrphelin(op: { subtype?: unknown; deleted?: boolean }, statutGroupe: string | null | undefined): boolean {
  return statutGroupe === 'ouvert' && op.subtype === 'reste_cagnotte' && !op.deleted;
}

/** Sépare les opérations comptées des orphelines (voir {@link estResteOrphelin}). */
export function separerOrphelines<T extends { subtype?: unknown; deleted?: boolean }>(operations: readonly T[], statutGroupe: string | null | undefined): { comptees: T[]; orphelines: T[] } {
  const comptees: T[] = [];
  const orphelines: T[] = [];
  for (const o of operations) (estResteOrphelin(o, statutGroupe) ? orphelines : comptees).push(o);
  return { comptees, orphelines };
}

/** Règlement lu (document `settlements` + identifiant). */
export type Virement = SettlementData & { id: Id };

/** Transfert « règlement » d'un virement figé coché « fait » (daté du jour du cochage). */
export function reglementDepuisVirement(v: Virement, aujourdhuiStr: DateStr): OperationInput {
  const ms = enMs(v.doneAt);
  const date = ms !== null ? aujourdhui(new Date(ms)) : aujourdhuiStr;
  return { id: idReglement(v.id), ...donneesReglement(v, date) };
}

/**
 * Opérations à prendre en compte pour clôturer un groupe OUVERT : les opérations comptées, plus
 * les règlements des virements figés restés là (réouverture interrompue) et cochés « fait ».
 */
export function operationsPourCloture<T extends OperationInput>(comptees: readonly T[], virementsRestants: readonly Virement[], aujourdhuiStr: DateStr): OperationInput[] {
  const ids = new Set(comptees.map((o) => o.id));
  const reglements = virementsRestants.filter((v) => v.done && !ids.has(idReglement(v.id))).map((v) => reglementDepuisVirement(v, aujourdhuiStr));
  return [...comptees, ...reglements];
}

/** Bloc d'un virement figé à retirer : son règlement s'il est « fait » (même lot), puis sa suppression. */
function blocRetraitVirement(v: Virement, auteur: Auteur, now: number, aujourdhuiStr: DateStr, dejaCrees: ReadonlySet<Id>): Ecriture[] {
  const bloc: Ecriture[] = [];
  const r = reglementDepuisVirement(v, aujourdhuiStr);
  if (v.done && !dejaCrees.has(r.id)) {
    bloc.push({ genre: 'historise', mod: { coll: 'operations', id: r.id, action: 'create', data: documentOperation(r, auteur, now) } });
  }
  bloc.push({ genre: 'suppression', coll: 'settlements', id: v.id });
  return bloc;
}

// ---------------------------------------------------------------- clôture

export interface GroupeAClore {
  id: Id;
  rev: number;
  [k: string]: unknown;
}

export interface EntreeCloture {
  groupe: GroupeAClore;
  auteur: Auteur;
  /**
   * Aperçu validé (`etat: 'ok'`) de la décision choisie, calculé sur
   * `operationsPourCloture(comptées, virementsRestants)` avec `idPrefix = prefixeResteCagnotte(groupe.rev)`.
   */
  apercu: Extract<ApercuCloture, { etat: 'ok' }>;
  mode: PotDecisionMode;
  note: string;
  now: number;
  /** Opérations de reste de cagnotte orphelines (clôture interrompue) : supprimées en douceur dans le premier lot. */
  orphelines?: readonly OperationLue[];
  /** Documents `settlements` présents sur le groupe ouvert (réouverture interrompue) : retirés dans le premier lot. */
  virementsRestants?: readonly Virement[];
  /** Opérations existantes (ids), pour ne pas recréer un règlement déjà là. */
  idsOperations?: Iterable<Id>;
  aujourdhuiStr?: DateStr;
}

/**
 * Lots de la clôture, dans l'ordre d'écriture :
 * 1. restes d'un essai interrompu (virements figés restants → règlement + suppression, orphelines
 *    en suppression douce), puis opérations de reste de cagnotte + historique (groupe encore ouvert) ;
 * 2. le DERNIER lot : documents `settlements` (plan figé) puis le groupe (`status: 'clos'`,
 *    `potDecision`, `closedAt`, `closedBy`) + historique `close`.
 * Identifiants déterministes (voir {@link prefixeResteCagnotte}) : un nouvel essai réécrit les
 * mêmes documents, un essai concurrent sur un groupe déjà clos est refusé en entier.
 */
export function preparerCloture(e: EntreeCloture): Ecriture[][] {
  const { groupe, auteur, apercu } = e;
  const aujourdhuiStr = e.aujourdhuiStr ?? aujourdhui();
  const nouveaux = new Set(apercu.operations.map((op) => op.id));
  const dejaCrees = new Set(e.idsOperations ?? []);
  const restants: Ecriture[][] = (e.virementsRestants ?? []).map((v) => blocRetraitVirement(v, auteur, e.now, aujourdhuiStr, dejaCrees));
  // Une orpheline de même identifiant qu'une nouvelle opération est simplement réécrite (`set`).
  const orphelines: Ecriture[][] = (e.orphelines ?? [])
    .filter((o) => !o.deleted && !nouveaux.has(o.id))
    .map((o) => [{ genre: 'historise' as const, mod: suppressionDouce('operations', o, auteur) }]);
  const ops: Ecriture[][] = apercu.operations.map((op, i) => [
    {
      genre: 'historise' as const,
      mod: {
        coll: 'operations',
        id: op.id,
        action: 'create' as const,
        data: documentOperation(op as never, auteur, e.now + i),
      },
    },
  ]);
  const virements: Ecriture[] = apercu.plan.map((v) => ({ genre: 'document' as const, coll: 'settlements', id: idVirement(groupe.rev, v), data: documentVirement(v) }));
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
  const lots = decouperBlocs([...restants, ...orphelines, ...ops]);
  // Dernier lot : plan figé, puis la clôture (jamais avant les opérations, qui exigent un groupe ouvert).
  const fin = decouper(virements, MAX_ECRITURES_PAR_LOT - poids(cloture));
  if (fin.length === 0) fin.push([]);
  fin[fin.length - 1]!.push(cloture);
  return [...lots, ...fin];
}

// ---------------------------------------------------------------- réouverture

export interface EntreeReouverture {
  groupe: GroupeAClore;
  auteur: Auteur;
  virements: readonly Virement[];
  /** Opérations du groupe (seules les `reste_cagnotte` non supprimées sont touchées). */
  operations: readonly OperationLue[];
  now: number;
  aujourdhuiStr: DateStr;
}

/**
 * Lots de la réouverture : groupe `ouvert` d'abord (historique `reopen`), puis, pour chaque
 * virement, dans le MÊME lot, son transfert `reglement` s'il est « fait » (identifiant tiré du
 * virement : jamais deux fois) et sa suppression ; enfin les opérations de reste de cagnotte
 * passent en suppression douce.
 */
export function preparerReouverture(e: EntreeReouverture): Ecriture[][] {
  const { groupe, auteur } = e;
  const ouverture: Ecriture = {
    genre: 'historise',
    mod: modificationAudit('groups', groupe, { status: 'ouvert', potDecision: null, closedAt: null, closedBy: null }, auteur, 'reopen'),
  };
  const dejaCrees = new Set(e.operations.filter((o) => !o.deleted).map((o) => o.id));
  const virements = e.virements.map((v) => blocRetraitVirement(v, auteur, e.now, e.aujourdhuiStr, dejaCrees));
  const restes: Ecriture[][] = e.operations
    .filter((o) => o.subtype === 'reste_cagnotte' && !o.deleted)
    .map((o) => [{ genre: 'historise' as const, mod: suppressionDouce('operations', o, auteur) }]);
  const [premier = [], ...suite] = decouperBlocs([...virements, ...restes], MAX_ECRITURES_PAR_LOT - poids(ouverture));
  return [[ouverture, ...premier], ...suite];
}

// ---------------------------------------------------------------- contrôles

/**
 * Le plan figé solde-t-il exactement les soldes ? Pour chaque entité : solde − reçu + versé = 0.
 * Faux si la clôture a été interrompue, faite deux fois en même temps, ou calculée sur des
 * données périmées : il faut alors rouvrir puis clôturer à nouveau.
 */
export function planFigeCoherent(entites: readonly SettlementEntity[], virements: readonly Pick<SettlementData, 'fromEntity' | 'toEntity' | 'amountCents'>[]): boolean {
  const reste = new Map<string, number>(entites.map((x) => [x.id, x.balanceCents]));
  for (const v of virements) {
    if (!reste.has(v.toEntity) || !reste.has(v.fromEntity) || v.fromEntity === v.toEntity) return false;
    reste.set(v.toEntity, reste.get(v.toEntity)! - v.amountCents);
    reste.set(v.fromEntity, reste.get(v.fromEntity)! + v.amountCents);
  }
  return [...reste.values()].every((b) => b === 0);
}

/** Version courte d'un document : identifiant → `rev` (+ supprimé). */
export function empreinte(docs: Iterable<{ id: Id; rev?: unknown; deleted?: unknown }>): string {
  return [...docs]
    .map((d) => `${d.id}:${String(d.rev ?? '')}:${d.deleted === true ? 1 : 0}`)
    .sort()
    .join('|');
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

/** État du groupe lu sur le SERVEUR (pas le cache) : clôture et réouverture exigent la connexion. */
export interface EtatServeur {
  groupe: { rev: number; status: string } & DocumentData;
  operations: OperationLue[];
  membres: Array<{ id: Id; rev?: unknown; deleted?: unknown }>;
  familles: Array<{ id: Id; rev?: unknown; deleted?: unknown }>;
  virements: Virement[];
}

/** Lit le groupe sur le serveur ; échoue hors ligne. */
export async function lireEtatServeur(db: Firestore, g: string): Promise<EtatServeur> {
  const lire = async <T>(coll: string) => (await getDocsFromServer(collection(db, 'groups', g, coll))).docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  const [groupe, operations, membres, familles, virements] = await Promise.all([
    getDocFromServer(doc(db, 'groups', g)),
    lire<OperationLue>('operations'),
    lire<{ id: Id; rev?: unknown; deleted?: unknown }>('members'),
    lire<{ id: Id; rev?: unknown; deleted?: unknown }>('families'),
    lire<Virement>('settlements'),
  ]);
  return { groupe: groupe.data() as EtatServeur['groupe'], operations, membres, familles, virements };
}

/** Message si les données affichées ne sont pas celles du serveur (modifications non synchronisées ou arrivées entre-temps), sinon `null`. */
export function ecartAvecServeur(
  local: { groupe: { rev: number; status: string }; operations: Iterable<{ id: Id; rev?: unknown; deleted?: unknown }>; membres: Iterable<{ id: Id; rev?: unknown; deleted?: unknown }>; familles: Iterable<{ id: Id; rev?: unknown; deleted?: unknown }>; virements: Iterable<{ id: Id; done?: unknown }> },
  serveur: EtatServeur,
): string | null {
  const virements = (vs: Iterable<{ id: Id; done?: unknown }>) => [...vs].map((v) => `${v.id}:${v.done === true ? 1 : 0}`).sort().join('|');
  const identique =
    local.groupe.rev === serveur.groupe.rev &&
    local.groupe.status === serveur.groupe.status &&
    empreinte(local.operations) === empreinte(serveur.operations) &&
    empreinte(local.membres) === empreinte(serveur.membres) &&
    empreinte(local.familles) === empreinte(serveur.familles) &&
    virements(local.virements) === virements(serveur.virements);
  return identique ? null : 'Des modifications ne sont pas encore synchronisées ou viennent d’arriver : vérifiez les montants affichés, puis réessayez.';
}

export const MESSAGE_CONNEXION_CLOTURE = 'Connexion Internet nécessaire : la clôture et la réouverture se font avec les données du serveur.';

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

/** Avertissement d'un groupe ouvert après une clôture ou une réouverture interrompue. */
export function texteInterruption(nbOrphelines: number, nbFaitsRestants: number): string {
  const parties = ['Une clôture ou une réouverture du séjour s’est interrompue.'];
  if (nbOrphelines > 0) {
    parties.push(
      nbOrphelines > 1
        ? `Les ${nbOrphelines} opérations de reste de cagnotte qu’elle a laissées ne sont pas comptées.`
        : 'L’opération de reste de cagnotte qu’elle a laissée n’est pas comptée.',
    );
  }
  if (nbFaitsRestants > 0) {
    parties.push(
      nbFaitsRestants > 1
        ? `${nbFaitsRestants} virements cochés « fait » sont comptés dans les soldes et seront enregistrés comme règlements.`
        : '1 virement coché « fait » est compté dans les soldes et sera enregistré comme règlement.',
    );
  }
  parties.push('La prochaine clôture remet tout en ordre.');
  return parties.join(' ');
}

/**
 * Opération de reste de cagnotte : créée et supprimée par la clôture et la réouverture seulement
 * (ni restauration depuis la corbeille, ni retour à une version : elle compterait en double).
 */
export function estResteCagnotte(o: object | null | undefined): boolean {
  return !!o && (o as { subtype?: unknown }).subtype === 'reste_cagnotte';
}
