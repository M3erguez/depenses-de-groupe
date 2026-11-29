import { describe, expect, it } from 'vitest';
import { donneesChargees } from './PageGroupe';

describe('chargement de l’écran du groupe', () => {
  const tout = { groupe: { name: 'G' }, telephone: { memberId: 'C' }, membres: [], familles: [], operations: [] };
  it('attend le document du téléphone (sinon le payeur par défaut serait faux)', () => {
    expect(donneesChargees(tout)).toBe(true);
    expect(donneesChargees({ ...tout, telephone: undefined })).toBe(false);
  });
  it('attend aussi le groupe, les membres, les familles et les opérations', () => {
    expect(donneesChargees({ ...tout, groupe: null })).toBe(false);
    expect(donneesChargees({ ...tout, membres: undefined })).toBe(false);
    expect(donneesChargees({ ...tout, familles: undefined })).toBe(false);
    expect(donneesChargees({ ...tout, operations: undefined })).toBe(false);
  });
});
