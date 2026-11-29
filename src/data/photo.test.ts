import { describe, expect, it } from 'vitest';
import {
  chercherReglage,
  COTE_MAX,
  dimensionsCibles,
  OCTETS_MAX,
  OCTETS_VISES,
  poidsAccepte,
  QUALITE_MIN,
  REGLAGE_DEPART,
  reglageSuivant,
  type Reglage,
} from './photo';

describe('dimensionsCibles', () => {
  it('ne touche pas une petite image', () => {
    expect(dimensionsCibles(800, 600)).toEqual({ width: 800, height: 600 });
    expect(dimensionsCibles(1280, 1280)).toEqual({ width: 1280, height: 1280 });
  });
  it('réduit le grand côté à 1280 en gardant le ratio', () => {
    expect(dimensionsCibles(4000, 3000)).toEqual({ width: 1280, height: 960 });
    expect(dimensionsCibles(3000, 4000)).toEqual({ width: 960, height: 1280 });
  });
  it('ne descend jamais sous 1 pixel', () => {
    expect(dimensionsCibles(100000, 10)).toEqual({ width: 1280, height: 1 });
    expect(dimensionsCibles(0, 0)).toEqual({ width: 1, height: 1 });
  });
  it('accepte un autre côté maximal', () => {
    expect(dimensionsCibles(2000, 1000, 1000)).toEqual({ width: 1000, height: 500 });
  });
});

describe('reglageSuivant', () => {
  it('rien à faire sous la cible', () => {
    expect(reglageSuivant(REGLAGE_DEPART, OCTETS_VISES)).toBeNull();
    expect(reglageSuivant(REGLAGE_DEPART, 1000)).toBeNull();
  });
  it('baisse d’abord la qualité de 0,1', () => {
    expect(reglageSuivant(REGLAGE_DEPART, OCTETS_VISES + 1)).toEqual({ cote: COTE_MAX, qualite: 0.5 });
    expect(reglageSuivant({ cote: COTE_MAX, qualite: 0.5 }, 400_000)).toEqual({ cote: COTE_MAX, qualite: 0.4 });
  });
  it('puis réduit le côté de 20 % en remontant la qualité', () => {
    expect(reglageSuivant({ cote: COTE_MAX, qualite: 0.4 }, 400_000)).toEqual({ cote: 1024, qualite: 0.5 });
  });
  it('finit par abandonner', () => {
    let r: Reglage | null = REGLAGE_DEPART;
    let n = 0;
    while (r && n < 100) {
      expect(r.qualite).toBeGreaterThanOrEqual(QUALITE_MIN - 1e-9);
      r = reglageSuivant(r, 10_000_000);
      n++;
    }
    expect(r).toBeNull();
    expect(n).toBeLessThan(30);
  });
});

describe('poidsAccepte', () => {
  it('limite des règles : 900 000 octets', () => {
    expect(poidsAccepte(OCTETS_MAX)).toBe(true);
    expect(poidsAccepte(OCTETS_MAX + 1)).toBe(false);
    expect(poidsAccepte(0)).toBe(false);
  });
});

describe('chercherReglage', () => {
  const faux = (poids: (r: Reglage) => number) => async (r: Reglage) => ({ taille: poids(r), r });
  it('un seul essai si la première compression suffit', async () => {
    let appels = 0;
    const { meilleur } = await chercherReglage(async (r) => (appels++, { taille: 200_000, r }));
    expect(appels).toBe(1);
    expect(meilleur.r).toEqual(REGLAGE_DEPART);
  });
  it('continue jusqu’à passer sous la cible', async () => {
    const { meilleur, reglage } = await chercherReglage(faux((r) => Math.round(1_000_000 * r.qualite * (r.cote / COTE_MAX) ** 2)));
    expect(meilleur.taille).toBeLessThanOrEqual(OCTETS_VISES);
    expect(reglage).toEqual(meilleur.r);
    expect(reglage.cote).toBeLessThan(COTE_MAX);
  });
  it('renvoie le plus léger quand la cible est hors d’atteinte', async () => {
    const { meilleur } = await chercherReglage(faux((r) => 5_000_000 * r.qualite * (r.cote / COTE_MAX)));
    expect(meilleur.taille).toBeGreaterThan(OCTETS_VISES);
    expect(meilleur.r.cote).toBeLessThan(COTE_MAX);
  });
});
