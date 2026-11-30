import { useMemo, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { computeBalances, formatEuros } from '../calc';
import {
  ajusterSortie,
  controleCaisseSortie,
  etatDepuisApport,
  etatDepuisMouvement,
  etatNouveauMouvement,
  etatNouvelApport,
  membresDuMouvement,
  mouvementsCagnotte,
  verifierApport,
  verifierMouvement,
  type EtatMouvement,
  type TypeMouvement,
} from '../data/cagnotte';
import { aujourdhui } from '../data/dates';
import { apercu, categoriesEffectives, changerDate, groupesParJour, libelleJour, type EtatDepense, type Operation } from '../data/depenses';
import { db } from '../data/firebase';
import { messageRefus } from '../data/membres';
import { changerPorteur, creerDepense, modifierDepense, nouvelIdOperation, supprimerDepense } from '../data/operations';
import { ChoixBeneficiaires } from './ChoixBeneficiaires';
import { lancer } from './ecriture';
import { BadgeConflit, useConflitsDepenses } from './Historique';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

const TYPES = ['versement', 'apport', 'sortie'] as const;
type TypeForm = (typeof TYPES)[number];

const TITRES: Record<TypeForm, string> = {
  versement: 'Verser dans la cagnotte',
  apport: 'Ajouter de l’argent sans provenance',
  sortie: 'Sortir de l’argent',
};
const CE: Record<TypeForm, string> = { versement: 'ce versement', apport: 'cet apport', sortie: 'cette sortie' };

// ---------------------------------------------------------------- onglet

function ContenuCagnotte({ d }: { d: DonneesGroupe }) {
  const { g, membres, familles, operations, groupe, peutEcrire, auteur } = d;
  const categories = categoriesEffectives(groupe?.categories);
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const bilan = useMemo(() => computeBalances({ members: membres, families: familles, operations }), [membres, familles, operations]);
  const incoherentes = useMemo(() => new Map(bilan.invalid.map((i) => [i.operationId, i.reason])), [bilan]);
  const jours = useMemo(
    () => groupesParJour(mouvementsCagnotte(operations, nomDe, categories, incoherentes), ['versement', 'apport', 'depense', 'sortie']),
    [operations, membres, groupe, incoherentes],
  );
  const porteur = groupe?.potHolderId ?? null;
  const actifs = membres.filter((m) => !m.removed || m.id === porteur);

  const choisirPorteur = (id: string) => {
    if (!db || !auteur || !groupe) return;
    lancer(changerPorteur(db, g, auteur, groupe, id || null));
  };

  return (
    <>
      <div class="carte caisse">
        <span class="discret">Dans la cagnotte</span>
        <strong class={`caisse-montant ${bilan.potNegative ? 'negative' : ''}`} data-testid="caisse">
          {d.charge ? formatEuros(bilan.caisseCents) : '…'}
        </strong>
        <label class="porteur">
          <span class="discret">Cagnotte tenue par</span>
          <select aria-label="Cagnotte tenue par" value={porteur ?? ''} disabled={!peutEcrire} onChange={(e) => choisirPorteur(e.currentTarget.value)}>
            <option value="">Personne</option>
            {actifs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {bilan.potNegative && (
        <p class="erreur" role="alert" data-testid="alerte-cagnotte">
          La cagnotte est négative ({formatEuros(bilan.caisseCents)}). Des modifications faites en même temps l’ont fait passer sous zéro : vérifiez les mouvements ci-dessous.
        </p>
      )}
      {peutEcrire && (
        <div class="actions">
          <a class="bouton" href={`#/groupe/${g}/cagnotte/versement/nouveau`}>
            Verser dans la cagnotte
          </a>
          <a class="bouton secondaire" href={`#/groupe/${g}/cagnotte/apport/nouveau`}>
            Ajouter de l’argent sans provenance
          </a>
          <a class="bouton secondaire" href={`#/groupe/${g}/cagnotte/sortie/nouveau`}>
            Sortir de l’argent
          </a>
        </div>
      )}
      {d.charge && jours.length === 0 && (
        <p class="discret">
          Aucun mouvement dans la cagnotte.{peutEcrire ? ' Touchez « Verser dans la cagnotte » pour commencer.' : ''}
        </p>
      )}
      {jours.map((j) => (
        <ul key={j.date} class="carte jour" aria-label={libelleJour(j.date)}>
          <li class="jour-date discret">{libelleJour(j.date)}</li>
          {j.operations.map((m) => {
            const contenu = (
              <>
                <span class="ligne-membre">
                  <strong>{m.titre}</strong>
                  <strong class={`montant ${m.deltaCents >= 0 ? 'entree' : 'sortie'}`}>{formatEuros(m.deltaCents, { signe: true })}</strong>
                </span>
                {m.detail && <span class="discret">{m.detail}</span>}
                {m.probleme && <span class="a-corriger">À corriger : {m.probleme}</span>}
              </>
            );
            const lien = m.type === 'depense' ? `#/groupe/${g}/depense/${m.id}` : `#/groupe/${g}/cagnotte/${m.type}/${m.id}`;
            return (
              <li key={m.id} data-testid="mouvement">
                {peutEcrire ? (
                  <a class="ligne-depense" href={lien}>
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

/** `#/groupe/:g/cagnotte` : caisse, porteur, actions et mouvements. */
export function Cagnotte({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="cagnotte">
      {(d) => <ContenuCagnotte d={d} />}
    </PageGroupe>
  );
}

// ---------------------------------------------------------------- formulaires

interface PropsForm {
  d: DonneesGroupe;
  type: TypeForm;
  existante: Operation | null;
}

function Suppression({ d, existante, type, retour }: { d: DonneesGroupe; existante: Operation; type: TypeForm; retour: () => void }) {
  const [suppr, setSuppr] = useState(false);
  if (!d.peutEcrire) return null;
  if (!suppr) {
    return (
      <button class="lien-bouton danger" type="button" onClick={() => setSuppr(true)}>
        Supprimer {CE[type]}
      </button>
    );
  }
  return (
    <>
      <p class="discret">Il ne comptera plus dans la cagnotte ni dans les soldes.</p>
      <button
        class="bouton danger"
        type="button"
        onClick={() => {
          if (db && d.auteur) lancer(supprimerDepense(db, d.g, d.auteur, existante));
          retour();
        }}
      >
        Confirmer la suppression
      </button>
    </>
  );
}

function EnteteForm({ d, type, existante }: PropsForm) {
  const conflit = useConflitsDepenses(d.g).get(existante?.id ?? '');
  return (
    <>
      <h2 class="titre-formulaire">{TITRES[type]}</h2>
      {existante && (
        <div class="actions-ligne">
          {conflit && <BadgeConflit auteurs={conflit} d={d} />}
          <a class="lien-bouton" href={`#/groupe/${d.g}/historique/operations/${existante.id}`}>
            Voir l’historique
          </a>
        </div>
      )}
    </>
  );
}

function PiedForm({ d, erreurs, retour }: { d: DonneesGroupe; erreurs: string[]; retour: () => void }) {
  return (
    <>
      {erreurs.length > 0 && (
        <div class="erreur" role="alert">
          {erreurs.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
      )}
      {d.peutEcrire ? (
        <button class="bouton" type="submit">
          Enregistrer
        </button>
      ) : (
        <p class="info">Lecture seule : ce mouvement ne peut pas être modifié.</p>
      )}
      <button class="lien-bouton" type="button" onClick={retour}>
        Annuler
      </button>
    </>
  );
}

/** Versement dans la cagnotte ou sortie vers un membre. */
function FormMouvement({ d, type, existante }: PropsForm & { type: TypeMouvement }) {
  const { g, membres, familles, operations, auteur, moi, peutEcrire, groupe } = d;
  const [, naviguer] = useLocation();
  const [opId] = useState(() => existante?.id ?? nouvelIdOperation(db!, g));
  const [etat, setEtat] = useState<EtatMouvement>(() => (existante ? etatDepuisMouvement(existante) : etatNouveauMouvement(type, membres, moi, aujourdhui())));
  const [erreurs, setErreurs] = useState<string[]>([]);
  const retour = () => naviguer(`/groupe/${g}/cagnotte`);
  const maj = (f: Partial<EtatMouvement>) => setEtat((e) => ({ ...e, ...f }));
  const entree = useMemo(() => ({ members: membres, families: familles, operations }), [membres, familles, operations]);
  const controle = useMemo(() => (type === 'sortie' ? controleCaisseSortie(entree, opId, etat.montant) : null), [entree, opId, etat.montant, type]);
  const proposes = membresDuMouvement(membres, etat);

  const enregistrer = (e: Event) => {
    e.preventDefault();
    if (!db || !auteur || !peutEcrire) return;
    const r = verifierMouvement(etat, membres);
    if (!r.ok) return setErreurs(r.erreurs);
    if (controle && !controle.ok) return setErreurs(['La cagnotte ne peut pas devenir négative : réduisez le montant.']);
    setErreurs([]);
    try {
      lancer(existante ? modifierDepense(db, g, auteur, existante, r.donnees) : creerDepense(db, g, auteur, opId, r.donnees, groupe));
      retour();
    } catch (err) {
      setErreurs([messageRefus(err)]);
    }
  };

  return (
    <form class="formulaire" onSubmit={enregistrer} noValidate>
      <EnteteForm d={d} type={type} existante={existante} />
      <label>
        Montant (€)
        <input
          name="montant"
          value={etat.montant}
          inputMode="decimal"
          autocomplete="off"
          placeholder="0,00"
          autoFocus={!existante}
          onInput={(e) => maj({ montant: e.currentTarget.value })}
        />
      </label>
      <label>
        Date
        <input type="date" name="date" value={etat.date} onInput={(e) => maj({ date: e.currentTarget.value })} />
      </label>
      <label>
        {type === 'versement' ? 'Versé par' : 'Remis à'}
        <select name="membre" value={etat.membre} onChange={(e) => maj({ membre: e.currentTarget.value })}>
          {proposes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {controle && !controle.ok && (
        <div class="avertissement" role="alert" data-testid="avertissement-caisse">
          <p>{controle.message}.</p>
          {controle.availableCents > 0 && (
            <button type="button" class="puce" onClick={() => setEtat((s) => ajusterSortie(s, controle))}>
              Sortir seulement {formatEuros(controle.availableCents)}
            </button>
          )}
        </div>
      )}
      <label>
        Libellé (facultatif)
        <input name="libelle" value={etat.libelle} maxLength={120} autocomplete="off" onInput={(e) => maj({ libelle: e.currentTarget.value })} />
      </label>
      <PiedForm d={d} erreurs={erreurs} retour={retour} />
      {existante && <Suppression d={d} existante={existante} type={type} retour={retour} />}
    </form>
  );
}

/** Apport sans provenance : de l'argent dans la cagnotte au profit de bénéficiaires. */
function FormApport({ d, existante }: Omit<PropsForm, 'type'>) {
  const { g, membres, familles, presets, auteur, peutEcrire, groupe } = d;
  const [, naviguer] = useLocation();
  const [opId] = useState(() => existante?.id ?? nouvelIdOperation(db!, g));
  const [etat, setEtat] = useState<EtatDepense>(() => (existante ? etatDepuisApport(existante, membres) : etatNouvelApport(membres, aujourdhui())));
  const [erreurs, setErreurs] = useState<string[]>([]);
  const retour = () => naviguer(`/groupe/${g}/cagnotte`);
  const maj = (f: (e: EtatDepense) => EtatDepense) => setEtat((e) => f(e));
  const partsApercu = useMemo(() => apercu(etat, opId), [etat, opId]);

  const enregistrer = (e: Event) => {
    e.preventDefault();
    if (!db || !auteur || !peutEcrire) return;
    const r = verifierApport(etat, membres);
    if (!r.ok) return setErreurs(r.erreurs);
    setErreurs([]);
    try {
      lancer(existante ? modifierDepense(db, g, auteur, existante, r.donnees) : creerDepense(db, g, auteur, opId, r.donnees, groupe));
      retour();
    } catch (err) {
      setErreurs([messageRefus(err)]);
    }
  };

  return (
    <form class="formulaire" onSubmit={enregistrer} noValidate>
      <EnteteForm d={d} type="apport" existante={existante} />
      <label>
        Montant (€)
        <input
          name="montant"
          value={etat.montant}
          inputMode="decimal"
          autocomplete="off"
          placeholder="0,00"
          autoFocus={!existante}
          onInput={(e) => maj((s) => ({ ...s, montant: e.currentTarget.value }))}
        />
      </label>
      <label>
        Date
        <input type="date" name="date" value={etat.date} onInput={(e) => maj((s) => changerDate(s, membres, e.currentTarget.value))} />
      </label>
      <ChoixBeneficiaires etat={etat} maj={maj} membres={membres} familles={familles} presets={presets} apercu={partsApercu} />
      <label>
        Libellé (facultatif)
        <input name="libelle" value={etat.libelle} maxLength={120} autocomplete="off" onInput={(e) => maj((s) => ({ ...s, libelle: e.currentTarget.value }))} />
      </label>
      <PiedForm d={d} erreurs={erreurs} retour={retour} />
      {existante && <Suppression d={d} existante={existante} type="apport" retour={retour} />}
    </form>
  );
}

/** `#/groupe/:g/cagnotte/:type/:id` (type = versement | apport | sortie ; id = `nouveau` ou l'opération). */
export function FormCagnotte({ params }: { params: { g: string; type: string; id: string } }) {
  const { g, id } = params;
  const type = TYPES.find((t) => t === params.type);
  return (
    <PageGroupe g={g} onglet="cagnotte" sansBarre>
      {(d) => {
        if (!d.charge) return null;
        if (!type) return <p class="info">Cette page n’existe pas.</p>;
        const op = id === 'nouveau' ? null : (d.operations.find((o) => o.id === id && !o.deleted && o.type === type) ?? null);
        if (id !== 'nouveau' && !op) {
          return (
            <>
              <p class="info">Ce mouvement n’existe plus.</p>
              <a class="bouton secondaire" href={`#/groupe/${g}/cagnotte`}>
                Retour à la cagnotte
              </a>
            </>
          );
        }
        const cle = `${type}/${op?.id ?? 'nouveau'}`;
        return type === 'apport' ? <FormApport key={cle} d={d} existante={op} /> : <FormMouvement key={cle} d={d} type={type} existante={op} />;
      }}
    </PageGroupe>
  );
}
