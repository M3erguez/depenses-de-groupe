import { useMemo } from 'preact/hooks';
import { computeBalances, formatEuros } from '../calc';
import { libelleSousType, texteTransfert } from '../data/cagnotte';
import { categoriesEffectives, groupesParJour, libelleDepense, libelleJour, texteBeneficiaires, textePayeurs, totalSejour, type Operation } from '../data/depenses';
import { enMs, estNouveau } from '../data/historique';
import { BadgeConflit, useConflitsDepenses } from './Historique';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

/** Transfert (prêt, remboursement, règlement) : présentation distincte d'une dépense. */
function LigneTransfert({
  op,
  d,
  nomDe,
  probleme,
  conflit,
}: {
  op: Operation;
  d: DonneesGroupe;
  nomDe: (id: string) => string;
  probleme: string | undefined;
  conflit: string[] | undefined;
}) {
  const nouveau = estNouveau(op, d.vuAvant, d.uid);
  const contenu = (
    <>
      <span class="ligne-membre">
        <strong>{texteTransfert(op, nomDe)}</strong>
      </span>
      <span class="discret">
        <span class="badge-type">{libelleSousType(op.subtype)}</span>
        {(op.label ?? '').trim() && ` ${(op.label ?? '').trim()}`}
      </span>
      {nouveau && <span class="badge-nouveau">{(enMs(op.createdAt) ?? 0) > (d.vuAvant ?? 0) ? 'Nouveau' : 'Modifié'}</span>}
      {conflit && <BadgeConflit auteurs={conflit} d={d} />}
      {probleme !== undefined && (
        <span class="a-corriger" title={probleme}>
          À corriger : {probleme}
        </span>
      )}
    </>
  );
  return (
    <li data-testid="transfert" class={`transfert ${nouveau ? 'nouveau' : ''}`}>
      {d.peutEcrire ? (
        <a class="ligne-depense" href={`#/groupe/${d.g}/transfert/${op.id}`}>
          {contenu}
        </a>
      ) : (
        <div class="ligne-depense">{contenu}</div>
      )}
    </li>
  );
}

function ListeDepenses({ d }: { d: DonneesGroupe }) {
  const { g, membres, operations, groupe, peutEcrire } = d;
  const categories = categoriesEffectives(groupe?.categories);
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';

  const bilan = useMemo(() => computeBalances({ members: membres, families: d.familles, operations }), [membres, d.familles, operations]);
  const incoherentes = useMemo(() => new Map(bilan.invalid.map((i) => [i.operationId, i.reason])), [bilan]);
  const jours = groupesParJour(operations, ['depense', 'transfert']);
  const total = totalSejour(operations, new Set(incoherentes.keys()));
  const participants = membres.filter((m) => !m.removed && !m.deleted).length;
  const nbElements = jours.reduce((n, j) => n + j.operations.length, 0);
  const conflits = useConflitsDepenses(g);

  return (
    <>
      {d.charge && (
        <div class="carte-sejour" data-testid="total-sejour">
          <span class="etiquette etiquette-sejour">Séjour</span>
          <span class="nom-sejour">{groupe?.name ?? '…'}</span>
          <div class="chiffres-sejour">
            <div>
              <span class="etiquette">Total des dépenses</span>
              <strong class="total-montant" data-testid="total-montant">
                {formatEuros(total)}
              </strong>
            </div>
            <div class="participants-sejour">
              <span class="etiquette">Participants</span>
              <strong data-testid="nb-participants">{participants}</strong>
            </div>
          </div>
        </div>
      )}
      {peutEcrire && (
        <div class="boutons-ajout">
          <a class="bouton" href={`#/groupe/${g}/depense/nouvelle`}>
            + Dépense
          </a>
          <a class="bouton secondaire" href={`#/groupe/${g}/transfert/nouveau`}>
            + Transfert
          </a>
        </div>
      )}
      {incoherentes.size > 0 && (
        <p class="erreur" role="status">
          {incoherentes.size} dépense{incoherentes.size > 1 ? 's' : ''} à corriger : {incoherentes.size > 1 ? 'elles sont ignorées' : 'elle est ignorée'} dans les soldes.
        </p>
      )}
      {d.charge && nbElements === 0 && (
        <p class="discret">
          Aucune dépense pour l’instant.{peutEcrire ? ' Touchez « + Dépense » pour commencer.' : ''}
        </p>
      )}
      {jours.map((j) => (
        <ul key={j.date} class="carte jour" aria-label={libelleJour(j.date)}>
          <li class="jour-date discret">{libelleJour(j.date)}</li>
          {j.operations.map((op) => {
            if (op.type === 'transfert') return <LigneTransfert key={op.id} op={op} d={d} nomDe={nomDe} probleme={incoherentes.get(op.id)} conflit={conflits.get(op.id)} />;
            const probleme = incoherentes.get(op.id);
            const nouveau = estNouveau(op, d.vuAvant, d.uid);
            const creee = nouveau && (enMs(op.createdAt) ?? 0) > (d.vuAvant ?? 0);
            const conflit = conflits.get(op.id);
            const contenu = (
              <>
                <span class="ligne-membre">
                  <strong>
                    {libelleDepense(op, categories)}
                    {op.hasReceipt && (
                      <span class="icone-ticket" role="img" aria-label="Photo du ticket" data-testid="icone-ticket">
                        {' '}
                        📎
                      </span>
                    )}
                  </strong>
                  <strong class="montant">{formatEuros(op.amountCents)}</strong>
                </span>
                <span class="discret">
                  {textePayeurs(op.payers, nomDe)} · {texteBeneficiaires((op.beneficiaries ?? []).length)}
                </span>
                {nouveau && <span class="badge-nouveau">{creee ? 'Nouvelle' : 'Modifiée'}</span>}
                {conflit && <BadgeConflit auteurs={conflit} d={d} />}
                {probleme !== undefined && (
                  <span class="a-corriger" title={probleme}>
                    À corriger : {probleme}
                  </span>
                )}
              </>
            );
            return (
              <li key={op.id} data-testid="depense" class={nouveau ? 'nouveau' : undefined}>
                {peutEcrire || op.hasReceipt ? (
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
    </>
  );
}

/** `#/groupe/:g` : onglet Dépenses. */
export function Groupe({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="depenses">
      {(d) => <ListeDepenses d={d} />}
    </PageGroupe>
  );
}

