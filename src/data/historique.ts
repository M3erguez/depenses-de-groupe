/**
 * Historique, versions, conflits et nouveautés (architecture §2 « Hors ligne et historique », étape 5).
 * TypeScript pur, sans Firebase ni DOM : tout est testable directement avec Vitest.
 *
 * Une entrée `groups/{g}/history/{id}` = { coll, targetId, action, before, after, baseRev, by, byUid, at, clientAt }.
 */
import { formatEuros, POT, type Category, type Id, type Period } from '../calc';
import { formaterDate, libellePresence } from './dates';
import { descriptionOperation } from './cagnotte';
import { libelleDepense } from './depenses';

type Donnees = Record<string, unknown>;

export type Action = 'create' | 'update' | 'delete' | 'restore' | 'revert' | 'close' | 'reopen';

export interface EntreeHistorique {
  id: string;
  coll: string;
  targetId: string;
  action: Action;
  before: Donnees | null;
  after: Donnees | null;
  baseRev: number | null;
  by: Id;
  byUid: string;
  /** Horodatage serveur (estimé tant que l'écriture n'est pas synchronisée). */
  at: unknown;
  clientAt?: number;
}

/** Ce qu'il faut pour écrire des noms à la place des identifiants. */
export interface ContexteHistorique {
  nomMembre: (id: Id) => string;
  nomFamille: (id: Id) => string;
  categories: readonly Category[];
}

// ---------------------------------------------------------------- horodatages

/** Millisecondes d'un horodatage Firestore (Timestamp), d'une date, d'un nombre ; `null` sinon. */
export function enMs(t: unknown): number | null {
  if (t == null) return null;
  if (typeof t === 'number') return t;
  if (t instanceof Date) return t.getTime();
  if (typeof t === 'object') {
    const o = t as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.seconds === 'number') return o.seconds * 1000 + Math.floor((o.nanoseconds ?? 0) / 1e6);
  }
  return null;
}

