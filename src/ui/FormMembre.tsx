import { useState } from 'preact/hooks';
import { CalcError, endPeriod, normalizePeriods, startPeriod, type Period } from '../calc';
import { db } from '../data/firebase';
import { lirePart } from '../data/codes';
import { aujourdhui } from '../data/dates';
import { ajouterMembre, ErreurMembres, messageRefus, modifierMembre, type Membre } from '../data/membres';
import { messageErreurRoles, peutRetirerMembre, retirerMembreEtTelephones } from '../data/roles';
import type { Auteur } from '../data/write';
import { lancer } from './ecriture';

interface Ligne {
  from: string;
  to: string;
}

const versLignes = (periods: readonly Period[]): Ligne[] => periods.map((p) => ({ from: p.from, to: p.to ?? '' }));

/** Lignes saisies → périodes normalisées (messages d'erreur de `presence.ts`). */
function versPeriodes(lignes: readonly Ligne[]): Period[] {
  const periodes = lignes.map((l) => {
    if (!l.from) throw new ErreurMembres('Indiquez la date d’arrivée de chaque période');
    return { from: l.from, to: l.to || null };
  });
  const p = normalizePeriods(periodes);
  if (p.length > 20) throw new ErreurMembres('Au maximum 20 périodes de présence');
  return p;
}

/** « 0,5 » pour 50, « 1 » pour 100. */
const partVersTexte = (centi: number) => String(centi / 100).replace('.', ',');

interface Props {
  g: string;
  auteur: Auteur;
  /** Tous les membres (retirés compris). */
  membres: Membre[];
  /** Membre modifié, ou null pour un ajout. */
  membre: Membre | null;
  ordre: number;
  organisateur: boolean;
  /** Organisateurs du groupe (un organisateur ne peut pas être retiré sans perdre d'abord son rôle). */
  organisateurs: string[];
  moi: string | null;
  fermer: () => void;
}

