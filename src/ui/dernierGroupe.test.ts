import { describe, expect, it } from 'vitest';
import { decisionRedirection, estAdresseAccueil, type EntreeRedirection } from './dernierGroupe';

const ok: EntreeRedirection = {
  dernier: 'g1',
  utilisateur: { data: { groups: ['g0', 'g1'] } },
  groupe: { data: { status: 'ouvert' } },
  telephone: { data: { revoked: false } },
};

describe('adresse de l’accueil', () => {
  it('reconnaît hash vide, # et #/ uniquement', () => {
    for (const h of ['', '#', '#/']) expect(estAdresseAccueil(h)).toBe(true);
    for (const h of ['#/rejoindre/ABCDEFGHJK', '#/groupe/g1', '#/demo', '#/nouveau']) expect(estAdresseAccueil(h)).toBe(false);
  });
});

describe('redirection vers le dernier groupe', () => {
  it('redirige quand tout est accessible (groupe ouvert ou clos)', () => {
    expect(decisionRedirection(ok)).toBe('aller');
    expect(decisionRedirection({ ...ok, groupe: { data: { status: 'clos' } } })).toBe('aller');
  });
  it('ne fait rien sans dernier groupe', () => {
    expect(decisionRedirection({ ...ok, dernier: null })).toBe('rien');
  });
  it('attend tant que les lectures ne sont pas arrivées', () => {
    expect(decisionRedirection({ ...ok, utilisateur: { data: undefined } })).toBe('attendre');
    expect(decisionRedirection({ ...ok, groupe: { data: undefined } })).toBe('attendre');
    expect(decisionRedirection({ ...ok, telephone: { data: undefined } })).toBe('attendre');
  });
  it('oublie le groupe absent de la liste de l’utilisateur', () => {
    expect(decisionRedirection({ ...ok, utilisateur: { data: { groups: ['g0'] } } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, utilisateur: { data: { } } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, utilisateur: { data: null } })).toBe('oublier');
  });
  it('oublie un téléphone révoqué, un accès refusé, un groupe supprimé ou en suppression', () => {
    expect(decisionRedirection({ ...ok, telephone: { data: { revoked: true } } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, groupe: { data: null, refuse: true } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, telephone: { data: null, refuse: true } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, groupe: { data: null } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, telephone: { data: null } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, groupe: { data: { status: 'suppression' } } })).toBe('oublier');
  });
  it('hors ligne : une absence venant du cache n’est pas fiable, on n’oublie pas', () => {
    expect(decisionRedirection({ ...ok, groupe: { data: null, cache: true } })).toBe('attendre');
    expect(decisionRedirection({ ...ok, utilisateur: { data: null, cache: true } })).toBe('attendre');
    expect(decisionRedirection({ ...ok, groupe: { data: { status: 'ouvert' }, cache: true } })).toBe('aller');
  });
  it('en ligne : attend la confirmation du serveur avant de se fier au cache', () => {
    const cache = { ...ok, confirmerSurServeur: true, telephone: { data: { revoked: false }, cache: true } };
    expect(decisionRedirection(cache)).toBe('attendre');
    expect(decisionRedirection({ ...cache, confirmerSurServeur: false })).toBe('aller');
    expect(decisionRedirection({ ...cache, telephone: { data: { revoked: true }, cache: false } })).toBe('oublier');
    expect(decisionRedirection({ ...ok, confirmerSurServeur: true })).toBe('aller');
  });
});
