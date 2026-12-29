import { describe, expect, it } from "vitest";
import reference from "./fixtures/pillow-jpeg-header.json" with { type: "json" };
import { encodeJpeg, scaledQuantTable, type RgbaImage } from "../src/image/jpeg";
import { decodeJpeg } from "./jpegDecoder";
import { toHex } from "./helpers";

function makeImage(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** Same formula as tools/gen_jpeg_reference.py. */
function synthetic(width: number, height: number): RgbaImage {
  return makeImage(width, height, (x, y) => [
    Math.floor((x * 255) / (width - 1)),
    Math.floor((y * 255) / (height - 1)),
    ((x + y) * 7) & 0xff,
  ]);
}

function psnr(image: RgbaImage, rgb: Uint8Array): number {
  let se = 0;
  for (let i = 0, j = 0; j < rgb.length; i += 4, j += 3) {
    for (let k = 0; k < 3; k++) se += (image.data[i + k]! - rgb[j + k]!) ** 2;
  }
  const mse = se / rgb.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

function headerSegments(jpeg: Uint8Array): { marker: number; bytes: string }[] {
  const out = [];
  let i = 2;
  for (;;) {
    const marker = jpeg[i + 1]!;
    const len = (jpeg[i + 2]! << 8) | jpeg[i + 3]!;
    out.push({ marker, bytes: toHex(jpeg.subarray(i, i + 2 + len)) });
    if (marker === 0xda) return out;
    i += 2 + len;
  }
}

function roundTrip(image: RgbaImage) {
  const jpeg = encodeJpeg(image, 90);
  const decoded = decodeJpeg(jpeg);
  expect(decoded.width).toBe(image.width);
  expect(decoded.height).toBe(image.height);
  expect(toHex(jpeg.subarray(jpeg.length - 2))).toBe("ffd9");
  expect(decoded.scanEnd).toBe(jpeg.length - 2);
  return { jpeg, quality: psnr(image, decoded.rgb) };
}

describe("encodeJpeg", () => {
  const print = synthetic(reference.width, reference.height);
  const printJpeg = encodeJpeg(print, 90);

  it("writes the same header segments as Pillow in mizink, byte for byte", () => {
    expect(headerSegments(printJpeg)).toEqual(reference.segments);
  });

  it("starts with SOI and has no ICC profile or other extra segment", () => {
    expect(toHex(printJpeg.subarray(0, 2))).toBe("ffd8");
    expect(headerSegments(printJpeg).map((s) => s.marker)).toEqual([0xe0, 0xdb, 0xdb, 0xc0, 0xc4, 0xc4, 0xc4, 0xc4, 0xda]);
  });

  it("gives a file of the same size order as Pillow", () => {
    const ratio = printJpeg.length / reference.file_size;
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(1.25);
  });

  // The blue sawtooth is hard for 4:2:0: Pillow itself reaches 25.9 dB on this image.
  it("decodes the 1040 × 1560 print image as well as Pillow does", () => {
    const decoded = decodeJpeg(printJpeg);
    expect(decoded.scanEnd).toBe(printJpeg.length - 2);
    expect(psnr(print, decoded.rgb)).toBeGreaterThan(24.5);
  }, 30_000);

  it("decodes a smooth, photo-like image with high fidelity", () => {
    const smooth = makeImage(160, 240, (x, y) => [
      Math.round(128 + 100 * Math.sin(x / 23)),
      Math.round(128 + 100 * Math.cos(y / 31)),
      Math.round(128 + 80 * Math.sin((x + y) / 41)),
    ]);
    expect(roundTrip(smooth).quality).toBeGreaterThan(38);
  });

  it("pads a size that is not a multiple of 16", () => {
    const { quality } = roundTrip(synthetic(37, 23));
    expect(quality).toBeGreaterThan(20);
  });

  it("encodes a white page almost exactly", () => {
    const { quality } = roundTrip(makeImage(48, 64, () => [255, 255, 255]));
    expect(quality).toBeGreaterThan(45);
  });

  it("handles noise: long zero runs, large coefficients and 0xFF byte stuffing", () => {
    let seed = 1;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
    const noisy = makeImage(64, 48, (x, y) => ((x >> 3) + (y >> 3)) % 3 === 0 ? [rand(), rand(), rand()] : [0, 0, 0]);
    const { jpeg, quality } = roundTrip(noisy);
    expect(toHex(jpeg).match(/ff00/g)?.length ?? 0).toBeGreaterThan(0);
    expect(quality).toBeGreaterThan(20);
  });

  it("scales quantisation tables like libjpeg", () => {
    expect(scaledQuantTable([16, 99, 1], 90)).toEqual([3, 20, 1]);
    expect(scaledQuantTable([16, 99], 10)).toEqual([80, 255]);
    expect(scaledQuantTable([16], 50)).toEqual([16]);
  });

  it("refuses an empty image", () => {
    expect(() => encodeJpeg({ width: 0, height: 10, data: new Uint8Array(0) })).toThrow(RangeError);
  });
});
