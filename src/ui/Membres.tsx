import { useEffect, useState } from 'preact/hooks';
import { collection, orderBy, query } from 'firebase/firestore';
import { db, uid } from '../data/firebase';
import { libellePresence } from '../data/dates';
import { aUnTelephone, retirerMembre, type Famille, type Membre, type Preset } from '../data/membres';
import type { Auteur } from '../data/write';
import { erreurEcriture, lancer } from './ecriture';
import { FormMembre } from './FormMembre';
import { FormFamille, FormPreset, ListeFamilles, ListePresets } from './Familles';
import { libellePart, useDocument, useRequete } from './outils';

interface GroupeDoc {
  name: string;
  organizers: string[];
  status: string;
}

type Onglet = 'membres' | 'familles' | 'groupes';
/** `undefined` : liste ; `null` : nouvel élément ; sinon identifiant de l'élément modifié. */
type Edition = undefined | { id: string | null };

/** Pour chaque membre : a-t-il un téléphone ? (lecture des codes, voir `aUnTelephone`). */
function useTelephones(g: string, ids: string[]): Record<string, boolean | null> {
  const [etat, setEtat] = useState<Record<string, boolean | null>>({});
  const cle = ids.join(',');
  useEffect(() => {
    if (!db || !uid.value || ids.length === 0) return;
    let actif = true;
    for (const id of ids) {
      aUnTelephone(db, g, id).then((r) => actif && setEtat((e) => (e[id] === r ? e : { ...e, [id]: r })));
    }
    return () => {
      actif = false;
    };
  }, [g, cle, uid.value]);
  return etat;
}

function CarteMembre({
  m,
  familles,
  moi,
  tel,
  actif,
  ouvrir,
}: {
  m: Membre;
  familles: Famille[];
  moi: string | null;
  tel: boolean | null | undefined;
  actif: boolean;
  ouvrir: () => void;
}) {
  const famille = m.familyId ? familles.find((f) => f.id === m.familyId) : undefined;
  const contenu = (
    <>
      <span class="ligne-membre">
        <strong>
          {m.name}
          {m.id === moi && <span class="discret"> (moi)</span>}
        </strong>
        <span class="discret">{libellePart(m.weightCenti)}</span>
      </span>
      <span class="discret">{libellePresence(m.periods)}</span>
      {famille && <span class="discret">Famille {famille.name}</span>}
      {tel !== undefined && tel !== null && (
        <span class={`discret tel ${tel ? 'avec' : 'sans'}`}>{tel ? 'a un téléphone' : 'sans téléphone'}</span>
      )}
    </>
  );
  return (
    <li>
      {actif ? (
        <button type="button" class="carte carte-lien carte-membre" onClick={ouvrir}>
          {contenu}
        </button>
      ) : (
        <div class="carte carte-membre">{contenu}</div>
      )}
    </li>
  );
}

