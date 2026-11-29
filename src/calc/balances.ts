import { formatEuros } from './money';
import { defaultBeneficiaries, isValidDate } from './presence';
import { split } from './split';
import {
  CalcError,
  cmpStr,
  POT,
  type Beneficiary,
  type CalcInput,
  type Cents,
  type DateStr,
  type EntityRef,
  type Id,
  type MemberInput,
  type OperationInput,
  type Payer,
  type PotDecisionMode,
  type PotId,
} from './types';

/** Opération exclue des soldes car incohérente (« à corriger »). */
export interface InvalidOperation {
  operationId: Id;
  reason: string;
}

export interface FamilyBalance {
  familyId: Id;
  name: string;
  referentId: Id;
  /** b(F) = Σ b(membres de la famille). */
  balanceCents: Cents;
  members: { memberId: Id; balanceCents: Cents }[];
}

/**
 * Soldes (architecture §4.3). Convention : `b > 0` = on doit de l'argent à
 * cette entité ; `b < 0` = elle doit de l'argent.
 */
export interface BalancesResult {
  /** Solde de chaque membre connu (retirés compris), 0 inclus. */
  members: Record<Id, Cents>;
  /** b(POT). */
  potCents: Cents;
  /** Caisse de la cagnotte = −b(POT). */
  caisseCents: Cents;
  /** Alerte rouge : la caisse est passée sous 0 (modifications concurrentes). */
  potNegative: boolean;
  families: FamilyBalance[];
  invalid: InvalidOperation[];
}

type Account = Id | PotId;
type Effects = Map<Account, Cents>;

function invalid(reason: string): never {
  throw new CalcError('operation/incoherente', reason);
}

function isCents(x: unknown): x is Cents {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
}

function add(e: Effects, who: Account, delta: Cents): void {
  e.set(who, (e.get(who) ?? 0) + delta);
}

function knownMembers(members: readonly MemberInput[]): Map<Id, MemberInput> {
  return new Map(members.filter((m) => !m.deleted).map((m) => [m.id, m]));
}

function shareOut(
  e: Effects,
  total: Cents,
  beneficiaries: readonly Beneficiary[],
  seed: string,
  known: Map<Id, MemberInput>,
  sign: 1 | -1,
): void {
  if (beneficiaries.length === 0) invalid('Aucun bénéficiaire');
  for (const b of beneficiaries) {
    if (!known.has(b.memberId)) invalid(`Bénéficiaire inconnu : ${b.memberId}`);
  }
  const parts = split(
    total,
    beneficiaries.map((b) => ({ id: b.memberId, w: b.weightCenti })),
    seed,
  );
  for (const p of parts) add(e, p.id, sign * p.amountCents);
}

function requireMember(id: Id | null | undefined, known: Map<Id, MemberInput>, role: string): Id {
  if (id == null) invalid(`${role} manquant`);
  if (!known.has(id)) invalid(`${role} inconnu : ${id}`);
  return id;
}

