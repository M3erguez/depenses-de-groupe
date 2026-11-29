import { useMemo } from 'preact/hooks';
import { computeBalances, formatEuros, planSettlements, settlementEntities, type Cents, type EntityRef } from '../calc';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

/** « doit recevoir 42,86 € » (vert), « doit 15,00 € » (rouge) ou « à jour ». */
function Solde({ cents }: { cents: Cents }) {
  if (cents > 0) return <span class="solde recevoir">doit recevoir {formatEuros(cents)}</span>;
  if (cents < 0) return <span class="solde devoir">doit {formatEuros(-cents)}</span>;
  return <span class="solde a-jour">à jour</span>;
}

function ContenuSoldes({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, operations, moi } = d;
  const { bilan, plan, entites } = useMemo(() => {
    const entree = { members: membres, families: familles, operations };
    const bilan = computeBalances(entree);
    const entites = settlementEntities(entree, bilan);
    return { bilan, entites, plan: planSettlements(entites) };
  }, [membres, familles, operations]);

  const nom = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const famille = (ref: EntityRef) => (ref.startsWith('F:') ? familles.find((f) => f.id === ref.slice(2)) : undefined);
  const retire = (id: string) => membres.find((m) => m.id === id)?.removed === true;

  return (
    <>
      {bilan.invalid.length > 0 && (
        <p class="erreur" role="status">
          {bilan.invalid.length} dépense{bilan.invalid.length > 1 ? 's' : ''} à corriger : {bilan.invalid.length > 1 ? 'elles ne sont pas comptées' : 'elle n’est pas comptée'} dans les soldes.{' '}
          <a href={`#/groupe/${g}`}>Voir les dépenses</a>
        </p>
      )}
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

      <div class="carte virements">
        <span class="discret">Virements proposés</span>
        {plan.length === 0 ? (
          <p class="a-jour-texte">{d.charge ? 'Tout le monde est à jour.' : '…'}</p>
        ) : (
          <ul class="liste-virements">
            {plan.map((v) => {
              const fam = famille(v.fromEntity) ?? famille(v.toEntity);
              return (
                <li key={`${v.fromEntity}>${v.toEntity}`} data-testid="virement">
                  <span class="virement-texte">
                    {nom(v.fromMemberId)} → {nom(v.toMemberId)} {formatEuros(v.amountCents)}
                  </span>
                  {fam && <span class="discret"> famille {fam.name}</span>}
                </li>
              );
            })}
          </ul>
        )}
        <span class="discret">Plan provisoire, avec le moins de virements possible : il change si les dépenses changent.</span>
      </div>
    </>
  );
}

/** `#/groupe/:g/soldes` : soldes par personne et par famille, puis virements proposés. */
export function Soldes({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="soldes">
      {(d) => <ContenuSoldes d={d} />}
    </PageGroupe>
  );
}