/** « sam. 12/07 14:32 » (heure du téléphone). */
export function formaterInstant(ms: number): string {
  const d = new Date(ms);
  const jour = d.toLocaleDateString('fr-FR', { weekday: 'short' });
  const p = (n: number) => String(n).padStart(2, '0');
  return `${jour} ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Instant d'une entrée : serveur, sinon heure du téléphone. */
export function instantEntree(e: Pick<EntreeHistorique, 'at' | 'clientAt'>): number | null {
  return enMs(e.at) ?? e.clientAt ?? null;
}

// ---------------------------------------------------------------- champs

export interface Changement {
  champ: string;
  avant: string;
  apres: string;
}

/** « 1 part », « 0,5 part », « 2 parts ». */
function texteParts(centi: number): string {
  const n = (centi / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  return `${n} part${centi >= 200 ? 's' : ''}`;
}

const liste = (l: string[], vide: string) => (l.length > 0 ? l.join(', ') : vide);

type Formateur = (v: unknown, c: ContexteHistorique) => string;

const nomOuAucun = (v: unknown, c: ContexteHistorique, aucun: string) => (typeof v === 'string' && v ? c.nomMembre(v) : aucun);

const FORMATEURS: Record<string, Record<string, [string, Formateur]>> = {
  operations: {
    amountCents: ['montant', (v) => (typeof v === 'number' && Number.isInteger(v) ? formatEuros(v) : '—')],
    date: ['date', (v) => (typeof v === 'string' && v ? formaterDate(v) : '—')],
    label: ['libellé', (v) => (typeof v === 'string' && v.trim() ? v.trim() : 'aucun')],
    categoryId: ['catégorie', (v, c) => (typeof v === 'string' && v ? (c.categories.find((x) => x.id === v)?.name ?? 'inconnue') : 'aucune')],
    payers: [
      'payé par',
      (v, c) => {
        const l = Array.isArray(v) ? (v as Array<{ who: string; amountCents: number }>) : [];
        const nom = (w: string) => (w === POT ? 'la cagnotte' : c.nomMembre(w));
        if (l.length === 1) return nom(l[0]!.who);
        return liste(l.map((p) => `${nom(p.who)} ${formatEuros(p.amountCents)}`), 'personne');
      },
    ],
    beneficiaries: [
      'pour qui',
      (v, c) => {
        const l = Array.isArray(v) ? (v as Array<{ memberId: string; weightCenti: number }>) : [];
        return liste(
          l.map((b) => (b.weightCenti === 100 ? c.nomMembre(b.memberId) : `${c.nomMembre(b.memberId)} (${String(b.weightCenti / 100).replace('.', ',')})`)),
          'personne',
        );
      },
    ],
    from: ['de', (v, c) => nomOuAucun(v, c, 'personne')],
    to: ['à', (v, c) => nomOuAucun(v, c, 'personne')],
    // Jamais les octets : seulement la présence de la photo du ticket (étape 8).
    hasReceipt: ['photo du ticket', (v) => (v === true ? 'ajoutée' : 'aucune')],
  },
  members: {
    name: ['nom', (v) => String(v ?? '')],
    weightCenti: ['part', (v) => (typeof v === 'number' ? texteParts(v) : '—')],
    periods: ['présence', (v) => libellePresence(Array.isArray(v) ? (v as Period[]) : [])],
    familyId: ['famille', (v, c) => (typeof v === 'string' && v ? c.nomFamille(v) : 'aucune')],
    removed: ['retiré', (v) => (v ? 'oui' : 'non')],
  },
  families: {
    name: ['nom', (v) => String(v ?? '')],
    referentId: ['référent', (v, c) => nomOuAucun(v, c, 'aucun')],
  },
  presets: {
    name: ['nom', (v) => String(v ?? '')],
    memberIds: ['membres', (v, c) => liste((Array.isArray(v) ? (v as string[]) : []).map(c.nomMembre), 'aucun')],
  },
  groups: {
    name: ['nom', (v) => String(v ?? '')],
    categories: ['catégories', (v) => liste((Array.isArray(v) ? (v as Category[]) : []).map((x) => x.name), 'aucune')],
    potHolderId: ['porteur de la cagnotte', (v, c) => nomOuAucun(v, c, 'personne')],
    status: ['état', (v) => (v === 'clos' ? 'clos' : v === 'ouvert' ? 'ouvert' : String(v ?? ''))],
    organizers: ['organisateurs', (v, c) => liste((Array.isArray(v) ? (v as string[]) : []).map(c.nomMembre), 'aucun')],
  },
};

/** Champs « métier » d'un document (ceux qu'on compare, affiche et rétablit ; jamais l'audit). */
export const CHAMPS_METIER: Record<string, string[]> = {
  operations: ['type', 'amountCents', 'date', 'label', 'categoryId', 'payers', 'beneficiaries', 'from', 'to', 'subtype'],
  members: ['name', 'weightCenti', 'familyId', 'periods', 'removed'],
  families: ['name', 'referentId'],
  presets: ['name', 'memberIds'],
  groups: ['name', 'categories', 'potHolderId'],
};

const egal = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Champs changés entre deux états, en français (« montant : 45,00 € → 52,30 € »). */
export function champsChanges(coll: string, before: Donnees | null, after: Donnees | null, c: ContexteHistorique): Changement[] {
  const f = FORMATEURS[coll] ?? {};
  const out: Changement[] = [];
  for (const [k, [champ, fmt]] of Object.entries(f)) {
    const a = before?.[k];
    const b = after?.[k];
    if (egal(a, b)) continue;
    const avant = fmt(a ?? null, c);
    const apres = fmt(b ?? null, c);
    // Ex. payeur unique : son montant suit celui de la dépense, rien de lisible n'a changé.
    if (avant === apres) continue;
    out.push({ champ, avant, apres });
  }
  return out;
}

/** « (45,00 € → 52,30 €) » pour le seul montant, sinon « (libellé : A → B ; montant : … ) », 3 champs au plus. */
export function resumeChangements(ch: readonly Changement[]): string {
  if (ch.length === 0) return '';
  if (ch.length === 1 && ch[0]!.champ === 'montant') return ` (${ch[0]!.avant} → ${ch[0]!.apres})`;
  const vus = ch.slice(0, 3).map((x) => `${x.champ} : ${x.avant} → ${x.apres}`);
  return ` (${vus.join('\u00a0; ')}${ch.length > 3 ? '\u00a0; …' : ''})`;
}

// ---------------------------------------------------------------- phrases

/** « la dépense Courses », « le membre Chloé », « la famille Martin », « le groupe réutilisable Enfants », « le groupe Vacances ». */
export function nomCible(coll: string, d: Donnees | null, c: ContexteHistorique): string {
  const nom = typeof d?.name === 'string' && d.name ? ` ${d.name}` : '';
  switch (coll) {
    case 'operations': {
      const libelle = libelleDepense({ label: (d?.label as string) ?? '', categoryId: (d?.categoryId as string | null) ?? null }, c.categories);
      return d?.type === 'depense' || !d?.type ? `la dépense ${libelle}` : descriptionOperation(d, c.nomMembre);
    }
    case 'members':
      return `le membre${nom}`;
    case 'families':
      return `la famille${nom}`;
    case 'presets':
      return `le groupe réutilisable${nom}`;
    case 'groups':
      return `le groupe${nom}`;
    default:
      return 'un élément';
  }
}

/** Montant entre parenthèses pour une dépense créée / supprimée. */
function montantDe(coll: string, d: Donnees | null): string {
  return coll === 'operations' && typeof d?.amountCents === 'number' ? ` (${formatEuros(d.amountCents)})` : '';
}

/** Phrase sans l'auteur ni la date : « a modifié la dépense Courses (45,00 € → 52,30 €) ». */
export function actionEnClair(e: Pick<EntreeHistorique, 'coll' | 'action' | 'before' | 'after'>, c: ContexteHistorique): string {
  const { coll, action, before, after } = e;
  const ref = action === 'create' ? after : (before ?? after);
  const cible = nomCible(coll, ref, c);
  const ch = champsChanges(coll, before, after, c);
  switch (action) {
    case 'create':
      return `${coll === 'families' || coll === 'presets' || coll === 'groups' ? 'a créé' : 'a ajouté'} ${cible}${montantDe(coll, after)}${coll === 'operations' && after?.hasReceipt === true ? ' avec la photo du ticket' : ''}`;
    case 'delete':
      return `a supprimé ${cible}${montantDe(coll, before)}`;
    case 'restore':
      return `a restauré ${cible}${montantDe(coll, after)}`;
    case 'revert':
      return `a rétabli une version précédente de ${cible}${resumeChangements(ch)}`;
    case 'close':
      return `a clos ${cible}`;
    case 'reopen':
      return `a rouvert ${cible}`;
    default: {
      if (coll === 'members' && ch.length === 1 && ch[0]!.champ === 'retiré') {
        return `${after?.removed ? 'a retiré' : 'a rétabli'} ${cible}`;
      }
      if (coll === 'operations' && ch.length === 1 && ch[0]!.champ === 'photo du ticket') {
        return `${after?.hasReceipt === true ? 'a ajouté' : 'a retiré'} la photo du ticket de ${cible}`;
      }
      return `a modifié ${cible}${resumeChangements(ch)}`;
    }
  }
}

/** Ligne complète : « Marc a modifié la dépense Courses (45,00 € → 52,30 €) – sam. 12/07 14:32 ». */
export function ligneHistorique(e: EntreeHistorique, c: ContexteHistorique): string {
  const ms = instantEntree(e);
  return `${c.nomMembre(e.by)} ${actionEnClair(e, c)}${ms !== null ? ` – ${formaterInstant(ms)}` : ''}`;
}

// ---------------------------------------------------------------- conflits

/** Ordre d'application sur le serveur : `at` (une écriture pas encore synchronisée passe en dernier), puis `clientAt`. */
function ordre(a: EntreeHistorique, b: EntreeHistorique): number {
  const ta = enMs(a.at) ?? Number.POSITIVE_INFINITY;
  const tb = enMs(b.at) ?? Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta < tb ? -1 : 1;
  return (a.clientAt ?? 0) - (b.clientAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Entrées triées dans l'ordre où elles ont été appliquées. */
export function trierEntrees<T extends EntreeHistorique>(l: readonly T[]): T[] {
  return [...l].sort(ordre);
}

export interface Conflit {
  /** Entrées parties de la même version (même `targetId`, même `baseRev`), dans l'ordre d'application. */
  entrees: EntreeHistorique[];
  /** Les auteurs (memberId) de ces modifications simultanées, sans doublon. */
  auteurs: Id[];
}

/**
 * Deux entrées (ou plus) du même élément avec le même `baseRev` : modifications faites en même temps
 * à partir de la même version. La dernière appliquée a gagné ; les autres sont des « versions écrasées ».
 * Renvoie l'ensemble des entrées écrasées et, pour chacune des entrées en conflit, son conflit.
 */
export function detecterConflits(entrees: readonly EntreeHistorique[]): { ecrasees: Set<string>; conflits: Map<string, Conflit> } {
  const paquets = new Map<string, EntreeHistorique[]>();
  for (const e of entrees) {
    if (e.baseRev == null) continue;
    const k = `${e.coll}/${e.targetId}#${e.baseRev}`;
    const l = paquets.get(k) ?? [];
    l.push(e);
    paquets.set(k, l);
  }
  const ecrasees = new Set<string>();
  const conflits = new Map<string, Conflit>();
  for (const l of paquets.values()) {
    if (l.length < 2) continue;
    const tries = trierEntrees(l);
    const c: Conflit = { entrees: tries, auteurs: [...new Set(tries.map((e) => e.by))] };
    tries.forEach((e, i) => {
      conflits.set(e.id, c);
      if (i < tries.length - 1) ecrasees.add(e.id);
    });
  }
  return { ecrasees, conflits };
}

