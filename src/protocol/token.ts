export const TOKEN_HEX_LENGTH = 24;

export type TokenCheck =
  | { ok: true; key: Uint8Array }
  | { ok: false; reason: string };

/**
 * Validate a miio token typed by the user. The failure reason describes the
 * shape of the input only, never its characters, so it is safe to log.
 */
export function parseToken(input: string): TokenCheck {
  const value = input.replace(/\s+/g, "");
  if (value.length === 0) return { ok: false, reason: "The token is empty." };
  const isHex = /^[0-9a-fA-F]+$/.test(value);
  if (value.length !== TOKEN_HEX_LENGTH || !isHex) {
    return {
      ok: false,
      reason:
        `Expected ${TOKEN_HEX_LENGTH} hexadecimal characters. ` +
        `Got ${value.length} characters, ${isHex ? "all" : "not all"} hexadecimal.`,
    };
  }
  const key = new Uint8Array(TOKEN_HEX_LENGTH / 2);
  for (let i = 0; i < key.length; i++) key[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return { ok: true, key };
}
