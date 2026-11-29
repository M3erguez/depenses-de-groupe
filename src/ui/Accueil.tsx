import { useEffect, useState } from 'preact/hooks';
import { collection, query, Timestamp, where } from 'firebase/firestore';
import { db, etatConnexion, uid } from '../data/firebase';
import { compterNouveautes, enMs, texteNouveautes, type DocAudite } from '../data/historique';
import { lireVu, terminerVisites } from './nouveautes';
import { estStandalone, iphoneNonInstalle, useDocument, useEnLigne, useRequete } from './outils';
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
  if (ids.length === 0) return <p class="discret">Aucun groupe pour l’instant.</p>;
  return (
    <ul class="liste" aria-label="Mes groupes">
      {ids.map((id) => (
        <CarteGroupe key={id} id={id} />
      ))}
    </ul>
  );
}

export function Accueil() {
  const enLigne = useEnLigne();
  const [invite, setInvite] = useState<BeforeInstallPromptEvent | null>(null);

  // Retour à « Mes groupes » : la prochaine entrée dans un groupe est une nouvelle visite.
  useEffect(() => terminerVisites(), []);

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

      {!estStandalone() && invite && (
        <button class="bouton secondaire" type="button" onClick={installer}>
          Installer l’application
        </button>
      )}

      <p class="lien-discret">
        <a href="#/demo">Démonstration du calcul</a>
      </p>
    </main>
  );
}
