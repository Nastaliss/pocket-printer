// Baseline JPEG encoder: JFIF, YCbCr 4:2:0, standard Huffman tables (ITU-T T.81 annex K).
// The header layout matches libjpeg as Pillow drives it in mizink (quality 90, optimize=False).

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA bytes, 4 per pixel, as ImageData gives them. Alpha is ignored. */
  data: Uint8Array | Uint8ClampedArray;
}

/** Natural index of the k-th coefficient in zigzag order. */
export const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54,
  47, 55, 62, 63,
];

const STD_LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
  87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

const STD_CHROMA_QUANT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99,
];

export interface HuffmanSpec {
  /** Number of codes of each length 1..16. */
  bits: number[];
  values: number[];
}

export const DC_LUMA: HuffmanSpec = {
  bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export const DC_CHROMA: HuffmanSpec = {
  bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export const AC_LUMA: HuffmanSpec = {
  bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  values: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14,
    0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09,
    0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a,
    0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65,
    0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88,
    0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9,
    0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca,
    0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea,
    0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};

export const AC_CHROMA: HuffmanSpec = {
  bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  values: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32,
    0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16,
    0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39,
    0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64,
    0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86,
    0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8,
    0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9,
    0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};

/** libjpeg jpeg_set_quality with force_baseline. Returns the table in natural order. */
export function scaledQuantTable(base: readonly number[], quality: number): number[] {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
}

interface HuffmanCodes {
  code: Uint16Array;
  size: Uint8Array;
}

function buildCodes(spec: HuffmanSpec): HuffmanCodes {
  const code = new Uint16Array(256);
  const size = new Uint8Array(256);
  let next = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < spec.bits[len - 1]!; i++) {
      const symbol = spec.values[k++]!;
      code[symbol] = next++;
      size[symbol] = len;
    }
    next <<= 1;
  }
  return { code, size };
}

class ByteSink {
  private buf = new Uint8Array(1 << 16);
  length = 0;

  byte(b: number): void {
    if (this.length === this.buf.length) {
      const bigger = new Uint8Array(this.buf.length * 2);
      bigger.set(this.buf);
      this.buf = bigger;
    }
    this.buf[this.length++] = b;
  }

  bytes(bs: readonly number[]): void {
    for (const b of bs) this.byte(b);
  }

  u16(v: number): void {
    this.byte(v >> 8);
    this.byte(v & 0xff);
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

class BitWriter {
  private acc = 0;
  private count = 0;

  constructor(private readonly out: ByteSink) {}

  write(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >> i) & 1);
      if (++this.count === 8) this.flushByte();
    }
  }

  /** Pad the last byte with 1 bits, as T.81 F.1.2.3 asks. */
  finish(): void {
    while (this.count !== 0) this.write(1, 1);
  }

  private flushByte(): void {
    this.out.byte(this.acc);
    if (this.acc === 0xff) this.out.byte(0);
    this.acc = 0;
    this.count = 0;
  }
}

const AAN_SCALE = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/** Reciprocal divisors for the AAN float DCT output, in natural order. */
function dctDivisors(quant: readonly number[]): Float64Array {
  const out = new Float64Array(64);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) out[r * 8 + c] = 1 / (quant[r * 8 + c]! * AAN_SCALE[r]! * AAN_SCALE[c]! * 8);
  }
  return out;
}

