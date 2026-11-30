import { useMemo, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import {
  etatDepuisTransfert,
  etatNouveauTransfert,
  libelleSousType,
  texteTransfert,
  verifierTransfert,
  type EtatTransfert,
  type SousTypeTransfert,
} from '../data/cagnotte';
import { aujourdhui } from '../data/dates';
import { membresProposes, type Operation } from '../data/depenses';
import { db } from '../data/firebase';
import { messageRefus } from '../data/membres';
import { creerDepense, modifierDepense, nouvelIdOperation, supprimerDepense } from '../data/operations';
import { lancer } from './ecriture';
import { BadgeConflit, useConflitsDepenses } from './Historique';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

const CHOIX: Array<{ id: SousTypeTransfert; nom: string; aide: string }> = [
  { id: 'pret', nom: 'Prêt', aide: 'Marie donne 50 € à Paul : Paul devra les rendre.' },
  { id: 'remboursement', nom: 'Remboursement', aide: 'Paul rembourse 70 € à Marie, à tout moment.' },
];

function Formulaire({ d, existante }: { d: DonneesGroupe; existante: Operation | null }) {
  const { g, membres, auteur, moi, peutEcrire, groupe } = d;
  const [, naviguer] = useLocation();
  const [opId] = useState(() => existante?.id ?? nouvelIdOperation(db!, g));
  const [etat, setEtat] = useState<EtatTransfert>(() => (existante ? etatDepuisTransfert(existante) : etatNouveauTransfert(membres, moi, aujourdhui())));
  const [erreurs, setErreurs] = useState<string[]>([]);
  const [suppr, setSuppr] = useState(false);
  const maj = (f: Partial<EtatTransfert>) => setEtat((e) => ({ ...e, ...f }));
  const retour = () => naviguer(`/groupe/${g}`);
  const conflit = useConflitsDepenses(g).get(opId);
  const nomDe = (id: string) => membres.find((m) => m.id === id)?.name ?? 'membre inconnu';
  const proposes = useMemo(() => membresProposes(membres, [etat.de, etat.vers].filter(Boolean)), [membres, etat.de, etat.vers]);
  const verbeDe = etat.subtype === 'pret' ? 'Qui donne' : etat.subtype === 'remboursement' ? 'Qui rembourse' : 'Qui règle';
  const apercu = etat.de && etat.vers && etat.de !== etat.vers ? verifierTransfert(etat, membres) : null;

  const enregistrer = (e: Event) => {
    e.preventDefault();
    if (!db || !auteur || !peutEcrire) return;
    const r = verifierTransfert(etat, membres);
    if (!r.ok) return setErreurs(r.erreurs);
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
      <h2 class="titre-formulaire">{existante ? libelleSousType(etat.subtype) : 'Nouveau transfert'}</h2>
      {existante && (
        <div class="actions-ligne">
          {conflit && <BadgeConflit auteurs={conflit} d={d} />}
          <a class="lien-bouton" href={`#/groupe/${g}/historique/operations/${existante.id}`}>
            Voir l’historique
          </a>
        </div>
      )}
      {etat.subtype !== 'reglement' && (
        <div class="puces" role="group" aria-label="Type de transfert">
          {CHOIX.map((c) => (
            <button key={c.id} type="button" class={`puce ${etat.subtype === c.id ? 'choisie' : ''}`} aria-pressed={etat.subtype === c.id} onClick={() => maj({ subtype: c.id })}>
              {c.nom}
            </button>
          ))}
        </div>
      )}
      <p class="discret">{CHOIX.find((c) => c.id === etat.subtype)?.aide ?? 'Virement entre deux membres, marqué « fait » depuis les soldes.'}</p>
      <label>
        Montant (€)
        <input
          name="montant"
          value={etat.montant}
          inputMode="decimal"
          autocomplete="off"
          placeholder="0,00"
          autoFocus={!existante}
          onInput={(e) => maj({ montant: e.currentTarget.value })}
        />
      </label>
      <label>
        Date
        <input type="date" name="date" value={etat.date} onInput={(e) => maj({ date: e.currentTarget.value })} />
      </label>
      <label>
        {verbeDe}
        <select name="de" value={etat.de} onChange={(e) => maj({ de: e.currentTarget.value })}>
          {proposes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        À qui
        <select name="vers" value={etat.vers} onChange={(e) => maj({ vers: e.currentTarget.value })}>
          <option value="">Choisir…</option>
          {proposes.map((m) => (
            <option key={m.id} value={m.id} disabled={m.id === etat.de}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {apercu?.ok && (
        <p class="apercu-transfert" data-testid="apercu-transfert">
          {texteTransfert(apercu.donnees, nomDe)}
        </p>
      )}
      <label>
        Libellé (facultatif)
        <input name="libelle" value={etat.libelle} maxLength={120} autocomplete="off" onInput={(e) => maj({ libelle: e.currentTarget.value })} />
      </label>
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
        <p class="info">Lecture seule : ce transfert ne peut pas être modifié.</p>
      )}
      <button class="lien-bouton" type="button" onClick={retour}>
        Annuler
      </button>
      {existante && peutEcrire &&
        (!suppr ? (
          <button class="lien-bouton danger" type="button" onClick={() => setSuppr(true)}>
            Supprimer ce transfert
          </button>
        ) : (
          <>
            <p class="discret">Le transfert ne comptera plus dans les soldes.</p>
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

/** `#/groupe/:g/transfert/:id` (id = `nouveau` ou l'opération) : prêt, remboursement, règlement. */
export function FormTransfert({ params }: { params: { g: string; id: string } }) {
  const { g, id } = params;
  return (
    <PageGroupe g={g} onglet="depenses" sansBarre>
      {(d) => {
        if (!d.charge) return null;
        if (id === 'nouveau') return <Formulaire key="nouveau" d={d} existante={null} />;
        const op = d.operations.find((o) => o.id === id && !o.deleted && o.type === 'transfert');
        if (!op) {
          return (
            <>
              <p class="info">Ce transfert n’existe plus.</p>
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
