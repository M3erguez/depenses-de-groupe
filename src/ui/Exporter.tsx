import { useEffect, useMemo, useState } from 'preact/hooks';
import { db } from '../data/firebase';
import { estimerPhotos, formaterTaille, nomFichierPdf, photosParDefaut, preparerPdf } from '../export/donnees';
import { lienFichier, partagerFichier, peutPartagerFichier } from '../export/fichier';
import { creerSauvegarde } from '../export/sauvegarde';
import { estIphone } from './outils';
import type { DonneesGroupe } from './PageGroupe';

type Etat =
  | { phase: 'ferme' }
  | { phase: 'choix' }
  | { phase: 'preparation'; quoi: 'pdf' | 'json' }
  | { phase: 'pret'; quoi: 'pdf' | 'json'; fichier: File; url: string; note: string | null }
  | { phase: 'erreur'; message: string };

/**
 * Bouton « Exporter » (tous les membres, séjour ouvert ou clos) : PDF du séjour ou sauvegarde complète.
 * Le fichier est préparé, puis remis par un clic (partage natif, téléchargement ou ouverture).
 */
export function Exporter({ d }: { d: DonneesGroupe }) {
  const [etat, setEtat] = useState<Etat>({ phase: 'ferme' });
  const [message, setMessage] = useState<string | null>(null);
  const nbPhotos = useMemo(() => d.operations.filter((o) => o.hasReceipt).length, [d.operations]);
  const [photos, setPhotos] = useState<boolean | null>(null);
  const avecPhotos = photos ?? photosParDefaut(nbPhotos);

  // Libère le lien du fichier prêt quand on le remplace ou qu'on quitte l'écran.
  useEffect(() => {
    if (etat.phase !== 'pret') return;
    const url = etat.url;
    return () => URL.revokeObjectURL(url);
  }, [etat.phase === 'pret' ? etat.url : null]);

  if (!d.groupe) return null;
  const groupe = d.groupe;

  const fermer = () => {
    setEtat({ phase: 'ferme' });
    setMessage(null);
  };
  const pret = (quoi: 'pdf' | 'json', fichier: File, note: string | null) => setEtat({ phase: 'pret', quoi, fichier, url: lienFichier(fichier), note });
  const echec = (e: unknown) => {
    console.warn('Export impossible :', e);
    setEtat({ phase: 'erreur', message: 'L’export a échoué. Réessayez.' });
  };

  const preparerLePdf = async () => {
    setEtat({ phase: 'preparation', quoi: 'pdf' });
    try {
      const maintenant = new Date();
      const donnees = preparerPdf({ groupe, membres: d.membres, familles: d.familles, operations: d.operations, virements: d.virements, maintenant });
      const { genererPdf } = await import('../export/pdf');
      const blob = await genererPdf(donnees);
      pret('pdf', new File([blob], nomFichierPdf(groupe.name, maintenant), { type: 'application/pdf' }), null);
    } catch (e) {
      echec(e);
    }
  };

  const preparerLaSauvegarde = async () => {
    if (!db) return;
    setEtat({ phase: 'preparation', quoi: 'json' });
    try {
      const r = await creerSauvegarde(
        db,
        { g: d.g, groupe, membres: d.membres, familles: d.toutesFamilles, presets: d.tousPresets, operations: [...d.operations, ...d.orphelines], virements: d.virements },
        avecPhotos && nbPhotos > 0,
      );
      const manque = r.photosManquantes > 0 ? ` ${r.photosManquantes} photo${r.photosManquantes > 1 ? 's' : ''} indisponible${r.photosManquantes > 1 ? 's' : ''} (hors ligne ou jamais ouverte${r.photosManquantes > 1 ? 's' : ''} sur ce téléphone).` : '';
      pret('json', r.fichier, `Fichier prêt : ${formaterTaille(r.fichier.size)}.${manque}`);
    } catch (e) {
      echec(e);
    }
  };

  if (etat.phase === 'ferme') {
    return (
      <button type="button" class="bouton secondaire" onClick={() => setEtat({ phase: 'choix' })} data-testid="exporter">
        Exporter
      </button>
    );
  }

  return (
    <div class="carte export" role="group" aria-label="Exporter" data-testid="export">
      {etat.phase === 'choix' && (
        <>
          <button type="button" class="bouton" onClick={preparerLePdf} data-testid="export-pdf">
            PDF du séjour
          </button>
          <button type="button" class="bouton secondaire" onClick={preparerLaSauvegarde} data-testid="export-json">
            Sauvegarde complète (fichier de données)
          </button>
          {nbPhotos > 0 && (
            <label class="choix-membre export-photos">
              <input type="checkbox" checked={avecPhotos} onChange={(e) => setPhotos(e.currentTarget.checked)} data-testid="export-photos" />
              <span>
                Inclure les photos des tickets ({nbPhotos}, environ {formaterTaille(estimerPhotos(nbPhotos))})
              </span>
            </label>
          )}
          <span class="discret">La sauvegarde contient les dépenses (même supprimées), les membres, les virements et l’historique. Elle ne contient ni code secret ni lien d’invitation.</span>
        </>
      )}
      {etat.phase === 'preparation' && (
        <p role="status" data-testid="export-preparation">
          {etat.quoi === 'pdf' ? 'Préparation du PDF…' : 'Préparation de la sauvegarde…'}
        </p>
      )}
      {etat.phase === 'erreur' && (
        <p class="erreur" role="alert">
          {etat.message}
        </p>
      )}
      {etat.phase === 'pret' && <FichierPret etat={etat} message={message} setMessage={setMessage} />}
      {etat.phase !== 'preparation' && (
        <button type="button" class="lien-bouton" onClick={etat.phase === 'pret' || etat.phase === 'erreur' ? () => setEtat({ phase: 'choix' }) : fermer}>
          {etat.phase === 'choix' ? 'Fermer' : 'Retour'}
        </button>
      )}
      {(etat.phase === 'pret' || etat.phase === 'erreur') && (
        <button type="button" class="lien-bouton" onClick={fermer}>
          Fermer
        </button>
      )}
    </div>
  );
}

