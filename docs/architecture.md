# Architecture – Dépenses de groupe

Référence technique pour tout le développement. Cahier des charges fonctionnel : document « Cahier des charges – Dépenses de groupe » (validé le 28/11/2026).

## 1. Pile

- **Vite + TypeScript strict**, **Preact + @preact/signals**, routage **wouter-preact** en mode hash (`#/groupe/abc`) car GitHub Pages ne réécrit pas les URL.
- **vite-plugin-pwa** (Workbox `generateSW`, `registerType: 'prompt'`, message « Nouvelle version disponible »), icônes 192/512 + apple-touch-icon 180.
- **Firebase JS SDK modulaire** : `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })`, `signInAnonymously`. Formule Spark : pas de Cloud Functions, pas de Cloud Storage.
- **Vitest** (module de calcul, 100 %) ; **@firebase/rules-unit-testing** + émulateur Firestore en CI pour les règles.
- **jsPDF + jspdf-autotable** en import dynamique.
- Déploiement **GitHub Pages** via `.github/workflows/deploy.yml` (`actions/upload-pages-artifact` + `actions/deploy-pages`), `base: '/depenses-de-groupe/'`.
- Interface **100 % en français**.

Arborescence :
- `src/calc/` : TypeScript pur sans Firebase (`money.ts`, `split.ts`, `presence.ts`, `balances.ts`, `settle.ts`).
- `src/data/` : `firebase.ts`, écouteurs, `write.ts` (toute écriture = `writeBatch` document + entrée d'historique).
- `src/ui/` : Accueil, Rejoindre, Choisir mon nom, puis par groupe : Dépenses, Soldes, Membres, Cagnotte, Historique, Réglages.
- `src/export/` : PDF, JSON.

### Pièges de plateforme
1. **iPhone** : Safari et la PWA installée n'ont pas le même stockage. Si l'invitation s'ouvre hors mode standalone (`navigator.standalone` faux / `display-mode: standalone` faux), ne pas rattacher : afficher « Ajoutez l'app à l'écran d'accueil (Partager → Sur l'écran d'accueil), ouvrez-la puis tapez le code XXXX-XXXX ». Android : bouton « Installer » via `beforeinstallprompt`.
2. Première ouverture **en ligne** obligatoire (`signInAnonymously`), ensuite hors ligne complet.
3. `navigator.storage.persist()`.
4. Montants : `inputmode="decimal"`, accepter « , » et « . » ; affichage `Intl.NumberFormat('fr-FR', {style:'currency', currency:'EUR'})`. PDF : remplacer U+202F par une espace ; vérifier « € ».
5. Console Firebase (utilisateur, guidé) : auth anonyme, domaine autorisé `m3erguez.github.io`, restriction de la clé API par référent HTTP, App Check optionnel. La config Firebase est publique : la sécurité repose sur les règles.

## 2. Modèle de données Firestore

Conventions : ids générés côté client ; dates de séjour `'AAAA-MM-JJ'` ; montants en **centimes entiers** ; parts en **centièmes entiers** (`weightCenti` 100 = 1 part, 50 = 0,5). Aucun flottant dans les calculs.

Audit commun à tout document modifiable : `createdAt, createdBy (memberId), updatedAt (serverTimestamp), updatedBy (memberId), updatedByUid, rev (int +1), deleted (bool), deletedAt, deletedBy`. Lecture avec `serverTimestamps: 'estimate'`.

```
users/{uid}                        groups: string[]            (propriétaire seul)
invites/{code}                     code aléatoire 10 car. (sans 0/O/1/I, ~50 bits)
  groupId, active: bool, createdAt
groups/{g}
  name, createdAt, createdByUid, organizers: string[] (memberIds),
  status: 'ouvert'|'clos'|'suppression', inviteCode, categories: [{id,name,emoji}],
  potHolderId: string|null,
  potDecision: null|{mode:'porteur'|'parts'|'report'|'autre', note, decidedBy, decidedAt},
  closedAt, closedBy, schemaVersion, updatedAt, updatedBy, rev
groups/{g}/devices/{uid}           inviteCode, memberId|null, pinHash|null (vidé après rattachement),
                                   revoked: bool, createdAt, lastSeenAt
groups/{g}/pins/{memberId}         pinHash = SHA-256 hex de `${g}:${memberId}:${pin}`, createdAt (read: false)
groups/{g}/members/{m}             name, weightCenti, familyId|null,
                                   periods: [{from, to|null}] (triées, sans chevauchement, bornes incluses),
                                   removed: bool, order: int, + audit
groups/{g}/families/{f}            name, referentId, + audit
groups/{g}/presets/{p}             name, memberIds: string[], + audit
groups/{g}/operations/{id}
  type: 'depense'|'transfert'|'versement'|'apport'|'sortie'
  amountCents, date, label, categoryId|null
  payers: [{who: memberId|'POT', amountCents}]        (depense ; somme = amountCents)
  beneficiaries: [{memberId, weightCenti}]            (depense, apport)
  from, to: memberId|null                              (transfert, versement, sortie)
  subtype: 'pret'|'remboursement'|'reglement'|'reste_cagnotte'|null
  hasReceipt: bool, clientCreatedAt: number, + audit
  collecteId?: string                                  (facultatif, versement : voir « Contribution des participants »)
groups/{g}/receipts/{operationId}  data: Bytes (viser 150–250 Ko, plafond règles 900 000 o),
                                   mime, width, height, createdBy, createdAt (getDoc à la demande)
groups/{g}/settlements/{id}        fromEntity, toEntity ('M:<id>'|'F:<id>'), fromMemberId, toMemberId,
                                   amountCents, done, doneAt, doneBy, doneByUid
groups/{g}/history/{id}            (ajout seul) coll, targetId,
                                   action: create|update|delete|restore|revert|close|reopen,
                                   before|null, after|null (sans octets photo), baseRev|null,
                                   by, byUid, at: serverTimestamp, clientAt
```

### Hors ligne et historique
- Chaque modification = `writeBatch` (document `rev+1` + entrée d'historique), atomique, mise en file hors ligne.
- Conflit : dernière écriture gagne ; deux entrées d'historique avec le même `baseRev` sur le même `targetId` → marquées « version écrasée » + bouton « Revenir à cette version » (action `revert`).
- Suppression douce + Corbeille « Restaurer ».
- Écouteurs permanents sur un groupe ouvert : group, members, families, presets, operations (supprimées incluses, filtrées côté client), settlements. Historique à la demande (`orderBy('at','desc').limit(50)` ; `where('targetId','==',x).orderBy('at')` → index composite dans `firestore.indexes.json`).
- Indicateur : `metadata.hasPendingWrites`, `fromCache`, `onSnapshotsInSync`, `navigator.onLine` → « Synchronisé » / « En attente (n) » / « Hors ligne ».
- Écriture rejetée à la synchro (ex. groupe clos entre-temps) → « Modification refusée : le groupe est clos ».
- Badge nouveautés : compter en mémoire les documents `updatedAt > lastSeenAt` et `updatedByUid ≠ moi` ; `lastSeenAt` en localStorage + `devices.lastSeenAt`, mis à jour après 2 s sur l'écran du groupe.
- Mise en œuvre (étape 5) : `src/data/historique.ts` (phrases, conflits, retour à une version, badge ; pur), `src/data/versions.ts` (restaurer, revert, `lastSeenAt`), `src/data/synchro.ts`, `src/ui/Historique.tsx` (onglet Historique : Modifications / Corbeille ; `#/groupe/:g/historique/:coll/:id`), `src/ui/nouveautes.ts`. « En attente (n) » = documents écoutés portant `hasPendingWrites` (le document du téléphone n'est pas compté). Le badge ne compte pas le document du groupe (catégories par défaut écrites par la première dépense). Une famille supprimée garde `memberIdsSupprimes` pour rattacher ses membres à la restauration. Sans index composite, l'historique d'un élément est relu sans `orderBy` et trié sur le téléphone, avec un message.
- Mise en œuvre (étape 6) : `src/data/cagnotte.ts` (pur : formulaires versement / sortie / apport / transfert, contrôle de caisse via `checkOperationPot`, mouvements de la caisse, `planProvisoire`, phrases d'historique), `src/ui/Cagnotte.tsx` (onglet + formulaires `#/groupe/:g/cagnotte/:type/:id`), `src/ui/FormTransfert.tsx` (`#/groupe/:g/transfert/:id`). Le plan provisoire des Soldes applique la décision `porteur` (la caisse est comptée dans le solde du porteur) ; sans porteur désigné, aucun plan. « Fait » crée un transfert `reglement`. Aucune modification des règles Firestore (le porteur passe par la clause « membre » de `groups`).
- Mise en œuvre (étape 7) : `src/data/cloture.ts` (pur sauf `ecrireLots` / `cocherVirement` : aperçu par décision `apercuCloture`, lots `preparerCloture` / `preparerReouverture`, textes), `src/ui/Cloture.tsx` (assistant `#/groupe/:g/cloture`, organisateur seulement), `src/ui/Soldes.tsx` (bouton « Clôturer le séjour » en bas ; groupe clos : virements figés « fait » + « Rouvrir le séjour »), `src/ui/ListeSoldes.tsx`. **La clôture est écrite en deux lots, dans cet ordre** : (1) opérations `reste_cagnotte` + historique, groupe encore ouvert ; (2) dernier lot : documents `settlements` + `status: 'clos'` (+ `potDecision`, `closedAt`, `closedBy`) + historique `close`. Raison : les règles évaluent `canEdit` sur l'état APRÈS le lot ; une opération créée dans le même lot que `status: 'clos'` est refusée (testé). À la réouverture, `status: 'ouvert'` est dans le PREMIER lot (les transferts `reglement` créés ensuite sont acceptés). Les lots sont plafonnés à 400 écritures. **Identifiants déterministes** (l'aperçu = l'écriture) : opérations de reste de cagnotte `reste_cagnotte-r<rev du groupe>-…`, virements figés `virement-r<rev>-<entité débitrice>-<entité créancière>`, règlement issu d'un virement « fait » `reglement-<id du virement>`. Un nouvel essai depuis la même version réécrit les mêmes documents ; une seconde clôture préparée en même temps (autre téléphone) est refusée en entier par les règles (mise à jour d'un `settlements` existant) ; une réouverture envoyée deux fois ne crée pas deux règlements ; chaque clôture / réouverture augmente `rev` (pas de collision avec une clôture précédente). **Clôture interrompue** (premier lot passé, dernier refusé) : sur un groupe OUVERT, toute `reste_cagnotte` non supprimée est « orpheline » : non comptée (`separerOrphelines`, `DonneesGroupe.orphelines`), avertissement « clôture interrompue », et la clôture suivante la supprime en douceur dans son premier lot (ou la réécrit si même identifiant). Les virements figés restés sur un groupe ouvert (réouverture interrompue) : ceux cochés « fait » comptent comme règlements (Soldes, aperçu) et la clôture suivante les convertit puis les supprime. À la réouverture, le règlement d'un virement et la suppression de ce virement sont dans le même lot. **Données du serveur** : la clôture relit groupe, opérations, membres, familles et settlements sur le serveur (`getDocsFromServer`) et s'arrête s'ils diffèrent de l'affichage (hors ligne : « Connexion Internet nécessaire ») ; la réouverture part des settlements du serveur (un « fait » coché sur un autre téléphone n'est pas perdu). Groupe clos : `planFigeCoherent` vérifie que le plan figé solde exactement les soldes, sinon alerte « rouvrir puis clôturer à nouveau ». Les `reste_cagnotte` ne se restaurent pas depuis la corbeille et n'ont pas de « Revenir à cette version ». Mode « autre » : le brouillon (note) est gardé en sessionStorage pendant la saisie des mouvements ; clôture refusée tant que la caisse n'est pas à 0. Dépense à corriger ou caisse négative : clôture impossible. Le cochage « fait » d'un groupe clos écrit seulement `done/doneAt/doneBy/doneByUid` (pas d'historique). Aucune modification des règles Firestore.
- Mise en œuvre (étape 8) : `src/data/photo.ts` (pur : dimensions cibles 1280 px, réglages qualité 0,6 → 0,5 → 0,4 puis côté −20 % jusqu'à ≤ 250 Ko, plafond 900 000 o), `src/ui/compression.ts` (canvas ; `createImageBitmap` avec `imageOrientation: 'from-image'` ; WebP si le navigateur sait l'encoder, sinon JPEG), `src/data/tickets.ts` (document `receipts/{id}` créé / supprimé dans le lot de la dépense, `lireTicket` = `getDoc` à la demande), `src/ui/PhotoTicket.tsx` (champ du formulaire, visionneuse plein écran, zoom natif). Photo et dépense partent dans le MÊME lot (`ecrire(..., supplement)`), sans historique sur `receipts` : l'historique ne parle que de `operations.hasReceipt` (« a ajouté / retiré la photo du ticket de la dépense X »). **Remplacement = deux lots** (suppression puis création) : supprimer et recréer le même document dans un seul lot est refusé par les règles (testé, elles y voient une modification). Aucun écouteur sur `receipts` ; la consultation hors ligne vient du cache persistant Firestore après un premier affichage (testé en e2e), une photo jamais ouverte sur ce téléphone affiche « Photo indisponible ». Groupe clos : la ligne de dépense avec photo reste un lien (formulaire en lecture seule : « Voir la photo » seulement). Aucune modification des règles Firestore.
- Mise en œuvre (étape 9) : `src/export/donnees.ts` (pur : `preparerPdf` = tableaux de chaînes prêts à dessiner, mêmes soldes et plan que l'écran Soldes ; `construireSauvegarde` ; noms de fichiers ; `nettoyerPdf` retire U+202F / U+00A0 et les caractères hors WinAnsi), `src/export/pdf.ts` (jsPDF + jspdf-autotable importés à la demande, polices standard : accents et « € » vérifiés, pas de police TTF embarquée), `src/export/sauvegarde.ts` (historique paginé par 300, photos en base64), `src/export/fichier.ts`, `src/ui/Exporter.tsx` (bouton en bas de Soldes, séjour ouvert ou clos, tous les membres). Le fichier est PRÉPARÉ puis remis par un second clic (`navigator.share` exige un geste récent) : « Partager / Enregistrer » si `navigator.canShare({files})`, « Télécharger » (lien blob) sinon, « Ouvrir » (nouvel onglet) sur iPhone. Le chunk jsPDF est précaché par Workbox ; `globIgnores` écarte canvg, html2canvas et dompurify (inutilisés). La sauvegarde exclut `devices`, `pins`, `invites` et le `inviteCode` du groupe ; photos cochées par défaut si ≤ 20 Mo estimés. Pas d'import. Aucune modification des règles Firestore.
- Mise en œuvre (étape 10) : `src/data/roles.ts` (pur : `ajouterOrganisateur` / `retirerOrganisateur` (jamais zéro) / `transmettreRole`, `libelleVisite`, `nomConfirme`, `decouper` ; écritures : organisateurs avec historique, renommage, `retirerMembreEtTelephones` / `retablirMembreEtTelephones` (membre + `devices.revoked` dans le MÊME lot), `revoquerTelephone`, `reinitialiserCode` (supprime `pins/{m}`), `changerLien` (nouvelle invite active + ancienne `active:false` + `groups.inviteCode`, un lot), `definirLienActif`, `demarrerSuppression` (statut `suppression` + invite désactivée, un lot), `purgerGroupe`), `src/ui/Reglages.tsx` (`#/groupe/:g/reglages`, lien « Réglages du groupe » en bas de l'onglet Membres ; visible de tous, renommer pour tous les membres identifiés, le reste pour les organisateurs). Toute action d'organisateur est faite EN LIGNE (« Connexion Internet nécessaire » sinon, boutons désactivés) ; seul le renommage passe hors ligne. **Purge** : reprenable (chaque étape relit le serveur), lots de 400 au plus ; ordre : tickets (identifiants des dépenses `hasReceipt`), codes (`pins`, non listables : un par membre), historique, dépenses, virements, groupes réutilisables, familles, membres, téléphones des autres, puis dernier lot = son téléphone + le groupe + `users/{uid}.groups` (`arrayRemove`). Un groupe `suppression` propose « Terminer la suppression » à l'organisateur ; les autres téléphones voient « en cours de suppression : lecture seule » puis perdent l'accès. L'index « Mes groupes » des autres membres n'est pas nettoyé (carte « Accès retiré »). Retirer un membre organisateur est refusé par l'interface (retirer d'abord son rôle). « Rétablir » rend l'accès à TOUS les téléphones révoqués du membre (y compris révoqués à la main). Réinitialiser le code : les téléphones déjà rattachés continuent ; un NOUVEAU téléphone crée un nouveau code. « Je ne suis pas dans la liste » sur un groupe clos : « Le séjour est clôturé : impossible d'ajouter un membre ». **Règles (étape 10), cinq modifications** : (1) `groups` update par un organisateur exige `organizers is list` et `1 <= size <= 20` (sans `is list`, une chaîne passait le test `size() >= 1` et aucun organisateur n'était plus reconnu) ; (2) `groups` update (membre ou organisateur) exige `name` chaîne de 1 à 60 caractères (comme à la création : un nom vide ou non textuel cassait l'affichage de tous) ; (3) `members` update : passer `removed` à `true` est refusé pour un membre présent dans `organizers` (APRÈS le lot) : retirer d'abord son rôle (l'interface le disait, les règles l'imposent ; évite un organisateur retiré, aux téléphones révoqués) ; (4) `pins` create et (5) `history` create refusés quand le groupe est (après le lot) en `suppression` : rien ne peut plus être créé par un membre pendant la purge (ces documents auraient survécu à la suppression du groupe). La purge supprime aussi les photos `receipts` restantes sans dépense `hasReceipt` (lues par 20). `changerLien` et `demarrerSuppression` relisent le groupe sur le serveur (code d'invitation à jour). Un téléphone révoqué d'un membre retiré ne se rétablit pas seul (« Rétablir » le membre). Limites connues (choix de conception) : un téléphone révoqué dont le membre n'est PAS retiré peut, avec un nouvel uid et un lien actif, se rattacher de nouveau avec le code à 4 chiffres (retirer le membre, ou changer le lien et réinitialiser le code) ; après une réinitialisation, le premier téléphone qui crée le code d'un membre s'y rattache (comme pour un membre ajouté sans code).
- **Contribution des participants** (cagnotte) : `src/data/cagnotte.ts` (`contributionParts`, `apercuContribution`, `verifierContribution`, `regrouperContributions`), `src/data/operations.ts` (`creerContribution`), formulaire `#/groupe/:g/cagnotte/contribution/nouveau`. On saisit un montant PAR PART ; chaque participant coché verse `round(montantCents × weightCenti / 100)` (centimes entiers, arrondi au centime le plus proche, demi vers le haut ; ex. 50,00 € par part : 1 part → 50,00 €, 0,5 → 25,00 €, 1,5 → 75,00 €). Enregistrement = payé tout de suite : UN document `operations` de type `versement` par participant (aucun nouveau type), `from` = membre, même `collecteId` facultatif (nouveau champ, absent des anciens versements) et libellé (défaut « Contribution »), chacun avec son entrée d'historique, par lots de 100 versements au plus (testé aux règles). Le moteur de calcul n'a pas changé : `collecteId` n'est jamais lu. L'onglet Cagnotte regroupe les versements d'un même `collecteId` (et de la même date) en une ligne dépliable « Contribution – 12 participants – 575,00 € » ; chaque versement reste modifiable / supprimable seul. Les anciens versements individuels (sans `collecteId`) s'affichent et se modifient comme avant ; seul le bouton « Verser dans la cagnotte » a été retiré (le formulaire de modification reste atteignable par l'adresse `#/groupe/:g/cagnotte/versement/:id`). Historique : une phrase par versement (« a ajouté la contribution de Bruno à la cagnotte (50,00 €) »).
- Quotas Spark (50 000 lectures/j, 20 000 écritures/j, 1 Gio) suffisants si photos < 250 Ko et non écoutées.

### Inscription
- Création de groupe (en ligne) en **deux lots** : (1) group + device créateur + member + pin ; (2) invite (limite d'appels `get` des règles).
- Rejoindre : get `invites/{code}` → créer `devices/{uid}` (memberId null) → choisir un membre → si `pins/{m}` absent : créer pin + rattacher dans un lot ; sinon saisir le code et rattacher avec pinHash → vider `pinHash`.
- `pins/{m}` absent ou non : `getDocFromServer(pins/{m})` réussit si le code n'existe pas, est refusé s'il existe (§3).
- « Je ne suis pas dans la liste » : un seul lot membre + historique + pin + rattachement, puis vidage du `pinHash`.
- Index personnel : `users/{uid}.groups` (`arrayUnion`) écrit dans le lot 1 de la création et dans le lot d'inscription du téléphone.
- iPhone hors mode installé : la page `#/rejoindre/CODE` n'écrit rien ; elle affiche les instructions d'installation et le code `XXXXX-XXXXX` ; l'accueil n'y propose ni création ni rejoindre.
- Code : `src/data/inscription.ts` (lots), `src/data/codes.ts` (code d'invitation, empreinte SHA-256), `src/data/write.ts` (document + historique dans le même lot).

## 3. Règles de sécurité Firestore (testées à l'émulateur : `firestore.rules`, `tests/rules.test.ts`)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() { return request.auth != null; }
    function gPath(g) { return /databases/$(database)/documents/groups/$(g); }
    function devPath(g) { return /databases/$(database)/documents/groups/$(g)/devices/$(request.auth.uid); }
    function sub(g, coll, id) { return /databases/$(database)/documents/groups/$(g)/$(coll)/$(id); }
    function invPath(code) { return /databases/$(database)/documents/invites/$(code); }

    function isMember(g) {
      return signedIn() && exists(devPath(g)) && get(devPath(g)).data.revoked == false;
    }
    function myId(g) { return get(devPath(g)).data.memberId; }
    function isOrganizer(g) {
      return isMember(g) && myId(g) != null && myId(g) in get(gPath(g)).data.organizers;
    }
    function purging(g) { return isOrganizer(g) && get(gPath(g)).data.status == 'suppression'; }

    function memberAfter(g) {
      return signedIn() && existsAfter(devPath(g)) && getAfter(devPath(g)).data.revoked == false;
    }
    function meAfter(g) { return getAfter(devPath(g)).data.memberId; }
    function identifiedAfter(g) { return memberAfter(g) && meAfter(g) != null; }
    function groupAfter(g) { return getAfter(gPath(g)).data; }
    function organizerAfter(g) { return identifiedAfter(g) && meAfter(g) in groupAfter(g).organizers; }
    function canEdit(g) { return identifiedAfter(g) && groupAfter(g).status == 'ouvert'; }
    function stamped(g) {
      return request.resource.data.updatedBy == meAfter(g)
          && request.resource.data.updatedByUid == request.auth.uid
          && request.resource.data.rev is int
          && request.resource.data.deleted is bool;
    }
    function changed() { return request.resource.data.diff(resource.data).affectedKeys(); }
    function validCode(code) { return code is string && code.matches('^[2-9A-HJ-NP-Z]{10}$'); }

    function validMember() {
      let d = request.resource.data;
      return d.name is string && d.name.size() >= 1 && d.name.size() <= 40
          && d.weightCenti is int && d.weightCenti >= 0 && d.weightCenti <= 1000
          && d.periods is list && d.periods.size() <= 20
          && d.removed is bool;
    }
    function validOp() {
      let d = request.resource.data;
      return d.type in ['depense', 'transfert', 'versement', 'apport', 'sortie']
          && d.amountCents is int && d.amountCents >= 0 && d.amountCents <= 10000000
          && d.date is string && d.date.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
          && (!('label' in d) || (d.label is string && d.label.size() <= 120));
    }

    match /users/{uid} {
      allow read, write: if signedIn() && request.auth.uid == uid;
    }

    match /invites/{code} {
      allow get: if signedIn();
      allow list: if false;
      allow create: if validCode(code)
                    && request.resource.data.groupId is string
                    && organizerAfter(request.resource.data.groupId)
                    && request.resource.data.active == true;
      allow update: if isOrganizer(resource.data.groupId) && changed().hasOnly(['active']);
      allow delete: if false;
    }

    match /groups/{g} {
      allow read: if isMember(g);

      allow create: if signedIn()
        && request.resource.data.createdByUid == request.auth.uid
        && request.resource.data.status == 'ouvert'
        && request.resource.data.name is string
        && request.resource.data.name.size() >= 1 && request.resource.data.name.size() <= 60
        && validCode(request.resource.data.inviteCode)
        && request.resource.data.organizers is list
        && request.resource.data.organizers.size() == 1
        && getAfter(devPath(g)).data.memberId == request.resource.data.organizers[0]
        && existsAfter(sub(g, 'members', request.resource.data.organizers[0]));

      allow update: if
        request.resource.data.name is string
        && request.resource.data.name.size() >= 1 && request.resource.data.name.size() <= 60
        && (
        ( isOrganizer(g)
          && request.resource.data.createdByUid == resource.data.createdByUid
          && request.resource.data.organizers is list
          && request.resource.data.organizers.size() >= 1
          && request.resource.data.organizers.size() <= 20 )
        ||
        ( isMember(g) && myId(g) != null && resource.data.status == 'ouvert'
          && changed().hasOnly(['name', 'categories', 'potHolderId',
                                'updatedAt', 'updatedBy', 'updatedByUid', 'rev']) ) );

      allow delete: if purging(g);

      match /devices/{uid} {
        allow read: if signedIn() && (request.auth.uid == uid || isOrganizer(g));

        allow create: if signedIn() && request.auth.uid == uid
          && request.resource.data.keys().hasOnly(
               ['inviteCode', 'memberId', 'pinHash', 'revoked', 'createdAt', 'lastSeenAt'])
          && request.resource.data.revoked == false
          && (
            // Rejoindre : code d'invitation valide et actif pour ce groupe.
            ( request.resource.data.memberId == null
              && request.resource.data.pinHash == null
              && validCode(request.resource.data.inviteCode)
              && get(invPath(request.resource.data.inviteCode)).data.groupId == g
              && get(invPath(request.resource.data.inviteCode)).data.active == true )
            ||
            // Création du groupe (lot 1) : le créateur s'inscrit dans son propre groupe.
            ( !exists(gPath(g))
              && getAfter(gPath(g)).data.createdByUid == request.auth.uid
              && getAfter(sub(g, 'pins', request.resource.data.memberId)).data.pinHash
                   == request.resource.data.pinHash )
          );

        allow update: if
          ( signedIn() && request.auth.uid == uid && resource.data.revoked == false
            && changed().hasOnly(['memberId', 'pinHash', 'lastSeenAt'])
            && ( request.resource.data.memberId == resource.data.memberId
                 // Rattachement : membre existant (ou créé dans le même lot), non retiré,
                 // et empreinte du code à 4 chiffres identique à celle de pins/{m}.
                 || ( existsAfter(sub(g, 'members', request.resource.data.memberId))
                      && getAfter(sub(g, 'members', request.resource.data.memberId)).data.removed == false
                      && getAfter(sub(g, 'pins', request.resource.data.memberId)).data.pinHash
                           == request.resource.data.pinHash ) ) )
          ||
          ( isOrganizer(g) && changed().hasOnly(['revoked']) );

        allow delete: if purging(g);
      }

      match /pins/{m} {
        // Le contenu n'est jamais lisible. Seule la lecture d'un code ABSENT réussit :
        // le téléphone sait ainsi s'il doit créer le code ou le saisir.
        allow get: if isMember(g) && resource == null;
        allow list: if false;
        allow create: if memberAfter(g)
          && groupAfter(g).status != 'suppression'
          && existsAfter(sub(g, 'members', m))
          && request.resource.data.keys().hasOnly(['pinHash', 'createdAt'])
          && request.resource.data.pinHash is string
          && request.resource.data.pinHash.size() == 64;
        allow update: if false;
        allow delete: if isOrganizer(g);
      }

      match /members/{m} {
        allow read: if isMember(g);
        allow create: if canEdit(g) && stamped(g) && validMember();
        allow update: if canEdit(g) && stamped(g) && validMember()
          && (!changed().hasAny(['removed'])
              // Un organisateur ne peut pas être retiré : d'abord lui retirer son rôle.
              || (organizerAfter(g)
                  && !(request.resource.data.removed == true && m in groupAfter(g).organizers)));
        allow delete: if purging(g);
      }
      match /operations/{id} {
        allow read: if isMember(g);
        allow create, update: if canEdit(g) && stamped(g) && validOp();
        allow delete: if purging(g);
      }
      match /families/{id} {
        allow read: if isMember(g);
        allow create, update: if canEdit(g) && stamped(g);
        allow delete: if purging(g);
      }
      match /presets/{id} {
        allow read: if isMember(g);
        allow create, update: if canEdit(g) && stamped(g);
        allow delete: if purging(g);
      }
      match /receipts/{id} {
        allow read: if isMember(g);
        allow create: if canEdit(g)
          && request.resource.data.data is bytes
          && request.resource.data.data.size() <= 900000;
        allow update: if false;
        allow delete: if canEdit(g) || purging(g);
      }
      match /settlements/{id} {
        allow read: if isMember(g);
        allow create: if organizerAfter(g);
        allow update: if identifiedAfter(g)
          && changed().hasOnly(['done', 'doneAt', 'doneBy', 'doneByUid'])
          && request.resource.data.doneByUid == request.auth.uid
          && request.resource.data.doneBy == meAfter(g);
        allow delete: if organizerAfter(g) || purging(g);
      }
      match /history/{id} {
        allow read: if isMember(g);
        allow create: if identifiedAfter(g)
          && groupAfter(g).status != 'suppression'
          && request.resource.data.by == meAfter(g)
          && request.resource.data.byUid == request.auth.uid
          && request.resource.data.at == request.time;
        allow update: if false;
        allow delete: if purging(g);
      }
    }
  }
}
```

Corrections apportées à la proposition initiale après les tests (étape 2) :
- **Rattachement d'un nouveau membre** (« Je ne suis pas dans la liste ») : la règle `devices` update utilisait `exists/get(members/m)`, qui voient l'état AVANT le lot ; le membre créé dans le même lot était donc introuvable et le lot refusé (vérifié à l'émulateur). Remplacé par `existsAfter/getAfter`.
- **`pins`** : `allow get: if isMember(g) && resource == null` (lecture d'un code ABSENT uniquement). Le contenu (`pinHash`) n'est jamais lisible, mais le téléphone peut savoir s'il doit créer le code (lecture réussie, document absent) ou le saisir (lecture refusée). `list` refusé.
- **Codes d'invitation** : `validCode()` exige exactement 10 caractères de l'alphabet sans 0/O/1/I (au lieu de `size() >= 10`) ; vérifié aussi pour `groups.inviteCode` et `devices.inviteCode`.
- **`devices` create** : liste fermée de champs ; en mode « rejoindre », `memberId` et `pinHash` doivent être `null`.
- **`groups` create** : nom de 1 à 60 caractères.

Remarques :
- Limite `get/exists` : 10 par requête, 20 par lot. Mesuré à l'émulateur : les accès répétés au même document sont comptés une fois, mais **`existsAfter(x)` et `getAfter(x)` comptent séparément** (`organizerAfter` = 3 appels). Un lot de 6 invitations dans 6 groupes passe (18), 7 est refusé (21). Les lots de l'application restent loin de la limite (création, lot 1 : 6 appels distincts selon l'analyse ; un lot de 10 membres + 10 entrées d'historique passe à l'émulateur car il relit toujours les mêmes documents). La création reste en deux lots comme prévu, par prudence.
- Les règles ne vérifient ni « somme des payeurs = montant » ni l'existence des bénéficiaires : le calcul marque une opération incohérente « à corriger » et l'exclut des soldes.
- Retirer un membre : l'organisateur passe aussi `revoked: true` sur ses téléphones.
- Changer le lien : nouvelle invite, ancienne `active: false`, mise à jour de `groups.inviteCode`.
- **Limite du code à 4 chiffres** : la vraie barrière est le code d'invitation (~50 bits, non énumérable). Le code à 4 chiffres protège l'identité contre l'erreur et la curiosité, pas contre un membre déterminé qui scripte 10 000 essais (impossible de limiter les essais sans Cloud Functions). Parades : historique réversible, révocation des téléphones, réinitialisation du code, changement du lien, App Check optionnel.

## 4. Algorithmes (`src/calc/`, pur)

### 4.1 Présences
- `isPresent(member, d)` : une période avec `from ≤ d` et (`to == null` ou `d ≤ to`) ; comparaison de chaînes ; arrivée et départ inclus.
- Bénéficiaires par défaut d'une dépense datée `d` : membres non `removed`, présents à `d`, avec leur `weightCenti`. Personne → rien de coché + avertissement.
- Réactivation : nouvelle période `{from: d, to: null}` ; départ : fixer `to` de la période ouverte.
- Normalisation : tri, fusion des périodes qui se chevauchent ou se touchent ; refuser `to < from` et deux périodes ouvertes.

### 4.2 Répartition au centime (plus grand reste, déterministe)
`split(T, [{id, w}], seed)`, `T ≥ 0` centimes, `w` entiers :
1. Écarter `w = 0` ; `W = Σw` ; `W = 0` → erreur.
2. `q_i = floor(T·w_i / W)`, `r_i = (T·w_i) mod W` (entiers sûrs : `T·w ≤ 10^7·1000 < 2^53`).
3. `R = T − Σq_i` (`0 ≤ R < n`).
4. Trier par `r_i` décroissant, puis `fnv1a32(seed + '|' + id)` croissant, puis `id` ; +1 centime aux `R` premiers. `seed` = id de l'opération (rotation des centimes).
5. Invariant `Σ = T`.

Sert aussi aux payeurs multiples « répartir également », aux apports, au reste de cagnotte.

### 4.3 Soldes
Convention : `b > 0` = on doit de l'argent à cette entité. Entité `POT` = cagnotte, `caisse = −b(POT)`. Opérations `deleted` ignorées.

| Opération | Effet |
|---|---|
| depense | chaque payeur `p` : `b[p] += montant_p` (p peut être POT) ; chaque bénéficiaire : `b[i] −= split(T, bénéf, id)_i` |
| transfert A→B de X (prêt, remboursement, règlement) | `b[A] += X` ; `b[B] −= X` |
| versement A→cagnotte X | `b[A] += X` ; `b[POT] −= X` |
| apport sans provenance X | `b[POT] −= X` ; bénéficiaires (défaut : présents à la date) `b[i] += split(X)_i` |
| sortie cagnotte → A de X | `b[POT] += X` ; `b[A] −= X` |

- Invariant : `Σ b(membres) + b(POT) = 0`.
- Cagnotte jamais négative : à l'enregistrement, si `caisse − part cagnotte < 0`, avertir (« La cagnotte ne contient que 49,00 € ») et proposer de ramener la part cagnotte au disponible, le reste au membre du téléphone. Alerte rouge si des modifications concurrentes la font passer sous 0.
- Familles : `b(F) = Σ b(membres)` ; virements vers/depuis `referentId` ; récap total + détail.

Reste de cagnotte à la clôture (opérations datées du dernier jour, `subtype: 'reste_cagnotte'`) :
- `porteur` (défaut, et plan provisoire) : sortie de toute la caisse vers `potHolderId`.
- `parts` : sorties vers chaque membre selon `split(caisse, parts par défaut)`.
- `report` : dépense payée par la cagnotte pour tous selon les parts, « Report vers le séjour suivant ».
- `autre` : opérations libres + note.
- Ensuite `b(POT) = 0`.

### 4.4 Minimisation des virements
1. Entités = familles + membres sans famille, `b ≠ 0`, ordre canonique `|b|` décroissant puis id.
2. **n ≤ 20 : optimum exact.** Min virements = `n − k`, `k` = nombre max de sous-ensembles disjoints de somme nulle. `sum[mask]` incrémental ; `dp[mask] = max_i dp[mask \ i] + (sum[mask] == 0 ? 1 : 0)`. O(n·2ⁿ) (~20 M ops), Int8Array + Float64Array de 2²⁰ ; Web Worker si besoin. Reconstruction : depuis le masque plein, retirer le plus petit `i` tel que `dp[mask] == dp[mask\i] + [sum(mask)==0]` ; les éléments retirés entre deux masques de somme nulle forment un groupe.
3. Dans chaque groupe : glouton (plus gros débiteur ↔ plus gros créancier, `min(|d|, c)`), ≤ k−1 virements, optimal car le groupe n'a pas de sous-ensemble strict de somme nulle.
4. **n > 20** : paires exactes (`b_i = −b_j`) puis glouton (≤ n−1, pas toujours optimal).
5. Sortie triée (débiteur, créancier, montant) au centime.

Virements « fait » : pendant le séjour, cocher une ligne du plan provisoire crée un transfert `reglement`. À la clôture, un lot : opérations de reste de cagnotte + `settlements` + `status: 'clos'` + historique ; ensuite seul `done` change. Réouverture : settlements `done` → transferts `reglement`, autres supprimés, opérations de reste de cagnotte `deleted`.

## 5. Cas de test chiffrés (Vitest)

Membres de test : Alice, Bruno, Chloé, David, Emma, Fanny.

| # | Entrée | Attendu |
|---|---|---|
| R1 | 100,00 € ; A, B, C à 100 | 3333/3333/3333 + 1 centime par hash ; total 10000 ; même seed = même résultat |
| R2 | 10,00 € ; A 100, B 100, Emma 50 | 400/400/200 |
| R3 | 10,01 € ; A 100, B 100, Emma 50 | 401/400/200 (ou 400/401) selon hash |
| R4 | 0,07 € ; A 100, Emma 50 | 5/2 |
| R5 | 0,01 € ; trois à 100 | 1/0/0 |
| R6 | 0 € | tous 0 |
| R7 | un bénéficiaire | il reçoit tout |
| R8 | poids tous à 0 | erreur |
| R9 | 300 dépenses de 0,01 € à trois (seeds différents) | chacun entre 80 et 120 ; total 300 |
| R10 | 250,00 € ; A, B, C 100, Emma 50 | 7143/7143/7143/3571 |

Présences :
- P1. Alice 01/07–10/07 ; Bruno 03/07–05/07 puis 08/07–(ouverte). 04/07 : A+B ; 05/07 : A+B ; 06/07 : A ; 12/07 : B ; 30/06 : personne (avertissement).
- P2. 01–05 + 06–09 → 01–09 ; 01–05 + 03–08 → 01–08 ; `to < from` refusé ; deux ouvertes refusé.
- P3. Membre `removed` jamais coché par défaut, solde toujours compté.

Soldes :
- B1. Alice paie 90 € pour A, B, C ; Bruno paie 30 € pour A, B → A +45,00 ; B −15,00 ; C −30,00. Virements : Chloé → Alice 30,00 ; Bruno → Alice 15,00.
- B2. Alice verse 50, Bruno verse 50, apport sans provenance 9 € pour A, B, C, cagnotte paie 60 € pour A, B, C → A +33 ; B +33 ; C −17 ; POT −49 (caisse 49). `porteur` (Alice) : A −16 ; B +33 ; C −17 → Chloé → Bruno 17,00 ; Alice → Bruno 16,00. `report` : 49 € partagés 1633/1633/1634 (hash), ex. A +16,67 ; B +16,67 ; C −33,34.
- B3. Caisse 49,00, dépense 60 € tout cagnotte → avertissement, proposition 49,00 + 11,00 membre.
- B4. Famille Martin = Alice 1, Bruno 1, Emma 0,5 ; Chloé seule. Alice paie 250 € pour tous ; Chloé paie 40 € pour tous (1143×3, 571) → A +167,14 ; B −82,86 ; E −41,42 ; C −42,86 ; Martin +42,86 → Chloé → Alice 42,86 (un virement).
- B5. Prêt Alice → Bruno 20 € : A +20, B −20 ; remboursement Bruno → Alice 20 € : 0.
- B6. Suppression douce : ne compte plus ; restaurée : recompte.
- B7. 100 € payés Alice 60 + cagnotte 40 → valide (paiement mixte : A +10 ; B −50 ; POT +40 pour A, B). Même dépense avec payeurs Alice 60 + cagnotte 30 (somme 90 ≠ 100) → opération incohérente, signalée « à corriger », exclue.

Virements :
- S1. B1 → 2 ; B4 → 1 ; tous à 0 → 0.
- S2. A +5, B +5, C −3, D −7 (×100) → 3.
- S3. A +30, B −30, C +10, D −10 → 2.
- S4. A +60 ; B +50 ; C −40 ; D −30 ; F −30 ; E −10 : glouton seul 5, DP 4 (D→A 30, F→A 30, C→B 40, E→B 10).
- S5. Propriétés aléatoires (fast-check ~1000) : conservation par entité, montants entiers > 0, ≤ n−1, DP ≤ glouton, déterminisme.
- S6. 21 entités non nulles → glouton, ≤ 20 virements, exact.

Règles (émulateur) : non-membre ne lit rien ; `list` invites refusé ; code faux refusé ; invite inactive refusée ; membre ne change pas `removed` ; groupe clos : opération refusée, cochage settlement accepté ; `pins` jamais lisible ; historique avec `by` usurpé refusé.

## 6. Étapes de développement

| # | Étape | Contenu | Test sur téléphone | Modèle |
|---|---|---|---|---|
| 0 | Socle | Vite/Preact/TS, PWA, déploiement Pages, connexion anonyme, écran d'accueil | Installer, ouvrir hors ligne | Sonnet |
| 1 | Moteur de calcul | split, présences, soldes, virements + tests §5 | CI verte + page démo B1–B4 | Opus |
| 2 | Groupes et accès | Création, invite, rejoindre, parcours iPhone, nom + code, « Mes groupes », règles + tests émulateur | Deux téléphones dans un groupe | Opus |
| 3 | Membres | Parts, présences, familles, groupes réutilisables | Gérer 20 membres | Sonnet |
| 4 | Dépenses et soldes | Formulaire complet, liste, soldes, plan provisoire | Rejouer B4 → 42,86 | Sonnet + revue Opus |
| 5 | Hors ligne et historique | Lots + historique, indicateur, corbeille, versions, conflits, badge | Mode avion sur deux téléphones | Opus |
| 6 | Cagnotte et transferts | Porteur, versements, apports, paiement partiel, caisse négative, prêts, remboursements | Rejouer B2, B3 | Sonnet |
| 7 | Clôture | Reste de cagnotte, plan figé, « fait », lecture seule, réouverture | Clore et cocher depuis un autre téléphone | Sonnet + revue Opus |
| 8 | Photos | Compression canvas (1280 px, ~0,6, < 250 Ko), doc séparé, affichage à la demande | Photo de ticket | Sonnet |
| 9 | Exports | JSON complet, PDF | Télécharger le PDF | Sonnet |
| 10 | Rôles | Co-organisateur, transmission, retrait + révocation, lien, réinitialisation code, suppression du groupe | Scénarios à deux téléphones | Sonnet + revue Opus |
| 11 | Finitions | Textes français, accessibilité, états vides, aide à l'installation | Recette complète | Haiku |

Risques : parcours iPhone, limite `get` des règles dans les lots, écritures hors ligne rejetées après clôture, poids des photos.
