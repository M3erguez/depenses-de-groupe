import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { collection, doc, getDocFromServer, orderBy, query } from 'firebase/firestore';
import { db, uid } from '../data/firebase';
import { pinValide } from '../data/codes';
import {
  ajouterMoi,
  ErreurInscription,
  etatCode,
  messageAjoutImpossible,
  MSG_HORS_LIGNE,
  rattacherAvecCode,
  rattacherNouveauCode,
} from '../data/inscription';
import { ChampsCode } from './ChampsCode';
import { useDocument, useRequete } from './outils';

interface Membre {
  name: string;
  removed: boolean;
  order: number;
}

const NOUVEAU = '__nouveau__';

/** `#/groupe/:g/nom` : choisir son nom dans la liste, puis créer ou saisir son code. */
export function ChoisirNom({ params }: { params: { g: string } }) {
  const g = params.g;
  const [, naviguer] = useLocation();
  const u = uid.value;
  const groupe = useDocument<{ name: string; status?: string }>(`groups/${g}`);
  const telephone = useDocument<{ memberId: string | null }>(u ? `groups/${g}/devices/${u}` : null);
  const membres = useRequete<Membre>(u ? `membres-${g}` : null, () =>
    query(collection(db!, 'groups', g, 'members'), orderBy('order')),
  );

  const [choix, setChoix] = useState<string | null>(null);
  const [mode, setMode] = useState<'a-creer' | 'a-saisir' | null>(null);
  const [nom, setNom] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  // Déjà rattaché (code demandé une seule fois par téléphone).
  // (On ignore l'état local non confirmé : un code incorrect est d'abord appliqué localement puis annulé.)
  const rattache = !telephone.enAttente && !envoi && !!telephone.data?.memberId;
  useEffect(() => {
    if (rattache) naviguer(`/groupe/${g}`, { replace: true });
  }, [rattache]);

  const choisir = async (id: string) => {
    setChoix(id);
    setMode(null);
    setPin('');
    setPin2('');
    setErreur(null);
    if (id === NOUVEAU) {
      // Statut pas encore lu (chargement en cours) : on le demande au serveur plutôt que de supposer « ouvert ».
      let statut = groupe.data?.status;
      if (groupe.data === undefined && db && navigator.onLine) {
        try {
          statut = (await getDocFromServer(doc(db, 'groups', g))).data()?.status as string | undefined;
        } catch {
          /* statut inconnu : les règles refuseront l'ajout et le message sera alors affiché */
        }
      }
      const bloque = messageAjoutImpossible(statut);
      if (bloque) return setErreur(bloque);
      return setMode('a-creer');
    }
    if (!db || !navigator.onLine) return setErreur(MSG_HORS_LIGNE);
    try {
      setMode(await etatCode(db, g, id));
    } catch (e) {
      setErreur(e instanceof ErreurInscription ? e.message : 'Vérification impossible, réessayez');
    }
  };

  const valider = async (e: Event) => {
    e.preventDefault();
    setErreur(null);
    if (!db || !u || !choix || !mode) return;
    if (choix === NOUVEAU && !nom.trim()) return setErreur('Indiquez votre nom');
    if (!pinValide(pin)) return setErreur('Le code doit comporter 4 chiffres');
    if (mode === 'a-creer' && pin !== pin2) return setErreur('Les deux codes sont différents');
    if (!navigator.onLine) return setErreur(MSG_HORS_LIGNE);
    setEnvoi(true);
    try {
      if (choix === NOUVEAU) {
        const ordre = Math.max(0, ...(membres.data ?? []).map((m) => m.order + 1));
        await ajouterMoi(db, u, g, nom, pin, ordre);
      } else if (mode === 'a-creer') {
        await rattacherNouveauCode(db, u, g, choix, pin);
      } else {
        await rattacherAvecCode(db, u, g, choix, pin);
      }
      naviguer(`/groupe/${g}`, { replace: true });
    } catch (err) {
      console.warn(err);
      setErreur(err instanceof ErreurInscription ? err.message : 'Enregistrement impossible, réessayez');
      if (err instanceof ErreurInscription && err.message.includes('saisissez')) setMode('a-saisir');
      setPin('');
      setPin2('');
      setEnvoi(false);
    }
  };

  if (groupe.refuse || telephone.data === null) {
    return (
      <main class="page">
        <p class="erreur">Vous n’avez pas accès à ce groupe</p>
        <a class="bouton secondaire" href="#/">Mes groupes</a>
      </main>
    );
  }

  const liste = (membres.data ?? []).filter((m) => !m.removed);

  return (
    <main class="page">
      <a class="retour" href="#/">‹ Mes groupes</a>
      <h1>{groupe.data?.name ?? '…'}</h1>
      <p>Qui êtes-vous ?</p>
      <ul class="liste choix" role="radiogroup" aria-label="Liste des membres du groupe">
        {liste.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              role="radio"
              aria-checked={choix === m.id}
              class={`carte carte-lien ${choix === m.id ? 'choisi' : ''}`}
              onClick={() => choisir(m.id)}
            >
              {m.name}
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            role="radio"
            aria-checked={choix === NOUVEAU}
            class={`carte carte-lien discret-fort ${choix === NOUVEAU ? 'choisi' : ''}`}
            onClick={() => choisir(NOUVEAU)}
          >
            Je ne suis pas dans la liste
          </button>
        </li>
      </ul>

      {choix && mode && (
        <form class="formulaire" onSubmit={valider}>
          {choix === NOUVEAU && (
            <label>
              Votre nom
              <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={40} name="nom" />
            </label>
          )}
          <ChampsCode pin={pin} pin2={pin2} setPin={setPin} setPin2={setPin2} creation={mode === 'a-creer'} />
          {erreur && <p class="erreur" role="alert">{erreur}</p>}
          <button class="bouton" type="submit" disabled={envoi}>
            {envoi ? 'Enregistrement…' : 'Valider'}
          </button>
        </form>
      )}
      {(!choix || !mode) && erreur && <p class="erreur" role="alert">{erreur}</p>}
    </main>
  );
}
