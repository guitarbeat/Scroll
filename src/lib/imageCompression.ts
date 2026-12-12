// Downscale and re-encode images before they go onto the shared scroll so the
// resulting data URL fits comfortably inside an Ably message (64 KiB), a
// Redis record, and the localStorage cache.

export const IMAGE_LIMITS = {
  maxDataUrlChars: 48_000,
  maxInputBytes: 25 * 1024 * 1024,
  displayMax: 440,
  dimensionSteps: [880, 660, 440, 330, 220],
  qualitySteps: [0.82, 0.68, 0.54, 0.4],
};

export function fitWithin(width: number, height: number, max: number): { w: number; h: number } {
  if (!(width > 0) || !(height > 0)) return { w: 0, h: 0 };
  if (width <= max && height <= max) return { w: Math.round(width), h: Math.round(height) };
  const ratio = Math.min(max / width, max / height);
  return { w: Math.max(1, Math.round(width * ratio)), h: Math.max(1, Math.round(height * ratio)) };
}

export interface CompressedImage {
  src: string;
  mimeType: string;
  /** Size to display on the scroll. */
  w: number;
  h: number;
}

export class ImageTooLargeError extends Error {}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file couldn't be read as an image."));
    };
    img.src = url;
  });
}

export async function compressImageFile(file: File, limits = IMAGE_LIMITS): Promise<CompressedImage> {
  if (!file.type.startsWith("image/")) throw new Error("Only image files can be placed on the scroll.");
  if (file.size > limits.maxInputBytes) throw new ImageTooLargeError("That image is too large (25 MB max).");

  const img = await loadImage(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) throw new Error("That image has no size.");

  const display = fitWithin(naturalW, naturalH, limits.displayMax);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't prepare the image.");

  for (const maxDim of limits.dimensionSteps) {
    const { w, h } = fitWithin(naturalW, naturalH, maxDim);
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const quality of limits.qualitySteps) {
      let src = canvas.toDataURL("image/webp", quality);
      let mimeType = "image/webp";
      if (!src.startsWith("data:image/webp")) {
        // Browser lacks WebP encoding; fall back to JPEG on a parchment backdrop.
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#f4e9d0";
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "source-over";
        src = canvas.toDataURL("image/jpeg", quality);
        mimeType = "image/jpeg";
      }
      if (src.length <= limits.maxDataUrlChars) return { src, mimeType, w: display.w, h: display.h };
    }
  }
  throw new ImageTooLargeError("That image is too detailed to share, even after shrinking it. Try a smaller or simpler image.");
}
