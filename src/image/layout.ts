/** Print size in pixels, portrait, as mizink prepares it. */
export const PRINT_W = 1040;
export const PRINT_H = 1560;

export type Rotation = 0 | 90 | 180 | 270;
/** `cover` fills the paper and crops the edges. `contain` keeps the whole image, with white borders. */
export type Fit = "cover" | "contain";

export interface Layout {
  rotation: Rotation;
  fit: Fit;
  /** Crop position for `cover`, from -1 (left or top edge) to 1 (right or bottom edge). */
  offsetX?: number;
  offsetY?: number;
}

export interface Placement {
  /** Centre of the drawn image on the print canvas. */
  cx: number;
  cy: number;
  /** Rotation in radians, applied around the centre. */
  angle: number;
  /** Drawn size before the rotation, in canvas pixels. */
  width: number;
  height: number;
}

/** Rotate landscape photos so that their long side follows the long side of the paper. */
export function autoRotation(width: number, height: number): Rotation {
  return width > height ? 90 : 0;
}

export function placement(srcW: number, srcH: number, layout: Layout): Placement {
  const quarter = layout.rotation === 90 || layout.rotation === 270;
  const rotW = quarter ? srcH : srcW;
  const rotH = quarter ? srcW : srcH;
  const pick = layout.fit === "cover" ? Math.max : Math.min;
  const scale = pick(PRINT_W / rotW, PRINT_H / rotH);
  const spareX = Math.max(0, rotW * scale - PRINT_W);
  const spareY = Math.max(0, rotH * scale - PRINT_H);
  const ox = clamp(layout.offsetX ?? 0);
  const oy = clamp(layout.offsetY ?? 0);
  return {
    cx: PRINT_W / 2 - (ox * spareX) / 2,
    cy: PRINT_H / 2 - (oy * spareY) / 2,
    angle: (layout.rotation * Math.PI) / 180,
    width: srcW * scale,
    height: srcH * scale,
  };
}

function clamp(v: number): number {
  return Math.max(-1, Math.min(1, v));
}
