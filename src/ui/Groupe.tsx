import { useMemo } from 'preact/hooks';
import { computeBalances, formatEuros } from '../calc';
import { categoriesEffectives, groupesParJour, libelleDepense, libelleJour, texteBeneficiaires, textePayeurs, totalSejour } from '../data/depenses';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

function ListeDepenses({ d }: { d: DonneesGroupe }) {
  const { g, membres, operations, groupe, peutEcrire } = d;
  const categories = categoriesEffectives(groupe?.categories);
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';

  const bilan = useMemo(() => computeBalances({ members: membres, families: d.familles, operations }), [membres, d.familles, operations]);
  const incoherentes = useMemo(() => new Map(bilan.invalid.map((i) => [i.operationId, i.reason])), [bilan]);
  const jours = groupesParJour(operations);
  const total = totalSejour(operations, new Set(incoherentes.keys()));
  const nbDepenses = jours.reduce((n, j) => n + j.operations.length, 0);

  return (
    <>
      {d.charge && (
        <div class="carte total-sejour" data-testid="total-sejour">
          <span class="discret">Total du séjour</span>
          <strong data-testid="total-montant">{formatEuros(total)}</strong>
        </div>
      )}
      {incoherentes.size > 0 && (
        <p class="erreur" role="status">
          {incoherentes.size} dépense{incoherentes.size > 1 ? 's' : ''} à corriger : {incoherentes.size > 1 ? 'elles sont ignorées' : 'elle est ignorée'} dans les soldes.
        </p>
      )}
      {d.charge && nbDepenses === 0 && <p class="discret">Aucune dépense pour l’instant.</p>}
      {jours.map((j) => (
        <ul key={j.date} class="carte jour" aria-label={libelleJour(j.date)}>
          <li class="jour-date discret">{libelleJour(j.date)}</li>
          {j.operations.map((op) => {
            const probleme = incoherentes.get(op.id);
            const contenu = (
              <>
                <span class="ligne-membre">
                  <strong>{libelleDepense(op, categories)}</strong>
                  <strong class="montant">{formatEuros(op.amountCents)}</strong>
                </span>
                <span class="discret">
                  {textePayeurs(op.payers, nomDe)} · {texteBeneficiaires((op.beneficiaries ?? []).length)}
                </span>
                {probleme !== undefined && (
                  <span class="a-corriger" title={probleme}>
                    À corriger : {probleme}
                  </span>
                )}
              </>
            );
            return (
              <li key={op.id} data-testid="depense">
                {peutEcrire ? (
                  <a class="ligne-depense" href={`#/groupe/${g}/depense/${op.id}`}>
                    {contenu}
                  </a>
                ) : (
                  <div class="ligne-depense">{contenu}</div>
                )}
              </li>
            );
          })}
        </ul>
      ))}
      {peutEcrire && (
        <a class="bouton bouton-flottant" href={`#/groupe/${g}/depense/nouvelle`}>
          + Dépense
        </a>
      )}
    </>
  );
}

/** `#/groupe/:g` (et `#/groupe/:g/inviter`) : onglet Dépenses. */
export function Groupe({ params, inviter = false }: { params: { g: string }; inviter?: boolean }) {
  return (
    <PageGroupe g={params.g} onglet="depenses" inviter={inviter}>
      {(d) => <ListeDepenses d={d} />}
    </PageGroupe>
  );
}