/** In-place forward DCT, AAN algorithm (libjpeg jfdctflt.c). Output is scaled by 8 × AAN factors. */
function forwardDct(d: Float64Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8;
    const stride = pass === 0 ? 8 : 1;
    for (let line = 0; line < 8; line++) {
      const o = line * stride;
      const i0 = o, i1 = o + step, i2 = o + 2 * step, i3 = o + 3 * step;
      const i4 = o + 4 * step, i5 = o + 5 * step, i6 = o + 6 * step, i7 = o + 7 * step;
      const tmp0 = d[i0]! + d[i7]!, tmp7 = d[i0]! - d[i7]!;
      const tmp1 = d[i1]! + d[i6]!, tmp6 = d[i1]! - d[i6]!;
      const tmp2 = d[i2]! + d[i5]!, tmp5 = d[i2]! - d[i5]!;
      const tmp3 = d[i3]! + d[i4]!, tmp4 = d[i3]! - d[i4]!;

      const tmp10 = tmp0 + tmp3, tmp13 = tmp0 - tmp3;
      const tmp11 = tmp1 + tmp2, tmp12 = tmp1 - tmp2;
      d[i0] = tmp10 + tmp11;
      d[i4] = tmp10 - tmp11;
      const z1 = (tmp12 + tmp13) * 0.707106781;
      d[i2] = tmp13 + z1;
      d[i6] = tmp13 - z1;

      const t10 = tmp4 + tmp5, t11 = tmp5 + tmp6, t12 = tmp6 + tmp7;
      const z5 = (t10 - t12) * 0.382683433;
      const z2 = 0.5411961 * t10 + z5;
      const z4 = 1.306562965 * t12 + z5;
      const z3 = t11 * 0.707106781;
      const z11 = tmp7 + z3, z13 = tmp7 - z3;
      d[i5] = z13 + z2;
      d[i3] = z13 - z2;
      d[i1] = z11 + z4;
      d[i7] = z11 - z4;
    }
  }
}

function bitLength(v: number): number {
  let n = 0;
  for (let a = Math.abs(v); a > 0; a >>= 1) n++;
  return n;
}

class BlockCoder {
  private readonly block = new Float64Array(64);
  private readonly zz = new Int32Array(64);
  private prevDc = 0;

  constructor(
    private readonly bits: BitWriter,
    private readonly divisors: Float64Array,
    private readonly dc: HuffmanCodes,
    private readonly ac: HuffmanCodes,
  ) {}

  /** `samples` holds 64 level-shifted values in natural order. */
  encode(samples: Float64Array): void {
    const d = this.block;
    d.set(samples);
    forwardDct(d);
    for (let k = 0; k < 64; k++) {
      const n = ZIGZAG[k]!;
      this.zz[k] = Math.round(d[n]! * this.divisors[n]!);
    }

    const diff = this.zz[0]! - this.prevDc;
    this.prevDc = this.zz[0]!;
    this.emit(this.dc, bitLength(diff), diff);

    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = this.zz[k]!;
      if (v === 0) {
        run++;
        continue;
      }
      while (run > 15) {
        this.bits.write(this.ac.code[0xf0]!, this.ac.size[0xf0]!);
        run -= 16;
      }
      const size = bitLength(v);
      this.emit(this.ac, (run << 4) | size, v, size);
      run = 0;
    }
    if (run > 0) this.bits.write(this.ac.code[0]!, this.ac.size[0]!);
  }

  private emit(table: HuffmanCodes, symbol: number, value: number, size = symbol): void {
    this.bits.write(table.code[symbol]!, table.size[symbol]!);
    if (size > 0) this.bits.write(value < 0 ? value + (1 << size) - 1 : value, size);
  }
}

