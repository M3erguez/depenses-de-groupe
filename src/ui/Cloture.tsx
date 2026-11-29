import { useMemo, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { computeBalances, formatEuros, settlementEntities, type PotDecisionMode } from '../calc';
import {
  apercuCloture,
  dernierJourParDefaut,
  ecartAvecServeur,
  ecrireLots,
  lireEtatServeur,
  MESSAGE_CONNEXION_CLOTURE,
  obstacleCloture,
  operationsPourCloture,
  prefixeResteCagnotte,
  preparerCloture,
  texteResteCagnotte,
  texteVirement,
} from '../data/cloture';
import { aujourdhui } from '../data/dates';
import { db } from '../data/firebase';
import { lancer } from './ecriture';
import { ListeSoldes } from './ListeSoldes';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

const CHOIX: Array<{ mode: PotDecisionMode; titre: string; texte: string }> = [
  { mode: 'porteur', titre: 'Le porteur garde l’argent', texte: 'La personne qui tient la cagnotte garde ce qui reste ; les virements en tiennent compte.' },
  { mode: 'parts', titre: 'Partager selon les parts', texte: 'Le reste est rendu aux personnes présentes le dernier jour, selon leurs parts par défaut.' },
  { mode: 'report', titre: 'Garder pour un prochain séjour', texte: 'Une dépense « Report vers le séjour suivant » est payée par la cagnotte, partagée selon les parts.' },
  { mode: 'autre', titre: 'Autre : je règle moi-même', texte: 'Vous saisissez vous-même les mouvements de la cagnotte (onglet Cagnotte) jusqu’à 0,00 €, puis vous clôturez.' },
];

interface Brouillon {
  mode: PotDecisionMode;
  note: string;
}
const cleBrouillon = (g: string) => `cloture-${g}`;
function lireBrouillon(g: string): Brouillon | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(cleBrouillon(g)) ?? 'null') as Brouillon | null;
    return v && v.mode === 'autre' ? v : null;
  } catch {
    return null;
  }
}
function ecrireBrouillon(g: string, b: Brouillon | null) {
  try {
    if (b) sessionStorage.setItem(cleBrouillon(g), JSON.stringify(b));
    else sessionStorage.removeItem(cleBrouillon(g));
  } catch {
    /* stockage indisponible : le brouillon n'est qu'un confort */
  }
}

