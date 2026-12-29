// Hannto wire frame. Ported from mizink/protocol.py (MIT, mizink contributors).
// See docs/PROTOCOL.md upstream for the byte layout.

export const HEAD = 0x7e;
export const TAIL = 0x7e;
export const VERSION = 0x64;

export const CH_JSON = 1;
export const CH_FILE = 2;
export const CH_AUTH = 255;

export const REQUEST = 6;
export const RESPONSE = 7;

export const ENC_BINARY = 1;
export const ENC_HEX = 2;
export const ENC_JSON = 3;

export const ENCTYPE_NONE = 0;
export const ENCTYPE_MIJIA = 4;

export const FRAME_OVERHEAD = 22;
export const MAX_BODY = 0x3ff;

export interface FrameFields {
  channel: number;
  interactive: number;
  encoding: number;
  msgSn: number;
  body: Uint8Array;
  enctype?: number;
  pkgTotal?: number;
  pkgNum?: number;
  arcSn?: number;
}

export interface Frame {
  channel: number;
  interactive: number;
  encoding: number;
  msgSn: number;
  pkgTotal: number;
  pkgNum: number;
  enctype: number;
  body: Uint8Array;
  checksumOk: boolean;
}

function checksum(bytes: Uint8Array, end: number): number {
  let sum = 0;
  for (let i = 0; i < end; i++) sum += bytes[i]!;
  return (sum - 126) & 0xff;
}

/** Assemble one wire frame. The body must already be encrypted when `enctype` asks for it. */
export function buildFrame(fields: FrameFields): Uint8Array {
  const { channel, interactive, encoding, msgSn, body } = fields;
  const enctype = fields.enctype ?? ENCTYPE_NONE;
  const pkgTotal = fields.pkgTotal ?? 1;
  const pkgNum = fields.pkgNum ?? 1;
  const arcSn = fields.arcSn ?? 0;
  const n = body.length;
  if (n > MAX_BODY) throw new RangeError(`frame body too long: ${n} > ${MAX_BODY}`);

  const f = new Uint8Array(FRAME_OVERHEAD + n);
  const view = new DataView(f.buffer);
  f[0] = HEAD;
  f[1] = VERSION;
  f[2] = 0;
  f[3] = channel;
  f[4] = interactive;
  f[5] = encoding;
  view.setUint32(6, arcSn, true);
  view.setUint32(10, msgSn, true);
  view.setUint16(14, pkgTotal, true);
  view.setUint16(16, pkgNum, true);
  view.setUint16(18, n | (enctype << 10) | (pkgTotal > 1 ? 0x2000 : 0), true);
  f.set(body, 20);
  f[20 + n] = checksum(f, 20 + n);
  f[21 + n] = TAIL;
  return f;
}

/**
 * Parse every complete frame in `buf`. Returns the frames and the bytes that
 * belong to an incomplete frame, to prepend to the next chunk.
 */
export function parseFrames(buf: Uint8Array): { frames: Frame[]; rest: Uint8Array } {
  const frames: Frame[] = [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let i = 0;
  while (i + FRAME_OVERHEAD <= buf.length) {
    if (buf[i] !== HEAD) {
      i++;
      continue;
    }
    const attr = view.getUint16(i + 18, true);
    const n = attr & MAX_BODY;
    if (i + FRAME_OVERHEAD + n > buf.length) break;
    const fr = buf.subarray(i, i + FRAME_OVERHEAD + n);
    if (fr[21 + n] !== TAIL) {
      i++;
      continue;
    }
    frames.push({
      channel: fr[3]!,
      interactive: fr[4]!,
      encoding: fr[5]!,
      msgSn: view.getUint32(i + 10, true),
      pkgTotal: view.getUint16(i + 14, true),
      pkgNum: view.getUint16(i + 16, true),
      enctype: (attr >> 10) & 0x7,
      body: fr.slice(20, 20 + n),
      checksumOk: fr[20 + n] === checksum(fr, 20 + n),
    });
    i += FRAME_OVERHEAD + n;
  }
  return { frames, rest: buf.slice(i) };
}

/** Accumulates stream chunks and yields complete frames, whatever the chunk boundaries. */
export class FrameDecoder {
  private pending: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): Frame[] {
    const joined = new Uint8Array(this.pending.length + chunk.length);
    joined.set(this.pending, 0);
    joined.set(chunk, this.pending.length);
    const { frames, rest } = parseFrames(joined);
    this.pending = rest;
    return frames;
  }

  get bufferedBytes(): number {
    return this.pending.length;
  }

  reset(): void {
    this.pending = new Uint8Array(0);
  }
}
