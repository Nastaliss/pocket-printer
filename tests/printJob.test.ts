import { describe, expect, it } from "vitest";
import { DiagnosticLog } from "../src/diagnostics/log";
import { ERR_BUSY, PrintFailure, printJpeg, type PrintProgress } from "../src/printer/printJob";
import { FILE_CHUNK, PrinterSession } from "../src/printer/session";
import { CH_FILE, ENC_HEX } from "../src/protocol/frame";
import { Cipher } from "../src/protocol/rc4";
import { FakePrinter, SYNTHETIC_KEY } from "./helpers";

const JOB_ID = 0x01020304;
const FAST = { pollMs: 1, frameDelayMs: 0, busyTimeoutMs: 2_000 };

interface Scenario {
  busyReplies?: number;
  rejectJob?: boolean;
  confirmReply?: unknown;
  /** Drop the link when this method arrives. */
  dropOn?: string;
  /** mixed_status replies after confirm_job, the last one repeats. "category/sub/error" sets an error. */
  phases?: string[];
  /** The `error` field of mixed_status once the last phase is reached. */
  errorAtEnd?: unknown;
  rejectJobWith?: unknown;
}

function scenarioPrinter(s: Scenario = {}) {
  let busy = s.busyReplies ?? 0;
  let confirmed = false;
  let poll = 0;
  const phases = s.phases ?? ["processing/decoding", "processing/printing", "idle/idle"];
  const printer: FakePrinter = new FakePrinter(SYNTHETIC_KEY, (req) => {
    if (req.method === s.dropOn) {
      queueMicrotask(() => printer.drop());
      return undefined;
    }
    switch (req.method) {
      case "clean_data":
        return undefined;
      case "print_job":
        if (s.rejectJobWith) return { id: req.id, error: s.rejectJobWith };
        if (s.rejectJob) return { id: req.id, error: { code: -1, message: "nope" } };
        if (busy-- > 0) return { id: req.id, error: { code: ERR_BUSY } };
        return { id: req.id, result: { job_id: JOB_ID } };
      case "confirm_job":
        confirmed = true;
        return s.confirmReply ? { id: req.id, ...(s.confirmReply as object) } : { id: req.id, result: ["OK"] };
      case "job_info": {
        const done = phases.at(-1)!.startsWith("idle") && poll >= phases.length - 1;
        return { id: req.id, result: [{ job_id: JOB_ID, job_state: done ? "finished" : "printing" }] };
      }
      case "mixed_status": {
        const phase = confirmed ? phases[Math.min(poll++, phases.length - 1)]! : "idle/init";
        const [category, sub_category, phaseError] = phase.split("/");
        if (confirmed && poll === phases.length) {
          queueMicrotask(() => printer.send({ method: "event.big_data", params: { total: { printed: 7 } } }));
        }
        const error =
          s.errorAtEnd !== undefined && poll >= phases.length ? s.errorAtEnd : phaseError ? Number(phaseError) : 0;
        return { id: req.id, result: { category, sub_category, error, battery: 3 } };
      }
      default:
        return undefined;
    }
  });
  return printer;
}

async function openSession(printer: FakePrinter) {
  const session = new PrinterSession(printer, Cipher.fromKey(SYNTHETIC_KEY), { log: new DiagnosticLog() });
  await session.start();
  return session;
}

function fakeJpeg(size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, i) => (i * 31) & 0xff);
}

