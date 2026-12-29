import { describe, expect, it } from "vitest";
import { decodeBattery } from "../src/printer/commands";

describe("decodeBattery", () => {
  it("decodes the values seen on firmware 1.1.4_0086", () => {
    expect(decodeBattery(3)).toEqual({ level: 3, charging: false });
    expect(decodeBattery(19)).toEqual({ level: 3, charging: true });
    expect(decodeBattery(2)).toEqual({ level: 2, charging: false });
    expect(decodeBattery(18)).toEqual({ level: 2, charging: true });
  });

  it("rejects values that are not a non-negative integer", () => {
    for (const raw of [undefined, null, "3", -1, 2.5, Number.NaN]) {
      expect(decodeBattery(raw)).toBeUndefined();
    }
  });
});
