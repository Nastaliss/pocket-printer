import { describe, expect, it } from "vitest";
import { DiagnosticLog, redact } from "../src/diagnostics/log";
import { parseToken } from "../src/protocol/token";
import { TokenStore } from "../src/storage/tokenStore";
import { toHex } from "./helpers";

const TOKEN = "00112233445566778899aabb";

describe("parseToken", () => {
  it("accepts 24 hexadecimal characters, with spaces and upper case", () => {
    const check = parseToken(" 0011 2233 4455 6677 8899 AABB ");
    expect(check.ok && toHex(check.key)).toBe(TOKEN);
  });

  it.each([
    ["", "empty"],
    ["0011", "Got 4 characters, all hexadecimal"],
    ["00112233445566778899aabbccddeeff", "Got 32 characters, all hexadecimal"],
    ["00112233445566778899aabz", "Got 24 characters, not all hexadecimal"],
  ])("rejects %j", (input, reason) => {
    const check = parseToken(input);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.reason).toContain(reason);
      if (input) expect(check.reason).not.toContain(input);
    }
  });
});

describe("DiagnosticLog", () => {
  it("scrubs the token whatever its case", () => {
    const log = new DiagnosticLog();
    log.setSecret(TOKEN);
    log.info(`a ${TOKEN} b ${TOKEN.toUpperCase()}`);
    expect(log.report("")).not.toMatch(/00112233/i);
  });

  it("redacts device identifiers in nested data", () => {
    expect(redact({ result: [{ mac: "AA", did: 1, fw_ver: "1.0", SN_PCBA: "x" }] })).toEqual({
      result: [{ mac: "[redacted]", did: "[redacted]", fw_ver: "1.0", SN_PCBA: "[redacted]" }],
    });
  });

  it("redacts every serial-number field of the XMKDDYJHT01 device_info reply", () => {
    const info = { fw_ver: "1.1.4_0086", sku: "TEJ4007CN", sn_pcba: "a", sn_all: "b", sn_alps: "c", serial_no: "d" };
    expect(redact(info)).toEqual({
      fw_ver: "1.1.4_0086",
      sku: "TEJ4007CN",
      sn_pcba: "[redacted]",
      sn_all: "[redacted]",
      sn_alps: "[redacted]",
      serial_no: "[redacted]",
    });
  });

  it("keeps a bounded number of entries", () => {
    const log = new DiagnosticLog(3);
    for (let i = 0; i < 5; i++) log.info(String(i));
    expect(log.all().map((e) => e.message)).toEqual(["2", "3", "4"]);
  });
});

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe("TokenStore", () => {
  it("keeps the token in memory only by default", () => {
    const storage = new MemoryStorage();
    const store = new TokenStore(storage);
    store.set(TOKEN, false);
    expect(store.token).toBe(TOKEN);
    expect(storage.length).toBe(0);
  });

  it("persists the token on request, and forgets it", () => {
    const storage = new MemoryStorage();
    new TokenStore(storage).set(TOKEN, true);
    const reloaded = new TokenStore(storage);
    expect(reloaded.token).toBe(TOKEN);
    expect(reloaded.isRemembered).toBe(true);
    reloaded.forget();
    expect(storage.length).toBe(0);
    expect(new TokenStore(storage).token).toBe("");
  });

  it("keeps the token in memory when the browser blocks storage", () => {
    const blocked = new MemoryStorage();
    const deny = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    blocked.getItem = deny;
    blocked.setItem = deny;
    blocked.removeItem = deny;
    const store = new TokenStore(blocked);
    expect(store.token).toBe("");
    store.set(TOKEN, true);
    expect(store.token).toBe(TOKEN);
    expect(store.isRemembered).toBe(false);
    expect(() => store.forget()).not.toThrow();
  });
});
