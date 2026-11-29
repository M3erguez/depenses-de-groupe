/**
 * Compression d'une photo de ticket dans le navigateur (canvas) : 1280 px au plus, JPEG (ou WebP si le
 * navigateur sait l'encoder), qualité 0,6 puis de plus en plus basse pour viser moins de 250 Ko.
 * Les calculs (dimensions, réglages, plafond) sont dans `data/photo.ts`.
 */
import {
  chercherReglage,
  dimensionsCibles,
  MESSAGE_ILLISIBLE,
  MESSAGE_TROP_LOURDE,
  poidsAccepte,
  type PhotoCompressee,
  type Reglage,
} from '../data/photo';

async function decoder(fichier: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; fermer: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // L'orientation EXIF (photo prise en portrait) est appliquée au décodage.
      const b = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
      return { source: b, width: b.width, height: b.height, fermer: () => b.close() };
    } catch {
      /* repli sur <img> */
    }
  }
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, fermer: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function webpPossible(canvas: HTMLCanvasElement): boolean {
  try {
    return canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

const versBlob = (canvas: HTMLCanvasElement, mime: string, qualite: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, qualite));

/** Compresse l'image choisie ; lève `Error` avec un message en français si elle est illisible ou trop lourde. */
export async function compresserPhoto(fichier: Blob): Promise<PhotoCompressee> {
  let img: Awaited<ReturnType<typeof decoder>>;
  try {
    img = await decoder(fichier);
  } catch {
    throw new Error(MESSAGE_ILLISIBLE);
  }
  try {
    if (!img.width || !img.height) throw new Error(MESSAGE_ILLISIBLE);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(MESSAGE_ILLISIBLE);
    const mime = webpPossible(canvas) ? 'image/webp' : 'image/jpeg';
    const encoder = async (r: Reglage) => {
      const { width, height } = dimensionsCibles(img.width, img.height, r.cote);
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img.source, 0, 0, width, height);
      const blob = await versBlob(canvas, mime, r.qualite);
      if (!blob) throw new Error(MESSAGE_ILLISIBLE);
      return { taille: blob.size, blob, width, height };
    };
    const { meilleur } = await chercherReglage(encoder);
    if (!poidsAccepte(meilleur.taille)) throw new Error(MESSAGE_TROP_LOURDE);
    return {
      octets: new Uint8Array(await meilleur.blob.arrayBuffer()),
      mime: meilleur.blob.type || mime,
      width: meilleur.width,
      height: meilleur.height,
    };
  } finally {
    img.fermer();
  }
}
