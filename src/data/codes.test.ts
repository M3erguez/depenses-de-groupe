import { describe, expect, it } from 'vitest';
import {
  ALPHABET_CODE,
  formaterCode,
  genererCodeInvitation,
  hacherPin,
  lienInvitation,
  lirePart,
  normaliserCode,
  pinValide,
} from './codes';

describe("code d'invitation", () => {
  it('10 caractères de l’alphabet, sans 0/O/1/I', () => {
    expect(ALPHABET_CODE).toHaveLength(32);
    for (const c of '0O1I') expect(ALPHABET_CODE).not.toContain(c);
    const vus = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = genererCodeInvitation();
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{10}$/);
      vus.add(code);
    }
    expect(vus.size).toBe(500);
  });

  it('formatage et normalisation', () => {
    expect(formaterCode('ABCDEFGHJK')).toBe('ABCDE-FGHJK');
    expect(normaliserCode(' abcde-fghjk ')).toBe('ABCDEFGHJK');
    expect(normaliserCode('ABCDE FGHJK')).toBe('ABCDEFGHJK');
    expect(normaliserCode('https://m3erguez.github.io/depenses-de-groupe/#/rejoindre/ABCDEFGHJK')).toBe('ABCDEFGHJK');
    expect(normaliserCode('ABCDE-FGHJ')).toBeNull();
    expect(normaliserCode('ABCDE-FGHJ0')).toBeNull();
    expect(normaliserCode('ABCDE-FGHJI')).toBeNull();
  });

  it('lien', () => {
    expect(lienInvitation('ABCDEFGHJK')).toBe('https://m3erguez.github.io/depenses-de-groupe/#/rejoindre/ABCDEFGHJK');
  });
});

describe('code à 4 chiffres', () => {
  it('validation', () => {
    expect(pinValide('0123')).toBe(true);
    expect(pinValide('123')).toBe(false);
    expect(pinValide('12a4')).toBe(false);
  });

  it('empreinte SHA-256 de g:m:pin', async () => {
    // printf 'g1:m1:1234' | sha256sum
    expect(await hacherPin('g1', 'm1', '1234')).toBe(
      '2be74e1a49c653c8968a4b06990a42c49b3656b9322537912df0694527ae724c',
    );
    const h = await hacherPin('g1', 'm1', '1234');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await hacherPin('g1', 'm2', '1234')).not.toBe(h);
  });
});

describe('part', () => {
  it('lecture en centièmes', () => {
    expect(lirePart('1')).toBe(100);
    expect(lirePart('0,5')).toBe(50);
    expect(lirePart('1.25')).toBe(125);
    expect(lirePart('10')).toBe(1000);
    expect(lirePart('11')).toBeNull();
    expect(lirePart('-1')).toBeNull();
    expect(lirePart('abc')).toBeNull();
    expect(lirePart('0,555')).toBeNull();
  });
});
