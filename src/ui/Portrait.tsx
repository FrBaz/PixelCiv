/**
 * Portrait d'un individu dans sa fiche (tâches 2.8 et 2b.9 ; REN-07) : Portrait64, que compose
 * src/render/portraits.ts d'après sa fiche (sa configuration, déduite par data/portraits.json, et
 * les palettes de la carte), sur le fond des portraits (data/appearance.json). Tant que le moteur
 * des portraits se charge, s'il a échoué, ou pour un individu que les données ne décrivent pas, le
 * canevas montre le fond seul ; une fiche qui s'ouvre demande le moteur s'il manque. Un échec du
 * chargement est acquis pour la session, et la fiche garde alors le fond (ADR 0024, § 3).
 *
 * Pixel art net : le portrait s'affiche à un nombre entier de pixels physiques par pixel
 * (portraitScale), dans un canevas dont chaque pixel est un pixel physique de l'écran,
 * agrandi par le code (enlarge), et qui a sa propre couche (style.css, portraitCanvas.ts).
 * Il suit les changements de densité de l'écran : zoom du navigateur, fenêtre passée sur
 * un autre écran.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PORTRAIT64_SIZE } from '../core/data/portrait64';
import type { PersonView } from '../core/protocol';
import { parseColor, type Rgb } from '../render/bake';
import { PORTRAIT_BYTES, portraits, type PortraitResult } from '../render/portraits';
import { enlarge, portraitScale } from './portraitCanvas';
import type { SheetContent } from './Sheet';

/** Un portrait sans pixel : le fond seul. */
const BLANK = new Uint8ClampedArray(PORTRAIT_BYTES);

/**
 * L'image du canevas d'une fiche, de `side` pixels de côté : le portrait agrandi `factor` fois au
 * plus proche sur le fond, ou le fond seul si le portrait n'est pas prêt.
 */
export function portraitImage(
  result: PortraitResult,
  factor: number,
  side: number,
  backdrop: Rgb,
): Uint8ClampedArray<ArrayBuffer> {
  const pixels = result.status === 'ready' ? result.pixels : BLANK;
  return enlarge(pixels, PORTRAIT64_SIZE, factor, side, side, backdrop);
}

/**
 * Densité de l'écran, en pixels physiques par pixel CSS, suivie dans ses changements :
 * comparée à chaque image, comme le fait le rendu de la carte (renderer.ts), car aucun
 * événement ne les signale tous.
 */
function useDensity(): number {
  const [density, setDensity] = useState(() => devicePixelRatio);
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      // Une même valeur ne refait pas le rendu.
      setDensity(devicePixelRatio);
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return density;
}

export function Portrait({ person, content }: { person: PersonView; content: SheetContent }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const density = useDensity();
  const { factor, side, css } = portraitScale(density, PORTRAIT64_SIZE);
  // Le moteur arrivé, ou sa demande refusée, la fiche se redessine.
  const [, setArrived] = useState(0);
  // Du cache, le même objet pour le même portrait : le canevas ne se redessine pas à chaque
  // rafraîchissement de la fiche.
  const result = portraits.portraitOf(person, content);
  const pixels = result.status === 'ready' ? result.pixels : undefined;
  useEffect(() => {
    if (portraits.status === 'ready') return undefined;
    let live = true;
    const arrived = () => {
      if (live) setArrived((count) => count + 1);
    };
    portraits.request().then(arrived, arrived);
    return () => {
      live = false;
    };
  }, [person.id]);
  const backdrop = useMemo(() => parseColor(content.appearance.backdrop), [content]);
  // Dessiné avant l'affichage : un changement de densité redimensionne le canevas, ce qui
  // le vide, et il ne doit pas paraître vide.
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context === undefined || context === null) return;
    const shown: PortraitResult =
      pixels === undefined ? { status: 'loading' } : { status: 'ready', pixels };
    const image = portraitImage(shown, factor, side, backdrop);
    context.putImageData(new ImageData(image, side, side), 0, 0);
  }, [pixels, backdrop, factor, side]);

  return (
    <canvas
      ref={canvas}
      class={person.alive ? 'portrait' : 'portrait portrait-dead'}
      width={side}
      height={side}
      style={{ width: `${String(css)}px`, height: `${String(css)}px` }}
      aria-hidden="true"
    />
  );
}