function writeHeaders(out: ByteSink, width: number, height: number, lumaQ: number[], chromaQ: number[]): void {
  out.bytes([0xff, 0xd8]);
  out.bytes([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0, 0]);
  [lumaQ, chromaQ].forEach((table, id) => {
    out.bytes([0xff, 0xdb, 0x00, 0x43, id]);
    for (const n of ZIGZAG) out.byte(table[n]!);
  });
  out.bytes([0xff, 0xc0, 0x00, 0x11, 0x08]);
  out.u16(height);
  out.u16(width);
  out.bytes([0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  for (const [cls, spec] of [[0x00, DC_LUMA], [0x10, AC_LUMA], [0x01, DC_CHROMA], [0x11, AC_CHROMA]] as const) {
    out.bytes([0xff, 0xc4]);
    out.u16(3 + 16 + spec.values.length);
    out.byte(cls);
    out.bytes(spec.bits);
    out.bytes(spec.values);
  }
  out.bytes([0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
}

/** Full-resolution Y, Cb, Cr planes, padded to whole 16 × 16 MCUs by edge replication. */
function toYCbCr(image: RgbaImage, paddedW: number, paddedH: number): [Float64Array, Float64Array, Float64Array] {
  const y = new Float64Array(paddedW * paddedH);
  const cb = new Float64Array(paddedW * paddedH);
  const cr = new Float64Array(paddedW * paddedH);
  for (let py = 0; py < paddedH; py++) {
    const sy = Math.min(py, image.height - 1);
    for (let px = 0; px < paddedW; px++) {
      const sx = Math.min(px, image.width - 1);
      const s = (sy * image.width + sx) * 4;
      const r = image.data[s]!, g = image.data[s + 1]!, b = image.data[s + 2]!;
      const o = py * paddedW + px;
      y[o] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
      cb[o] = -0.168735892 * r - 0.331264108 * g + 0.5 * b;
      cr[o] = 0.5 * r - 0.418687589 * g - 0.081312411 * b;
    }
  }
  return [y, cb, cr];
}

/** Encode RGBA pixels as a baseline JPEG. Quality uses the libjpeg scale (1-100). */
export function encodeJpeg(image: RgbaImage, quality = 90): Uint8Array {
  const { width, height } = image;
  if (width < 1 || height < 1 || width > 0xffff || height > 0xffff) {
    throw new RangeError(`unsupported image size ${width} × ${height}`);
  }
  const lumaQ = scaledQuantTable(STD_LUMA_QUANT, quality);
  const chromaQ = scaledQuantTable(STD_CHROMA_QUANT, quality);
  const out = new ByteSink();
  writeHeaders(out, width, height, lumaQ, chromaQ);

  const bits = new BitWriter(out);
  const lumaDc = buildCodes(DC_LUMA), lumaAc = buildCodes(AC_LUMA);
  const chromaDc = buildCodes(DC_CHROMA), chromaAc = buildCodes(AC_CHROMA);
  const yCoder = new BlockCoder(bits, dctDivisors(lumaQ), lumaDc, lumaAc);
  const cbCoder = new BlockCoder(bits, dctDivisors(chromaQ), chromaDc, chromaAc);
  const crCoder = new BlockCoder(bits, dctDivisors(chromaQ), chromaDc, chromaAc);

  const mcuX = Math.ceil(width / 16), mcuY = Math.ceil(height / 16);
  const pw = mcuX * 16, ph = mcuY * 16;
  const [yPlane, cbPlane, crPlane] = toYCbCr(image, pw, ph);
  const samples = new Float64Array(64);

  const lumaBlock = (x0: number, y0: number) => {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) samples[r * 8 + c] = yPlane[(y0 + r) * pw + x0 + c]!;
    yCoder.encode(samples);
  };
  const chromaBlock = (plane: Float64Array, coder: BlockCoder, x0: number, y0: number) => {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const o = (y0 + 2 * r) * pw + x0 + 2 * c;
        samples[r * 8 + c] = (plane[o]! + plane[o + 1]! + plane[o + pw]! + plane[o + pw + 1]!) / 4;
      }
    }
    coder.encode(samples);
  };

  for (let my = 0; my < mcuY; my++) {
    for (let mx = 0; mx < mcuX; mx++) {
      const x0 = mx * 16, y0 = my * 16;
      lumaBlock(x0, y0);
      lumaBlock(x0 + 8, y0);
      lumaBlock(x0, y0 + 8);
      lumaBlock(x0 + 8, y0 + 8);
      chromaBlock(cbPlane, cbCoder, x0, y0);
      chromaBlock(crPlane, crCoder, x0, y0);
    }
  }
  bits.finish();
  out.bytes([0xff, 0xd9]);
  return out.result();
}
