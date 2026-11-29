import { formatEuros, type BalancesResult, type Cents, type SettlementEntity } from '../calc';
import type { Membre } from '../data/membres';

/** « doit recevoir 42,86 € » (vert), « doit 15,00 € » (rouge) ou « à jour ». */
export function Solde({ cents }: { cents: Cents }) {
  if (cents > 0) return <span class="solde recevoir">doit recevoir {formatEuros(cents)}</span>;
  if (cents < 0) return <span class="solde devoir">doit {formatEuros(-cents)}</span>;
  return <span class="solde a-jour">à jour</span>;
}

/** Soldes par famille (détail repliable) et par membre sans famille. */
export function ListeSoldes({ bilan, entites, membres, moi }: { bilan: BalancesResult; entites: SettlementEntity[]; membres: Membre[]; moi: string | null }) {
  const nom = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const retire = (id: string) => membres.find((m) => m.id === id)?.removed === true;
  return (
    <ul class="liste" aria-label="Soldes">
      {entites.map((e) => {
        const f = e.id.startsWith('F:') ? bilan.families.find((x) => x.familyId === e.id.slice(2)) : undefined;
        if (f) {
          return (
            <li key={e.id}>
              <details class="carte solde-famille" data-testid="solde-famille">
                <summary>
                  <span class="ligne-membre">
                    <strong>Famille {f.name}</strong>
                    <Solde cents={f.balanceCents} />
                  </span>
                </summary>
                <ul class="detail-famille">
                  {f.members.map((m) => (
                    <li key={m.memberId} class="ligne-membre">
                      <span>
                        {nom(m.memberId)}
                        {m.memberId === moi && <span class="discret"> (moi)</span>}
                      </span>
                      <Solde cents={m.balanceCents} />
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        }
        const id = e.id.slice(2);
        if (e.balanceCents === 0 && retire(id)) return null;
        return (
          <li key={e.id} class="carte ligne-membre" data-testid="solde-membre">
            <strong>
              {nom(id)}
              {id === moi && <span class="discret"> (moi)</span>}
            </strong>
            <Solde cents={e.balanceCents} />
          </li>
        );
      })}
    </ul>
  );
}