/** Effets d'une opération sur les soldes ; lève une {@link CalcError} si elle est incohérente. */
function operationEffects(
  op: OperationInput,
  known: Map<Id, MemberInput>,
  members: readonly MemberInput[],
): Effects {
  const T = op.amountCents;
  if (!isCents(T)) invalid(`Montant invalide : ${String(T)}`);
  if (typeof op.date !== 'string' || !isValidDate(op.date)) invalid(`Date invalide : ${String(op.date)}`);
  const e: Effects = new Map();
  switch (op.type) {
    case 'depense': {
      const payers = op.payers ?? [];
      if (payers.length === 0) invalid('Aucun payeur');
      let sum = 0;
      for (const p of payers) {
        if (p.who !== POT && !known.has(p.who)) invalid(`Payeur inconnu : ${p.who}`);
        if (!isCents(p.amountCents)) invalid(`Montant de payeur invalide : ${String(p.amountCents)}`);
        sum += p.amountCents;
        add(e, p.who, p.amountCents);
      }
      if (sum !== T) {
        invalid(`La somme des payeurs (${formatEuros(sum)}) diffère du montant (${formatEuros(T)})`);
      }
      shareOut(e, T, op.beneficiaries ?? [], op.id, known, -1);
      return e;
    }
    case 'transfert': {
      const from = requireMember(op.from, known, 'Émetteur');
      const to = requireMember(op.to, known, 'Destinataire');
      if (from === to) invalid('Émetteur et destinataire identiques');
      add(e, from, T);
      add(e, to, -T);
      return e;
    }
    case 'versement': {
      add(e, requireMember(op.from, known, 'Émetteur'), T);
      add(e, POT, -T);
      return e;
    }
    case 'apport': {
      let bens = op.beneficiaries ?? [];
      if (bens.length === 0) bens = defaultBeneficiaries(members, op.date).beneficiaries;
      add(e, POT, -T);
      shareOut(e, T, bens, op.id, known, 1);
      return e;
    }
    case 'sortie': {
      add(e, POT, T);
      add(e, requireMember(op.to, known, 'Destinataire'), -T);
      return e;
    }
    default:
      return invalid(`Type d’opération inconnu : ${String((op as { type: unknown }).type)}`);
  }
}

export interface BalancesOptions {
  /** Opérations à ignorer (ex. l'opération en cours de modification). */
  excludeOperationIds?: Iterable<Id>;
}

/**
 * Calcule les soldes des membres, de la cagnotte et des familles.
 * Opérations `deleted` ignorées ; opérations incohérentes signalées dans
 * `invalid` et exclues. Invariant : Σ b(membres) + b(POT) = 0.
 */
export function computeBalances(input: CalcInput, opts: BalancesOptions = {}): BalancesResult {
  const known = knownMembers(input.members);
  const exclude = new Set(opts.excludeOperationIds ?? []);
  const balances = new Map<Account, Cents>([[POT, 0]]);
  for (const id of known.keys()) balances.set(id, 0);
  const invalidOps: InvalidOperation[] = [];

  for (const op of input.operations) {
    if (op.deleted || exclude.has(op.id)) continue;
    let effects: Effects;
    try {
      effects = operationEffects(op, known, input.members);
    } catch (err) {
      if (!(err instanceof CalcError)) throw err;
      invalidOps.push({ operationId: op.id, reason: err.message });
      continue;
    }
    for (const [who, d] of effects) balances.set(who, balances.get(who)! + d);
  }

  const members: Record<Id, Cents> = {};
  for (const id of known.keys()) members[id] = balances.get(id)!;
  const potCents = balances.get(POT)!;

  const families: FamilyBalance[] = (input.families ?? [])
    .filter((f) => !f.deleted)
    .map((f) => {
      const list = [...known.values()]
        .filter((m) => m.familyId === f.id)
        .sort(byOrder)
        .map((m) => ({ memberId: m.id, balanceCents: members[m.id]! }));
      return {
        familyId: f.id,
        name: f.name,
        referentId: f.referentId,
        balanceCents: list.reduce((acc, m) => acc + m.balanceCents, 0),
        members: list,
      };
    });

  return {
    members,
    potCents,
    // `0 - x` et non `-x` : pas de « -0 » (affiché « -0,00 € ») quand la cagnotte est vide.
    caisseCents: 0 - potCents,
    potNegative: potCents > 0,
    families,
    invalid: invalidOps,
  };
}

function byOrder(a: MemberInput, b: MemberInput): number {
  return a.order - b.order || cmpStr(a.id, b.id);
}

// ---------------------------------------------------------------- entités de règlement

export interface SettlementEntity {
  /** `M:<id>` (membre sans famille) ou `F:<id>` (famille). */
  id: EntityRef;
  /** Membre qui effectue ou reçoit le virement (référent pour une famille). */
  memberId: Id;
  balanceCents: Cents;
}