describe("printJpeg", () => {
  it("runs the mizink sequence and streams the file in 924-byte chunks", async () => {
    const printer = scenarioPrinter();
    const session = await openSession(printer);
    const jpeg = fakeJpeg(FILE_CHUNK * 2 + 100);
    const progress: PrintProgress[] = [];

    const result = await printJpeg(session, jpeg, { ...FAST, onProgress: (p) => progress.push(p) });

    expect(result.jobId).toBe(JOB_ID);
    expect(result.jobInfo.job_state).toBe("finished");
    expect(result.telemetry).toEqual({ total: { printed: 7 } });
    const methods = printer.decoded.map((r) => r.method);
    expect(methods.slice(0, 2)).toEqual(["clean_data", "print_job"]);
    expect(methods[2]).toBe("confirm_job");
    expect(printer.decoded[0]!.params).toEqual({ delay_times: 0 });
    expect(printer.decoded[1]!.params).toEqual({ copies: 1, channel: 64, job_type: 0, file_size: jpeg.length });
    expect(printer.decoded[2]!.params).toEqual([JOB_ID]);

    const frames = printer.fileFrames;
    expect(frames.map((f) => [f.pkgNum, f.pkgTotal])).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(frames.every((f) => f.channel === CH_FILE && f.encoding === ENC_HEX)).toBe(true);
    expect(frames.map((f) => f.body.length)).toEqual([928, 928, 104]);
    for (const f of frames) expect(Array.from(f.body.subarray(0, 4))).toEqual([4, 3, 2, 1]);
    const rebuilt = new Uint8Array(frames.flatMap((f) => Array.from(f.body.subarray(4))));
    expect(rebuilt).toEqual(jpeg);

    const sns = [...printer.decoded.map((r) => r.id), ...frames.map((f) => f.msgSn)].sort((a, b) => a - b);
    expect(new Set(sns).size).toBe(sns.length);

    expect(progress.filter((p) => p.stage === "send").at(-1)).toEqual({ stage: "send", sent: 3, total: 3 });
    expect(progress.some((p) => p.stage === "wait" && p.status.sub_category === "printing")).toBe(true);
  });

  it("retries print_job while the printer is busy", async () => {
    const printer = scenarioPrinter({ busyReplies: 2 });
    const session = await openSession(printer);
    await printJpeg(session, fakeJpeg(10), FAST);
    expect(printer.decoded.filter((r) => r.method === "print_job")).toHaveLength(3);
  });

  it("gives up when the printer stays busy, and says nothing was printed", async () => {
    const printer = scenarioPrinter({ busyReplies: 99 });
    const session = await openSession(printer);
    const err = await printJpeg(session, fakeJpeg(10), { ...FAST, busyTimeoutMs: 600 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PrintFailure);
    expect(err).toMatchObject({ stage: "start", certainty: "not-printed" });
    expect(printer.fileFrames).toHaveLength(0);
  });

  it("stops on a refused job without sending the file", async () => {
    const printer = scenarioPrinter({ rejectJob: true });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({ stage: "start", certainty: "not-printed" });
    expect(printer.fileFrames).toHaveLength(0);
  });

  it("reports a refused confirmation as not printed", async () => {
    const printer = scenarioPrinter({ confirmReply: { error: { code: -2, message: "refused" } } });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({ stage: "confirm", certainty: "not-printed" });
  });

  it("reports an unexpected confirmation reply as an unknown result", async () => {
    for (const confirmReply of [{ result: ["FAIL"] }, { result: {} }]) {
      const printer = scenarioPrinter({ confirmReply });
      const session = await openSession(printer);
      await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({
        stage: "confirm",
        certainty: "unknown",
      });
    }
  });

  it("reports an unknown result when the job ends with a printer error", async () => {
    const printer = scenarioPrinter({ errorAtEnd: 3 });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({
      stage: "wait",
      certainty: "unknown",
      message: expect.stringContaining("error 3"),
    });
  });

  it("ignores a printer error that clears before the end of the job", async () => {
    const printer = scenarioPrinter({ phases: ["processing/decoding/5", "processing/printing", "idle/idle"] });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).resolves.toMatchObject({ jobId: JOB_ID });
  });

  it("removes device identifiers from a refusal message", async () => {
    const printer = scenarioPrinter({ rejectJobWith: { code: -1, did: "123456", mac: "AA:BB:CC:DD:EE:FF" } });
    const session = await openSession(printer);
    const err = (await printJpeg(session, fakeJpeg(10), FAST).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain("[redacted]");
    expect(err.message).not.toContain("123456");
    expect(err.message).not.toContain("AA:BB");
  });

  it("reports an unknown result when the link drops after confirm_job", async () => {
    const printer = scenarioPrinter({ dropOn: "confirm_job" });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({
      stage: "confirm",
      certainty: "unknown",
      jobId: JOB_ID,
    });
  });

  it("reports an unknown result when the link drops while the job prints", async () => {
    const printer = scenarioPrinter({ dropOn: "job_info" });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), FAST)).rejects.toMatchObject({ stage: "wait", certainty: "unknown" });
  });

  it("reports an unknown result when the job never finishes", async () => {
    const printer = scenarioPrinter({ phases: ["processing/printing"] });
    const session = await openSession(printer);
    await expect(printJpeg(session, fakeJpeg(10), { ...FAST, finishTimeoutMs: 50 })).rejects.toMatchObject({
      stage: "wait",
      certainty: "unknown",
    });
  });

  it("reports a transfer cut as not printed", async () => {
    const printer = scenarioPrinter();
    const session = await openSession(printer);
    const pending = printJpeg(session, fakeJpeg(FILE_CHUNK * 50), { ...FAST, frameDelayMs: 1 });
    const watcher = setInterval(() => {
      if (printer.fileFrames.length >= 3) {
        clearInterval(watcher);
        printer.drop();
      }
    }, 1);
    await expect(pending).rejects.toMatchObject({ stage: "send", certainty: "not-printed" });
    expect(printer.decoded.some((r) => r.method === "confirm_job")).toBe(false);
  });
});
