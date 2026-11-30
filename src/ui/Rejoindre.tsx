import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { db, etatConnexion, uid } from '../data/firebase';
import { formaterCode, normaliserCode } from '../data/codes';
import { ErreurInscription, MSG_HORS_LIGNE, rejoindre } from '../data/inscription';
import { copier, iphoneNonInstalle } from './outils';

/**
 * iPhone hors mode installé (architecture §1, piège 1) : Safari et l'app installée
 * n'ont pas le même stockage. On n'inscrit rien : on explique comment installer
 * et on donne le code à taper dans l'app.
 */
export function InstructionsIphone({ code }: { code?: string }) {
  const [copie, setCopie] = useState(false);
  return (
    <div class="carte instructions">
      <p>
        <strong>Ajoutez d’abord l’app à l’écran d’accueil :</strong>
      </p>
      <ol>
        <li>
          Touchez <strong>Partager</strong> (le carré avec une flèche vers le haut)
        </li>
        <li>
          Choisissez <strong>Sur l’écran d’accueil</strong>, puis <strong>Ajouter</strong>
        </li>
        <li>Ouvrez l’app depuis l’écran d’accueil</li>
        {code ? (
          <li>
            Touchez <strong>Rejoindre un groupe</strong> et tapez ce code :
          </li>
        ) : (
          <li>Créez ou rejoignez votre groupe depuis l’app</li>
        )}
      </ol>
      {code && (
        <>
          <p class="code-invitation" data-testid="code-iphone">
            {formaterCode(code)}
          </p>
          <button
            class="bouton secondaire"
            type="button"
            onClick={async () => setCopie(await copier(formaterCode(code)))}
          >
            {copie ? 'Code copié' : 'Copier le code'}
          </button>
          <p class="discret">Retenez ce code : l’app installée ne voit pas ce lien.</p>
        </>
      )}
    </div>
  );
}

/** `#/rejoindre/CODE` : lien d'invitation. */
export function RejoindreLien({ params }: { params: { code: string } }) {
  const code = normaliserCode(decodeURIComponent(params.code));
  if (!code) {
    return (
      <main class="page">
        <p class="erreur" role="alert">Code d’invitation incorrect</p>
        <a class="bouton secondaire" href="#/rejoindre">
          Saisir le code
        </a>
      </main>
    );
  }
  if (iphoneNonInstalle()) {
    return (
      <main class="page">
        <h1>Rejoindre un groupe</h1>
        <InstructionsIphone code={code} />
      </main>
    );
  }
  return <Inscription code={code} />;
}

function Inscription({ code }: { code: string }) {
  const [, naviguer] = useLocation();
  const [erreur, setErreur] = useState<string | null>(null);
  const [essai, setEssai] = useState(0);
  const u = uid.value;
  const connexion = etatConnexion.value;

  useEffect(() => {
    setErreur(null);
    if (connexion === 'echec' || !navigator.onLine) {
      setErreur(MSG_HORS_LIGNE);
      return;
    }
    if (!db || !u) return;
    let actif = true;
    rejoindre(db, u, code)
      .then((r) => {
        if (!actif) return;
        naviguer(r.memberId ? `/groupe/${r.groupId}` : `/groupe/${r.groupId}/nom`, { replace: true });
      })
      .catch((e) => {
        console.warn(e);
        if (actif) setErreur(e instanceof ErreurInscription ? e.message : 'Impossible de rejoindre le groupe, réessayez');
      });
    return () => {
      actif = false;
    };
  }, [u, connexion, code, essai]);

  return (
    <main class="page">
      <h1>Rejoindre un groupe</h1>
      {!erreur && <p class="discret">Connexion au groupe…</p>}
      {erreur && (
        <>
          <p class="erreur" role="alert">
            {erreur}
          </p>
          <button class="bouton" type="button" onClick={() => setEssai((n) => n + 1)}>
            Réessayer
          </button>
          <a class="bouton secondaire" href="#/">
            Mes groupes
          </a>
        </>
      )}
    </main>
  );
}

/** `#/rejoindre` : saisie ou collage du code (notamment dans l'app installée sur iPhone). */
export function SaisirCode() {
  const [, naviguer] = useLocation();
  const [saisie, setSaisie] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const pressePapiers = typeof navigator.clipboard?.readText === 'function';

  const valider = (e: Event) => {
    e.preventDefault();
    const code = normaliserCode(saisie);
    if (!code) return setErreur('Code d’invitation incorrect (10 caractères, par exemple ABCDE-FGHJK)');
    naviguer(`/rejoindre/${code}`);
  };

  const coller = async () => {
    try {
      setSaisie(await navigator.clipboard.readText());
      setErreur(null);
    } catch {
      setErreur('Collage impossible : tapez le code');
    }
  };

  return (
    <main class="page">
      <a class="retour" href="#/">‹ Mes groupes</a>
      <h1>Rejoindre un groupe</h1>
      <form class="formulaire" onSubmit={valider}>
        <label>
          Code d’invitation
          <input
            class="champ-invitation"
            value={saisie}
            onInput={(e) => setSaisie(e.currentTarget.value)}
            placeholder="XXXXX-XXXXX"
            autocapitalize="characters"
            autocomplete="off"
            spellcheck={false}
            name="code"
          />
        </label>
        {pressePapiers && (
          <button class="bouton secondaire" type="button" onClick={coller}>
            Coller
          </button>
        )}
        {erreur && <p class="erreur" role="alert">{erreur}</p>}
        <button class="bouton" type="submit">
          Rejoindre
        </button>
      </form>
    </main>
  );
}
