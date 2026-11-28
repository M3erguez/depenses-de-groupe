import { miseAJourDispo, mettreAJour } from '../pwa';

export function BandeauMiseAJour() {
  if (!miseAJourDispo.value) return null;
  return (
    <div class="bandeau" role="status">
      <span>Nouvelle version disponible</span>
      <button type="button" onClick={mettreAJour}>
        Mettre à jour
      </button>
    </div>
  );
}
