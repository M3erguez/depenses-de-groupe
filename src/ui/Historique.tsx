import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { formatEuros } from '../calc';
import { db, uid } from '../data/firebase';
import { nomOperation } from '../data/cagnotte';
import { categoriesEffectives } from '../data/depenses';
import {
  actionEnClair,
  autresAuteurs,
  champsChanges,
  champsRetour,
  conflitsActifs,
  detecterConflits,
  enMs,
  estErreurIndex,
  formaterInstant,
  instantEntree,
  ligneHistorique,
  nomCible,
  trierEntrees,
  versionRetablissable,
  type ContexteHistorique,
  type EntreeHistorique,
} from '../data/historique';
import { restaurer, restaurerFamille, revenirAVersion, type DocLu } from '../data/versions';
import { estResteCagnotte } from '../data/cloture';
import { lancer } from './ecriture';
import { PageGroupe, type DonneesGroupe } from './PageGroupe';

/** Taille d'une page de l'historique. */
export const PAGE_HISTORIQUE = 50;

const versEntree = (d: QueryDocumentSnapshot): EntreeHistorique =>
  ({ ...(d.data({ serverTimestamps: 'estimate' }) as Omit<EntreeHistorique, 'id'>), id: d.id }) as EntreeHistorique;

/** Noms à la place des identifiants (membres retirés compris). */
export function contexteHistorique(d: DonneesGroupe): ContexteHistorique {
  return {
    nomMembre: (id) => d.membres.find((m) => m.id === id)?.name ?? 'un membre',
    nomFamille: (id) => d.toutesFamilles.find((f) => f.id === id)?.name ?? 'famille supprimée',
    categories: categoriesEffectives(d.groupe?.categories),
  };
}

/**
 * Dernières modifications du groupe, écoutées en direct (`orderBy('at','desc').limit(50)`) ;
 * `voirPlus` lit la page suivante (une seule lecture, pas d'écoute).
 */
export function useHistoriqueRecent(g: string): {
  entrees: EntreeHistorique[];
  charge: boolean;
  voirPlus: (() => void) | null;
} {
  const u = uid.value;
  const [premiere, setPremiere] = useState<QueryDocumentSnapshot[] | null>(null);
  const [suite, setSuite] = useState<QueryDocumentSnapshot[]>([]);
  const [fin, setFin] = useState(false);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    setPremiere(null);
    if (!db || !u) return;
    return onSnapshot(
      query(collection(db, 'groups', g, 'history'), orderBy('at', 'desc'), limit(PAGE_HISTORIQUE)),
      (s) => setPremiere(s.docs),
      (e) => {
        console.warn('Historique illisible :', e);
        setPremiere([]);
      },
    );
  }, [g, u]);

  const toutes = useMemo(() => {
    const vus = new Set<string>();
    const out: EntreeHistorique[] = [];
    for (const d of [...(premiere ?? []), ...suite]) {
      if (vus.has(d.id)) continue;
      vus.add(d.id);
      out.push(versEntree(d));
    }
    return out;
  }, [premiere, suite]);

  const dernier = suite.length > 0 ? suite[suite.length - 1] : premiere?.[premiere.length - 1];
  const peutPlus = !!premiere && premiere.length >= PAGE_HISTORIQUE && !fin && !!dernier;
  const voirPlus =
    peutPlus && !enCours
      ? () => {
          setEnCours(true);
          getDocs(query(collection(db!, 'groups', g, 'history'), orderBy('at', 'desc'), startAfter(dernier), limit(PAGE_HISTORIQUE)))
            .then((s) => {
              setSuite((l) => [...l, ...s.docs]);
              if (s.docs.length < PAGE_HISTORIQUE) setFin(true);
            })
            .catch((e) => console.warn('Historique : page suivante illisible :', e))
            .finally(() => setEnCours(false));
        }
      : null;

  return { entrees: toutes, charge: premiere !== null, voirPlus };
}

