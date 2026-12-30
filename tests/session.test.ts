import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagnosticLog } from "../src/diagnostics/log";
import { readDeviceInfo, readStatus } from "../src/printer/commands";
import { KeepAlive } from "../src/printer/keepalive";
import { PrinterError, PrinterSession } from "../src/printer/session";
import { Cipher } from "../src/protocol/rc4";
import { FakePrinter, SYNTHETIC_KEY, hex, toHex, vectors } from "./helpers";

const OTHER_KEY = hex("ffeeddccbbaa998877665544");
const STATUS = { category: "idle", sub_category: "init", error: 0, battery: 3, time_left: 512000 };
const INFO = { fw_ver: "1.1.4_0092", hw_ver: "A", sku: "TEJ4007CN", mac: "AA:BB", did: "123", sn_pcba: "SN1" };

function standardPrinter(key = SYNTHETIC_KEY) {
  return new FakePrinter(key, (req) => {
    if (req.method === "mixed_status") return { id: req.id, result: STATUS };
    if (req.method === "get_prop") return { id: req.id, result: [INFO] };
    return undefined;
  });
}

async function open(printer: FakePrinter, key = SYNTHETIC_KEY, onClose?: (e?: Error) => void) {
  const log = new DiagnosticLog();
  const session = new PrinterSession(printer, Cipher.fromKey(key), { log, onClose });
  await session.start();
  return { session, log };
}

describe("PrinterSession", () => {
  it("sends the same bytes as mizink for the first request", async () => {
    const printer = standardPrinter();
    const { session } = await open(printer);
    await readStatus(session);
    expect(toHex(printer.written[0]!)).toBe(vectors.requests[0]!.frame);
  });

  it("reads the status and the device info", async () => {
    const { session } = await open(standardPrinter());
    expect(await readStatus(session)).toEqual(STATUS);
    expect(await readDeviceInfo(session)).toEqual(INFO);
  });

  it("handles a reply that arrives one byte at a time", async () => {
    const printer = standardPrinter();
    printer.chunkSize = 1;
    const { session } = await open(printer);
    expect(await readStatus(session)).toEqual(STATUS);
  });

  it("handles two frames in one chunk", async () => {
    const printer = new FakePrinter(SYNTHETIC_KEY, (req) => {
      const reply = printer.encode({ id: req.id, result: STATUS });
      const event = printer.encode({ method: "event.big_data", params: { did: "123" } });
      queueMicrotask(() => printer.feed(new Uint8Array([...reply, ...event])));
      return undefined;
    });
    const events: unknown[] = [];
    const log = new DiagnosticLog();
    const session = new PrinterSession(printer, Cipher.fromKey(SYNTHETIC_KEY), {
      log,
      onEvent: (e) => events.push(e),
    });
    await session.start();
    expect(await readStatus(session)).toEqual(STATUS);
    expect(events).toHaveLength(1);
    expect(log.report("")).not.toContain('"123"');
  });

  it("matches replies by id and ignores a stale one", async () => {
    const printer = new FakePrinter(SYNTHETIC_KEY, (req) => {
      printer.send({ id: req.id + 50, result: { category: "stale" } });
      return { id: req.id, result: STATUS };
    });
    const { session, log } = await open(printer);
    expect(await readStatus(session)).toEqual(STATUS);
    expect(log.all().some((e) => e.message.includes("unexpected message"))).toBe(true);
  });

  it("runs requests one at a time", async () => {
    const printer = standardPrinter();
    const { session } = await open(printer);
    const [a, b] = await Promise.all([readStatus(session), readDeviceInfo(session)]);
    expect(a).toEqual(STATUS);
    expect(b).toEqual(INFO);
    expect(printer.decoded.map((r) => r.id)).toEqual([1, 2]);
  });

  it("fails fast when the client token cannot decrypt the reply", async () => {
    const printer = new FakePrinter(OTHER_KEY, () => undefined);
    const { session } = await open(printer, SYNTHETIC_KEY);
    const pending = readStatus(session);
    await vi.waitFor(() => expect(printer.written).toHaveLength(1));
    printer.send({ id: 1, result: STATUS }, 100, OTHER_KEY);
    await expect(pending).rejects.toMatchObject({ kind: "undecodable" });
  });

  it("drops a frame with a bad checksum", async () => {
    const printer = new FakePrinter();
    const { session, log } = await open(printer);
    const pending = readStatus(session, { timeoutMs: 50 });
    const bad = hex(vectors.reply.frame);
    bad[bad.length - 2]! ^= 1;
    await vi.waitFor(() => expect(printer.written).toHaveLength(1));
    printer.feed(bad);
    await expect(pending).rejects.toMatchObject({ kind: "timeout" });
    expect(log.all().some((e) => e.message.includes("bad checksum"))).toBe(true);
  });

  it("reports a printer error code", async () => {
    const printer = new FakePrinter(SYNTHETIC_KEY, (req) => ({ id: req.id, error: { code: -8006 } }));
    const { session } = await open(printer);
    const err = await readStatus(session).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PrinterError);
    expect(err).toMatchObject({ kind: "printer", code: -8006 });
  });

  it("rejects the pending request when the link drops", async () => {
    const printer = new FakePrinter();
    const onClose = vi.fn();
    const { session } = await open(printer, SYNTHETIC_KEY, onClose);
    const pending = readStatus(session);
    await vi.waitFor(() => expect(printer.written).toHaveLength(1));
    printer.drop();
    await expect(pending).rejects.toMatchObject({ kind: "closed" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(session.isOpen).toBe(false);
    await expect(readStatus(session)).rejects.toMatchObject({ kind: "closed" });
  });

  describe("with fake timers", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("times out when the printer does not answer (wrong token on the printer side)", async () => {
      const printer = standardPrinter(OTHER_KEY);
      const { session } = await open(printer, SYNTHETIC_KEY);
      const pending = readStatus(session);
      const assertion = expect(pending).rejects.toMatchObject({ kind: "timeout" });
      await vi.advanceTimersByTimeAsync(15_000);
      await assertion;
      expect(printer.decoded).toHaveLength(0);
    });

    it("fails a request and closes the link when a write stalls", async () => {
      const printer = standardPrinter();
      const onClose = vi.fn();
      const { session } = await open(printer, SYNTHETIC_KEY, onClose);
      printer.write = () => new Promise<void>(() => undefined);
      const first = readStatus(session);
      const second = readStatus(session);
      const firstFails = expect(first).rejects.toMatchObject({ kind: "timeout" });
      const secondFails = expect(second).rejects.toBeInstanceOf(PrinterError);
      await vi.advanceTimersByTimeAsync(10_000);
      await firstFails;
      await secondFails;
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("keeps the link alive with mixed_status, then releases it after the idle limit", async () => {
      const printer = standardPrinter();
      const { session, log } = await open(printer);
      const onExpire = vi.fn();
      const statuses: unknown[] = [];
      const keepAlive = new KeepAlive(session, {
        intervalMs: 5_000,
        maxIdleMs: 20_000,
        onStatus: (s) => statuses.push(s),
        onExpire,
      });
      keepAlive.start();
      await vi.advanceTimersByTimeAsync(16_000);
      expect(statuses.length).toBe(3);
      expect(printer.decoded.every((r) => r.method === "mixed_status")).toBe(true);
      expect(log.all()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onExpire).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(statuses.length).toBe(3);
    });
  });
});
