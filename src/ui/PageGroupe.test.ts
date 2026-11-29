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

describe('écritures rejetées à la synchronisation', async () => {
  const { messageErreurEcriture } = await import('./ecriture');
  const refus = { code: 'permission-denied', message: 'Modification refusée : le groupe est clos ou cette action est réservée à l’organisateur. Elle a été annulée.' };
  it('groupe clos entre-temps : « Modification refusée : le groupe est clos »', () => {
    expect(messageErreurEcriture(refus, 'clos')).toBe('Modification refusée : le groupe est clos. Elle a été annulée.');
  });
  it('sinon, le message général', () => {
    expect(messageErreurEcriture(refus, 'ouvert')).toBe(refus.message);
    expect(messageErreurEcriture({ code: 'unavailable', message: 'Modification non enregistrée : réessayez.' }, 'clos')).toMatch(/réessayez/);
  });
});

describe('nouveautés : documents du groupe en mémoire', async () => {
  const { documentsDuGroupe } = await import('./PageGroupe');
  it('membres, familles et groupes réutilisables (supprimés compris), opérations ; pas le document du groupe', () => {
    const d = { groupe: { name: 'G' }, membres: [{ id: 'm' }], toutesFamilles: [{ id: 'f' }], tousPresets: [{ id: 'p' }], operations: [{ id: 'o' }] };
    expect(documentsDuGroupe(d as never)).toHaveLength(4);
  });
});
