import { useState } from 'preact/hooks';
import { collection, query } from 'firebase/firestore';
import { db } from '../data/firebase';
import { enMs } from '../data/historique';
import {
  ajouterOrganisateur,
  candidatsOrganisateur,
  changerLien,
  definirLienActif,
  definirOrganisateurs,
  demarrerSuppression,
  libelleVisite,
  messageErreurRoles,
  MSG_CONNEXION,
  nomConfirme,
  peutRetablirTelephone,
  purgerGroupe,
  reinitialiserCode,
  renommerSejour,
  retirerOrganisateur,
  revoquerTelephone,
  transmettreRole,
  type Progression,
} from '../data/roles';
import { lancer } from './ecriture';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';
import { useDocument, useEnLigne, useRequete } from './outils';

interface Telephone {
  id: string;
  memberId: string | null;
  revoked: boolean;
  lastSeenAt?: unknown;
}

interface Retour {
  texte: string;
  erreur: boolean;
}

/** Exécute une action d'organisateur : occupé / message de réussite ou d'erreur. */
function useAction() {
  const [occupe, setOccupe] = useState(false);
  const [retour, setRetour] = useState<Retour | null>(null);
  const executer = async (f: () => Promise<string | void>) => {
    setRetour(null);
    setOccupe(true);
    try {
      const texte = await f();
      if (texte) setRetour({ texte, erreur: false });
    } catch (e) {
      console.warn(e);
      setRetour({ texte: messageErreurRoles(e), erreur: true });
    } finally {
      setOccupe(false);
    }
  };
  return { occupe, retour, executer, effacer: () => setRetour(null) };
}

function Message({ retour }: { retour: Retour | null }) {
  if (!retour) return null;
  return (
    <p class={retour.erreur ? 'erreur' : 'info'} role={retour.erreur ? 'alert' : 'status'}>
      {retour.texte}
    </p>
  );
}

/** `#/groupe/:g/reglages` : réglages du groupe (visible de tous, actions d'organisateur réservées). */
export function Reglages({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="membres">
      {(d) => <ContenuReglages d={d} />}
    </PageGroupe>
  );
}

function ContenuReglages({ d }: { d: DonneesGroupe }) {
  const { g, groupe: gd, organisateur } = d;
  const enLigne = useEnLigne();
  if (!gd || !d.auteur || !db) return null;
  const suppression = gd.status === 'suppression';
  return (
    <>
      <a class="retour" href={`#/groupe/${g}/membres`}>
        ‹ Membres
      </a>
      <p class="discret">Réglages du groupe</p>
      {organisateur && !enLigne && (
        <p class="info" role="status" data-testid="reglages-hors-ligne">
          {MSG_CONNEXION} pour les réglages réservés aux organisateurs.
        </p>
      )}
      {!organisateur && <p class="discret">Les réglages marqués « organisateur » sont réservés aux organisateurs.</p>}
      {!suppression && (
        <>
          <Renommer d={d} />
          <Organisateurs d={d} enLigne={enLigne} />
          {organisateur && <Lien d={d} enLigne={enLigne} />}
          {organisateur && <Telephones d={d} enLigne={enLigne} />}
          {organisateur && <ReinitialiserCode d={d} enLigne={enLigne} />}
        </>
      )}
      {organisateur && <Suppression d={d} enLigne={enLigne} />}
    </>
  );
}

// ------------------------------------------------------------------ renommer

function Renommer({ d }: { d: DonneesGroupe }) {
  const gd = d.groupe!;
  const [nom, setNom] = useState(gd.name);
  const [retour, setRetour] = useState<Retour | null>(null);
  // Tous les membres identifiés tant que le séjour est ouvert ; l'organisateur aussi une fois clos.
  if (!(d.peutEcrire || (d.organisateur && gd.status === 'clos'))) return null;
  const envoyer = (e: Event) => {
    e.preventDefault();
    try {
      lancer(renommerSejour(db!, d.g, d.auteur!, gd, nom));
      setRetour({ texte: 'Nom enregistré', erreur: false });
    } catch (err) {
      setRetour({ texte: messageErreurRoles(err), erreur: true });
    }
  };
  return (
    <form class="carte formulaire" onSubmit={envoyer}>
      <label>
        Nom du séjour
        <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={60} name="nom-sejour" autocomplete="off" />
      </label>
      <Message retour={retour} />
      <button class="bouton secondaire" type="submit" disabled={nom.trim() === gd.name}>
        Renommer
      </button>
    </form>
  );
}