/** « Modifiée en même temps par Bruno » (petit badge sur une dépense). */
export function BadgeConflit({ auteurs, d }: { auteurs: string[]; d: DonneesGroupe }) {
  const ctx = contexteHistorique(d);
  const noms = autresAuteurs(auteurs, d.moi).map(ctx.nomMembre);
  const texte = noms.length > 1 ? `${noms.slice(0, -1).join(', ')} et ${noms[noms.length - 1]}` : noms[0];
  return (
    <span class="badge-conflit" data-testid="conflit">
      Modifiée en même temps par {texte}
    </span>
  );
}

/** Conflits encore actifs sur les dépenses (dernières modifications connues). */
export function useConflitsDepenses(g: string): Map<string, string[]> {
  const { entrees } = useHistoriqueRecent(g);
  return useMemo(() => conflitsActifs(entrees, 'operations'), [entrees]);
}

const lienElement = (g: string, e: Pick<EntreeHistorique, 'coll' | 'targetId'>) => `#/groupe/${g}/historique/${e.coll}/${e.targetId}`;

// ---------------------------------------------------------------- liste des modifications

function ListeModifications({ d }: { d: DonneesGroupe }) {
  const { entrees, charge, voirPlus } = useHistoriqueRecent(d.g);
  const ctx = contexteHistorique(d);
  const { ecrasees } = useMemo(() => detecterConflits(entrees), [entrees]);
  if (!charge) return null;
  if (entrees.length === 0) return <p class="discret">Aucune modification pour l’instant.</p>;
  return (
    <>
      <ul class="liste" aria-label="Dernières modifications">
        {entrees.map((e) => (
          <li key={e.id} data-testid="ligne-historique">
            <a class="carte carte-lien ligne-historique" href={lienElement(d.g, e)}>
              <span>{ligneHistorique(e, ctx)}</span>
              {ecrasees.has(e.id) && <span class="badge-conflit">Version écrasée</span>}
            </a>
          </li>
        ))}
      </ul>
      {voirPlus && (
        <button class="bouton secondaire" type="button" onClick={voirPlus}>
          Voir plus
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- corbeille

interface ElementSupprime {
  coll: 'operations' | 'families' | 'presets';
  doc: DocLu;
  nom: string;
  montant: string | null;
  quand: number | null;
  par: string | null;
}

export function elementsSupprimes(d: DonneesGroupe): ElementSupprime[] {
  const categories = categoriesEffectives(d.groupe?.categories);
  const out: ElementSupprime[] = [
    ...d.operations
      .filter((o) => o.deleted)
      .map((o) => ({ coll: 'operations' as const, doc: o as DocLu, nom: nomOperation(o, categories, (id) => d.membres.find((m) => m.id === id)?.name ?? 'un membre'), montant: formatEuros(o.amountCents) })),
    ...d.toutesFamilles.filter((f) => f.deleted).map((f) => ({ coll: 'families' as const, doc: f as DocLu, nom: `Famille ${f.name}`, montant: null })),
    ...d.tousPresets.filter((p) => p.deleted).map((p) => ({ coll: 'presets' as const, doc: p as DocLu, nom: `Groupe réutilisable ${p.name}`, montant: null })),
  ].map((x) => ({ ...x, quand: enMs(x.doc.deletedAt) ?? enMs(x.doc.updatedAt), par: (x.doc.deletedBy as string | null) ?? null }));
  return out.sort((a, b) => (b.quand ?? 0) - (a.quand ?? 0));
}

function Corbeille({ d }: { d: DonneesGroupe }) {
  const ctx = contexteHistorique(d);
  const [message, setMessage] = useState<string | null>(null);
  const liste = elementsSupprimes(d);
  const restaurerElement = (x: ElementSupprime) => {
    if (!db || !d.auteur) return;
    lancer(
      x.coll === 'families'
        ? restaurerFamille(db, d.g, d.auteur, d.toutesFamilles.find((f) => f.id === x.doc.id)!, d.membres)
        : restaurer(db, d.g, d.auteur, x.coll, x.doc),
    );
    setMessage(`Restauré : ${x.nom}`);
  };
  return (
    <>
      {message && (
        <p class="info" role="status">
          {message}
        </p>
      )}
      {liste.length === 0 && <p class="discret">La corbeille est vide.</p>}
      <ul class="liste" aria-label="Corbeille">
        {liste.map((x) => (
          <li key={`${x.coll}/${x.doc.id}`} class="carte carte-membre" data-testid="supprime">
            <span class="ligne-membre">
              <strong>{x.nom}</strong>
              {x.montant && <strong class="montant">{x.montant}</strong>}
            </span>
            <span class="discret">
              Supprimé{x.coll === 'presets' ? '' : 'e'}
              {x.par ? ` par ${ctx.nomMembre(x.par)}` : ''}
              {x.quand !== null ? ` – ${formaterInstant(x.quand)}` : ''}
            </span>
            <span class="actions-ligne">
              <a class="lien-bouton" href={lienElement(d.g, { coll: x.coll, targetId: x.doc.id })}>
                Voir l’historique
              </a>
              {d.peutEcrire && !estResteCagnotte(x.doc) && (
                <button class="bouton secondaire petit" type="button" onClick={() => restaurerElement(x)}>
                  Restaurer
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function ContenuHistorique({ d }: { d: DonneesGroupe }) {
  const [vue, setVue] = useState<'modifications' | 'corbeille'>('modifications');
  return (
    <>
      <div class="onglets" role="tablist">
        {(
          [
            ['modifications', 'Modifications'],
            ['corbeille', 'Corbeille'],
          ] as const
        ).map(([id, nom]) => (
          <button key={id} type="button" role="tab" aria-selected={vue === id} class="onglet" onClick={() => setVue(id)}>
            {nom}
          </button>
        ))}
      </div>
      {d.charge && (vue === 'modifications' ? <ListeModifications d={d} /> : <Corbeille d={d} />)}
    </>
  );
}

/** `#/groupe/:g/historique` : dernières modifications et corbeille. */
export function Historique({ params }: { params: { g: string } }) {
  return (
    <PageGroupe g={params.g} onglet="historique">
      {(d) => <ContenuHistorique d={d} />}
    </PageGroupe>
  );
}

// ---------------------------------------------------------------- historique d'un élément

export const MSG_INDEX_MANQUANT =
  'L’index de l’historique n’est pas encore créé dans Firebase : les versions sont affichées quand même, ' +
  'mais l’organisateur doit créer l’index (mode d’emploi, section « Créer l’index de l’historique »).';

/**
 * Toutes les versions d'un élément : `where('targetId','==',x).orderBy('at')` (index composite).
 * Sans l'index (production, index pas encore créé), Firestore refuse la requête : on affiche un
 * message, on logue le lien de création fourni par Firebase, et on relit sans tri (tri local).
 */
function useVersions(g: string, id: string): { entrees: EntreeHistorique[] | null; indexManquant: boolean } {
  const u = uid.value;
  const [entrees, setEntrees] = useState<EntreeHistorique[] | null>(null);
  const [indexManquant, setIndexManquant] = useState(false);
  useEffect(() => {
    setEntrees(null);
    setIndexManquant(false);
    if (!db || !u) return;
    const ref = collection(db, 'groups', g, 'history');
    let arret2: (() => void) | null = null;
    const arret1 = onSnapshot(
      query(ref, where('targetId', '==', id), orderBy('at')),
      (s) => setEntrees(s.docs.map(versEntree)),
      (e) => {
        if (estErreurIndex(e)) {
          // Le message de Firebase contient le lien qui crée l'index en un clic.
          console.error('Index Firestore manquant pour l’historique :', e.message);
          setIndexManquant(true);
          arret2 = onSnapshot(
            query(ref, where('targetId', '==', id)),
            (s) => setEntrees(trierEntrees(s.docs.map(versEntree))),
            () => setEntrees([]),
          );
        } else {
          console.warn('Historique illisible :', e);
          setEntrees([]);
        }
      },
    );
    return () => {
      arret1();
      arret2?.();
    };
  }, [g, id, u]);
  return { entrees, indexManquant };
}

/** Dernier état connu de l'élément (supprimé compris). */
function docActuel(d: DonneesGroupe, coll: string, id: string): DocLu | null {
  switch (coll) {
    case 'operations':
      return (d.operations.find((o) => o.id === id) as DocLu | undefined) ?? null;
    case 'members':
      return (d.membres.find((m) => m.id === id) as DocLu | undefined) ?? null;
    case 'families':
      return (d.toutesFamilles.find((f) => f.id === id) as DocLu | undefined) ?? null;
    case 'presets':
      return (d.tousPresets.find((p) => p.id === id) as DocLu | undefined) ?? null;
    case 'groups':
      return d.groupe ? ({ ...d.groupe, id: d.g } as DocLu) : null;
    default:
      return null;
  }
}

function Versions({ d, coll, id }: { d: DonneesGroupe; coll: string; id: string }) {
  const { entrees: brutes, indexManquant } = useVersions(d.g, id);
  const [message, setMessage] = useState<string | null>(null);
  const ctx = contexteHistorique(d);
  const entrees = useMemo(() => trierEntrees((brutes ?? []).filter((e) => e.coll === coll)), [brutes, coll]);
  const { ecrasees, conflits } = useMemo(() => detecterConflits(entrees), [entrees]);
  const actuel = docActuel(d, coll, id);
  if (brutes === null) return null;

  const derniere = entrees[entrees.length - 1];
  const nom = nomCible(coll, actuel ?? derniere?.after ?? derniere?.before ?? null, ctx);
  const revenir = (e: EntreeHistorique) => {
    if (!db || !d.auteur || !actuel) return;
    lancer(revenirAVersion(db, d.g, d.auteur, actuel, e, { organisateur: d.organisateur }));
    setMessage('Version rétablie');
  };

  return (
    <>
      <button class="retour lien-retour" type="button" onClick={() => history.back()}>
        ‹ Retour
      </button>
      <p class="discret">Toutes les versions de {nom}, de la plus récente à la plus ancienne.</p>
      {indexManquant && (
        <p class="avertissement" role="status">
          {MSG_INDEX_MANQUANT}
        </p>
      )}
      {message && (
        <p class="info" role="status">
          {message}
        </p>
      )}
      {entrees.length === 0 && <p class="discret">Aucune version enregistrée.</p>}
      <ul class="liste" aria-label="Versions">
        {[...entrees].reverse().map((e) => {
          const ecrasee = ecrasees.has(e.id);
          const conflit = conflits.get(e.id);
          const gagnant = conflit?.entrees[conflit.entrees.length - 1];
          const ch = e.action === 'update' || e.action === 'revert' ? champsChanges(coll, e.before, e.after, ctx) : [];
          const estActuelle = e === derniere;
          const possible =
            d.peutEcrire && !!actuel && !estResteCagnotte(actuel) && !estActuelle && versionRetablissable(e) && champsRetour(coll, actuel, e.after!, { organisateur: d.organisateur }) !== null;
          const ms = instantEntree(e);
          return (
            <li key={e.id} class={`carte version ${ecrasee ? 'ecrasee' : ''}`} data-testid="version">
              <span>
                <strong>{ctx.nomMembre(e.by)}</strong> {actionEnClair(e, ctx)}
              </span>
              {ms !== null && <span class="discret">{formaterInstant(ms)}</span>}
              {ch.length > 1 && (
                <ul class="changements">
                  {ch.map((c) => (
                    <li key={c.champ}>
                      {c.champ} : {c.avant} → {c.apres}
                    </li>
                  ))}
                </ul>
              )}
              {estActuelle && <span class="badge-actuelle">Version actuelle</span>}
              {ecrasee && (
                <span class="badge-conflit">
                  Version écrasée{gagnant ? ` : ${ctx.nomMembre(gagnant.by)} a modifié en même temps, sa version a été gardée` : ''}
                </span>
              )}
              {possible && (
                <button class="bouton secondaire petit" type="button" onClick={() => revenir(e)}>
                  Revenir à cette version
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** `#/groupe/:g/historique/:coll/:id` : toutes les versions d'un élément. */
export function HistoriqueElement({ params }: { params: { g: string; coll: string; id: string } }) {
  return (
    <PageGroupe g={params.g} onglet="historique">
      {(d) => (d.charge ? <Versions d={d} coll={params.coll} id={params.id} /> : null)}
    </PageGroupe>
  );
}
