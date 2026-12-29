import { describe, expect, it } from "vitest";
import { Cipher, rc4Keystream } from "../src/protocol/rc4";
import { SYNTHETIC_KEY, hex, toHex, vectors } from "./helpers";

describe("rc4Keystream", () => {
  it("matches the classic 'Key' / 'Plaintext' test vector", () => {
    const ks = rc4Keystream(new TextEncoder().encode("Key"), 9);
    const plain = new TextEncoder().encode("Plaintext");
    expect(toHex(plain.map((b, i) => b ^ ks[i]!))).toBe("bbf316e8d940af0ad3");
  });

  it("matches the mizink keystream for the synthetic token", () => {
    expect(toHex(rc4Keystream(SYNTHETIC_KEY, 1024))).toBe(vectors.keystream);
  });
});

describe("Cipher", () => {
  const cipher = Cipher.fromKey(SYNTHETIC_KEY);

  it("restarts the keystream for every body", () => {
    const body = new TextEncoder().encode('{"id":1}');
    expect(toHex(cipher.crypt(body))).toBe(toHex(cipher.crypt(body)));
    expect(cipher.crypt(cipher.crypt(body))).toEqual(body);
  });

  it("refuses a body longer than the keystream", () => {
    expect(() => cipher.crypt(new Uint8Array(1025))).toThrow(RangeError);
  });

  it("decrypts the mizink reply frame body", () => {
    const frame = hex(vectors.reply.frame);
    const body = frame.slice(20, frame.length - 2);
    expect(new TextDecoder().decode(cipher.crypt(body))).toBe(vectors.reply.json);
  });
});
