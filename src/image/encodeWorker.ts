import { encodeJpeg } from "./jpeg";

interface EncodeRequest {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  quality: number;
}

self.onmessage = (e: MessageEvent<EncodeRequest>) => {
  try {
    const jpeg = encodeJpeg(e.data, e.data.quality);
    self.postMessage({ jpeg }, { transfer: [jpeg.buffer] });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
