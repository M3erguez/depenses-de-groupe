import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { collection, query, Timestamp, where } from 'firebase/firestore';
import { db, etatConnexion, uid } from '../data/firebase';
import { compterNouveautes, enMs, texteNouveautes, type DocAudite } from '../data/historique';
import { cloreDemarrage, DELAI_CONFIRMATION_MS, decisionRedirection, lireDernierGroupe, oublierDernierGroupe, redirectionDemarragePermise } from './dernierGroupe';
import { lireVu, terminerVisites } from './nouveautes';
import { estIphone, estStandalone, iphoneNonInstalle, useDocument, useEnLigne, useRequete } from './outils';
import { InstructionsIphone } from './Rejoindre';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Nouveautés d'un groupe depuis la dernière visite : seuls les documents modifiés après ce repère
 * sont lus (`where('updatedAt', '>', …)`), puis on écarte ceux modifiés par ce téléphone.
 */
function useNouveautes(g: string): number {
  const u = uid.value;
  const local = lireVu(g);
  const tel = useDocument<{ lastSeenAt?: unknown }>(u && local === null ? `groups/${g}/devices/${u}` : null);
  const depuis = local ?? enMs(tel.data?.lastSeenAt);
  const cle = (c: string) => (u && depuis !== null ? `${c}-${g}-${depuis}` : null);
  const requete = (c: string) => () => query(collection(db!, 'groups', g, c), where('updatedAt', '>', Timestamp.fromMillis(depuis!)));
  const ops = useRequete<DocAudite>(cle('operations'), requete('operations'));
  const membres = useRequete<DocAudite>(cle('members'), requete('members'));
  const familles = useRequete<DocAudite>(cle('families'), requete('families'));
  const presets = useRequete<DocAudite>(cle('presets'), requete('presets'));
  const docs = [ops, membres, familles, presets].flatMap((l) => l.data ?? []);
  return compterNouveautes(docs, depuis, u);
}

function CarteGroupe({ id }: { id: string }) {
  const { data, refuse } = useDocument<{ name: string }>(`groups/${id}`);
  const n = useNouveautes(id);
  if (refuse) return <li class="carte discret">Accès retiré</li>;
  return (
    <li>
      <a class="carte carte-lien carte-groupe" href={`#/groupe/${id}`}>
        <span>{data?.name ?? '…'}</span>
        {n > 0 && (
          <span class="nouveautes" data-testid="nouveautes">
            {texteNouveautes(n)}
          </span>
        )}
      </a>
    </li>
  );
}

function MesGroupes() {
  const u = uid.value;
  const { data } = useDocument<{ groups?: string[] }>(u ? `users/${u}` : null);
  if (!u || data === undefined) return null;
  const ids = [...(data?.groups ?? [])].reverse();
  if (ids.length === 0)
    return (
      <p class="discret">
        Aucun groupe pour l’instant. Touchez « Créer un groupe » pour un nouveau séjour, ou « Rejoindre un groupe » si l’on vous a envoyé un lien ou un code.
      </p>
    );
  return (
    <ul class="liste" aria-label="Mes groupes">
      {ids.map((id) => (
        <CarteGroupe key={id} id={id} />
      ))}
    </ul>
  );
}

/**
 * Au démarrage de l'app sur l'accueil : retourne directement au dernier groupe utilisé (onglet
 * Dépenses), s'il est toujours accessible. N'agit jamais après une navigation (« ‹ Mes groupes »).
 * L'accueil reste affiché pendant la lecture (données du cache hors ligne), sans écran blanc.
 */
function RedirectionDemarrage() {
  const [, naviguer] = useLocation();
  const u = uid.value;
  const [dernier] = useState(() => (redirectionDemarragePermise() ? lireDernierGroupe() : null));
  const actif = !!dernier && redirectionDemarragePermise();
  const utilisateur = useDocument<{ groups?: string[] }>(actif && u ? `users/${u}` : null);
  const groupe = useDocument<{ status?: string }>(actif && u ? `groups/${dernier}` : null);
  const telephone = useDocument<{ revoked?: boolean }>(actif && u ? `groups/${dernier}/devices/${u}` : null);
  const enLigne = useEnLigne();
  const [delaiEcoule, setDelaiEcoule] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDelaiEcoule(true), DELAI_CONFIRMATION_MS);
    return () => clearTimeout(t);
  }, []);
  const confirmerSurServeur = enLigne && !delaiEcoule;
  const decision = actif ? decisionRedirection({ dernier, utilisateur, groupe, telephone, confirmerSurServeur }) : 'rien';
  useEffect(() => {
    if (!actif || !redirectionDemarragePermise()) return;
    if (decision === 'aller') {
      cloreDemarrage();
      naviguer(`/groupe/${dernier}`, { replace: true });
    } else if (decision === 'oublier') {
      cloreDemarrage();
      oublierDernierGroupe(dernier!);
    }
  }, [decision]);
  return null;
}

export function Accueil() {
  const enLigne = useEnLigne();
  const [invite, setInvite] = useState<BeforeInstallPromptEvent | null>(null);
  // Réactif : l’aide disparaît dès que l’app tourne depuis l’écran d’accueil.
  const [installee, setInstallee] = useState(() => estStandalone());

  // Retour à « Mes groupes » : la prochaine entrée dans un groupe est une nouvelle visite.
  useEffect(() => terminerVisites(), []);

  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const majInstallee = () => setInstallee(estStandalone());
    const fin = () => {
      setInvite(null);
      majInstallee();
    };
    media.addEventListener('change', majInstallee);
    window.addEventListener('appinstalled', fin);
    return () => {
      media.removeEventListener('change', majInstallee);
      window.removeEventListener('appinstalled', fin);
    };
  }, []);

  useEffect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      setInvite(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);

  const installer = async () => {
    if (!invite) return;
    await invite.prompt();
    await invite.userChoice;
    setInvite(null);
  };

  // iPhone dans Safari : l'app installée a un autre stockage ; on n'inscrit rien ici.
  if (iphoneNonInstalle()) {
    return (
      <main class="page">
        <h1>Dépenses de groupe</h1>
        <InstructionsIphone />
      </main>
    );
  }

  const connexion = etatConnexion.value;

  return (
    <main class="page">
      <RedirectionDemarrage />
      <h1>Mes groupes</h1>

      {!enLigne && <p class="info">Hors ligne</p>}
      {enLigne && connexion === 'echec' && <p class="info">Connexion au serveur impossible</p>}

      <MesGroupes />

      <div class="actions">
        <a class="bouton" href="#/nouveau">
          Créer un groupe
        </a>
        <a class="bouton secondaire" href="#/rejoindre">
          Rejoindre un groupe
        </a>
      </div>

      {!installee && !estIphone() && (invite || navigator.maxTouchPoints > 0) && (
        <section class="carte aide-installation" aria-label="Installer l’application">
          {invite ? (
            <>
              <p>
                <strong>Ajoutez l’app à votre écran d’accueil</strong> pour l’ouvrir comme une application.
              </p>
              <button class="bouton secondaire" type="button" onClick={installer}>
                Installer l’application
              </button>
            </>
          ) : (
            <>
              <p>
                <strong>Ajoutez l’app à votre écran d’accueil :</strong>
              </p>
              <ol>
                <li>Ouvrez le menu de votre navigateur (les trois points, en haut à droite).</li>
                <li>Touchez « Installer l’application » ou « Ajouter à l’écran d’accueil ».</li>
              </ol>
            </>
          )}
        </section>
      )}

      <p class="lien-discret">
        <a href="#/demo">Démonstration du calcul</a>
      </p>
    </main>
  );
}