/** `#/groupe/:g/membres` : membres, familles et groupes réutilisables. */
export function Membres({ params }: { params: { g: string } }) {
  const g = params.g;
  const u = uid.value;
  const groupe = useDocument<GroupeDoc>(`groups/${g}`);
  const telephone = useDocument<{ memberId: string | null }>(u ? `groups/${g}/devices/${u}` : null);
  const membres = useRequete<Membre>(u ? `membres-${g}` : null, () => query(collection(db!, 'groups', g, 'members'), orderBy('order')));
  const familles = useRequete<Famille>(u ? `familles-${g}` : null, () => query(collection(db!, 'groups', g, 'families')));
  const presets = useRequete<Preset>(u ? `presets-${g}` : null, () => query(collection(db!, 'groups', g, 'presets')));

  const [onglet, setOnglet] = useState<Onglet>('membres');
  const [edition, setEdition] = useState<Edition>(undefined);
  const [confirmer, setConfirmer] = useState<string | null>(null);

  const moi = telephone.data?.memberId ?? null;
  const gd = groupe.data;
  const tous = membres.data ?? [];
  const actifs = tous.filter((m) => !m.removed);
  const retires = tous.filter((m) => m.removed);
  const listeFamilles = (familles.data ?? []).filter((f) => !f.deleted);
  const listePresets = (presets.data ?? []).filter((p) => !p.deleted);
  const organisateur = !!gd && !!moi && gd.organizers.includes(moi);
  const peutEcrire = !!gd && !!moi && gd.status === 'ouvert';
  const auteur: Auteur | null = u && moi ? { memberId: moi, uid: u } : null;
  const tels = useTelephones(g, actifs.map((m) => m.id));

  if (groupe.refuse || telephone.data === null) {
    return (
      <main class="page">
        <p class="erreur">Vous n’avez pas accès à ce groupe</p>
        <a class="bouton secondaire" href="#/">Mes groupes</a>
      </main>
    );
  }

  const changerOnglet = (o: Onglet) => {
    setOnglet(o);
    setEdition(undefined);
  };
  const fermer = () => setEdition(undefined);
  const ordre = Math.max(-1, ...tous.map((m) => m.order)) + 1;
  const base = { g, auteur: auteur!, membres: tous };

  let contenu;
  if (!gd || !auteur || !db) {
    contenu = null;
  } else if (edition && onglet === 'membres') {
    const m = edition.id ? tous.find((x) => x.id === edition.id) : undefined;
    contenu = (
      <FormMembre
        key={edition.id ?? 'nouveau'}
        {...base}
        membre={m ?? null}
        ordre={ordre}
        organisateur={organisateur}
        moi={moi}
        fermer={fermer}
      />
    );
  } else if (edition && onglet === 'familles') {
    contenu = <FormFamille key={edition.id ?? 'nouvelle'} {...base} famille={listeFamilles.find((f) => f.id === edition.id) ?? null} fermer={fermer} />;
  } else if (edition && onglet === 'groupes') {
    contenu = <FormPreset key={edition.id ?? 'nouveau'} {...base} preset={listePresets.find((p) => p.id === edition.id) ?? null} fermer={fermer} />;
  } else if (onglet === 'familles') {
    contenu = <ListeFamilles familles={listeFamilles} membres={tous} peutEcrire={peutEcrire} ouvrir={(id) => setEdition({ id })} />;
  } else if (onglet === 'groupes') {
    contenu = <ListePresets presets={listePresets} membres={tous} peutEcrire={peutEcrire} ouvrir={(id) => setEdition({ id })} />;
  } else {
    contenu = (
      <>
        {peutEcrire && (
          <button class="bouton" type="button" onClick={() => setEdition({ id: null })}>
            Ajouter un membre
          </button>
        )}
        {gd.status !== 'ouvert' && <p class="info">Groupe clos : lecture seule.</p>}
        <ul class="liste" aria-label="Membres">
          {actifs.map((m) => (
            <CarteMembre
              key={m.id}
              m={m}
              familles={listeFamilles}
              moi={moi}
              tel={tels[m.id]}
              actif={peutEcrire}
              ouvrir={() => setEdition({ id: m.id })}
            />
          ))}
        </ul>
        {retires.length > 0 && (
          <details class="retires">
            <summary>Membres retirés ({retires.length})</summary>
            <ul class="liste" aria-label="Membres retirés">
              {retires.map((m) => (
                <li key={m.id} class="carte carte-membre grise">
                  <span class="ligne-membre">
                    <strong>{m.name}</strong>
                    <span class="discret">{libellePart(m.weightCenti)}</span>
                  </span>
                  <span class="discret">{libellePresence(m.periods)}</span>
                  {organisateur && peutEcrire && (
                    <button
                      type="button"
                      class="lien-bouton"
                      onClick={() => {
                        if (confirmer !== m.id) return setConfirmer(m.id);
                        setConfirmer(null);
                        lancer(retirerMembre(db!, g, auteur, m, false));
                      }}
                    >
                      {confirmer === m.id ? 'Confirmer le rétablissement' : 'Rétablir'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </>
    );
  }

  return (
    <main class="page">
      <a class="retour" href={`#/groupe/${g}`}>‹ {gd?.name ?? 'Groupe'}</a>
      <div class="onglets" role="tablist">
        {(
          [
            ['membres', 'Membres'],
            ['familles', 'Familles'],
            ['groupes', 'Groupes'],
          ] as const
        ).map(([id, nom]) => (
          <button key={id} type="button" role="tab" aria-selected={onglet === id} class="onglet" onClick={() => changerOnglet(id)}>
            {nom}
          </button>
        ))}
      </div>
      {erreurEcriture.value && (
        <p class="erreur" role="alert">
          {erreurEcriture.value}{' '}
          <button type="button" class="lien-bouton" onClick={() => (erreurEcriture.value = null)}>
            Fermer
          </button>
        </p>
      )}
      {contenu}
    </main>
  );
}
