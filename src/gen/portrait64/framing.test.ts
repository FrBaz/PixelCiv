// Le contour d'abord du cadrage (tâche 2b.9, perfectionnement, défaut 2 du tour 4) : sur une
// chevelure de synthèse, une carte qui saute la rangée du contour du sommet et la colonne du
// contour d'un flanc ; le bord retenu reprend le contour sauté, et rien d'autre ne change.
import { describe, expect, it } from 'vitest';
import { alphaOf, packRgb, PIXELS, SIZE } from './canvas';
import { contourFirst, sample, type SampleMap } from './framing';

const CONTOUR = packRgb(20, 19, 24);
const HAIR = packRgb(200, 160, 60);

/** Une mèche de l'ancienne toile : rôle 2 en x 20-40, y 2-10, cernée de contour en haut et à gauche. */
function oldCanvas() {
  const image = new Uint32Array(PIXELS);
  const roles = new Uint8Array(PIXELS);
  const put = (x: number, y: number, role: number) => {
    image[y * SIZE + x] = role === 1 ? CONTOUR : HAIR;
    roles[y * SIZE + x] = role;
  };
  for (let y = 2; y <= 10; y++) for (let x = 20; x <= 40; x++) put(x, y, 2);
  for (let x = 19; x <= 40; x++) put(x, 1, 1);
  for (let y = 2; y <= 10; y++) put(19, y, 1);
  return { image, roles };
}

/** Une carte au plus proche qui saute la rangée 1 et la colonne 19 de l'ancienne toile. */
function skipping(): SampleMap {
  const map = new Int16Array(PIXELS * 2);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      map[(y * SIZE + x) * 2] = x === 19 ? 18 : x;
      map[(y * SIZE + x) * 2 + 1] = y === 1 ? 0 : y;
    }
  }
  return map;
}

describe('cadrage de Portrait64 : le contour d’abord (défaut 2 du tour 4)', () => {
  it('reprend le contour sauté au sommet et au flanc, sans ouvrir ni fermer un pixel', () => {
    const { image, roles } = oldCanvas();
    const map = skipping();
    const placed = sample(image, map);
    // Sans la règle, la carte perd le contour : la rangée 2 et la colonne 20 sont claires.
    expect(placed[2 * SIZE + 30]).toBe(HAIR);
    expect(placed[5 * SIZE + 20]).toBe(HAIR);
    const out = contourFirst(placed, image, roles, map, 1, (x, y) => roles[y * SIZE + x] === 0);
    for (let x = 20; x <= 40; x++) expect(out[2 * SIZE + x]).toBe(CONTOUR);
    for (let y = 2; y <= 10; y++) expect(out[y * SIZE + 20]).toBe(CONTOUR);
    // Le reste de la mèche garde ses pixels, et aucun pixel ne s'ouvre ni ne se ferme.
    expect(out[5 * SIZE + 30]).toBe(HAIR);
    expect(out[10 * SIZE + 40]).toBe(HAIR);
    for (let i = 0; i < PIXELS; i++) expect(alphaOf(out[i] ?? 0)).toBe(alphaOf(placed[i] ?? 0));
  });

  it('ne prend pas un contour qu’un autre calque couvrait dans l’ancienne toile', () => {
    // Le contour sauté ne bordait pas le fond (la tête, par exemple, était au-delà) : rien ne change.
    const { image, roles } = oldCanvas();
    const map = skipping();
    const placed = sample(image, map);
    const out = contourFirst(placed, image, roles, map, 1, () => false);
    expect([...out]).toEqual([...placed]);
  });

  it('lit les rôles là où l’image a ses pixels : un contour effacé (le chapeau) ne compte pas', () => {
    const { image, roles } = oldCanvas();
    image.fill(0, SIZE, 2 * SIZE);
    const map = skipping();
    const placed = sample(image, map);
    const out = contourFirst(placed, image, roles, map, 1, (x, y) => roles[y * SIZE + x] === 0);
    expect(out[2 * SIZE + 30]).toBe(HAIR);
    expect(out[5 * SIZE + 20]).toBe(CONTOUR);
  });
});
