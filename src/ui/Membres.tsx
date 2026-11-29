import { useEffect, useState } from 'preact/hooks';
import { db, uid } from '../data/firebase';
import { libellePresence } from '../data/dates';
import { aUnTelephone, type Famille, type Membre } from '../data/membres';
import { messageErreurRoles, retablirMembreEtTelephones } from '../data/roles';
import { FormMembre } from './FormMembre';
import { FormFamille, FormPreset, ListeFamilles, ListePresets } from './Familles';
import { libellePart } from './outils';
import { Inviter, PageGroupe, type DonneesGroupe } from './PageGroupe';
import { useDocument } from './outils';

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
  organisateur,
  ouvrir,
}: {
  m: Membre;
  familles: Famille[];
  moi: string | null;
  organisateur: boolean;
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
      {organisateur && <span class="badge-org">Organisateur</span>}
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

/**
 * `#/groupe/:g/membres` : membres, familles et groupes réutilisables, et « Inviter ».
 * `#/groupe/:g/inviter` (après la création du groupe) : même écran, fenêtre d'invitation ouverte.
 */
export function Membres({ params, inviter = false }: { params: { g: string }; inviter?: boolean }) {
  return (
    <PageGroupe g={params.g} onglet="membres">
      {(d) => <ContenuMembres d={d} inviter={inviter} />}
    </PageGroupe>
  );
}

function ContenuMembres({ d, inviter }: { d: DonneesGroupe; inviter: boolean }) {
  const { g, groupe: gd, moi, auteur, peutEcrire, membres: tous, familles: listeFamilles, presets: listePresets } = d;

  const [onglet, setOnglet] = useState<Onglet>('membres');
  const [editionDemandee, setEdition] = useState<Edition>(undefined);
  // Séjour clôturé (ou téléphone sans nom) pendant qu'un formulaire est ouvert : il se referme.
  const edition = peutEcrire ? editionDemandee : undefined;
  const [confirmer, setConfirmer] = useState<string | null>(null);
  const [invitation, setInvitation] = useState(inviter);
  const [erreurRetablir, setErreurRetablir] = useState<string | null>(null);
  const lien = useDocument<{ active: boolean }>(gd?.inviteCode ? `invites/${gd.inviteCode}` : null);

  const actifs = tous.filter((m) => !m.removed);
  const retires = tous.filter((m) => m.removed);
  const organisateur = !!gd && !!moi && gd.organizers.includes(moi);
  const tels = useTelephones(g, actifs.map((m) => m.id));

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
        organisateurs={gd.organizers}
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
        {gd && invitation && <Inviter nom={gd.name} code={gd.inviteCode} desactive={lien.data?.active === false} fermer={() => setInvitation(false)} />}
        {peutEcrire && (
          <button class="bouton" type="button" onClick={() => setEdition({ id: null })}>
            Ajouter un membre
          </button>
        )}
        {gd && !invitation && peutEcrire && (
          <button class="bouton secondaire" type="button" onClick={() => setInvitation(true)}>
            Inviter
          </button>
        )}
        <ul class="liste" aria-label="Membres">
          {actifs.map((m) => (
            <CarteMembre
              key={m.id}
              m={m}
              familles={listeFamilles}
              moi={moi}
              tel={tels[m.id]}
              organisateur={!!gd?.organizers.includes(m.id)}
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
                      onClick={async () => {
                        if (confirmer !== m.id) return setConfirmer(m.id);
                        setConfirmer(null);
                        setErreurRetablir(null);
                        try {
                          await retablirMembreEtTelephones(db!, g, auteur, m);
                        } catch (e) {
                          setErreurRetablir(messageErreurRoles(e));
                        }
                      }}
                    >
                      {confirmer === m.id ? 'Confirmer le rétablissement' : 'Rétablir'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {erreurRetablir && <p class="erreur" role="alert">{erreurRetablir}</p>}
          </details>
        )}
        <a class="bouton secondaire" href={`#/groupe/${g}/reglages`}>
          Réglages du groupe
        </a>
      </>
    );
  }

  return (
    <>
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
      {contenu}
    </>
  );
}