/**
 * Entités entre lesquelles proposer les virements : familles (virements
 * vers/depuis le référent) et membres sans famille.
 */
export function settlementEntities(input: CalcInput, result: BalancesResult): SettlementEntity[] {
  const known = knownMembers(input.members);
  const familyIds = new Set(result.families.map((f) => f.familyId));
  const out: SettlementEntity[] = [];
  for (const f of result.families) {
    if (f.members.length === 0) continue;
    // Le référent doit faire partie de la famille (sinon, après des modifications concurrentes,
    // les virements de la famille iraient à quelqu'un d'extérieur) ; à défaut, le premier membre.
    const memberId = f.members.some((m) => m.memberId === f.referentId) ? f.referentId : f.members[0]!.memberId;
    out.push({ id: `F:${f.familyId}`, memberId, balanceCents: f.balanceCents });
  }
  for (const m of [...known.values()].sort(byOrder)) {
    if (m.familyId !== null && familyIds.has(m.familyId)) continue;
    out.push({ id: `M:${m.id}`, memberId: m.id, balanceCents: result.members[m.id] ?? 0 });
  }
  return out;
}

// ---------------------------------------------------------------- contrôle de caisse

export interface PotCheck {
  ok: boolean;
  caisseCents: Cents;
  /** Part demandée à la cagnotte. */
  potShareCents: Cents;
  /** Disponible = max(0, caisse). */
  availableCents: Cents;
  /** Avertissement (« La cagnotte ne contient que 49,00 € »), ou `null`. */
  message: string | null;
  /** Proposition : part cagnotte ramenée au disponible, le reste au membre. */
  proposal: { potCents: Cents; memberCents: Cents } | null;
}

/** Vérifie qu'une part cagnotte ne rend pas la caisse négative. */
export function checkPotShare(caisseCents: Cents, potShareCents: Cents): PotCheck {
  const availableCents = Math.max(0, caisseCents);
  if (caisseCents - potShareCents >= 0) {
    return { ok: true, caisseCents, potShareCents, availableCents, message: null, proposal: null };
  }
  return {
    ok: false,
    caisseCents,
    potShareCents,
    availableCents,
    message:
      availableCents === 0
        ? 'La cagnotte est vide'
        : `La cagnotte ne contient que ${formatEuros(availableCents)}`,
    proposal: { potCents: availableCents, memberCents: potShareCents - availableCents },
  };
}

/**
 * Contrôle de caisse à l'enregistrement d'une opération (nouvelle ou modifiée) :
 * la caisse est calculée sans l'éventuelle version précédente de l'opération.
 */
export function checkOperationPot(input: CalcInput, op: OperationInput): PotCheck {
  const { caisseCents } = computeBalances(input, { excludeOperationIds: [op.id] });
  let share = 0;
  if (op.type === 'depense') {
    for (const p of op.payers ?? []) if (p.who === POT) share += p.amountCents;
  } else if (op.type === 'sortie') {
    share = op.amountCents;
  }
  return checkPotShare(caisseCents, share);
}

/**
 * Applique la proposition : part cagnotte ramenée à `availableCents`, l'excédent
 * ajouté au membre `memberId` (le membre du téléphone).
 */
export function adjustPayersToPot(payers: readonly Payer[], availableCents: Cents, memberId: Id): Payer[] {
  const potTotal = payers.filter((p) => p.who === POT).reduce((a, p) => a + p.amountCents, 0);
  const excess = potTotal - availableCents;
  if (excess <= 0) return payers.map((p) => ({ ...p }));
  const out: Payer[] = [];
  let potPlaced = false;
  for (const p of payers) {
    if (p.who === POT) {
      if (!potPlaced && availableCents > 0) out.push({ who: POT, amountCents: availableCents });
      potPlaced = true;
    } else {
      out.push({ ...p });
    }
  }
  const mine = out.find((p) => p.who === memberId);
  if (mine) mine.amountCents += excess;
  else out.push({ who: memberId, amountCents: excess });
  return out;
}

