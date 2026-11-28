// Génère les icônes PNG à partir de SVG simples (symbole € dans un cercle).
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'node:fs';

const BG = '#1f5f4a';
const euro = (size, scale) => {
  const c = size / 2;
  const r = size * 0.5 * scale;
  return `<circle cx="${c}" cy="${c}" r="${r}" fill="#ffffff"/>
  <text x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central"
    font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${r * 1.35}" fill="${BG}">€</text>`;
};
const svg = (size, { full = false, scale = 0.8 } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" ${full ? '' : `rx="${size * 0.2}"`} fill="${BG}"/>
  ${euro(size, scale)}
</svg>`;

const png = (name, size, opts) => {
  const out = new Resvg(svg(size, opts), { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: true } }).render().asPng();
  writeFileSync(`public/${name}`, out);
};

png('icon-192.png', 192);
png('icon-512.png', 512);
png('icon-maskable-512.png', 512, { full: true, scale: 0.55 }); // zone de sécurité maskable
png('apple-touch-icon.png', 180, { full: true, scale: 0.75 });
writeFileSync('public/icon.svg', svg(512));
console.log('Icônes générées dans public/');
