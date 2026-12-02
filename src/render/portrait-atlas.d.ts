/**
 * Atlas des portraits, rangé au build par tools/portrait-atlas.ts (tâche 2b.9, ADR 0023) : les
 * données du compositeur et ses calques rangés par boîtes, que déplie atlasFromBoxes
 * (src/gen/portrait64/atlas.ts).
 */
declare module 'virtual:portrait-atlas' {
  const atlas: {
    readonly meta: import('../gen/portrait64/types').Portrait64Meta;
    /** Cinq nombres par calque : x, y, largeur, hauteur de sa boîte, puis le début de ses octets. */
    readonly boxes: readonly number[];
    /** Les octets des boîtes, en base64. */
    readonly pixels: string;
  };
  export default atlas;
}