// ---------------------------------------------------------------- reste de cagnotte

export interface PotRemainderParams {
  mode: PotDecisionMode;
  /** Porteur de la cagnotte (mode `porteur`). */
  potHolderId: Id | null;
  /** Dernier jour du séjour : date des opérations générées. */
  lastDay: DateStr;
  /** Préfixe des ids générés (défaut `reste_cagnotte`). */
  idPrefix?: string;
  /** `clientCreatedAt` des opérations générées (défaut 0). */
  now?: number;
}

function remainderOp(
  id: Id,
  params: PotRemainderParams,
  fields: Pick<OperationInput, 'type' | 'amountCents'> & Partial<OperationInput>,
): OperationInput {
  return {
    id,
    date: params.lastDay,
    label: 'Reste de la cagnotte',
    categoryId: null,
    payers: [],
    beneficiaries: [],
    from: null,
    to: null,
    subtype: 'reste_cagnotte',
    hasReceipt: false,
    clientCreatedAt: params.now ?? 0,
    deleted: false,
    ...fields,
  };
}

/**
 * Opérations de reste de cagnotte à la clôture (architecture §4.3).
 * `porteur` : sortie de toute la caisse vers le porteur ; `parts` : sorties
 * selon les parts par défaut du dernier jour ; `report` : dépense payée par la
 * cagnotte pour tous ; `autre` : rien (opérations libres + note).
 */
export function potRemainderOperations(input: CalcInput, params: PotRemainderParams): OperationInput[] {
  const { caisseCents } = computeBalances(input);
  if (caisseCents < 0) {
    throw new CalcError('cagnotte/negative', `La cagnotte est négative (${formatEuros(caisseCents)})`);
  }
  if (caisseCents === 0 || params.mode === 'autre') return [];
  const prefix = params.idPrefix ?? 'reste_cagnotte';
  const known = knownMembers(input.members);

  if (params.mode === 'porteur') {
    const holder = params.potHolderId;
    if (holder === null || !known.has(holder)) {
      throw new CalcError('cagnotte/porteur', 'Aucun porteur de cagnotte valide n’est désigné');
    }
    return [remainderOp(`${prefix}-porteur`, params, { type: 'sortie', amountCents: caisseCents, to: holder })];
  }

  const { beneficiaries } = defaultBeneficiaries(input.members, params.lastDay);
  if (!beneficiaries.some((b) => b.weightCenti > 0)) {
    throw new CalcError('cagnotte/parts', 'Personne n’a de part le dernier jour du séjour');
  }
  if (params.mode === 'report') {
    return [
      remainderOp(`${prefix}-report`, params, {
        type: 'depense',
        amountCents: caisseCents,
        label: 'Report vers le séjour suivant',
        payers: [{ who: POT, amountCents: caisseCents }],
        beneficiaries,
      }),
    ];
  }
  // parts
  return split(
    caisseCents,
    beneficiaries.map((b) => ({ id: b.memberId, w: b.weightCenti })),
    `${prefix}-parts`,
  )
    .filter((s) => s.amountCents > 0)
    .map((s) =>
      remainderOp(`${prefix}-parts-${s.id}`, params, { type: 'sortie', amountCents: s.amountCents, to: s.id }),
    );
}

/**
 * Soldes après application de la décision de reste de cagnotte (par défaut
 * `porteur`, utilisé aussi pour le plan provisoire). Ensuite b(POT) = 0
 * (sauf mode `autre`).
 */
export function applyPotDecision(
  input: CalcInput,
  params: PotRemainderParams,
): { operations: OperationInput[]; balances: BalancesResult } {
  const operations = potRemainderOperations(input, params);
  const balances = computeBalances({ ...input, operations: [...input.operations, ...operations] });
  return { operations, balances };
}