function Assistant({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, operations, groupe, moi, auteur, orphelines, virements } = d;
  const [, naviguer] = useLocation();
  const brouillon = useMemo(() => lireBrouillon(g), [g]);
  // Opérations comptées (sans les restes orphelins d'une clôture interrompue) + règlements des
  // virements figés restés « fait » après une réouverture interrompue.
  const input = useMemo(
    () => ({ members: membres, families: familles, operations: operationsPourCloture(operations, virements, aujourdhui()) }),
    [membres, familles, operations, virements],
  );
  const caisse = useMemo(() => computeBalances(input).caisseCents, [input]);
  const porteurId = groupe?.potHolderId ?? null;
  const nom = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';

  const [etape, setEtape] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<PotDecisionMode>(brouillon?.mode ?? (porteurId ? 'porteur' : 'parts'));
  const [note, setNote] = useState(brouillon?.note ?? '');
  const [dernierJour, setDernierJour] = useState(() => dernierJourParDefaut(operations));
  // Identifiants fixés par la version du groupe : un nouvel essai réécrit les mêmes documents.
  const idPrefixe = prefixeResteCagnotte(groupe?.rev ?? 0);
  const [envoi, setEnvoi] = useState(false);
  const [refus, setRefus] = useState<string | null>(null);

  // Une décision n'est demandée que s'il reste de l'argent (ou si « autre » a été choisi avant de saisir les mouvements).
  const avecReste = caisse > 0 || brouillon !== null;
  const modeEffectif: PotDecisionMode = avecReste ? mode : 'porteur';
  const apercu = useMemo(
    () => apercuCloture(input, { mode: modeEffectif, potHolderId: porteurId, lastDay: dernierJour, idPrefix: idPrefixe }),
    [input, modeEffectif, porteurId, dernierJour, idPrefixe],
  );
  const obstacle = useMemo(() => obstacleCloture(input), [input]);
  const entitesActuelles = useMemo(() => {
    const bilan = computeBalances(input);
    return { bilan, entites: settlementEntities(input, bilan) };
  }, [input]);
  const etapes = avecReste ? 3 : 2;
  const numero = avecReste ? etape : etape === 1 ? 1 : 2;

  const suivant = () => setEtape(etape === 1 ? (avecReste ? 2 : 3) : 3);
  const precedent = () => setEtape(etape === 3 ? (avecReste ? 2 : 1) : 1);

  const clore = async () => {
    if (!db || !auteur || !groupe || apercu.etat !== 'ok' || envoi) return;
    setRefus(null);
    setEnvoi(true);
    // Le plan figé doit être calculé sur les données du SERVEUR : hors ligne, ou avec des
    // modifications pas encore synchronisées, il serait faux (et resterait faux une fois clos).
    let ecart: string | null;
    try {
      const serveur = await lireEtatServeur(db, g);
      ecart =
        serveur.groupe?.status !== 'ouvert'
          ? 'Ce séjour vient d’être clôturé sur un autre téléphone.'
          : ecartAvecServeur({ groupe, operations: [...operations, ...orphelines], membres, familles: d.toutesFamilles, virements }, serveur);
    } catch {
      ecart = MESSAGE_CONNEXION_CLOTURE;
    }
    setEnvoi(false);
    if (ecart) {
      setRefus(ecart);
      return;
    }
    const lots = preparerCloture({
      groupe: { ...groupe, id: g },
      auteur,
      apercu,
      mode: modeEffectif,
      note: modeEffectif === 'autre' ? note : '',
      now: Date.now(),
      orphelines,
      virementsRestants: virements,
      idsOperations: [...operations, ...orphelines].map((o) => o.id),
      aujourdhuiStr: aujourdhui(),
    });
    ecrireBrouillon(g, null);
    lancer(ecrireLots(db, g, auteur, lots));
    naviguer(`/groupe/${g}/soldes`);
  };

  const allerSaisir = () => {
    ecrireBrouillon(g, { mode: 'autre', note });
    naviguer(`/groupe/${g}/cagnotte`);
  };

  return (
    <div class="formulaire assistant" data-testid="assistant-cloture">
      <h2 class="titre-formulaire">
        Clôturer le séjour <span class="discret">(étape {numero} sur {etapes})</span>
      </h2>

      {etape === 1 && (
        <>
          <p class="discret">Voici les soldes actuels. Vérifiez-les avant de continuer.</p>
          <ListeSoldes bilan={entitesActuelles.bilan} entites={entitesActuelles.entites} membres={membres} moi={moi} />
          {caisse !== 0 && (
            <div class="carte carte-cagnotte">
              <strong>Il reste {formatEuros(caisse)} dans la cagnotte</strong>
              <span class="discret">Vous choisirez à l’étape suivante ce qu’il devient.</span>
            </div>
          )}
          {obstacle && (
            <p class="erreur" role="alert" data-testid="obstacle-cloture">
              {obstacle}
            </p>
          )}
        </>
      )}

      {etape === 2 && avecReste && (
        <>
          <p>
            <strong>Il reste {formatEuros(caisse)} dans la cagnotte.</strong> Que devient cet argent ?
          </p>
          <div class="choix-reste" role="radiogroup" aria-label="Que devient le reste de la cagnotte ?">
            {CHOIX.map((c) => (
              <label key={c.mode} class={`carte choix ${mode === c.mode ? 'choisi' : ''}`}>
                <span class="choix-ligne">
                  <input type="radio" name="reste" checked={mode === c.mode} onChange={() => setMode(c.mode)} aria-label={c.titre} />
                  <strong>{c.titre}</strong>
                </span>
                <span class="discret">
                  {c.mode === 'porteur' && porteurId ? `${nom(porteurId)} garde ${formatEuros(caisse)} ; les virements en tiennent compte.` : c.texte}
                </span>
                {c.mode === 'porteur' && !porteurId && <span class="a-corriger">Personne ne tient la cagnotte : désignez-le d’abord dans l’onglet Cagnotte.</span>}
              </label>
            ))}
          </div>
          {mode !== 'autre' && (
            <label>
              Dernier jour du séjour
              <input type="date" name="dernier-jour" value={dernierJour} onInput={(e) => setDernierJour(e.currentTarget.value)} />
              <span class="discret">Date des opérations de reste de cagnotte et jour des présences pour le partage.</span>
            </label>
          )}
          {mode === 'autre' && (
            <>
              <label>
                Note (facultative)
                <input name="note" value={note} maxLength={200} autocomplete="off" onInput={(e) => setNote(e.currentTarget.value)} placeholder="Ex. : l’argent sert à un cadeau commun" />
              </label>
              <button type="button" class="bouton secondaire" onClick={allerSaisir}>
                Saisir les mouvements de la cagnotte
              </button>
            </>
          )}
          {apercu.etat === 'erreur' ? (
            <p class="erreur" role="alert" data-testid="erreur-cloture">
              {apercu.message}
            </p>
          ) : (
            <Apercu apercu={apercu} nom={nom} />
          )}
        </>
      )}

      {etape === 3 && (
        <>
          {apercu.etat === 'erreur' ? (
            <p class="erreur" role="alert">
              {apercu.message}
            </p>
          ) : (
            <>
              <Apercu apercu={apercu} nom={nom} />
              <p class="avertissement" data-testid="avertissement-cloture">
                Après la clôture, plus rien ne se modifie : dépenses, transferts, membres et cagnotte passent en lecture seule. Seul le cochage « fait » des virements reste possible. Vous pourrez rouvrir le séjour.
              </p>
            </>
          )}
        </>
      )}

      {refus && (
        <p class="erreur" role="alert" data-testid="refus-cloture">
          {refus}
        </p>
      )}
      <div class="actions">
        {etape < 3 ? (
          <button
            class="bouton"
            type="button"
            onClick={suivant}
            disabled={!d.charge || !!obstacle || (etape === 2 && apercu.etat === 'erreur')}
          >
            Continuer
          </button>
        ) : (
          <button class="bouton" type="button" onClick={clore} disabled={apercu.etat !== 'ok' || !auteur || envoi} data-testid="confirmer-cloture">
            {envoi ? 'Vérification…' : 'Clôturer le séjour'}
          </button>
        )}
        {etape > 1 && (
          <button class="bouton secondaire" type="button" onClick={precedent}>
            Retour
          </button>
        )}
        <a class="lien-bouton" href={`#/groupe/${g}/soldes`} onClick={() => ecrireBrouillon(g, null)}>
          Annuler
        </a>
      </div>
    </div>
  );
}

