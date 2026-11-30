import { useState } from 'preact/hooks';
import { db } from '../data/firebase';
import {
  creerFamille,
  creerPreset,
  ErreurMembres,
  messageRefus,
  modifierFamille,
  modifierPreset,
  supprimerFamille,
  supprimerPreset,
  type Famille,
  type Membre,
  type Preset,
} from '../data/membres';
import type { Auteur } from '../data/write';
import { lancer } from './ecriture';

const noms = (ids: string[], membres: Membre[]) =>
  ids.map((id) => membres.find((m) => m.id === id)?.name).filter(Boolean).join(', ');

// ------------------------------------------------------------------ listes

export function ListeFamilles({
  familles,
  membres,
  peutEcrire,
  ouvrir,
}: {
  familles: Famille[];
  membres: Membre[];
  peutEcrire: boolean;
  ouvrir: (id: string | null) => void;
}) {
  return (
    <>
      {peutEcrire && (
        <button class="bouton" type="button" onClick={() => ouvrir(null)}>
          Créer une famille
        </button>
      )}
      {familles.length === 0 && (
        <p class="discret">
          Aucune famille pour l’instant.{peutEcrire ? ' Touchez « Créer une famille » pour regrouper des membres : leurs soldes sont alors comptés ensemble.' : ''}
        </p>
      )}
      <ul class="liste" aria-label="Familles">
        {familles.map((f) => {
          const dedans = membres.filter((m) => m.familyId === f.id);
          const referent = membres.find((m) => m.id === f.referentId);
          const contenu = (
            <>
              <strong>{f.name}</strong>
              <span class="discret">{noms(dedans.map((m) => m.id), membres)}</span>
              <span class="discret">Référent : {referent?.name ?? '—'}</span>
            </>
          );
          return (
            <li key={f.id}>
              {peutEcrire ? (
                <button type="button" class="carte carte-lien carte-membre" onClick={() => ouvrir(f.id)}>
                  {contenu}
                </button>
              ) : (
                <div class="carte carte-membre">{contenu}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function ListePresets({
  presets,
  membres,
  peutEcrire,
  ouvrir,
}: {
  presets: Preset[];
  membres: Membre[];
  peutEcrire: boolean;
  ouvrir: (id: string | null) => void;
}) {
  return (
    <>
      {peutEcrire && (
        <button class="bouton" type="button" onClick={() => ouvrir(null)}>
          Créer un groupe réutilisable
        </button>
      )}
      <p class="discret">Un groupe réutilisable est un raccourci pour cocher d’un coup plusieurs personnes dans une dépense.</p>
      {presets.length === 0 && (
        <p class="discret">
          Aucun groupe réutilisable pour l’instant.{peutEcrire ? ' Touchez « Créer un groupe réutilisable » pour cocher plusieurs personnes d’un coup.' : ''}
        </p>
      )}
      <ul class="liste" aria-label="Groupes réutilisables">
        {presets.map((p) => {
          const contenu = (
            <>
              <strong>{p.name}</strong>
              <span class="discret">{noms(p.memberIds, membres) || 'Aucun membre'}</span>
            </>
          );
          return (
            <li key={p.id}>
              {peutEcrire ? (
                <button type="button" class="carte carte-lien carte-membre" onClick={() => ouvrir(p.id)}>
                  {contenu}
                </button>
              ) : (
                <div class="carte carte-membre">{contenu}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ sélection de membres

function ChoixMembres({
  membres,
  choisis,
  change,
  indispo,
  toutCocher = false,
}: {
  membres: Membre[];
  choisis: string[];
  change: (ids: string[]) => void;
  /** Motif d'indisponibilité d'un membre (déjà dans une autre famille), ou null. */
  indispo?: (m: Membre) => string | null;
  toutCocher?: boolean;
}) {
  const bascule = (id: string) => change(choisis.includes(id) ? choisis.filter((x) => x !== id) : [...choisis, id]);
  const libres = membres.filter((m) => !indispo?.(m));
  return (
    <fieldset class="choix-membres">
      <legend>Membres</legend>
      {toutCocher && (
        <div class="tout-cocher">
          <button type="button" class="lien-bouton" onClick={() => change(libres.map((m) => m.id))}>
            Tout cocher
          </button>
          <button type="button" class="lien-bouton" onClick={() => change([])}>
            Tout décocher
          </button>
        </div>
      )}
      {membres.map((m) => {
        const motif = indispo?.(m) ?? null;
        return (
          <label key={m.id} class={`choix-membre ${motif ? 'grise' : ''}`}>
            <input type="checkbox" checked={choisis.includes(m.id)} disabled={!!motif} onChange={() => bascule(m.id)} />
            <span>
              {m.name}
              {motif && <span class="discret"> · {motif}</span>}
              {m.removed && <span class="discret"> · retiré</span>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

// ------------------------------------------------------------------ formulaires

interface Base {
  g: string;
  auteur: Auteur;
  membres: Membre[];
  fermer: () => void;
}

function messageErreur(e: unknown): string {
  return e instanceof ErreurMembres ? e.message : messageRefus(e);
}

export function FormFamille({ g, auteur, membres, famille, fermer }: Base & { famille: Famille | null }) {
  const [nom, setNom] = useState(famille?.name ?? '');
  const [choisis, setChoisis] = useState<string[]>(famille ? membres.filter((m) => m.familyId === famille.id).map((m) => m.id) : []);
  const [referent, setReferent] = useState(famille?.referentId ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [suppr, setSuppr] = useState(false);

  // Membres proposés : non retirés (ou déjà dans cette famille).
  const proposes = membres.filter((m) => !m.removed || (famille && m.familyId === famille.id));
  const autre = (m: Membre) => {
    if (!m.familyId || m.familyId === famille?.id) return null;
    return 'déjà dans une autre famille';
  };
  const referentEffectif = choisis.includes(referent) ? referent : (choisis[0] ?? '');

  const valider = (e: Event) => {
    e.preventDefault();
    if (!db) return;
    try {
      const c = { name: nom, referentId: referentEffectif, memberIds: choisis };
      lancer(famille ? modifierFamille(db, g, auteur, famille, c, membres) : creerFamille(db, g, auteur, c, membres));
      fermer();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <form class="formulaire" onSubmit={valider}>
      <label>
        Nom de la famille
        <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={40} name="nom" autocomplete="off" />
      </label>
      <ChoixMembres membres={proposes} choisis={choisis} change={setChoisis} indispo={autre} />
      {choisis.length > 0 && (
        <label>
          Référent
          <select value={referentEffectif} onChange={(e) => setReferent(e.currentTarget.value)} name="referent">
            {choisis.map((id) => (
              <option key={id} value={id}>
                {membres.find((m) => m.id === id)?.name}
              </option>
            ))}
          </select>
          <span class="discret">Le référent paie et reçoit pour toute la famille.</span>
        </label>
      )}
      {erreur && <p class="erreur" role="alert">{erreur}</p>}
      <button class="bouton" type="submit">
        {famille ? 'Enregistrer' : 'Créer la famille'}
      </button>
      <button class="lien-bouton" type="button" onClick={fermer}>
        Annuler
      </button>
      {famille &&
        (!suppr ? (
          <button class="lien-bouton danger" type="button" onClick={() => setSuppr(true)}>
            Supprimer la famille
          </button>
        ) : (
          <>
            <p class="discret">Les membres de la famille seront détachés ; les soldes redeviennent individuels.</p>
            <button
              class="bouton danger"
              type="button"
              onClick={() => {
                if (db) lancer(supprimerFamille(db, g, auteur, famille, membres));
                fermer();
              }}
            >
              Confirmer la suppression
            </button>
          </>
        ))}
    </form>
  );
}

export function FormPreset({ g, auteur, membres, preset, fermer }: Base & { preset: Preset | null }) {
  const [nom, setNom] = useState(preset?.name ?? '');
  const [choisis, setChoisis] = useState<string[]>(preset?.memberIds ?? []);
  const [erreur, setErreur] = useState<string | null>(null);
  const [suppr, setSuppr] = useState(false);
  const proposes = membres.filter((m) => !m.removed || choisis.includes(m.id));

  const valider = (e: Event) => {
    e.preventDefault();
    if (!db) return;
    try {
      const c = { name: nom, memberIds: choisis };
      lancer(preset ? modifierPreset(db, g, auteur, preset, c) : creerPreset(db, g, auteur, c));
      fermer();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  return (
    <form class="formulaire" onSubmit={valider}>
      <label>
        Nom du groupe
        <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={40} name="nom" autocomplete="off" placeholder="Les cuisiniers" />
      </label>
      <ChoixMembres membres={proposes} choisis={choisis} change={setChoisis} toutCocher />
      {erreur && <p class="erreur" role="alert">{erreur}</p>}
      <button class="bouton" type="submit">
        {preset ? 'Enregistrer' : 'Créer le groupe'}
      </button>
      <button class="lien-bouton" type="button" onClick={fermer}>
        Annuler
      </button>
      {preset &&
        (!suppr ? (
          <button class="lien-bouton danger" type="button" onClick={() => setSuppr(true)}>
            Supprimer ce groupe
          </button>
        ) : (
          <button
            class="bouton danger"
            type="button"
            onClick={() => {
              if (db) lancer(supprimerPreset(db, g, auteur, preset));
              fermer();
            }}
          >
            Confirmer la suppression
          </button>
        ))}
    </form>
  );
}
