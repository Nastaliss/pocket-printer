import { describe, expect, it } from "vitest";
import { PRINT_H, PRINT_W, autoRotation, placement } from "../src/image/layout";

describe("placement", () => {
  it("fills the page with a 2:3 portrait photo, with no crop", () => {
    const p = placement(2000, 3000, { rotation: 0, fit: "cover" });
    expect(p).toMatchObject({ cx: PRINT_W / 2, cy: PRINT_H / 2, angle: 0 });
    expect(p.width).toBeCloseTo(PRINT_W);
    expect(p.height).toBeCloseTo(PRINT_H);
  });

  it("crops the sides of a square photo in cover mode, like ImageOps.fit", () => {
    const p = placement(1000, 1000, { rotation: 0, fit: "cover" });
    expect(p.width).toBeCloseTo(PRINT_H);
    expect(p.height).toBeCloseTo(PRINT_H);
  });

  it("keeps the whole square photo in contain mode", () => {
    const p = placement(1000, 1000, { rotation: 0, fit: "contain" });
    expect(p.width).toBeCloseTo(PRINT_W);
    expect(p.height).toBeCloseTo(PRINT_W);
  });

  it("turns a 3:2 landscape photo to fill the page", () => {
    expect(autoRotation(3000, 2000)).toBe(90);
    expect(autoRotation(2000, 3000)).toBe(0);
    const p = placement(3000, 2000, { rotation: 90, fit: "cover" });
    expect(p.angle).toBeCloseTo(Math.PI / 2);
    expect(p.width).toBeCloseTo(PRINT_H);
    expect(p.height).toBeCloseTo(PRINT_W);
  });

  it("moves the crop window with the offset, within the image", () => {
    const left = placement(1000, 1000, { rotation: 0, fit: "cover", offsetX: -1 });
    const spare = PRINT_H - PRINT_W;
    expect(left.cx).toBeCloseTo(PRINT_W / 2 + spare / 2);
    expect(left.cx - left.width / 2).toBeCloseTo(0);
    const clamped = placement(1000, 1000, { rotation: 0, fit: "cover", offsetX: 5 });
    expect(clamped.cx + clamped.width / 2).toBeCloseTo(PRINT_W);
    expect(placement(1000, 1000, { rotation: 0, fit: "cover", offsetY: 1 }).cy).toBeCloseTo(PRINT_H / 2);
  });
});
