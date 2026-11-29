import { useMemo, useState } from 'preact/hooks';
import { formatEuros, type Cents, type EntityRef, type PlannedSettlement } from '../calc';
import { donneesReglement, planProvisoire } from '../data/cagnotte';
import { aujourdhui } from '../data/dates';
import { db } from '../data/firebase';
import { creerDepense, nouvelIdOperation } from '../data/operations';
import { lancer } from './ecriture';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

/** « doit recevoir 42,86 € » (vert), « doit 15,00 € » (rouge) ou « à jour ». */
function Solde({ cents }: { cents: Cents }) {
  if (cents > 0) return <span class="solde recevoir">doit recevoir {formatEuros(cents)}</span>;
  if (cents < 0) return <span class="solde devoir">doit {formatEuros(-cents)}</span>;
  return <span class="solde a-jour">à jour</span>;
}

function ContenuSoldes({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, operations, moi, groupe, auteur, peutEcrire } = d;
  const porteurId = groupe?.potHolderId ?? null;
  const resultat = useMemo(
    () => planProvisoire({ members: membres, families: familles, operations }, porteurId, aujourdhui()),
    [membres, familles, operations, porteurId],
  );
  const { bilan, entites } = resultat;
  const plan = resultat.etat === 'ok' ? resultat.plan : [];
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);

  const marquerFait = (v: PlannedSettlement) => {
    setAConfirmer(null);
    if (!db || !auteur || !peutEcrire) return;
    // Le virement devient un transfert « règlement » : le plan se recalcule tout seul.
    lancer(creerDepense(db, g, auteur, nouvelIdOperation(db, g), donneesReglement(v, aujourdhui()), groupe));
  };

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
      {resultat.caisseCents !== 0 && (
        <div class="carte carte-cagnotte" data-testid="soldes-cagnotte">
          <strong>
            Cagnotte : {formatEuros(resultat.caisseCents)}
            {porteurId ? ` tenus par ${nom(porteurId)}` : ''}
          </strong>
          {resultat.etat === 'ok' && porteurId && (
            <span class="discret">Pendant le séjour, cette somme est comptée dans le solde de {nom(porteurId)} pour calculer les virements.</span>
          )}
          <a class="discret" href={`#/groupe/${g}/cagnotte`}>
            Voir la cagnotte
          </a>
        </div>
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
        {resultat.etat === 'sans_porteur' ? (
          <p class="avertissement" role="status" data-testid="sans-porteur">
            Désignez la personne qui tient la cagnotte pour calculer les virements.{' '}
            <a href={`#/groupe/${g}/cagnotte`}>Ouvrir la cagnotte</a>
          </p>
        ) : resultat.etat === 'negative' ? (
          <p class="erreur" role="status">
            La cagnotte est négative ({formatEuros(resultat.caisseCents)}) : corrigez ses mouvements pour calculer les virements.{' '}
            <a href={`#/groupe/${g}/cagnotte`}>Ouvrir la cagnotte</a>
          </p>
        ) : plan.length === 0 ? (
          <p class="a-jour-texte">{d.charge ? 'Tout le monde est à jour.' : '…'}</p>
        ) : (
          <ul class="liste-virements">
            {plan.map((v) => {
              const fam = famille(v.fromEntity) ?? famille(v.toEntity);
              const cle = `${v.fromEntity}>${v.toEntity}`;
              return (
                <li key={cle} data-testid="virement">
                  <span class="virement-texte">
                    {nom(v.fromMemberId)} → {nom(v.toMemberId)} {formatEuros(v.amountCents)}
                  </span>
                  {fam && <span class="discret"> famille {fam.name}</span>}
                  {peutEcrire && aConfirmer !== cle && (
                    <div>
                      <button type="button" class="puce bouton-fait" onClick={() => setAConfirmer(cle)}>
                        Fait
                      </button>
                    </div>
                  )}
                  {peutEcrire && aConfirmer === cle && (
                    <div class="confirmation" role="group" aria-label="Confirmer le virement">
                      <span class="discret">
                        Confirmer : {nom(v.fromMemberId)} a bien payé {formatEuros(v.amountCents)} à {nom(v.toMemberId)} ?
                      </span>
                      <div class="actions-ligne">
                        <button type="button" class="bouton petit" onClick={() => marquerFait(v)}>
                          Oui, c’est fait
                        </button>
                        <button type="button" class="lien-bouton" onClick={() => setAConfirmer(null)}>
                          Annuler
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <span class="discret">Plan provisoire, avec le moins de virements possible : il change si les dépenses changent. « Fait » enregistre le virement comme réglé.</span>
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