function FichierPret({ etat, message, setMessage }: { etat: Extract<Etat, { phase: 'pret' }>; message: string | null; setMessage: (m: string | null) => void }) {
  const { fichier, url, quoi } = etat;
  // iPhone : le téléchargement par lien ne marche pas toujours en PWA ; on ouvre le fichier (bouton Partager de la visionneuse).
  const iphone = estIphone();
  const partageable = peutPartagerFichier(fichier);
  const partager = async () => {
    const r = await partagerFichier(fichier, fichier.name);
    if (r === 'echec') setMessage('Le partage a échoué : utilisez « ' + (iphone ? 'Ouvrir' : 'Télécharger') + ' ».');
    else setMessage(null);
  };
  return (
    <>
      <strong data-testid="export-pret">{quoi === 'pdf' ? 'PDF prêt' : 'Sauvegarde prête'}</strong>
      <span class="discret">{fichier.name}</span>
      {etat.note && <span class="discret">{etat.note}</span>}
      {partageable && (
        <button type="button" class="bouton" onClick={partager} data-testid="export-partager">
          Partager / Enregistrer
        </button>
      )}
      {iphone ? (
        <a class={`bouton ${partageable ? 'secondaire' : ''}`} href={url} target="_blank" rel="noopener" data-testid="export-ouvrir">
          Ouvrir
        </a>
      ) : (
        <a class={`bouton ${partageable ? 'secondaire' : ''}`} href={url} download={fichier.name} data-testid="export-telecharger">
          Télécharger
        </a>
      )}
      {message && (
        <p class="info" role="status">
          {message}
        </p>
      )}
    </>
  );
}
