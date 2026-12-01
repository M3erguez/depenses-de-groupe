import { formatEuros, type Cents } from '../calc';
import { avertissementPresence, basculerBenef, changerPart, idsFamille, selectionnerMembres, selectionnerPresents, type EtatDepense } from '../data/depenses';
import type { Famille, Membre, Preset } from '../data/membres';

interface Props {
  etat: EtatDepense;
  maj: (f: (e: EtatDepense) => EtatDepense) => void;
  membres: Membre[];
  familles: Famille[];
  presets: Preset[];
  /** Montant de chaque bénéficiaire coché (aperçu en direct), ou `null`. */
  apercu: Record<string, Cents> | null;
  /** Texte d'aide sous les raccourcis (facultatif). */
  aide?: string;
  /** Titre du groupe de cases (« Pour qui » par défaut). */
  titre?: string;
}

/** Fieldset « Pour qui » : raccourcis, cases à cocher et parts, avec aperçu du montant de chacun. */
export function ChoixBeneficiaires({ etat, maj, membres, familles, presets, apercu, aide, titre = 'Pour qui' }: Props) {
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const retraites = new Set(membres.filter((m) => m.removed).map((m) => m.id));
  const alertePresence = avertissementPresence(membres, etat.date);
  return (
    <fieldset class="choix-membres">
      <legend>{titre}</legend>
      <div class="puces">
        <button type="button" class="puce" onClick={() => maj((s) => selectionnerPresents(s, membres))}>
          Tous les présents
        </button>
        {familles.map((f) => (
          <button key={f.id} type="button" class="puce" onClick={() => maj((s) => selectionnerMembres(s, idsFamille(f.id, membres, s)))}>
            {f.name}
          </button>
        ))}
        {presets.map((p) => (
          <button key={p.id} type="button" class="puce" onClick={() => maj((s) => selectionnerMembres(s, p.memberIds))}>
            {p.name}
          </button>
        ))}
        <button type="button" class="puce" onClick={() => maj((s) => selectionnerMembres(s, []))}>
          Personne
        </button>
      </div>
      {aide && <p class="discret">{aide}</p>}
      {alertePresence && (
        <p class="avertissement" role="status">
          {alertePresence}
        </p>
      )}
      {etat.benefs.map((l) => (
        <div class="ligne-benef" key={l.memberId}>
          <label class="choix-membre">
            <input type="checkbox" checked={l.coche} onChange={(e) => maj((s) => basculerBenef(s, l.memberId, e.currentTarget.checked))} />
            <span>
              {nomDe(l.memberId)}
              {retraites.has(l.memberId) && <span class="discret"> (retiré)</span>}
            </span>
          </label>
          {l.coche && (
            <>
              <input
                class="champ-part"
                aria-label={`Part de ${nomDe(l.memberId)}`}
                value={l.part}
                inputMode="decimal"
                autocomplete="off"
                onInput={(e) => maj((s) => changerPart(s, l.memberId, e.currentTarget.value))}
              />
              <span class="apercu-montant" data-testid={`apercu-${nomDe(l.memberId)}`}>
                {apercu && apercu[l.memberId] !== undefined ? formatEuros(apercu[l.memberId]!) : '—'}
              </span>
            </>
          )}
        </div>
      ))}
    </fieldset>
  );
}
