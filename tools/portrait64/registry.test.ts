// Le registre des écarts (ADR 0023, § 4) : un écart doit changer ce qu'il déclare, et rien
// d'autre ; défait, il rend les données de l'import fidèle.
import { describe, expect, it } from 'vitest';
import {
  checkRegistry,
  outsideZones,
  registryProblems,
  revertData,
  valueAt,
  type Registry,
} from './registry';

const registry: Registry = {
  entries: [
    {
      name: 'yeux',
      reason: 'essai',
      rigs: ['elder'],
      zones: [[20, 20, 40, 30]],
      cases: ['a', 'b'],
    },
    {
      name: 'mèches',
      reason: 'essai',
      rigs: ['elder'],
      zones: [[0, 0, 63, 10]],
      cases: ['b'],
    },
  ],
  hashes: { a: 'nouveau-a', b: 'nouveau-b' },
};

describe('registre des écarts de Portrait64', () => {
  it('admet les cas fidèles hors du registre, et les cas du registre à leur nouvelle empreinte', () => {
    expect(
      checkRegistry(registry, [
        { id: 'a', python: 'py-a', hash: 'nouveau-a' },
        { id: 'b', python: 'py-b', hash: 'nouveau-b' },
        { id: 'c', python: 'py-c', hash: 'py-c' },
      ]),
    ).toEqual([]);
  });

  it('refuse un cas qui diffère de Python hors du registre', () => {
    expect(
      checkRegistry({ entries: [], hashes: {} }, [{ id: 'c', python: 'py-c', hash: 'autre' }]),
    ).toEqual(['c : diffère de Python, hors du registre']);
  });

  it('refuse une empreinte périmée, et une empreinte qui n’est pas celle du registre', () => {
    expect(
      checkRegistry(registry, [
        { id: 'a', python: 'py-a', hash: 'py-a' },
        { id: 'b', python: 'py-b', hash: 'autre' },
      ]),
    ).toEqual([
      "a : rend de nouveau l'image de Python, son écart est périmé",
      "b : n'a ni l'empreinte de Python, ni celle du registre",
    ]);
  });

  it('nomme un cas inconnu, une empreinte sans correction, une correction sans cas', () => {
    const broken: Registry = {
      entries: [
        { name: 'yeux', reason: 'essai', rigs: ['elder'], zones: [[0, 0, 1, 1]], cases: ['z'] },
        { name: 'vide', reason: 'essai', rigs: [], zones: [], cases: [] },
      ],
      hashes: { z: 'x', orphelin: 'y' },
    };
    expect(registryProblems(broken, new Set(['orphelin']))).toEqual([
      'yeux : cas inconnu z',
      'vide : ne change aucun cas',
      'vide : sans gabarit ou sans zone',
      'orphelin : empreinte sans correction qui le nomme',
    ]);
  });

  it('défait ses valeurs et ses calques pour rendre les données de l’import fidèle', () => {
    const data = {
      groups: { hair: ['a', 'b', 'extra'] },
      hairFit: { margin: 2 },
      layers: [
        { file: 'retouched/x.png', sha256: 'apres' },
        { file: 'drawn/y.png', sha256: 'y' },
        { file: 'retouched/neuf.png', sha256: 'neuf' },
      ],
    };
    const undone = revertData(data, {
      entries: [
        {
          name: 'retouche',
          reason: 'essai',
          rigs: ['elder'],
          zones: [[0, 0, 63, 63]],
          layers: [
            { file: 'retouched/x.png', from: 'portrait64/x.png', before: 'avant', after: 'apres' },
            { file: 'retouched/neuf.png', from: null, before: null, after: 'neuf' },
          ],
          data: [
            { path: ['groups', 'hair', 2], from: 'shadow', to: 'extra' },
            { path: ['hairFit', 'margin'], to: 2 },
          ],
          cases: ['a'],
        },
      ],
      hashes: { a: 'x' },
    });
    expect(undone).toEqual({
      groups: { hair: ['a', 'b', 'shadow'] },
      hairFit: {},
      layers: [
        { file: 'portrait64/x.png', sha256: 'avant' },
        { file: 'drawn/y.png', sha256: 'y' },
      ],
    });
    expect(data.layers).toHaveLength(3);
    expect(valueAt(data, ['groups', 'hair', 1])).toBe('b');
    expect(valueAt(data, ['groups', 'absent'])).toBeUndefined();
  });

  it('trouve les pixels changés hors des zones', () => {
    const a = new Uint8Array(64 * 64 * 4);
    const b = a.slice();
    b[(5 * 64 + 5) * 4] = 1;
    b[(30 * 64 + 30) * 4 + 3] = 255;
    expect(outsideZones(a, b, [[0, 0, 10, 10]])).toEqual([30 * 64 + 30]);
    expect(outsideZones(a, b, [[0, 0, 63, 63]])).toEqual([]);
  });
});
