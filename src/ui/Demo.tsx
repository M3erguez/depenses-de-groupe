import type { ComponentChildren } from 'preact';
import {
  applyPotDecision,
  checkOperationPot,
  computeBalances,
  formatEuros,
  planSettlements,
  settlementEntities,
  type BalancesResult,
  type CalcInput,
} from '../calc';
import { B1, B2, B3_DEPENSE, B4, type Scenario } from '../demo/scenarios';

function nomDe(input: CalcInput, id: string): string {
  return input.members.find((m) => m.id === id)?.name ?? id;
}

function Soldes({ input, soldes }: { input: CalcInput; soldes: BalancesResult }) {
  return (
    <table class="demo-table">
      <tbody>
        {input.members.map((m) => (
          <tr key={m.id}>
            <td>{m.name}</td>
            <td class="montant">{formatEuros(soldes.members[m.id] ?? 0, { signe: true })}</td>
          </tr>
        ))}
        {soldes.families.map((f) => (
          <tr key={f.familyId} class="famille">
            <td>{f.name}</td>
            <td class="montant">{formatEuros(f.balanceCents, { signe: true })}</td>
          </tr>
        ))}
        {soldes.caisseCents !== 0 && (
          <tr>
            <td>Caisse de la cagnotte</td>
            <td class="montant">{formatEuros(soldes.caisseCents)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function Virements({ input, soldes }: { input: CalcInput; soldes: BalancesResult }) {
  const plan = planSettlements(settlementEntities(input, soldes));
  if (plan.length === 0) return <p class="discret">Aucun virement nécessaire.</p>;
  return (
    <ul class="demo-virements">
      {plan.map((v) => (
        <li key={`${v.fromEntity}-${v.toEntity}`}>
          {nomDe(input, v.fromMemberId)} → {nomDe(input, v.toMemberId)} :{' '}
          <strong>{formatEuros(v.amountCents)}</strong>
        </li>
      ))}
    </ul>
  );
}

function Cas({ s, soldes, children }: { s: Scenario; soldes: BalancesResult; children?: ComponentChildren }) {
  return (
    <section class="demo-cas">
      <h2>
        {s.code} – {s.titre}
      </h2>
      <p class="discret">{s.description}</p>
      {children}
      <h3>Soldes</h3>
      <Soldes input={s.input} soldes={soldes} />
      <h3>Virements proposés</h3>
      <Virements input={s.input} soldes={soldes} />
    </section>
  );
}

export function Demo() {
  const b2 = applyPotDecision(B2.input, { mode: 'porteur', potHolderId: 'alice', lastDay: '2026-07-10' });
  const b3 = checkOperationPot(B2.input, B3_DEPENSE);
  const b2avant = computeBalances(B2.input);
  return (
    <main class="page">
      <p>
        <a class="discret" href="#/">
          ← Accueil
        </a>
      </p>
      <h1>Démonstration du calcul</h1>
      <p class="discret">Soldes : positif = on lui doit de l’argent ; négatif = doit de l’argent.</p>

      <Cas s={B1} soldes={computeBalances(B1.input)} />

      <Cas s={B2} soldes={b2.balances}>
        <p class="discret">
          Avant clôture : caisse {formatEuros(b2avant.caisseCents)}, reversée à Alice (porteuse).
        </p>
      </Cas>

      <section class="demo-cas">
        <h2>B3 – Cagnotte insuffisante</h2>
        <p class="discret">
          La caisse contient {formatEuros(b3.caisseCents)} ; nouvelle dépense de {formatEuros(B3_DEPENSE.amountCents)}{' '}
          entièrement payée par la cagnotte.
        </p>
        <p class="aide">
          {b3.message}
          {b3.proposal && (
            <>
              <br />
              Proposition : {formatEuros(b3.proposal.potCents)} par la cagnotte +{' '}
              {formatEuros(b3.proposal.memberCents)} par vous.
            </>
          )}
        </p>
      </section>

      <Cas s={B4} soldes={computeBalances(B4.input)} />
    </main>
  );
}
