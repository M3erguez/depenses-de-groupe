import { useMemo, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { formatEuros, POT } from '../calc';
import { db } from '../data/firebase';
import { aujourdhui } from '../data/dates';
import {
  ajouterPayeur,
  apercu,
  avertissementPresence,
  basculerBenef,
  categoriesEffectives,
  changerDate,
  changerMontantPayeur,
  changerPart,
  changerPayeur,
  etatDepuisOperation,
  etatNouvelleDepense,
  idsFamille,
  messageEcartPayeurs,
  optionsPayeurs,
  repartirPayeurs,
  retirerPayeur,
  selectionnerMembres,
  selectionnerPresents,
  verifierDepense,
  type EtatDepense,
  type Operation,
} from '../data/depenses';
import { messageRefus } from '../data/membres';
import { creerDepense, modifierDepense, nouvelIdOperation, supprimerDepense } from '../data/operations';
import { lancer } from './ecriture';
import { BadgeConflit, useConflitsDepenses } from './Historique';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

function Formulaire({ d, existante }: { d: DonneesGroupe; existante: Operation | null }) {
  const { g, membres, familles, presets, groupe, auteur, moi, peutEcrire } = d;
  const [, naviguer] = useLocation();
  const [opId] = useState(() => existante?.id ?? nouvelIdOperation(db!, g));
  const [etat, setEtat] = useState<EtatDepense>(() =>
    existante ? etatDepuisOperation(existante, membres) : etatNouvelleDepense(membres, moi, aujourdhui()),
  );
  const [erreurs, setErreurs] = useState<string[]>([]);
  const [suppr, setSuppr] = useState(false);

  const maj = (f: (e: EtatDepense) => EtatDepense) => setEtat((e) => f(e));
  const categories = categoriesEffectives(groupe?.categories);
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const partsApercu = useMemo(() => apercu(etat, opId), [etat, opId]);
  const ecart = messageEcartPayeurs(etat);
  const options = optionsPayeurs(membres, etat);
  const alertePresence = avertissementPresence(membres, etat.date);
  const retraites = new Set(membres.filter((m) => m.removed).map((m) => m.id));
  const retour = () => naviguer(`/groupe/${g}`);
  const conflit = useConflitsDepenses(g).get(opId);

  const enregistrer = (e: Event) => {
    e.preventDefault();
    if (!db || !auteur || !peutEcrire) return;
    const r = verifierDepense(etat, membres);
    if (!r.ok) {
      setErreurs(r.erreurs);
      return;
    }
    setErreurs([]);
    try {
      lancer(existante ? modifierDepense(db, g, auteur, existante, r.donnees) : creerDepense(db, g, auteur, opId, r.donnees, groupe));
      retour();
    } catch (err) {
      setErreurs([messageRefus(err)]);
    }
  };

  return (
    <form class="formulaire" onSubmit={enregistrer} noValidate>
      {existante && (
        <div class="actions-ligne">
          {conflit && <BadgeConflit auteurs={conflit} d={d} />}
          <a class="lien-bouton" href={`#/groupe/${g}/historique/operations/${existante.id}`}>
            Voir l’historique
          </a>
        </div>
      )}
      <label>
        Montant (€)
        <input
          name="montant"
          value={etat.montant}
          inputMode="decimal"
          autocomplete="off"
          placeholder="0,00"
          autoFocus={!existante}
          onInput={(e) => maj((s) => ({ ...s, montant: e.currentTarget.value }))}
        />
      </label>
      <label>
        Date
        <input type="date" name="date" value={etat.date} onInput={(e) => maj((s) => changerDate(s, membres, e.currentTarget.value))} />
      </label>
      <label>
        Libellé (facultatif)
        <input
          name="libelle"
          value={etat.libelle}
          maxLength={120}
          autocomplete="off"
          onInput={(e) => maj((s) => ({ ...s, libelle: e.currentTarget.value }))}
        />
      </label>
      <label>
        Catégorie (facultatif)
        <select name="categorie" value={etat.categoryId ?? ''} onChange={(e) => maj((s) => ({ ...s, categoryId: e.currentTarget.value || null }))}>
          <option value="">Aucune</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.emoji} {c.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset class="choix-membres">
        <legend>Payé par</legend>
        {etat.payeurs.map((p, i) => (
          <div class="ligne-payeur" key={i}>
            <select
              aria-label={`Payeur ${i + 1}`}
              value={p.who}
              onChange={(e) => maj((s) => changerPayeur(s, i, e.currentTarget.value))}
            >
              {options.map((o) => (
                <option key={o.who} value={o.who} disabled={etat.payeurs.some((q, j) => j !== i && q.who === o.who)}>
                  {o.nom}
                </option>
              ))}
              {p.who === POT && !options.some((o) => o.who === POT) && <option value={POT}>Cagnotte</option>}
            </select>
            {etat.payeurs.length > 1 && (
              <>
                <input
                  aria-label={`Montant payé par ${p.who === POT ? 'la cagnotte' : nomDe(p.who)}`}
                  class="champ-montant"
                  value={p.montant}
                  inputMode="decimal"
                  autocomplete="off"
                  placeholder="0,00"
                  onInput={(e) => maj((s) => changerMontantPayeur(s, i, e.currentTarget.value))}
                />
                <button type="button" class="lien-bouton" onClick={() => maj((s) => retirerPayeur(s, i))} aria-label={`Retirer le payeur ${i + 1}`}>
                  Retirer
                </button>
              </>
            )}
          </div>
        ))}
        <div class="puces">
          <button type="button" class="puce" onClick={() => maj((s) => ajouterPayeur(s, membres))}>
            + Ajouter un payeur
          </button>
          {etat.payeurs.length > 1 && (
            <button type="button" class="puce" onClick={() => maj((s) => repartirPayeurs(s, opId))}>
              Répartir également
            </button>
          )}
        </div>
        {ecart && (
          <p class="erreur" role="status">
            {ecart}
          </p>
        )}
      </fieldset>

      <fieldset class="choix-membres">
        <legend>Pour qui</legend>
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
        <p class="discret">Pour une seule personne : touchez « Personne », puis cochez-la.</p>
        {alertePresence && (
          <p class="avertissement" role="status">
            {alertePresence}
          </p>
        )}
        {etat.benefs.map((l) => (
          <div class="ligne-benef" key={l.memberId}>
            <label class="choix-membre">
              <input
                type="checkbox"
                checked={l.coche}
                onChange={(e) => maj((s) => basculerBenef(s, l.memberId, e.currentTarget.checked))}
              />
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
                  {partsApercu && partsApercu[l.memberId] !== undefined ? formatEuros(partsApercu[l.memberId]!) : '—'}
                </span>
              </>
            )}
          </div>
        ))}
      </fieldset>

      {erreurs.length > 0 && (
        <div class="erreur" role="alert">
          {erreurs.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
      )}
      {peutEcrire ? (
        <button class="bouton" type="submit">
          Enregistrer
        </button>
      ) : (
        <p class="info">Lecture seule : cette dépense ne peut pas être modifiée.</p>
      )}
      <button class="lien-bouton" type="button" onClick={retour}>
        Annuler
      </button>
      {existante && peutEcrire &&
        (!suppr ? (
          <button class="lien-bouton danger" type="button" onClick={() => setSuppr(true)}>
            Supprimer cette dépense
          </button>
        ) : (
          <>
            <p class="discret">La dépense ne comptera plus dans les soldes.</p>
            <button
              class="bouton danger"
              type="button"
              onClick={() => {
                if (db && auteur) lancer(supprimerDepense(db, g, auteur, existante));
                retour();
              }}
            >
              Confirmer la suppression
            </button>
          </>
        ))}
    </form>
  );
}

/** `#/groupe/:g/depense/nouvelle` ou `#/groupe/:g/depense/:id` : saisie, modification, suppression. */
export function FormDepense({ params }: { params: { g: string; id: string } }) {
  const { g, id } = params;
  return (
    <PageGroupe g={g} onglet="depenses" sansBarre>
      {(d) => {
        if (!d.charge) return null;
        if (id === 'nouvelle') return <Formulaire key="nouvelle" d={d} existante={null} />;
        const op = d.operations.find((o) => o.id === id && !o.deleted && o.type === 'depense');
        if (!op) {
          return (
            <>
              <p class="info">Cette dépense n’existe plus.</p>
              <a class="bouton secondaire" href={`#/groupe/${g}`}>
                Retour aux dépenses
              </a>
            </>
          );
        }
        return <Formulaire key={op.id} d={d} existante={op} />;
      }}
    </PageGroupe>
  );
}
