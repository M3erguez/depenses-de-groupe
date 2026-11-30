import { useMemo, useState } from 'preact/hooks';
import { computeBalances, formatEuros, settlementEntities, type EntityRef, type PlannedSettlement } from '../calc';
import { donneesReglement, planProvisoire } from '../data/cagnotte';
import { aujourdhui } from '../data/dates';
import { db } from '../data/firebase';
import {
  cocherVirement,
  ecrireLots,
  lireEtatServeur,
  MESSAGE_CONNEXION_CLOTURE,
  operationsPourCloture,
  planFigeCoherent,
  preparerReouverture,
  texteDecision,
  texteProgression,
  texteVirement,
  type Virement,
} from '../data/cloture';
import { enMs } from '../data/historique';
import { formaterDate } from '../data/dates';
import { creerDepense, nouvelIdOperation } from '../data/operations';
import { erreurEcriture } from './ecriture';
import { lancer } from './ecriture';
import { Exporter } from './Exporter';
import { ListeSoldes } from './ListeSoldes';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

function ContenuSoldesOuvert({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, moi, groupe, auteur, peutEcrire } = d;
  const porteurId = groupe?.potHolderId ?? null;
  // Virements figés restés là (réouverture interrompue) : ceux cochés « fait » comptent comme règlements.
  const operations = useMemo(() => operationsPourCloture(d.operations, d.virements, aujourdhui()), [d.operations, d.virements]);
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

  return (
    <>
      {bilan.invalid.length > 0 && (
        <p class="erreur" role="status">
          {bilan.invalid.length} dépense{bilan.invalid.length > 1 ? 's' : ''} à corriger : {bilan.invalid.length > 1 ? 'elles ne sont pas comptées' : 'elle n’est pas comptée'} dans les soldes.{' '}
          <a href={`#/groupe/${g}`}>Voir les dépenses</a>
        </p>
      )}
      {resultat.caisseCents !== 0 && (
        <div class="carte carte-cagnotte" data-testid="soldes-cagnotte">
          <strong>
            Cagnotte : {formatEuros(resultat.caisseCents)}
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
      <ListeSoldes bilan={bilan} entites={entites} membres={membres} moi={moi} />

      <div class="carte virements">
        <span class="discret">Virements proposés</span>
        {resultat.etat === 'sans_porteur' ? (
          <p class="avertissement" role="status" data-testid="sans-porteur">
            Désignez la personne qui tient la cagnotte pour calculer les virements.{' '}
            <a href={`#/groupe/${g}/cagnotte`}>Ouvrir la cagnotte</a>
          </p>
        ) : resultat.etat === 'negative' ? (
          <p class="erreur" role="status">
            La cagnotte est négative ({formatEuros(resultat.caisseCents)}) : corrigez ses mouvements pour calculer les virements.{' '}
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
                        Confirmer : {nom(v.fromMemberId)} a bien payé {formatEuros(v.amountCents)} à {nom(v.toMemberId)} ?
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
        <span class="discret">Plan provisoire, avec le moins de virements possible : il change si les dépenses changent. « Fait » enregistre le virement comme réglé.</span>
      </div>
      {d.organisateur && peutEcrire && (
        <a class="bouton secondaire" href={`#/groupe/${g}/cloture`} data-testid="cloturer">
          Clôturer le séjour
        </a>
      )}
    </>
  );
}

/** Séjour clos : soldes, puis virements figés à cocher « fait » (progression), réouverture. */
function ContenuSoldesClos({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, operations, moi, groupe, auteur, virements, peutCocher } = d;
  const input = { members: membres, families: familles, operations };
  const bilan = useMemo(() => computeBalances(input), [membres, familles, operations]);
  const entites = useMemo(() => settlementEntities(input, bilan), [membres, familles, operations, bilan]);
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [reouvrir, setReouvrir] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const nom = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const famille = (ref: EntityRef) => (ref.startsWith('F:') ? familles.find((f) => f.id === ref.slice(2)) : undefined);

  const liste = [...virements].sort((a, b) => (a.fromMemberId + a.toMemberId).localeCompare(b.fromMemberId + b.toMemberId));
  const faits = liste.filter((v) => v.done).length;
  const decision = groupe?.potDecision ?? null;

  const cocher = (v: Virement, fait: boolean) => {
    setAConfirmer(null);
    if (!db || !auteur) return;
    lancer(cocherVirement(db, g, auteur, v.id, fait));
  };
  const coherent = planFigeCoherent(entites, virements);
  const rouvrir = async () => {
    if (!db || !auteur || !groupe || envoi) return;
    setEnvoi(true);
    // Données du SERVEUR : un virement coché « fait » sur un autre téléphone juste avant ne doit pas être perdu.
    let serveur;
    try {
      serveur = await lireEtatServeur(db, g);
    } catch {
      setEnvoi(false);
      erreurEcriture.value = { message: MESSAGE_CONNEXION_CLOTURE, code: 'unavailable' };
      return;
    }
    setEnvoi(false);
    setReouvrir(false);
    if (serveur.groupe?.status !== 'clos') return;
    lancer(
      ecrireLots(
        db,
        g,
        auteur,
        preparerReouverture({
          groupe: { ...serveur.groupe, id: g },
          auteur,
          virements: serveur.virements,
          operations: serveur.operations,
          now: Date.now(),
          aujourdhuiStr: aujourdhui(),
        }),
      ),
    );
  };

  return (
    <>
      {decision && (
        <p class="discret" data-testid="decision-reste">
          {texteDecision(decision.mode, groupe?.potHolderId ? nom(groupe.potHolderId) : null)}
          {decision.note ? ` : ${decision.note}` : ''}.
        </p>
      )}
      <ListeSoldes bilan={bilan} entites={entites} membres={membres} moi={moi} />
      {d.charge && d.virementsCharges && !coherent && (
        <p class="erreur" role="alert" data-testid="plan-incoherent">
          Les virements figés ne correspondent pas aux soldes (clôture interrompue, faite en même temps sur deux téléphones ou avec des données pas encore à jour).{' '}
          {d.organisateur ? 'Rouvrez le séjour puis clôturez-le à nouveau.' : 'Prévenez un organisateur : il doit rouvrir le séjour puis le clôturer à nouveau.'}
        </p>
      )}
      <div class="carte virements">
        <span class="discret">Virements à faire</span>
        {liste.length === 0 ? (
          <p class="a-jour-texte">Tout le monde est à jour.</p>
        ) : (
          <>
            <strong data-testid="progression-virements" role="status">
              {texteProgression(faits, liste.length)}
            </strong>
            <ul class="liste-virements">
              {liste.map((v) => {
                const fam = famille(v.fromEntity) ?? famille(v.toEntity);
                const msFait = enMs(v.doneAt);
                return (
                  <li key={v.id} data-testid="virement-fige" class={v.done ? 'fait' : undefined}>
                    <span class="virement-texte">{texteVirement(v, nom)}</span>
                    {fam && <span class="discret"> famille {fam.name}</span>}
                    {v.done && (
                      <span class="discret" data-testid="fait-par">
                        {' '}
                        ✓ fait{v.doneBy ? ` par ${nom(v.doneBy)}` : ''}
                        {msFait !== null ? ` le ${formaterDate(aujourdhui(new Date(msFait)))}` : ''}
                      </span>
                    )}
                    {peutCocher && aConfirmer !== v.id && (
                      <div>
                        <button type="button" class={`puce bouton-fait ${v.done ? 'choisie' : ''}`} onClick={() => setAConfirmer(v.id)}>
                          {v.done ? 'Fait ✓ (annuler)' : 'Fait'}
                        </button>
                      </div>
                    )}
                    {peutCocher && aConfirmer === v.id && (
                      <div class="confirmation" role="group" aria-label="Confirmer le virement">
                        <span class="discret">
                          {v.done
                            ? `Annuler : ce virement n’est pas encore fait ?`
                            : `Confirmer : ${nom(v.fromMemberId)} a bien payé ${formatEuros(v.amountCents)} à ${nom(v.toMemberId)} ?`}
                        </span>
                        <div class="actions-ligne">
                          <button type="button" class="bouton petit" onClick={() => cocher(v, !v.done)}>
                            {v.done ? 'Oui, pas encore fait' : 'Oui, c’est fait'}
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
          </>
        )}
        <span class="discret">Plan figé à la clôture : il ne change plus. Chacun peut cocher « fait » une fois le virement effectué.</span>
      </div>
      {d.organisateur && !reouvrir && (
        <button type="button" class="lien-bouton" onClick={() => setReouvrir(true)} data-testid="rouvrir">
          Rouvrir le séjour
        </button>
      )}
      {d.organisateur && reouvrir && (
        <div class="carte confirmation" role="group" aria-label="Rouvrir le séjour" data-testid="confirmer-reouverture">
          <strong>Rouvrir le séjour ?</strong>
          <span class="discret">
            Les dépenses, transferts, membres et la cagnotte redeviennent modifiables par tous. Les virements déjà cochés « fait » ({faits}) deviennent des transferts
            « règlement » ; les autres virements figés sont supprimés (un nouveau plan sera proposé). Les opérations de reste de cagnotte créées à la clôture sont
            supprimées (retrouvables dans la corbeille de l’historique).
          </span>
          <div class="actions-ligne">
            <button type="button" class="bouton petit" onClick={rouvrir} disabled={envoi}>
              Oui, rouvrir le séjour
            </button>
            <button type="button" class="lien-bouton" onClick={() => setReouvrir(false)}>
              Annuler
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** `#/groupe/:g/soldes` : soldes par personne et par famille, puis virements proposés. */
export function Soldes({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="soldes">
      {(d) => (
        <>
          {d.clos ? <ContenuSoldesClos d={d} /> : <ContenuSoldesOuvert d={d} />}
          <Exporter d={d} />
        </>
      )}
    </PageGroupe>
  );
}