// ------------------------------------------------------------------ organisateurs

function Organisateurs({ d, enLigne }: { d: DonneesGroupe; enLigne: boolean }) {
  const gd = d.groupe!;
  const { occupe, retour, executer } = useAction();
  const [ajout, setAjout] = useState('');
  const [cible, setCible] = useState('');
  const [confirmer, setConfirmer] = useState<string | null>(null);
  const nomDe = (id: string) => d.membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const candidats = candidatsOrganisateur(d.membres, gd.organizers);
  const autres = d.membres.filter((m) => !m.removed && m.id !== d.moi);
  const ecrire = (organisateurs: string[], texte: string) =>
    executer(async () => {
      await definirOrganisateurs(db!, d.g, d.auteur!, gd, organisateurs);
      setConfirmer(null);
      setAjout('');
      setCible('');
      return texte;
    });
  const bloque = occupe || !enLigne;

  return (
    <div class="carte reglage" data-testid="carte-organisateurs">
      <p class="reglage-titre">{gd.organizers.length > 1 ? 'Organisateurs' : 'Organisateur'}</p>
      <ul class="liste-simple" aria-label="Organisateurs">
        {gd.organizers.map((id) => (
          <li key={id} class="ligne-reglage">
            <span>
              {nomDe(id)}
              {id === d.moi && <span class="discret"> (moi)</span>}
            </span>
            {d.organisateur && id !== d.moi && (
              <button
                type="button"
                class="lien-bouton"
                disabled={bloque}
                onClick={() => {
                  if (confirmer !== `retirer-${id}`) return setConfirmer(`retirer-${id}`);
                  ecrire(retirerOrganisateur(gd.organizers, id), `${nomDe(id)} n’est plus organisateur`);
                }}
              >
                {confirmer === `retirer-${id}` ? 'Confirmer le retrait du rôle' : 'Retirer le rôle'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {d.organisateur && (
        <>
          {candidats.length > 0 && (
            <div class="ligne-champ">
              <select aria-label="Nouveau co-organisateur" value={ajout} onChange={(e) => setAjout(e.currentTarget.value)}>
                <option value="">Ajouter un co-organisateur…</option>
                {candidats.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                class="bouton secondaire petit"
                type="button"
                disabled={bloque || !ajout}
                onClick={() => ecrire(ajouterOrganisateur(gd.organizers, ajout), `${nomDe(ajout)} est maintenant organisateur`)}
              >
                Ajouter
              </button>
            </div>
          )}
          {autres.length > 0 && (
            <div class="ligne-champ">
              <select aria-label="Transmettre mon rôle à" value={cible} onChange={(e) => setCible(e.currentTarget.value)}>
                <option value="">Transmettre mon rôle à…</option>
                {autres.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                class="bouton secondaire petit"
                type="button"
                disabled={bloque || !cible}
                onClick={() => {
                  if (confirmer !== 'transmettre') return setConfirmer('transmettre');
                  ecrire(transmettreRole(gd.organizers, d.moi!, cible), `Votre rôle a été transmis à ${nomDe(cible)}`);
                }}
              >
                {confirmer === 'transmettre' ? 'Confirmer' : 'Transmettre'}
              </button>
            </div>
          )}
        </>
      )}
      {/* Hors du bloc organisateur : le message reste visible quand on vient de perdre son rôle. */}
      <Message retour={retour} />
    </div>
  );
}

// ------------------------------------------------------------------ lien d'invitation

function Lien({ d, enLigne }: { d: DonneesGroupe; enLigne: boolean }) {
  const gd = d.groupe!;
  const invitation = useDocument<{ active: boolean }>(`invites/${gd.inviteCode}`);
  const { occupe, retour, executer } = useAction();
  const [confirmer, setConfirmer] = useState(false);
  const actif = invitation.data?.active === true;
  const connu = invitation.data !== undefined && invitation.data !== null;
  const bloque = occupe || !enLigne;
  return (
    <div class="carte reglage" data-testid="carte-lien">
      <p class="reglage-titre">Lien d’invitation</p>
      <p class="discret" data-testid="etat-lien">
        {!connu ? '…' : actif ? 'Le lien est actif : quiconque l’a peut rejoindre le groupe.' : 'Le lien est désactivé : personne ne peut rejoindre avec lui.'}
      </p>
      <p class="discret">Les téléphones déjà admis gardent leur accès.</p>
      {connu && (
        <button
          class="bouton secondaire"
          type="button"
          disabled={bloque}
          onClick={() =>
            executer(async () => {
              await definirLienActif(db!, gd.inviteCode, !actif);
              return actif ? 'Lien désactivé' : 'Lien réactivé';
            })
          }
        >
          {actif ? 'Désactiver le lien' : 'Réactiver le lien'}
        </button>
      )}
      <button
        class="bouton secondaire"
        type="button"
        disabled={bloque}
        onClick={() => {
          if (!confirmer) return setConfirmer(true);
          setConfirmer(false);
          executer(async () => {
            await changerLien(db!, d.g, d.auteur!, gd);
            return 'Nouveau lien créé : l’ancien ne fonctionne plus. Retrouvez le nouveau avec « Inviter » dans Membres.';
          });
        }}
      >
        {confirmer ? 'Confirmer : l’ancien lien ne marchera plus' : 'Changer le lien'}
      </button>
      <Message retour={retour} />
    </div>
  );
}

// ------------------------------------------------------------------ téléphones

function Telephones({ d, enLigne }: { d: DonneesGroupe; enLigne: boolean }) {
  const liste = useRequete<Telephone>(`devices-${d.g}`, () => query(collection(db!, 'groups', d.g, 'devices')));
  const { occupe, retour, executer } = useAction();
  const [confirmer, setConfirmer] = useState<string | null>(null);
  const tels = [...(liste.data ?? [])].sort((a, b) => (enMs(b.lastSeenAt) ?? 0) - (enMs(a.lastSeenAt) ?? 0));
  const nomDe = (id: string | null) => (id ? (d.membres.find((m) => m.id === id)?.name ?? 'membre inconnu') : 'Nom pas encore choisi');
  const bloque = occupe || !enLigne;
  return (
    <div class="carte reglage" data-testid="carte-telephones">
      <p class="reglage-titre">Téléphones du groupe</p>
      {liste.data === undefined && <p class="discret">…</p>}
      <ul class="liste-simple" aria-label="Téléphones">
        {tels.map((t) => {
          const moi = t.id === d.uid;
          return (
            <li key={t.id} class={`ligne-reglage ${t.revoked ? 'grise' : ''}`} data-testid="telephone">
              <span class="colonne">
                <strong>
                  {nomDe(t.memberId)}
                  {moi && <span class="discret"> (ce téléphone)</span>}
                </strong>
                <span class="discret">
                  {t.revoked ? 'Accès révoqué' : `Dernière visite : ${libelleVisite(enMs(t.lastSeenAt))}`}
                </span>
              </span>
              {!moi && t.revoked && !peutRetablirTelephone(d.membres, t.memberId) && (
                <span class="discret">Membre retiré : rétablissez-le dans Membres</span>
              )}
              {!moi && (!t.revoked || peutRetablirTelephone(d.membres, t.memberId)) && (
                <button
                  type="button"
                  class="lien-bouton"
                  disabled={bloque}
                  onClick={() => {
                    if (confirmer !== t.id) return setConfirmer(t.id);
                    setConfirmer(null);
                    executer(async () => {
                      await revoquerTelephone(db!, d.g, t.id, !t.revoked);
                      return t.revoked ? 'Téléphone rétabli' : 'Téléphone révoqué : il ne lit plus rien du groupe';
                    });
                  }}
                >
                  {confirmer === t.id ? (t.revoked ? 'Confirmer le rétablissement' : 'Confirmer la révocation') : t.revoked ? 'Rétablir ce téléphone' : 'Révoquer ce téléphone'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <Message retour={retour} />
    </div>
  );
}

// ------------------------------------------------------------------ code à 4 chiffres

function ReinitialiserCode({ d, enLigne }: { d: DonneesGroupe; enLigne: boolean }) {
  const { occupe, retour, executer } = useAction();
  const [membre, setMembre] = useState('');
  const [confirmer, setConfirmer] = useState(false);
  const actifs = d.membres.filter((m) => !m.removed);
  const nom = actifs.find((m) => m.id === membre)?.name ?? '';
  return (
    <div class="carte reglage" data-testid="carte-code">
      <p class="reglage-titre">Code à 4 chiffres</p>
      <p class="discret">
        Si un membre a oublié son code, réinitialisez-le. Ses téléphones déjà rattachés continuent de fonctionner ; la prochaine fois qu’il
        s’identifie sur un nouveau téléphone, il choisira un nouveau code.
      </p>
      <select
        aria-label="Membre dont réinitialiser le code"
        value={membre}
        onChange={(e) => {
          setMembre(e.currentTarget.value);
          setConfirmer(false);
        }}
      >
        <option value="">Choisir un membre…</option>
        {actifs.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <button
        class="bouton secondaire"
        type="button"
        disabled={occupe || !enLigne || !membre}
        onClick={() => {
          if (!confirmer) return setConfirmer(true);
          setConfirmer(false);
          executer(async () => {
            await reinitialiserCode(db!, d.g, membre);
            setMembre('');
            return `Code de ${nom} réinitialisé`;
          });
        }}
      >
        {confirmer ? `Confirmer pour ${nom}` : 'Réinitialiser le code'}
      </button>
      <Message retour={retour} />
    </div>
  );
}

// ------------------------------------------------------------------ suppression du groupe

function Suppression({ d, enLigne }: { d: DonneesGroupe; enLigne: boolean }) {
  const gd = d.groupe!;
  const [etape, setEtape] = useState<'repos' | 'confirmer'>('repos');
  const [saisie, setSaisie] = useState('');
  const [progression, setProgression] = useState<Progression | null>(null);
  const { occupe, retour, executer } = useAction();
  const enCours = gd.status === 'suppression';

  const purger = () =>
    executer(async () => {
      if (!enCours) await demarrerSuppression(db!, d.g, gd);
      await purgerGroupe(db!, d.g, d.uid!, setProgression);
      location.hash = '#/';
    });

  if (enCours) {
    return (
      <div class="carte reglage" data-testid="carte-suppression">
        <p class="reglage-titre">Suppression en cours</p>
        <p class="discret">La suppression du groupe a été commencée mais n’est pas terminée.</p>
        {progression && (
          <p class="info" role="status" data-testid="progression">
            {progression.etape} … {progression.supprimes} éléments supprimés
          </p>
        )}
        <button class="bouton danger" type="button" disabled={occupe || !enLigne} onClick={purger}>
          {occupe ? 'Suppression…' : 'Terminer la suppression'}
        </button>
        <Message retour={retour} />
      </div>
    );
  }
  return (
    <div class="carte reglage" data-testid="carte-suppression">
      <p class="reglage-titre">Supprimer le groupe</p>
      {etape === 'repos' ? (
        <>
          <p class="discret">Efface définitivement le séjour, ses dépenses et ses photos pour tout le monde. Pensez à exporter une sauvegarde avant.</p>
          <button class="bouton secondaire danger" type="button" disabled={!enLigne} onClick={() => setEtape('confirmer')}>
            Supprimer le groupe…
          </button>
        </>
      ) : (
        <>
          <p>
            Cette action est définitive. Pour confirmer, tapez le nom du séjour : <strong>{gd.name}</strong>
          </p>
          <input
            aria-label="Nom du séjour pour confirmer"
            value={saisie}
            onInput={(e) => setSaisie(e.currentTarget.value)}
            autocomplete="off"
            disabled={occupe}
          />
          {progression && (
            <p class="info" role="status" data-testid="progression">
              {progression.etape} … {progression.supprimes} éléments supprimés
            </p>
          )}
          <button class="bouton danger" type="button" disabled={occupe || !enLigne || !nomConfirme(saisie, gd.name)} onClick={purger}>
            {occupe ? 'Suppression…' : 'Supprimer définitivement'}
          </button>
          <button
            class="lien-bouton"
            type="button"
            disabled={occupe}
            onClick={() => {
              setEtape('repos');
              setSaisie('');
            }}
          >
            Annuler
          </button>
        </>
      )}
      <Message retour={retour} />
    </div>
  );
}
