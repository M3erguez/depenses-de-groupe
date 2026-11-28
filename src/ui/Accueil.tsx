import { useEffect, useState } from 'preact/hooks';
import { etatConnexion } from '../data/firebase';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function useEnLigne(): boolean {
  const [enLigne, setEnLigne] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setEnLigne(true);
    const off = () => setEnLigne(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return enLigne;
}

export function estStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function estIphone(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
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

  const connexion = etatConnexion.value;
  const standalone = estStandalone();

  return (
    <main class="page">
      <h1>Dépenses de groupe</h1>

      <ul class="etats" aria-label="État de l’application">
        <li>
          <span class={`pastille ${enLigne ? 'ok' : 'warn'}`} aria-hidden="true" />
          {enLigne ? 'En ligne' : 'Hors ligne'}
        </li>
        <li>
          <span
            class={`pastille ${connexion === 'connecte' ? 'ok' : connexion === 'echec' ? 'warn' : ''}`}
            aria-hidden="true"
          />
          {connexion === 'connecte' && 'Connecté (anonyme)'}
          {connexion === 'en-cours' && 'Connexion en cours…'}
          {connexion === 'echec' && 'Non connecté'}
        </li>
      </ul>

      {connexion === 'echec' && <p class="discret">Connexion au serveur impossible</p>}

      {!standalone && invite && (
        <button class="bouton" type="button" onClick={installer}>
          Installer l’application
        </button>
      )}
      {!standalone && !invite && estIphone() && (
        <p class="aide">Dans Safari : Partager → Sur l’écran d’accueil</p>
      )}

      <p class="lien-discret">
        <a href="#/demo">Démonstration du calcul</a>
      </p>
    </main>
  );
}
