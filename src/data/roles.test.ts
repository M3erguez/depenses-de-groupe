import { describe, expect, it } from 'vitest';
import {
  ajouterOrganisateur,
  candidatsOrganisateur,
  decouper,
  ErreurRoles,
  libelleVisite,
  messageErreurRoles,
  MSG_DERNIER_ORGANISATEUR,
  nomConfirme,
  peutRetablirTelephone,
  peutRetirerMembre,
  retirerOrganisateur,
  transmettreRole,
} from './roles';
import { messageAjoutImpossible } from './inscription';
import type { Membre } from './membres';

const membre = (id: string, removed = false) => ({ id, name: id, removed }) as unknown as Membre;

describe('organisateurs', () => {
  it('ajoute sans doublon', () => {
    expect(ajouterOrganisateur(['a'], 'b')).toEqual(['a', 'b']);
    expect(ajouterOrganisateur(['a', 'b'], 'b')).toEqual(['a', 'b']);
  });
  it('retire, mais jamais le dernier', () => {
    expect(retirerOrganisateur(['a', 'b'], 'a')).toEqual(['b']);
    expect(() => retirerOrganisateur(['a'], 'a')).toThrow(MSG_DERNIER_ORGANISATEUR);
  });
  it('transmet le rôle : il reste un organisateur, le destinataire est ajouté', () => {
    expect(transmettreRole(['a'], 'a', 'b')).toEqual(['b']);
    expect(transmettreRole(['a', 'c'], 'a', 'b')).toEqual(['c', 'b']);
    expect(transmettreRole(['a', 'b'], 'a', 'b')).toEqual(['b']);
    expect(() => transmettreRole(['a'], 'a', 'a')).toThrow(ErreurRoles);
  });
  it('candidats : présents et non organisateurs', () => {
    expect(candidatsOrganisateur([membre('a'), membre('b'), membre('c', true)], ['a']).map((m) => m.id)).toEqual(['b']);
  });
  it('un organisateur ne peut pas être retiré du groupe', () => {
    expect(peutRetirerMembre(['a'], 'a')).toBe(false);
    expect(peutRetirerMembre(['a'], 'b')).toBe(true);
  });
});

describe('textes', () => {
  const maintenant = new Date(2026, 10, 29, 18, 0).getTime();
  it('dernière visite', () => {
    expect(libelleVisite(null, maintenant)).toBe('pas encore ouvert');
    expect(libelleVisite(new Date(2026, 10, 29, 9, 5).getTime(), maintenant)).toBe('aujourd’hui à 09:05');
    expect(libelleVisite(new Date(2026, 10, 28, 23, 59).getTime(), maintenant)).toBe('hier à 23:59');
    expect(libelleVisite(new Date(2026, 10, 12, 14, 30).getTime(), maintenant)).toBe('le 12/11 à 14:30');
  });
  it('confirmation par le nom du séjour', () => {
    expect(nomConfirme('  vacances  été ', 'Vacances été')).toBe(true);
    expect(nomConfirme('Vacances', 'Vacances été')).toBe(false);
    expect(nomConfirme('', '')).toBe(false);
  });
  it('découpe en lots de 400 au plus', () => {
    const lots = decouper(Array.from({ length: 1000 }, (_, i) => i));
    expect(lots.map((l) => l.length)).toEqual([400, 400, 200]);
    expect(decouper([])).toEqual([]);
  });
  it('messages', () => {
    expect(messageErreurRoles(new ErreurRoles('x'))).toBe('x');
    expect(messageErreurRoles({ code: 'unavailable' })).toBe('Connexion Internet nécessaire');
    expect(messageErreurRoles({ code: 'permission-denied' })).toMatch(/organisateurs/);
    expect(messageAjoutImpossible('clos')).toBe('Le séjour est clôturé : impossible d’ajouter un membre');
    expect(messageAjoutImpossible('ouvert')).toBeNull();
  });
});

describe('rétablir un téléphone', () => {
  it('seulement si son membre n’est pas retiré (sinon : rétablir le membre)', () => {
    const membres = [membre('a'), membre('b', true)];
    expect(peutRetablirTelephone(membres, 'a')).toBe(true);
    expect(peutRetablirTelephone(membres, 'b')).toBe(false);
    expect(peutRetablirTelephone(membres, 'inconnu')).toBe(false);
    expect(peutRetablirTelephone(membres, null)).toBe(true);
  });
});
