/**
 * Scénarios chiffrés de l'architecture §5 (B1 à B4), partagés entre les tests
 * et la page de démonstration `#/demo`.
 */
import {
  POT,
  type Beneficiary,
  type CalcInput,
  type FamilyInput,
  type MemberInput,
  type OperationInput,
  type Payer,
} from '../calc';

export const JOUR = '2026-07-04';

export function membre(
  id: string,
  name: string,
  weightCenti = 100,
  extra: Partial<MemberInput> = {},
): MemberInput {
  return {
    id,
    name,
    weightCenti,
    familyId: null,
    periods: [{ from: '2026-07-01', to: '2026-07-10' }],
    removed: false,
    order: 0,
    ...extra,
  };
}

/** Parts par défaut des membres donnés. */
export function pour(...ms: MemberInput[]): Beneficiary[] {
  return ms.map((m) => ({ memberId: m.id, weightCenti: m.weightCenti }));
}

export function depense(
  id: string,
  amountCents: number,
  payers: Payer[],
  beneficiaries: Beneficiary[],
  extra: Partial<OperationInput> = {},
): OperationInput {
  return { id, type: 'depense', amountCents, date: JOUR, label: '', payers, beneficiaries, ...extra };
}

export const alice = membre('alice', 'Alice', 100, { order: 1 });
export const bruno = membre('bruno', 'Bruno', 100, { order: 2 });
export const chloe = membre('chloe', 'Chloé', 100, { order: 3 });
export const emma = membre('emma', 'Emma', 50, { order: 5 });

export interface Scenario {
  code: string;
  titre: string;
  description: string;
  input: CalcInput;
}

/** B1 : Alice paie 90 € pour A, B, C ; Bruno paie 30 € pour A, B. */
export const B1: Scenario = {
  code: 'B1',
  titre: 'Deux dépenses simples',
  description: 'Alice paie 90 € pour Alice, Bruno et Chloé ; Bruno paie 30 € pour Alice et Bruno.',
  input: {
    members: [alice, bruno, chloe],
    operations: [
      depense('b1-1', 9000, [{ who: 'alice', amountCents: 9000 }], pour(alice, bruno, chloe)),
      depense('b1-2', 3000, [{ who: 'bruno', amountCents: 3000 }], pour(alice, bruno)),
    ],
  },
};

/** B2 : versements, apport sans provenance et dépense payée par la cagnotte. */
export const B2: Scenario = {
  code: 'B2',
  titre: 'Cagnotte',
  description:
    'Alice et Bruno versent 50 € chacun ; apport sans provenance de 9 € ; la cagnotte paie 60 € pour les trois. ' +
    'Reste de cagnotte (49 €) au porteur, Alice.',
  input: {
    members: [alice, bruno, chloe],
    operations: [
      { id: 'b2-1', type: 'versement', amountCents: 5000, date: JOUR, from: 'alice', to: null },
      { id: 'b2-2', type: 'versement', amountCents: 5000, date: JOUR, from: 'bruno', to: null },
      { id: 'b2-3', type: 'apport', amountCents: 900, date: JOUR, beneficiaries: pour(alice, bruno, chloe) },
      depense('b2-4', 6000, [{ who: POT, amountCents: 6000 }], pour(alice, bruno, chloe)),
    ],
  },
};

/** B3 : caisse de 49 €, nouvelle dépense de 60 € entièrement payée par la cagnotte. */
export const B3_DEPENSE: OperationInput = depense(
  'b3-1',
  6000,
  [{ who: POT, amountCents: 6000 }],
  pour(alice, bruno, chloe),
);

const martin: FamilyInput = { id: 'martin', name: 'Famille Martin', referentId: 'alice' };
const enFamille = (m: MemberInput): MemberInput => ({ ...m, familyId: 'martin' });

/** B4 : famille Martin (Alice 1, Bruno 1, Emma 0,5) et Chloé seule. */
export const B4: Scenario = {
  code: 'B4',
  titre: 'Famille',
  description:
    'Famille Martin = Alice (1 part), Bruno (1 part), Emma (0,5 part) ; Chloé seule. ' +
    'Alice paie 250 € pour tous ; Chloé paie 40 € pour tous.',
  input: {
    members: [enFamille(alice), enFamille(bruno), chloe, enFamille(emma)],
    families: [martin],
    operations: [
      depense('b4-1', 25000, [{ who: 'alice', amountCents: 25000 }], pour(alice, bruno, chloe, emma)),
      depense('b4-2', 4000, [{ who: 'chloe', amountCents: 4000 }], pour(alice, bruno, chloe, emma)),
    ],
  },
};
