// Minimal baseline JPEG decoder for tests only: it checks that the encoder output is a valid stream.
import { ZIGZAG } from "../src/image/jpeg";

interface Component {
  id: number;
  h: number;
  v: number;
  tq: number;
  td: number;
  ta: number;
  pred: number;
  plane: Float64Array;
  planeW: number;
}

interface Table {
  lookup: Map<string, number>;
}

export interface Decoded {
  width: number;
  height: number;
  rgb: Uint8Array;
  /** Offset of the first byte after the last entropy-coded byte read. */
  scanEnd: number;
}

export function decodeJpeg(data: Uint8Array): Decoded {
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error("no SOI");
  const quant: number[][] = [];
  const dcTables: Table[] = [];
  const acTables: Table[] = [];
  let comps: Component[] = [];
  let width = 0, height = 0;
  let pos = 2;
  for (;;) {
    if (data[pos] !== 0xff) throw new Error(`marker expected at ${pos}`);
    const marker = data[pos + 1]!;
    const len = (data[pos + 2]! << 8) | data[pos + 3]!;
    const seg = data.subarray(pos + 4, pos + 2 + len);
    if (marker === 0xdb) {
      for (let i = 0; i < seg.length; i += 65) {
        if (seg[i]! >> 4 !== 0) throw new Error("16-bit DQT");
        const table = new Array<number>(64);
        for (let k = 0; k < 64; k++) table[ZIGZAG[k]!] = seg[i + 1 + k]!;
        quant[seg[i]! & 15] = table;
      }
    } else if (marker === 0xc0) {
      height = (seg[1]! << 8) | seg[2]!;
      width = (seg[3]! << 8) | seg[4]!;
      comps = [];
      for (let i = 0; i < seg[5]!; i++) {
        const b = 6 + i * 3;
        comps.push({ id: seg[b]!, h: seg[b + 1]! >> 4, v: seg[b + 1]! & 15, tq: seg[b + 2]!, td: 0, ta: 0, pred: 0, plane: new Float64Array(0), planeW: 0 });
      }
    } else if (marker === 0xc4) {
      let i = 0;
      while (i < seg.length) {
        const cls = seg[i]! >> 4, id = seg[i]! & 15;
        const counts = seg.subarray(i + 1, i + 17);
        let k = i + 17;
        let code = 0;
        const lookup = new Map<string, number>();
        for (let len = 1; len <= 16; len++) {
          for (let n = 0; n < counts[len - 1]!; n++) lookup.set(`${len}:${code++}`, seg[k++]!);
          code <<= 1;
        }
        (cls === 0 ? dcTables : acTables)[id] = { lookup };
        i = k;
      }
    } else if (marker === 0xda) {
      for (let i = 0; i < seg[0]!; i++) {
        const c = comps.find((x) => x.id === seg[1 + i * 2])!;
        c.td = seg[2 + i * 2]! >> 4;
        c.ta = seg[2 + i * 2]! & 15;
      }
      pos += 2 + len;
      break;
    } else if (marker < 0xe0 || marker > 0xef) {
      throw new Error(`unsupported marker ${marker.toString(16)}`);
    }
    pos += 2 + len;
  }

  const hMax = Math.max(...comps.map((c) => c.h)), vMax = Math.max(...comps.map((c) => c.v));
  const mcuX = Math.ceil(width / (8 * hMax)), mcuY = Math.ceil(height / (8 * vMax));
  for (const c of comps) {
    c.planeW = mcuX * c.h * 8;
    c.plane = new Float64Array(c.planeW * mcuY * c.v * 8);
  }

  let acc = 0, nbits = 0;
  const readBit = (): number => {
    if (nbits === 0) {
      const b = data[pos++]!;
      if (b === 0xff) {
        if (data[pos] !== 0) throw new Error(`unexpected marker in scan at ${pos}`);
        pos++;
      }
      acc = b;
      nbits = 8;
    }
    nbits--;
    return (acc >> nbits) & 1;
  };
  const readBits = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | readBit();
    return v;
  };
  const decodeSymbol = (t: Table): number => {
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code = (code << 1) | readBit();
      const s = t.lookup.get(`${len}:${code}`);
      if (s !== undefined) return s;
    }
    throw new Error("bad Huffman code");
  };
  const extend = (v: number, s: number) => (s === 0 ? 0 : v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

  const coef = new Float64Array(64);
  const cosTable = Array.from({ length: 8 }, (_, x) =>
    Array.from({ length: 8 }, (_, u) => (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)),
  );
  const decodeBlock = (c: Component, bx: number, by: number) => {
    coef.fill(0);
    const q = quant[c.tq]!;
    const t = decodeSymbol(dcTables[c.td]!);
    c.pred += extend(readBits(t), t);
    coef[0] = c.pred * q[0]!;
    for (let k = 1; k < 64; ) {
      const rs = decodeSymbol(acTables[c.ta]!);
      const r = rs >> 4, s = rs & 15;
      if (s === 0) {
        if (r === 15) {
          k += 16;
          continue;
        }
        break;
      }
      k += r;
      const n = ZIGZAG[k]!;
      coef[n] = extend(readBits(s), s) * q[n]!;
      k++;
    }
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        let sum = 0;
        for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) sum += cosTable[x]![u]! * cosTable[y]![v]! * coef[v * 8 + u]!;
        c.plane[(by + y) * c.planeW + bx + x] = sum / 4 + 128;
      }
    }
  };

  for (let my = 0; my < mcuY; my++) {
    for (let mx = 0; mx < mcuX; mx++) {
      for (const c of comps) {
        for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) decodeBlock(c, (mx * c.h + h) * 8, (my * c.v + v) * 8);
      }
    }
  }

  const rgb = new Uint8Array(width * height * 3);
  const sample = (c: Component, x: number, y: number) =>
    c.plane[Math.floor((y * c.v) / vMax) * c.planeW + Math.floor((x * c.h) / hMax)]!;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const Y = sample(comps[0]!, x, y), Cb = sample(comps[1]!, x, y) - 128, Cr = sample(comps[2]!, x, y) - 128;
      const o = (y * width + x) * 3;
      rgb[o] = clamp(Y + 1.402 * Cr);
      rgb[o + 1] = clamp(Y - 0.344136 * Cb - 0.714136 * Cr);
      rgb[o + 2] = clamp(Y + 1.772 * Cb);
    }
  }
  return { width, height, rgb, scanEnd: pos };
}

function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
