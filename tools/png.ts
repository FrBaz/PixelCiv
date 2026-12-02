/**
 * Décodeur PNG minimal des outils (ADR 0015, ADR 0016) : images de 8 bits par canal, non
 * entrelacées. `decodeRgba` lit le RGB et le RGBA, comme ce que Chromium capture et comme les
 * planches de sprites/, et rend les pixels en RGBA, quatre octets par pixel, ligne par ligne,
 * sans aucune conversion de couleur : les octets mêmes du fichier, l'alpha à 255 pour une image
 * sans alpha. `decodeIndexed` lit les images indexées et grises (calques de Portrait64, tâche
 * 2b.9) et rend l'octet brut de chaque pixel : l'indice de la palette, jamais sa couleur, ou le
 * niveau de gris.
 */
import { inflateSync } from 'node:zlib';

/** Une image en RGBA : quatre octets par pixel, ligne par ligne. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Une image d'un octet par pixel : l'indice d'une image indexée, ou le gris. */
export interface IndexedImage {
  readonly width: number;
  readonly height: number;
  /** Type de couleur PNG : 3 indexé, 0 gris. */
  readonly color: 0 | 3;
  readonly indices: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Le prédicteur de Paeth du filtre 4. */
function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toCorner = Math.abs(estimate - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/** Canaux de chaque type de couleur lu : gris, RGB, indexé, RGBA. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 6: 4 };

/**
 * Lignes défiltrées d'un PNG de 8 bits par canal, non entrelacé, des types de couleur
 * `accepted` ; lève une erreur sur un autre format, avec `refusal` pour message.
 */
function decodeRows(
  file: Uint8Array,
  accepted: readonly number[],
  refusal: string,
): { width: number; height: number; color: number; channels: number; rows: Uint8Array[] } {
  if (SIGNATURE.some((byte, index) => file[index] !== byte)) throw new Error('pas un fichier PNG');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let width = 0;
  let height = 0;
  let color = -1;
  let channels = 0;
  const data: Uint8Array[] = [];
  for (let offset = SIGNATURE.length; offset + 8 <= file.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...file.subarray(offset + 4, offset + 8));
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const [depth, kind, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || interlace !== 0 || !accepted.includes(kind)) {
        throw new Error(refusal);
      }
      color = kind;
      channels = CHANNELS[kind] ?? 0;
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (channels === 0) throw new Error('PNG sans en-tête');
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error('PNG tronqué');
  const rows: Uint8Array[] = [];
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const current = new Uint8Array(stride);
    for (let index = 0; index < stride; index++) {
      const left = index >= channels ? (current[index - channels] ?? 0) : 0;
      const up = previous[index] ?? 0;
      const corner = index >= channels ? (previous[index - channels] ?? 0) : 0;
      const byte = raw[start + 1 + index] ?? 0;
      let value: number;
      switch (filter) {
        case 0:
          value = byte;
          break;
        case 1:
          value = byte + left;
          break;
        case 2:
          value = byte + up;
          break;
        case 3:
          value = byte + Math.floor((left + up) / 2);
          break;
        case 4:
          value = byte + paeth(left, up, corner);
          break;
        default:
          throw new Error(`filtre PNG inconnu : ${String(filter)}`);
      }
      current[index] = value & 255;
    }
    rows.push(current);
    previous = current;
  }
  return { width, height, color, channels, rows };
}

/** Décode le fichier PNG `file` ; lève une erreur sur un format que les outils ne lisent pas. */
export function decodeRgba(file: Uint8Array): RgbaImage {
  const { width, height, channels, rows } = decodeRows(
    file,
    [2, 6],
    'PNG non lu : 8 bits par canal, RGB ou RGBA, non entrelacé seulement',
  );
  const rgba = new Uint8Array(width * height * 4);
  rows.forEach((current, y) => {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      rgba.set(current.subarray(x * channels, x * channels + 3), at);
      rgba[at + 3] = channels === 4 ? (current[x * channels + 3] ?? 0) : 255;
    }
  });
  return { width, height, rgba };
}

/**
 * Décode le fichier PNG indexé ou gris `file`, de 8 bits, non entrelacé : l'octet de chaque
 * pixel, sans lire la palette (PLTE), qui n'est qu'un aperçu, ni la transparence (tRNS).
 */
export function decodeIndexed(file: Uint8Array): IndexedImage {
  const { width, height, color, rows } = decodeRows(
    file,
    [0, 3],
    'PNG non lu : 8 bits, indexé ou gris, non entrelacé seulement',
  );
  const indices = new Uint8Array(width * height);
  rows.forEach((row, y) => {
    indices.set(row, y * width);
  });
  return { width, height, color: color === 0 ? 0 : 3, indices };
}