/** Opérations de reste de cagnotte et virements qui en découlent. */
function Apercu({ apercu, nom }: { apercu: Extract<ReturnType<typeof apercuCloture>, { etat: 'ok' }>; nom: (id: string) => string }) {
  return (
    <div class="carte apercu-cloture" data-testid="apercu-cloture">
      {apercu.operations.length > 0 && (
        <ul class="liste-simple" aria-label="Reste de la cagnotte">
          {apercu.operations.map((op) => (
            <li key={op.id} data-testid="apercu-reste">
              {texteResteCagnotte(op, nom)}
            </li>
          ))}
        </ul>
      )}
      <span class="discret">Virements qui en découlent</span>
      {apercu.plan.length === 0 ? (
        <p class="a-jour-texte">Tout le monde est à jour.</p>
      ) : (
        <ul class="liste-virements">
          {apercu.plan.map((v) => (
            <li key={`${v.fromEntity}>${v.toEntity}`} data-testid="apercu-virement">
              {texteVirement(v, nom)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `#/groupe/:g/cloture` : assistant de clôture (organisateur). */
export function Cloture({ params }: { params: { g: string } }) {
  const { g } = params;
  return (
    <PageGroupe g={g} onglet="soldes" sansBarre>
      {(d) => {
        if (!d.charge) return null;
        if (d.clos) {
          return (
            <>
              <p class="info">Ce séjour est déjà clôturé.</p>
              <a class="bouton secondaire" href={`#/groupe/${g}/soldes`}>
                Retour aux soldes
              </a>
            </>
          );
        }
        if (!d.organisateur || !d.peutEcrire) {
          return (
            <>
              <p class="info">Seul un organisateur peut clôturer le séjour.</p>
              <a class="bouton secondaire" href={`#/groupe/${g}/soldes`}>
                Retour aux soldes
              </a>
            </>
          );
        }
        return <Assistant d={d} />;
      }}
    </PageGroupe>
  );
}
