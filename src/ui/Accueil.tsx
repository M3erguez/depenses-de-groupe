import { useEffect, useState } from 'preact/hooks';
import { etatConnexion, uid } from '../data/firebase';
import { estStandalone, iphoneNonInstalle, useDocument, useEnLigne } from './outils';
import { InstructionsIphone } from './Rejoindre';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function CarteGroupe({ id }: { id: string }) {
  const { data, refuse } = useDocument<{ name: string }>(`groups/${id}`);
  if (refuse) return <li class="carte discret">Accès retiré</li>;
  return (
    <li>
      <a class="carte carte-lien" href={`#/groupe/${id}`}>
        {data?.name ?? '…'}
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