/** Ajout ou modification d'un membre : nom, part, périodes de présence, retrait. */
export function FormMembre({ g, auteur, membre, ordre, organisateur, organisateurs, moi, fermer }: Props) {
  const nouveau = membre === null;
  const aujourd = aujourdhui();
  const [nom, setNom] = useState(membre?.name ?? '');
  const [part, setPart] = useState(partVersTexte(membre?.weightCenti ?? 100));
  const [lignes, setLignes] = useState<Ligne[]>(membre ? versLignes(membre.periods) : [{ from: aujourd, to: '' }]);
  const [dateAction, setDateAction] = useState(aujourd);
  const [erreur, setErreur] = useState<string | null>(null);
  const [retrait, setRetrait] = useState(false);
  const [retraitEnCours, setRetraitEnCours] = useState(false);

  const majLigne = (i: number, champ: keyof Ligne, v: string) => setLignes(lignes.map((l, j) => (j === i ? { ...l, [champ]: v } : l)));

  /** Valide, écrit sans attendre le serveur, puis ferme. `periodes` remplace les périodes saisies. */
  const enregistrer = (periodes?: Period[]) => {
    setErreur(null);
    if (!db) return;
    try {
      const n = nom.trim();
      if (!n) throw new ErreurMembres('Indiquez le nom');
      const weightCenti = lirePart(part);
      if (weightCenti === null) throw new ErreurMembres('Part invalide (exemples : 1 ; 0,5 ; 0.5 ; maximum 10)');
      const p = periodes ?? versPeriodes(lignes);
      if (nouveau) {
        if (p.length === 0) throw new ErreurMembres('Indiquez la date d’arrivée');
        lancer(ajouterMembre(db, g, auteur, { name: n, weightCenti, periods: p, order: ordre }));
      } else {
        const champs: Parameters<typeof modifierMembre>[4] = {};
        if (n !== membre.name) champs.name = n;
        if (weightCenti !== membre.weightCenti) champs.weightCenti = weightCenti;
        if (JSON.stringify(p) !== JSON.stringify(membre.periods)) champs.periods = p;
        if (Object.keys(champs).length > 0) lancer(modifierMembre(db, g, auteur, membre, champs));
      }
      fermer();
    } catch (e) {
      setErreur(e instanceof CalcError || e instanceof ErreurMembres ? e.message : messageRefus(e));
    }
  };

  /** Action rapide : calcule les nouvelles périodes à partir de la saisie, puis enregistre. */
  const action = (f: (p: Period[], d: string) => Period[]) => {
    try {
      enregistrer(f(versPeriodes(lignes), dateAction));
    } catch (e) {
      setErreur(e instanceof CalcError || e instanceof ErreurMembres ? e.message : messageRefus(e));
    }
  };

  let periodesCourantes: Period[] = [];
  try {
    periodesCourantes = versPeriodes(lignes);
  } catch {
    /* saisie en cours : pas d'action rapide proposée tant qu'elle est invalide */
  }
  const ouverte = periodesCourantes.some((p) => p.to === null);

  return (
    <form
      class="formulaire"
      onSubmit={(e) => {
        e.preventDefault();
        enregistrer();
      }}
    >
      {!nouveau && (
        <a class="lien-bouton lien-historique" href={`#/groupe/${g}/historique/members/${membre.id}`}>
          Voir l’historique
        </a>
      )}
      <label>
        Nom
        <input value={nom} onInput={(e) => setNom(e.currentTarget.value)} maxLength={40} name="nom" autocomplete="off" />
      </label>
      <label>
        Part par défaut
        <input value={part} onInput={(e) => setPart(e.currentTarget.value)} inputMode="decimal" name="part" />
        <span class="discret">1 = une part entière ; 0,5 = une demi-part</span>
      </label>

      {nouveau ? (
        <>
          <label>
            Date d’arrivée
            <input type="date" value={lignes[0]!.from} onInput={(e) => majLigne(0, 'from', e.currentTarget.value)} name="arrivee" />
          </label>
          <label>
            Date de départ (facultatif)
            <input type="date" value={lignes[0]!.to} onInput={(e) => majLigne(0, 'to', e.currentTarget.value)} name="depart" />
          </label>
        </>
      ) : (
        <>
          {lignes.length === 0 && (
            <div class="carte bloc-action">
              <p class="discret">Présence non renseignée : indiquez quand cette personne est arrivée.</p>
              <label>
                Date d’arrivée
                <input type="date" value={dateAction} onInput={(e) => setDateAction(e.currentTarget.value)} />
              </label>
              <button class="bouton" type="button" onClick={() => action((p, d) => startPeriod(p, d))}>
                Renseigner l’arrivée
              </button>
            </div>
          )}
          {lignes.length > 0 && (
            <div class="carte bloc-action">
              <label>
                {ouverte ? 'Date de départ' : 'Date de retour'}
                <input type="date" value={dateAction} onInput={(e) => setDateAction(e.currentTarget.value)} />
              </label>
              {ouverte ? (
                <button class="bouton secondaire" type="button" onClick={() => action((p, d) => endPeriod(p, d))}>
                  Marquer comme parti
                </button>
              ) : (
                <button class="bouton secondaire" type="button" onClick={() => action((p, d) => startPeriod(p, d))}>
                  Réactiver
                </button>
              )}
            </div>
          )}
          {lignes.map((l, i) => (
            <div class="carte periode" key={i}>
              <label>
                Arrivée
                <input type="date" value={l.from} aria-label={`Période ${i + 1} : arrivée`} onInput={(e) => majLigne(i, 'from', e.currentTarget.value)} />
              </label>
              <label>
                Départ (vide = présent)
                <input type="date" value={l.to} aria-label={`Période ${i + 1} : départ`} onInput={(e) => majLigne(i, 'to', e.currentTarget.value)} />
              </label>
              <button type="button" class="lien-bouton" onClick={() => setLignes(lignes.filter((_, j) => j !== i))}>
                Supprimer la période
              </button>
            </div>
          ))}
          <button class="bouton secondaire" type="button" onClick={() => setLignes([...lignes, { from: aujourd, to: '' }])}>
            Ajouter une période
          </button>
        </>
      )}

      {erreur && <p class="erreur" role="alert">{erreur}</p>}
      <button class="bouton" type="submit">
        {nouveau ? 'Ajouter' : 'Enregistrer'}
      </button>
      <button class="lien-bouton" type="button" onClick={fermer}>
        Annuler
      </button>

      {!nouveau && organisateur && membre.id !== moi && !membre.removed && !peutRetirerMembre(organisateurs, membre.id) && (
        <p class="discret">{membre.name} est organisateur : retirez-lui d’abord ce rôle dans les réglages du groupe pour pouvoir le retirer.</p>
      )}
      {!nouveau && organisateur && membre.id !== moi && !membre.removed && peutRetirerMembre(organisateurs, membre.id) && (
        <div class="retrait">
          {!retrait ? (
            <button class="lien-bouton danger" type="button" onClick={() => setRetrait(true)}>
              Retirer ce membre
            </button>
          ) : (
            <>
              <p class="discret">
                {membre.name} ne sera plus coché par défaut dans les dépenses ; son solde reste compté. Ses téléphones perdront l’accès au
                groupe. Vous pourrez le rétablir. Connexion Internet nécessaire.
              </p>
              <button
                class="bouton danger"
                type="button"
                disabled={retraitEnCours}
                onClick={async () => {
                  if (!db) return;
                  setErreur(null);
                  setRetraitEnCours(true);
                  try {
                    await retirerMembreEtTelephones(db, g, auteur, membre);
                    fermer();
                  } catch (e) {
                    setErreur(messageErreurRoles(e));
                    setRetraitEnCours(false);
                  }
                }}
              >
                {retraitEnCours ? 'Retrait…' : 'Confirmer le retrait'}
              </button>
            </>
          )}
        </div>
      )}
    </form>
  );
}
