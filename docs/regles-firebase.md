# Règles Firebase : mode d'emploi

Ce document explique comment installer les règles de sécurité dans la console Firebase.
Sans ces règles, l'application ne peut ni créer ni rejoindre de groupe (Firestore a été créé en « mode production » : tout est refusé par défaut).

À refaire **chaque fois que les règles changent** (le fichier `firestore.rules` du projet est la référence ; le bloc ci-dessous en est une copie).

## 1. Coller les règles

1. Ouvrez https://console.firebase.google.com et choisissez le projet **depenses-de-groupe**.
2. Dans le menu de gauche, cliquez sur **Firestore Database** (selon la version de la console, rangé sous **Créer**, **Build** ou **Bases de données et stockage**).
3. En haut, cliquez sur l'onglet **Règles**.
4. Cliquez dans la zone de texte, sélectionnez tout le texte (**Ctrl + A**, ou **Cmd + A** sur Mac) puis appuyez sur **Suppr** : la zone doit être vide.
5. Copiez le bloc ci-dessous (bouton **Copier** en haut à droite du bloc), puis collez-le dans la zone vide (**Ctrl + V**, ou **Cmd + V**).
6. Cliquez sur le bouton **Publier**.
7. Un message confirme la publication (cela peut prendre une minute avant d'être actif).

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

## 2. Créer l'index de l'historique

L'écran « Voir l'historique » d'une dépense ou d'un membre lit toutes ses versions dans l'ordre
(`where('targetId', '==', …)` puis tri par `at`). Firestore exige pour cela un **index composite**.
Sans lui, l'app affiche quand même les versions (triées sur le téléphone) avec le message
« L'index de l'historique n'est pas encore créé dans Firebase… » : il faut alors le créer une fois.

1. Ouvrez https://console.firebase.google.com et choisissez le projet **depenses-de-groupe**.
2. Dans le menu de gauche, cliquez sur **Firestore Database**.
3. En haut, cliquez sur l'onglet **Index**.
4. Restez sur **Composite** (c'est l'onglet affiché par défaut), puis cliquez sur **Ajouter un index** (selon la version : **Créer un index**).
5. Remplissez :
   - **ID de la collection** : `history` (copiez-le depuis le bloc ci-dessous)
   - **Champ 1** : `targetId` → **Croissant**
   - cliquez sur **Ajouter un champ**, puis **Champ 2** : `at` → **Croissant**
   - **Champ d'application de la requête** (ou « Portée ») : **Collection**
6. Cliquez sur **Créer** (ou **Enregistrer**). L'index passe par « En cours de création » puis **Activé** (quelques minutes).

```
history
```

Pourquoi « Collection » et pas « Groupe de collections » : `history` est une sous-collection
(`groups/{groupe}/history`) et l'app interroge toujours l'historique d'**un** groupe précis.
La portée « Collection » suffit pour ce cas ; « Groupe de collections » ne servirait que pour
chercher dans l'historique de tous les groupes à la fois, ce que l'app ne fait jamais.

Autre méthode : quand l'index manque, Firebase écrit dans la console du navigateur (outils de
développement, onglet **Console**) un message « Index Firestore manquant pour l'historique » qui
contient un lien `https://console.firebase.google.com/…` : ce lien ouvre le formulaire déjà rempli,
il suffit de cliquer sur **Créer**.

Cet index est aussi déclaré dans `firestore.indexes.json` (référence du projet).

## 3. À vérifier une fois (si ce n'est pas déjà fait)

- **Authentication** → onglet **Méthode de connexion** : **Anonyme** doit être **Activé**.
- **Authentication** → onglet **Paramètres** → **Domaines autorisés** : `m3erguez.github.io` doit figurer dans la liste (sinon cliquez sur **Ajouter un domaine**).

## 4. Tester

1. Sur un téléphone, ouvrez https://m3erguez.github.io/depenses-de-groupe/ (sur iPhone : installez d'abord l'app avec Partager → Sur l'écran d'accueil).
2. Touchez **Créer un groupe**, remplissez le formulaire, puis **Créer le groupe**.
3. Touchez **Partager le lien** et envoyez-le au deuxième téléphone.
4. Sur le deuxième téléphone, ouvrez le lien, choisissez votre nom (ou « Je ne suis pas dans la liste ») et créez votre code à 4 chiffres.

Si un message « Création impossible » apparaît, vérifiez que les règles ont bien été publiées (étape 1).
