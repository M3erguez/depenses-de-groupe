import { describe, expect, it } from 'vitest';
import { alice, B4, bruno, chloe } from '../demo/scenarios';
import type { Operation } from '../data/depenses';
import type { Famille, Membre } from '../data/membres';
import { preparerPdf } from './donnees';
import { genererPdf } from './pdf';

describe('génération du PDF', () => {
  it('produit un PDF non vide, sur plusieurs pages si besoin', async () => {
    const ops = Array.from({ length: 120 }, (_, i) => ({ ...B4.input.operations[0]!, id: `o${i}`, label: `Dépense n° ${i} à l’épicerie 🍕`, clientCreatedAt: i })) as unknown as Operation[];
    const d = preparerPdf({
      groupe: { name: 'Été à Nîmes', status: 'ouvert', categories: [], potHolderId: null, potDecision: null, closedAt: null },
      membres: [{ ...alice, familyId: 'm' }, { ...bruno, familyId: 'm' }, chloe] as unknown as Membre[],
      familles: [{ id: 'm', name: 'Martin', referentId: 'alice' }] as unknown as Famille[],
      operations: ops,
      virements: [],
      maintenant: new Date(2026, 10, 29),
    });
    const blob = await genererPdf(d);
    const octets = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(octets.subarray(0, 5))).toBe('%PDF-');
    expect(octets.length).toBeGreaterThan(5000);
    const texte = new TextDecoder('latin1').decode(octets);
    expect(texte).toMatch(/\/Count [3-9]/);
  });
});
