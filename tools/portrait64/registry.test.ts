// Le registre des écarts (ADR 0023, § 4) : un écart doit changer ce qu'il déclare, et rien d'autre.
import { describe, expect, it } from 'vitest';
import { checkRegistry, unknownCases, type Registry } from './registry';

const registry: Registry = {
  entries: [
    {
      name: 'yeux',
      reason: 'essai',
      cases: [
        { id: 'a', sha256: 'nouveau-a' },
        { id: 'b', sha256: 'nouveau-b' },
      ],
    },
  ],
};

describe('registre des écarts de Portrait64', () => {
  it('admet les cas fidèles hors du registre, et les cas du registre à leur nouvelle empreinte', () => {
    expect(
      checkRegistry(registry, [
        { id: 'a', python: 'py-a', hash: 'nouveau-a' },
        { id: 'c', python: 'py-c', hash: 'py-c' },
      ]),
    ).toEqual([]);
  });

  it('refuse un cas qui diffère de Python hors du registre', () => {
    expect(checkRegistry({ entries: [] }, [{ id: 'c', python: 'py-c', hash: 'autre' }])).toEqual([
      'c : diffère de Python, hors du registre',
    ]);
  });

  it('refuse une entrée périmée, et une empreinte qui n’est pas celle de l’écart', () => {
    expect(
      checkRegistry(registry, [
        { id: 'a', python: 'py-a', hash: 'py-a' },
        { id: 'b', python: 'py-b', hash: 'autre' },
      ]),
    ).toEqual([
      "a : rend de nouveau l'image de Python, l'écart « yeux » est périmé",
      "b : n'a ni l'empreinte de Python, ni celle de l'écart « yeux »",
    ]);
  });

  it('nomme les cas du registre qu’aucun lot ne rend', () => {
    expect(unknownCases(registry, new Set(['a']))).toEqual(['yeux : b']);
  });
});
