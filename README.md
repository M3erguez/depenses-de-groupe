# Dépenses de groupe

Application web installable (PWA), en français, pour partager et équilibrer les dépenses d'un groupe (séjours, vacances, etc.), utilisable hors ligne. Données stockées dans Firebase (Firestore, formule Spark).

Référence technique complète : [docs/architecture.md](docs/architecture.md).

## Développement

```bash
npm install        # installer les dépendances
npm run dev        # serveur de développement
npm run typecheck  # vérification TypeScript
npm test           # tests (Vitest)
npm run test:coverage  # tests + couverture du moteur de calcul (src/calc)
npm run build      # build de production dans dist/
npm run preview    # prévisualiser le build
npm run icons      # régénérer les icônes PWA (public/)
```

Avant de lancer l'app avec les données réelles, remplacer les valeurs factices de `src/data/firebase-config.ts` par la configuration du projet Firebase.

Déploiement : push sur `main` → GitHub Pages (`.github/workflows/deploy.yml`).
