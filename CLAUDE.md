# Consignes pour ce dépôt

## Données réelles en production (depuis le 01/12/2026)

L'application publiée (https://m3erguez.github.io/depenses-de-groupe/, projet Firebase `depenses-de-groupe`) contient un **vrai séjour en cours, avec une cagnotte réelle**. Il ne doit jamais être perdu ni faussé.

- Ne jamais supprimer, purger, réinitialiser ou réécrire des données de production (aucun script ni outil ne doit écrire dans le projet Firebase réel ; les tests utilisent uniquement les émulateurs).
- Toute modification du modèle de données doit rester **compatible avec les documents existants** : nouveaux champs facultatifs avec valeur par défaut côté client, aucun champ renommé ou supprimé, aucune migration destructive.
- Toute modification du moteur de calcul (`src/calc/`) ne doit pas changer les soldes d'un séjour existant, sauf correction de bug explicitement validée par l'utilisateur.
- Toute modification de `firestore.rules` ne doit pas retirer un droit dont l'application publiée a besoin ; l'utilisateur recolle les règles à la main dans la console : le signaler clairement et mettre à jour `docs/regles-firebase.md`.
- Publier sur `main` seulement après `npm run typecheck`, `npm test`, `npm run build`, `npm run test:rules` et `npm run test:e2e` réussis.

## Préférences d'interface de l'utilisateur

- Interface en français, vouvoiement, mobile d'abord.
- Pas de titres d'en-tête au-dessus des groupes de cartes ; pas de noms superflus sur les cartes.
- Formulaire de dépense : Montant, Date, Payé par, Pour qui, puis Libellé, Catégorie, Photo, juste avant « Enregistrer ».
- « Inviter » uniquement sur l'onglet Membres.
- Onglet Dépenses : « + Dépense » (principal) et « + Transfert » (petit, discret) entre le total du séjour et la liste.

Référence technique : `docs/architecture.md`.
