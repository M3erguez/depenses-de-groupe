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
npm run test:rules # tests des règles Firestore (émulateur ; Java 21 requis)
npm run test:e2e   # parcours de bout en bout (émulateurs + Playwright installé à part)
```

Configuration Firebase : `src/data/firebase-config.ts`. Règles de sécurité : `firestore.rules` (mode d'emploi pour la console : [docs/regles-firebase.md](docs/regles-firebase.md)). `VITE_USE_EMULATORS=1 npm run dev` connecte l'app aux émulateurs locaux (jamais en production).

Déploiement : push sur `main` → GitHub Pages (`.github/workflows/deploy.yml`).
