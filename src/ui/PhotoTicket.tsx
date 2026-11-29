import { useEffect, useRef, useState } from 'preact/hooks';
import { db } from '../data/firebase';
import type { PhotoCompressee } from '../data/photo';
import { lireTicket } from '../data/tickets';
import { compresserPhoto } from './compression';

/** Choix du formulaire pour la photo (appliqué à l'enregistrement). */
export type ChoixPhoto = { etat: 'inchangee' } | { etat: 'retiree' } | { etat: 'nouvelle'; photo: PhotoCompressee };

export const PHOTO_INCHANGEE: ChoixPhoto = { etat: 'inchangee' };

/** Photo en plein écran : un toucher ferme ; le zoom par pincement est celui du navigateur. */
function Visionneuse({ url, fermer }: { url: string; fermer: () => void }) {
  useEffect(() => {
    const touche = (e: KeyboardEvent) => e.key === 'Escape' && fermer();
    window.addEventListener('keydown', touche);
    return () => window.removeEventListener('keydown', touche);
  }, [fermer]);
  return (
    <div class="visionneuse" role="dialog" aria-modal="true" aria-label="Photo du ticket" data-testid="visionneuse">
      <img src={url} alt="Photo du ticket" onClick={fermer} />
      <button type="button" class="bouton petit visionneuse-fermer" onClick={fermer}>
        Fermer
      </button>
    </div>
  );
}

interface Props {
  g: string;
  opId: string;
  /** La dépense enregistrée a déjà une photo. */
  existe: boolean;
  /** Peut-on changer la photo (groupe ouvert) ? */
  modifiable: boolean;
  choix: ChoixPhoto;
  onChoix: (c: ChoixPhoto) => void;
  /** Envoyé pendant la compression (le formulaire attend avant d'enregistrer). */
  onOccupe: (occupe: boolean) => void;
}

/** Champ facultatif « Photo du ticket » du formulaire de dépense. */
export function PhotoTicket({ g, opId, existe, modifiable, choix, onChoix, onOccupe }: Props) {
  const [message, setMessage] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [urlCharge, setUrlCharge] = useState<string | null>(null);
  const [urlNouvelle, setUrlNouvelle] = useState<string | null>(null);
  const [plein, setPlein] = useState(false);
  const refCamera = useRef<HTMLInputElement>(null);
  const refFichier = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const ancienneVisible = existe && choix.etat === 'inchangee';
  const url = choix.etat === 'nouvelle' ? urlNouvelle : urlCharge;
  const aUnePhoto = ancienneVisible || choix.etat === 'nouvelle';

  const voir = async () => {
    setMessage('');
    if (url) {
      setPlein(true);
      return;
    }
    if (!db) return;
    setOccupe(true);
    try {
      const t = await lireTicket(db, g, opId);
      if (!t) {
        setMessage('Photo introuvable.');
        return;
      }
      const u = URL.createObjectURL(t.blob);
      urls.current.push(u);
      setUrlCharge(u);
      setPlein(true);
    } catch {
      setMessage('Photo indisponible : elle n’a pas encore été ouverte sur ce téléphone et il n’y a pas de connexion.');
    } finally {
      setOccupe(false);
    }
  };

  const choisi = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const fichier = input.files?.[0];
    input.value = '';
    if (!fichier) return;
    setMessage('');
    setOccupe(true);
    onOccupe(true);
    try {
      const photo = await compresserPhoto(fichier);
      const u = URL.createObjectURL(new Blob([photo.octets as BlobPart], { type: photo.mime }));
      urls.current.push(u);
      setUrlNouvelle(u);
      onChoix({ etat: 'nouvelle', photo });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Photo impossible à préparer.');
    } finally {
      setOccupe(false);
      onOccupe(false);
    }
  };

  // Groupe clos (ou lecture seule) : on peut seulement regarder la photo.
  if (!modifiable) {
    if (!existe) return null;
    return (
      <fieldset class="choix-membres champ-photo">
        <legend>Photo du ticket</legend>
        <div class="puces">
          <button type="button" class="puce" onClick={voir} disabled={occupe}>
            {occupe ? 'Chargement…' : 'Voir la photo'}
          </button>
        </div>
        {message && (
          <p class="erreur" role="status">
            {message}
          </p>
        )}
        {plein && url && <Visionneuse url={url} fermer={() => setPlein(false)} />}
      </fieldset>
    );
  }

  return (
    <fieldset class="choix-membres champ-photo">
      <legend>Photo du ticket (facultatif)</legend>
      {choix.etat === 'nouvelle' && urlNouvelle && (
        <button type="button" class="miniature" onClick={() => setPlein(true)} aria-label="Agrandir la photo">
          <img src={urlNouvelle} alt="Aperçu du ticket" data-testid="apercu-photo" />
        </button>
      )}
      {ancienneVisible && urlCharge && (
        <button type="button" class="miniature" onClick={() => setPlein(true)} aria-label="Agrandir la photo">
          <img src={urlCharge} alt="Ticket enregistré" />
        </button>
      )}
      <div class="puces">
        {ancienneVisible && !urlCharge && (
          <button type="button" class="puce" onClick={voir} disabled={occupe}>
            Voir la photo
          </button>
        )}
        <button type="button" class="puce" onClick={() => refCamera.current?.click()} disabled={occupe}>
          Prendre une photo
        </button>
        <button type="button" class="puce" onClick={() => refFichier.current?.click()} disabled={occupe}>
          Choisir une image
        </button>
        {aUnePhoto && (
          <button type="button" class="lien-bouton" onClick={() => onChoix(existe ? { etat: 'retiree' } : PHOTO_INCHANGEE)} disabled={occupe}>
            Retirer la photo
          </button>
        )}
        {choix.etat === 'retiree' && existe && (
          <button type="button" class="lien-bouton" onClick={() => onChoix(PHOTO_INCHANGEE)}>
            Garder la photo
          </button>
        )}
      </div>
      <input ref={refCamera} type="file" accept="image/*" capture="environment" hidden data-testid="photo-camera" onChange={choisi} />
      <input ref={refFichier} type="file" accept="image/*" hidden data-testid="photo-fichier" onChange={choisi} />
      {occupe && (
        <p class="discret" role="status">
          Préparation de la photo…
        </p>
      )}
      {message && (
        <p class="erreur" role="alert">
          {message}
        </p>
      )}
      {plein && url && <Visionneuse url={url} fermer={() => setPlein(false)} />}
    </fieldset>
  );
}
