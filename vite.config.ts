import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/depenses-de-groupe/';

export default defineConfig({
  base,
  plugins: [
    preact(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      includeAssets: ['apple-touch-icon.png', 'icon.svg'],
      manifest: {
        name: 'Dépenses de groupe',
        short_name: 'Dépenses',
        description: 'Partager et équilibrer les dépenses d’un groupe, même hors ligne.',
        lang: 'fr',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#f1f5f9',
        theme_color: '#0f172a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // woff2 : polices hébergées (Plus Jakarta Sans, JetBrains Mono), nécessaires hors ligne.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
        // jsPDF (chunk `jspdf.es.min`, `pdf`, autotable) est précaché pour l'export hors ligne ; ses
        // dépendances facultatives (canvg, html2canvas, dompurify) ne servent qu'à doc.html() / SVG : non utilisées.
        globIgnores: ['**/html2canvas-*.js', '**/purify.es-*.js', '**/index.es-*.js'],
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/calc/**/*.ts'],
      exclude: ['src/calc/**/*.test.ts'],
      reporter: ['text', 'html'],
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 100 },
    },
  },
});
