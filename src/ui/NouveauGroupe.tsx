import { useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { db, uid } from '../data/firebase';
import { lirePart, pinValide } from '../data/codes';
import { creerGroupe, ErreurInscription, MSG_HORS_LIGNE_CREATION } from '../data/inscription';
import { ChampsCode } from './ChampsCode';

export function NouveauGroupe() {
  const [, naviguer] = useLocation();
  const [sejour, setSejour] = useState('');
  const [nom, setNom] = useState('');
  const [part, setPart] = useState('1');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  const valider = async (e: Event) => {
    e.preventDefault();
    setErreur(null);
    const weightCenti = lirePart(part);
    if (!sejour.trim()) return setErreur('Indiquez le nom du séjour');
    if (!nom.trim()) return setErreur('Indiquez votre nom');
    if (weightCenti === null) return setErreur('Part invalide (exemples : 1 ; 0,5)');
    if (!pinValide(pin)) return setErreur('Le code doit comporter 4 chiffres');
    if (pin !== pin2) return setErreur('Les deux codes sont différents');
    const u = uid.value;
    if (!db || !u || !navigator.onLine) return setErreur(MSG_HORS_LIGNE_CREATION);
    setEnvoi(true);
    try {
      const r = await creerGroupe(db, u, { nomSejour: sejour, nomOrganisateur: nom, pin, weightCenti });
      naviguer(`/groupe/${r.groupId}/inviter`, { replace: true });
    } catch (err) {
      console.warn(err);
      setErreur(err instanceof ErreurInscription ? err.message : 'Création impossible, réessayez');
      setEnvoi(false);
    }
  };

  return (
    <main class="page">
      <a class="retour" href="#/">‹ Mes groupes</a>
      <h1>Nouveau groupe</h1>
      <form class="formulaire" onSubmit={valider}>
        <label>
          Nom du séjour
          <input value={sejour} onInput={(e) => setSejour(e.currentTarget.value)} maxLength={60} placeholder="Vacances à Annecy" required />
        </label>
        <label>
          Votre nom
          <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={40} autocomplete="given-name" required />
        </label>
        <label>
          Votre part par défaut
          <input value={part} onInput={(e) => setPart(e.currentTarget.value)} inputMode="decimal" />
          <span class="discret">1 = une part entière ; 0,5 = une demi-part</span>
        </label>
        <ChampsCode pin={pin} pin2={pin2} setPin={setPin} setPin2={setPin2} creation />
        {erreur && <p class="erreur" role="alert">{erreur}</p>}
        <button class="bouton" type="submit" disabled={envoi}>
          {envoi ? 'Création…' : 'Créer le groupe'}
        </button>
      </form>
    </main>
  );
}
