// RC4 body cipher (Hannto "mijia", encType 4). Ported from mizink/crypto.py (MIT, mizink contributors).
// The printer restarts the key schedule for every frame, so one keystream prefix serves all frames.

export function rc4Keystream(key: Uint8Array, n: number): Uint8Array {
  if (key.length === 0) throw new RangeError("RC4 key must not be empty");
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = new Uint8Array(n);
  let i = 0;
  j = 0;
  for (let k = 0; k < n; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[k] = s[(s[i]! + s[j]!) & 0xff]!;
  }
  return out;
}

/** 928 bytes: one file chunk body (4-byte job id + 924 JPEG bytes). */
export const MIN_KEYSTREAM = 928;
const DEFAULT_SPAN = 1024;

export class Cipher {
  private constructor(private readonly ks: Uint8Array) {
    if (ks.length < MIN_KEYSTREAM) {
      throw new RangeError(`keystream must cover at least ${MIN_KEYSTREAM} bytes`);
    }
  }

  static fromKey(key: Uint8Array, span = DEFAULT_SPAN): Cipher {
    return new Cipher(rc4Keystream(key, span));
  }

  /** RC4 is symmetric: the same call encrypts and decrypts. */
  crypt(data: Uint8Array): Uint8Array {
    if (data.length > this.ks.length) {
      throw new RangeError(`body of ${data.length} bytes exceeds the keystream`);
    }
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i]! ^ this.ks[i]!;
    return out;
  }
}