/**
 * Conflits encore « actifs » : la dernière modification connue d'un élément fait partie d'un conflit
 * (personne n'a repris l'élément depuis). Clé : `targetId` ; valeur : les auteurs concernés.
 */
export function conflitsActifs(entrees: readonly EntreeHistorique[], coll?: string): Map<string, Id[]> {
  const { conflits } = detecterConflits(entrees);
  const derniere = new Map<string, EntreeHistorique>();
  for (const e of trierEntrees(entrees)) if (!coll || e.coll === coll) derniere.set(`${e.coll}/${e.targetId}`, e);
  const out = new Map<string, Id[]>();
  for (const e of derniere.values()) {
    const c = conflits.get(e.id);
    if (c) out.set(e.targetId, c.auteurs);
  }
  return out;
}

/** Qui citer dans « modifiée en même temps par X » : les autres auteurs (ou tous, si c'est seulement moi). */
export function autresAuteurs(auteurs: readonly Id[], moi: Id | null): Id[] {
  const autres = auteurs.filter((a) => a !== moi);
  return autres.length > 0 ? autres : [...auteurs];
}

// ---------------------------------------------------------------- versions

/**
 * Champs à réécrire pour « Revenir à cette version » : champs métier de `version` qui diffèrent de
 * l'état `actuel`. `removed` (membre) n'est rétabli que par un organisateur (règles). Un élément
 * supprimé est aussi restauré. Renvoie `null` si l'état actuel est déjà celui de la version.
 */
