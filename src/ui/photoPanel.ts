import type { DiagnosticLog } from "../diagnostics/log";
import { autoRotation, type Layout, type Rotation } from "../image/layout";
import { encodeInWorker, loadImage, renderPrint } from "../image/prepare";
import { FILE_CHUNK } from "../printer/session";
import { el } from "./dom";

/** Photo choice, layout and preview. The preview shows the exact JPEG that the printer gets. */
export class PhotoPanel {
  private image?: ImageBitmap;
  private layout: Layout = { rotation: 0, fit: "cover" };
  private jpeg?: Uint8Array;
  private previewUrl?: string;
  private generation = 0;
  private preparing = false;

  private readonly ui = {
    input: el<HTMLInputElement>("photo-input"),
    frame: el<HTMLElement>("preview-frame"),
    preview: el<HTMLImageElement>("preview"),
    controls: el<HTMLDivElement>("photo-controls"),
    rotate: el<HTMLButtonElement>("rotate"),
    fit: el<HTMLButtonElement>("fit"),
    state: el<HTMLParagraphElement>("photo-state"),
  };

  constructor(
    private readonly log: DiagnosticLog,
    private readonly onChange: () => void,
  ) {}

  init(): void {
    this.ui.input.addEventListener("change", () => {
      const file = this.ui.input.files?.[0];
      if (file) void this.load(file);
    });
    this.ui.rotate.addEventListener("click", () => {
      this.layout.rotation = (((this.layout.rotation + 90) % 360) as Rotation);
      void this.render();
    });
    this.ui.fit.addEventListener("click", () => {
      this.layout.fit = this.layout.fit === "cover" ? "contain" : "cover";
      this.ui.fit.textContent = this.layout.fit === "cover" ? "Show whole photo" : "Fill the paper";
      this.ui.fit.setAttribute("aria-pressed", String(this.layout.fit === "contain"));
      void this.render();
    });
  }

  /** The JPEG to print, or undefined while none is ready. */
  get printable(): Uint8Array | undefined {
    return this.preparing ? undefined : this.jpeg;
  }

  /** A blob URL of the JPEG to print. */
  get imageUrl(): string | undefined {
    return this.previewUrl;
  }

  setEnabled(enabled: boolean): void {
    this.ui.input.disabled = !enabled;
    this.ui.rotate.disabled = !enabled;
    this.ui.fit.disabled = !enabled;
  }

  private async load(file: File): Promise<void> {
    // A newer choice also makes the pending encode of the old photo stale.
    const generation = ++this.generation;
    this.image?.close();
    this.image = undefined;
    this.jpeg = undefined;
    let image: ImageBitmap;
    try {
      image = await loadImage(file);
    } catch (e) {
      if (generation !== this.generation) return;
      this.showState(`This file cannot be read as an image (${file.type || "unknown type"}).`, true);
      this.log.warn(`Image decode failed: ${e instanceof Error ? e.message : String(e)}`);
      this.onChange();
      return;
    }
    if (generation !== this.generation) {
      image.close();
      return;
    }
    this.image = image;
    this.layout = { rotation: autoRotation(this.image.width, this.image.height), fit: this.layout.fit };
    this.log.info(`Photo loaded: ${this.image.width} × ${this.image.height} px, ${file.type || "unknown type"}.`);
    await this.render();
  }

  private async render(): Promise<void> {
    const image = this.image;
    if (!image) return;
    const generation = ++this.generation;
    this.preparing = true;
    this.showState("Preparing…");
    this.onChange();
    try {
      const started = performance.now();
      const jpeg = await encodeInWorker(renderPrint(image, this.layout));
      if (generation !== this.generation) return;
      this.jpeg = jpeg;
      this.showPreview(jpeg);
      const frames = Math.ceil(jpeg.length / FILE_CHUNK);
      const ms = Math.round(performance.now() - started);
      this.showState(`Ready: ${Math.round(jpeg.length / 1024)} kB, ${frames} frames. Rotation ${this.layout.rotation}°.`);
      this.log.info(`Print image ready: ${jpeg.length} bytes, ${frames} frames, ${this.layout.fit}, ${this.layout.rotation}°, ${ms} ms.`);
    } catch (e) {
      if (generation !== this.generation) return;
      this.jpeg = undefined;
      this.showState("The print image cannot be prepared.", true);
      this.log.error(`Image preparation failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (generation === this.generation) {
        this.preparing = false;
        this.onChange();
      }
    }
  }

  private showPreview(jpeg: Uint8Array): void {
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = URL.createObjectURL(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
    this.ui.preview.src = this.previewUrl;
    this.ui.frame.hidden = false;
    this.ui.controls.hidden = false;
  }

  private showState(text: string, bad = false): void {
    this.ui.state.className = `state ${bad ? "bad" : ""}`;
    this.ui.state.textContent = text;
  }
}
