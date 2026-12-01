import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { useLocation } from 'wouter-preact';
import { collection, onSnapshotsInSync, orderBy, query } from 'firebase/firestore';
import { computeBalances, type GroupDoc } from '../calc';
import { db, uid } from '../data/firebase';
import { formaterCode } from '../data/codes';
import { separerOrphelines, texteBandeauClos, texteInterruption, type Virement } from '../data/cloture';
import type { Operation } from '../data/depenses';
import { compterNouveautes, enMs, texteNouveautes } from '../data/historique';
import type { Famille, Membre, Preset } from '../data/membres';
import { DELAI_CACHE_MS, etatSynchro } from '../data/synchro';
import type { Auteur } from '../data/write';
import { erreurEcriture, messageErreurEcriture } from './ecriture';
import { ecrireDernierGroupe, oublierDernierGroupe } from './dernierGroupe';
import { DELAI_VU_MS, marquerVu, repereVisite } from './nouveautes';
import { copier, lienPour, partagerOuCopier, useDocument, useEnLigne, useRequete } from './outils';

export type Onglet = 'depenses' | 'soldes' | 'cagnotte' | 'membres' | 'historique';

/** Icônes au trait (SVG en ligne, 24 × 24) des onglets du bas. */
const trait = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
const icone = (contenu: ComponentChildren) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" {...trait}>
    {contenu}
  </svg>
);
const ICONES: Record<Onglet, ComponentChildren> = {
  depenses: icone(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>),
  soldes: icone(<><path d="M7 7h12l-3-3" /><path d="M17 17H5l3 3" /></>),
  cagnotte: icone(<><path d="M3 7a2 2 0 0 1 2-2h13v4" /><path d="M3 7v11a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2z" /><circle cx="16.5" cy="14.5" r="1" /></>),
  membres: icone(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><circle cx="17" cy="9" r="2.4" /><path d="M17 14c2.5 0 4.5 2 4.5 4.5" /></>),
  historique: icone(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
};

/** Onglets du bas : icône au trait + libellé court (cinq onglets tiennent sur 360 px de large). */
const ONGLETS: Array<{ id: Onglet; nom: string; lien: (g: string) => string }> = [
  { id: 'depenses', nom: 'Dépenses', lien: (g) => `#/groupe/${g}` },
  { id: 'soldes', nom: 'Soldes', lien: (g) => `#/groupe/${g}/soldes` },
  { id: 'cagnotte', nom: 'Cagnotte', lien: (g) => `#/groupe/${g}/cagnotte` },
  { id: 'membres', nom: 'Membres', lien: (g) => `#/groupe/${g}/membres` },
  { id: 'historique', nom: 'Historique', lien: (g) => `#/groupe/${g}/historique` },
];

/** Données d'un groupe ouvert, écoutées en permanence (architecture §2) ; tout fonctionne hors ligne. */
export interface DonneesGroupe {
  g: string;
  groupe: GroupDoc | null;
  moi: string | null;
  auteur: Auteur | null;
  peutEcrire: boolean;
  membres: Membre[];
  familles: Famille[];
  presets: Preset[];
  /** Opérations comptées (sur un groupe ouvert, sans les restes de cagnotte orphelins). */
  operations: Operation[];
  /**
   * Groupe ouvert : opérations de reste de cagnotte laissées par une clôture interrompue. Elles ne
   * comptent pas ; la clôture suivante les supprime. Toujours vide sur un groupe clos.
   */
  orphelines: Operation[];
  /** Virements figés à la clôture (`settlements`) : vide tant que le séjour est ouvert. */
  virements: Virement[];
  /** Les virements figés sont arrivés (contrôle du plan figé). */
  virementsCharges: boolean;
  /** Le séjour est clôturé (lecture seule ; seul le cochage « fait » reste possible). */
  clos: boolean;
  /** Téléphone identifié : peut cocher « fait » dans un séjour clos. */
  peutCocher: boolean;
  /** Familles et groupes réutilisables, supprimés compris (corbeille, historique). */
  toutesFamilles: Famille[];
  tousPresets: Preset[];
  organisateur: boolean;
  /** UID anonyme de ce téléphone. */
  uid: string | null;
  /**
   * Repère de la visite (ms) : les éléments modifiés par d'autres après lui sont « nouveaux ».
   * `null` : première visite (rien n'est mis en évidence).
   */
  vuAvant: number | null;
  /** Les premiers instantanés ne sont pas tous arrivés. */
  charge: boolean;
}

/**
 * Documents comptés dans les nouveautés : membres, familles, groupes réutilisables, opérations
 * (supprimés compris). Le document du groupe n'est pas compté : la première dépense y écrit les
 * catégories par défaut, ce qui ferait « 2 nouveautés » pour une seule dépense.
 */
export function documentsDuGroupe(d: Pick<DonneesGroupe, 'membres' | 'toutesFamilles' | 'tousPresets' | 'operations'>) {
  return [...d.membres, ...d.toutesFamilles, ...d.tousPresets, ...d.operations];
}

export function Inviter({ nom, code, desactive = false, fermer }: { nom: string; code: string; desactive?: boolean; fermer: () => void }) {
  const lien = lienPour(code);
  const [message, setMessage] = useState<string | null>(null);
  const partager = async () => {
    const r = await partagerOuCopier('Dépenses de groupe', `Rejoignez « ${nom} » :`, lien);
    if (r === 'copie') setMessage('Lien copié');
    if (r === 'echec') setMessage('Copie impossible : sélectionnez le lien ci-dessus');
  };
  return (
    <div class="carte inviter" role="dialog" aria-label="Inviter">
      {desactive && (
        <p class="avertissement" role="status">
          Ce lien est désactivé : il ne fonctionne plus pour l’instant (Réglages du groupe).
        </p>
      )}
      <p>Envoyez ce lien aux membres du groupe :</p>
      <input class="lien-invitation" readOnly value={lien} aria-label="Lien d’invitation" onFocus={(e) => e.currentTarget.select()} data-testid="lien" />
      <button class="bouton" type="button" onClick={partager}>
        Partager le lien
      </button>
      <p class="discret">Ou donnez le code d’invitation :</p>
      <p class="code-invitation" data-testid="code">
        {formaterCode(code)}
      </p>
      <button
        class="bouton secondaire"
        type="button"
        onClick={async () => setMessage((await copier(formaterCode(code))) ? 'Code copié' : 'Copie impossible')}
      >
        Copier le code
      </button>
      {message && <p class="info" role="status">{message}</p>}
      <button class="lien-bouton" type="button" onClick={fermer}>
        Fermer
      </button>
    </div>
  );
}

/**
 * Premiers instantanés arrivés, y compris le téléphone : sans lui, `moi` est inconnu et une
 * nouvelle dépense prendrait pour payeur le premier membre de la liste au lieu de ce téléphone.
 */
export function donneesChargees(l: { groupe: unknown; telephone: unknown; membres: unknown; familles: unknown; operations: unknown }): boolean {
  return !!l.groupe && l.telephone !== undefined && l.membres !== undefined && l.operations !== undefined && l.familles !== undefined;
}

interface Synchro {
  enAttente: number;
  cache: boolean;
}

function useDonneesGroupe(g: string): { donnees: DonneesGroupe; refuse: boolean; sansNom: boolean; synchro: Synchro } {
  const u = uid.value;
  const groupe = useDocument<GroupDoc>(`groups/${g}`);
  const telephone = useDocument<{ memberId: string | null; revoked?: boolean; lastSeenAt?: unknown }>(u ? `groups/${g}/devices/${u}` : null);
  const membres = useRequete<Membre>(u ? `membres-${g}` : null, () => query(collection(db!, 'groups', g, 'members'), orderBy('order')));
  const familles = useRequete<Famille>(u ? `familles-${g}` : null, () => query(collection(db!, 'groups', g, 'families')));
  const presets = useRequete<Preset>(u ? `presets-${g}` : null, () => query(collection(db!, 'groups', g, 'presets')));
  const operations = useRequete<Operation>(u ? `operations-${g}` : null, () => query(collection(db!, 'groups', g, 'operations')));
  const virements = useRequete<Virement>(u ? `virements-${g}` : null, () => query(collection(db!, 'groups', g, 'settlements')));

  const moi = telephone.data?.memberId ?? null;
  const gd = groupe.data ?? null;
  const vuServeur = telephone.data === undefined ? undefined : enMs(telephone.data?.lastSeenAt);
  const vuAvant = repereVisite(g, vuServeur) ?? null;
  const { comptees, orphelines } = useMemo(() => separerOrphelines(operations.data ?? [], gd?.status), [operations.data, gd?.status]);
  const donnees: DonneesGroupe = {
    g,
    groupe: gd,
    moi,
    auteur: u && moi ? { memberId: moi, uid: u } : null,
    peutEcrire: !!gd && !!moi && gd.status === 'ouvert',
    membres: membres.data ?? [],
    familles: (familles.data ?? []).filter((f) => !f.deleted),
    presets: (presets.data ?? []).filter((p) => !p.deleted),
    operations: comptees,
    orphelines,
    virements: virements.data ?? [],
    virementsCharges: virements.data !== undefined,
    clos: gd?.status === 'clos',
    peutCocher: !!gd && !!moi && gd.status === 'clos',
    toutesFamilles: familles.data ?? [],
    tousPresets: presets.data ?? [],
    organisateur: !!gd && !!moi && gd.organizers.includes(moi),
    uid: u,
    vuAvant,
    charge: donneesChargees({
      groupe: gd,
      telephone: telephone.data,
      membres: membres.data,
      familles: familles.data,
      operations: operations.data,
    }),
  };
  // Le document du téléphone (dernière visite) n'est pas compté : ce n'est pas une donnée du groupe.
  const lectures = [membres, familles, presets, operations, virements];
  const synchro: Synchro = {
    enAttente: lectures.reduce((n, l) => n + (l.nbEnAttente ?? 0), 0) + (groupe.enAttente ? 1 : 0),
    cache: !!groupe.cache || lectures.some((l) => l.cache !== false),
  };
  return {
    donnees,
    // Téléphone révoqué : son propre document le dit tout de suite (les autres écouteurs peuvent tarder à échouer).
    refuse: groupe.refuse || telephone.data === null || telephone.data?.revoked === true,
    sansNom: !!telephone.data && !telephone.enAttente && telephone.data.memberId == null,
    synchro,
  };
}

/**
 * Indicateur discret : « Synchronisé » / « En attente (n) » / « Hors ligne ». Recalculé à chaque
 * instantané (métadonnées incluses), à chaque `onSnapshotsInSync` et aux événements online/offline.
 */
export function IndicateurSynchro({ enAttente, cache }: Synchro) {
  const enLigne = useEnLigne();
  const [depuis, setDepuis] = useState<number | null>(null);
  const [, setTic] = useState(0);
  useEffect(() => {
    if (!db) return;
    return onSnapshotsInSync(db, () => setTic((t) => t + 1));
  }, []);
  useEffect(() => {
    if (!cache) {
      setDepuis(null);
      return;
    }
    const debut = Date.now();
    setDepuis(debut);
    const t = setTimeout(() => setTic((x) => x + 1), DELAI_CACHE_MS + 50);
    return () => clearTimeout(t);
  }, [cache]);
  const e = etatSynchro({ enLigne, cache, cacheDepuisMs: depuis === null ? 0 : Date.now() - depuis, enAttente });
  return (
    <span class={`synchro ${e.niveau}`} role="status" data-testid="synchro">
      {e.texte}
    </span>
  );
}

interface Props {
  g: string;
  onglet: Onglet;
  /** Masque la barre d'onglets (formulaires). */
  sansBarre?: boolean;
  children: (d: DonneesGroupe) => ComponentChildren;
}

/**
 * Écran d'un groupe : titre, erreurs d'écriture, contenu de l'onglet et barre d'onglets en bas
 * (mobile d'abord). Gère aussi l'accès refusé et la redirection vers le choix du nom.
 */
export function PageGroupe({ g, onglet, sansBarre = false, children }: Props) {
  const [, naviguer] = useLocation();
  const { donnees, refuse, sansNom, synchro } = useDonneesGroupe(g);

  useEffect(() => {
    if (sansNom) naviguer(`/groupe/${g}/nom`, { replace: true });
  }, [sansNom]);

  // Dernier groupe utilisé (retour direct au démarrage) ; oublié s'il n'est plus accessible.
  const ouvert = donnees.charge && (donnees.groupe?.status === 'ouvert' || donnees.groupe?.status === 'clos') && !refuse;
  useEffect(() => {
    if (refuse) oublierDernierGroupe(g);
    else if (ouvert) ecrireDernierGroupe(g);
  }, [refuse, ouvert, g]);

  // Groupe vu : après 2 s sur un écran du groupe (localStorage + document du téléphone).
  const pret = donnees.charge && !!donnees.auteur;
  useEffect(() => {
    if (!pret || !donnees.uid) return;
    const u = donnees.uid;
    const t = setTimeout(() => marquerVu(g, u), DELAI_VU_MS);
    return () => clearTimeout(t);
  }, [pret, g]);

  // Alerte rouge sur l'onglet Cagnotte : la caisse est passée sous 0 (modifications concurrentes).
  const potNegatif = useMemo(
    () => donnees.charge && computeBalances({ members: donnees.membres, families: donnees.familles, operations: donnees.operations }).potNegative,
    [donnees.charge, donnees.membres, donnees.familles, donnees.operations],
  );
  const nouveautes = donnees.charge ? compterNouveautes(documentsDuGroupe(donnees), donnees.vuAvant, donnees.uid) : 0;

  if (refuse) {
    return (
      <main class="page">
        <p class="erreur">Vous n’avez pas accès à ce groupe</p>
        <a class="bouton secondaire" href="#/">Mes groupes</a>
      </main>
    );
  }
  const gd = donnees.groupe;

  return (
    <>
      <main class={`page ${sansBarre ? '' : 'avec-barre'}`}>
        <a class="retour" href="#/">‹ Mes groupes</a>
        <div class="entete-groupe">
          {/* Onglet Dépenses : le nom du séjour est affiché dans la carte sombre ; le titre reste pour les lecteurs d'écran. */}
          <h1 class={onglet === 'depenses' && !sansBarre ? 'titre-masque' : undefined}>{gd?.name ?? '…'}</h1>
        </div>
        <div class="etat-groupe">
          <IndicateurSynchro {...synchro} />
          {nouveautes > 0 && (
            <span class="nouveautes" data-testid="nouveautes">
              {texteNouveautes(nouveautes)}
            </span>
          )}
        </div>
        {gd?.status === 'clos' && (
          <p class="info bandeau-clos" role="status" data-testid="bandeau-clos">
            {texteBandeauClos(gd.closedAt)}
          </p>
        )}
        {gd && gd.status !== 'ouvert' && gd.status !== 'clos' && <p class="info">Groupe en cours de suppression : lecture seule.</p>}
        {gd?.status === 'ouvert' && donnees.charge && donnees.virementsCharges && (donnees.orphelines.length > 0 || donnees.virements.length > 0) && (
          <p class="avertissement" role="status" data-testid="cloture-interrompue">
            {texteInterruption(donnees.orphelines.length, donnees.virements.filter((v) => v.done).length)}
          </p>
        )}
        {erreurEcriture.value && (
          <p class="erreur" role="alert">
            {messageErreurEcriture(erreurEcriture.value, gd?.status)}{' '}
            <button type="button" class="lien-bouton" onClick={() => (erreurEcriture.value = null)}>
              Fermer
            </button>
          </p>
        )}
        {children(donnees)}
      </main>
      {!sansBarre && (
        <nav class="barre-onglets" aria-label="Sections du groupe">
          {ONGLETS.map((o) => (
            <a
              key={o.id}
              href={o.lien(g)}
              class={`onglet-bas ${o.id === 'cagnotte' && potNegatif ? 'alerte' : ''}`}
              aria-current={onglet === o.id ? 'page' : undefined}
              title={o.id === 'cagnotte' && potNegatif ? 'La cagnotte est négative' : undefined}
            >
              <span class="icone-onglet" aria-hidden="true">
                {ICONES[o.id]}
              </span>
              <span>{o.nom}</span>
              {o.id === 'cagnotte' && potNegatif && <span class="point-alerte" data-testid="alerte-onglet" aria-hidden="true" />}
            </a>
          ))}
        </nav>
      )}
    </>
  );
}