export function champsRetour(
  coll: string,
  actuel: Donnees,
  version: Donnees,
  opts: { organisateur: boolean },
): Donnees | null {
  const out: Donnees = {};
  for (const k of CHAMPS_METIER[coll] ?? []) {
    if (!(k in version)) continue;
    if (k === 'removed' && !opts.organisateur) continue;
    if (!egal(actuel[k], version[k])) out[k] = version[k] ?? null;
  }
  if (coll !== 'groups' && actuel.deleted === true) {
    out.deleted = false;
    out.deletedAt = null;
    out.deletedBy = null;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Une version qu'on peut rétablir : elle décrit un élément existant (ni création vide, ni suppression). */
export function versionRetablissable(e: Pick<EntreeHistorique, 'action' | 'after'>): boolean {
  return !!e.after && e.action !== 'delete' && e.after.deleted !== true;
}

// ---------------------------------------------------------------- nouveautés

export interface DocAudite {
  updatedAt?: unknown;
  updatedByUid?: string;
}

/** Modifié par un autre téléphone après `depuisMs` ? */
export function estNouveau(d: DocAudite, depuisMs: number | null, monUid: string | null): boolean {
  if (depuisMs === null) return false;
  const t = enMs(d.updatedAt);
  return t !== null && t > depuisMs && !!d.updatedByUid && d.updatedByUid !== monUid;
}

/** Nombre de documents modifiés par d'autres depuis la dernière visite. */
export function compterNouveautes(docs: Iterable<DocAudite>, depuisMs: number | null, monUid: string | null): number {
  let n = 0;
  for (const d of docs) if (estNouveau(d, depuisMs, monUid)) n++;
  return n;
}

/** « 3 nouveautés depuis votre dernière visite » ; chaîne vide pour 0. */
export function texteNouveautes(n: number): string {
  if (n <= 0) return '';
  return `${n} nouveauté${n > 1 ? 's' : ''} depuis votre dernière visite`;
}

/** Erreur Firestore « index manquant » (requête composite sans index créé dans la console). */
export function estErreurIndex(e: unknown): boolean {
  const o = e as { code?: string; message?: string } | null;
  return !!o && o.code === 'failed-precondition' && /index/i.test(o.message ?? '');
}
