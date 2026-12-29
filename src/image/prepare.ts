import { PRINT_H, PRINT_W, placement, type Layout } from "./layout";

/** Decode a photo. Chrome applies the EXIF orientation. */
export function loadImage(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

/** Draw the photo on a white 1040 × 1560 page and return its pixels. */
export function renderPrint(image: ImageBitmap, layout: Layout): ImageData {
  const canvas = new OffscreenCanvas(PRINT_W, PRINT_H);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("No 2D canvas context.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PRINT_W, PRINT_H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const p = placement(image.width, image.height, layout);
  ctx.translate(p.cx, p.cy);
  ctx.rotate(p.angle);
  ctx.drawImage(image, -p.width / 2, -p.height / 2, p.width, p.height);
  return ctx.getImageData(0, 0, PRINT_W, PRINT_H);
}

/** Encode in a worker, so that the page stays responsive on a phone. */
export function encodeInWorker(pixels: ImageData, quality = 90): Promise<Uint8Array> {
  const worker = new Worker(new URL("./encodeWorker.ts", import.meta.url), { type: "module" });
  return new Promise<Uint8Array>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ jpeg?: Uint8Array; error?: string }>) => {
      worker.terminate();
      if (e.data.jpeg) resolve(e.data.jpeg);
      else reject(new Error(e.data.error ?? "JPEG encoding failed."));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "JPEG worker failed."));
    };
    worker.postMessage({ width: pixels.width, height: pixels.height, data: pixels.data, quality }, [pixels.data.buffer]);
  });
}
