// Print cycle. Ported from mizink/printer.py print_image (MIT, mizink contributors).

import { redact } from "../diagnostics/log";
import { readStatus, type PrinterStatus } from "./commands";
import { PrinterError, delay, type PrinterSession, type RpcReply } from "./session";

/** print_job error code while the printer is busy or not ready yet. */
export const ERR_BUSY = -8006;

export type PrintStage = "start" | "send" | "confirm" | "wait";

/**
 * `not-printed`: the printer never accepted the print order, so a new attempt is safe.
 * `unknown`: the printer can print, or already printed. Check it before you try again.
 */
export type PrintCertainty = "not-printed" | "unknown";

export class PrintFailure extends Error {
  constructor(
    readonly stage: PrintStage,
    readonly certainty: PrintCertainty,
    message: string,
    readonly jobId?: number,
  ) {
    super(message);
    this.name = "PrintFailure";
  }
}

export type PrintProgress =
  | { stage: "start" }
  | { stage: "send"; sent: number; total: number }
  | { stage: "confirm"; jobId: number }
  | { stage: "wait"; jobId: number; status: PrinterStatus; jobState?: string };

export interface PrintResult {
  jobId: number;
  jobInfo: Record<string, unknown>;
  /** Lifetime counters from `event.big_data`, when the printer sent one. */
  telemetry?: Record<string, unknown>;
}

export interface PrintOptions {
  copies?: number;
  onProgress?: (progress: PrintProgress) => void;
  busyTimeoutMs?: number;
  finishTimeoutMs?: number;
  pollMs?: number;
  frameDelayMs?: number;
}

export async function printJpeg(session: PrinterSession, jpeg: Uint8Array, options: PrintOptions = {}): Promise<PrintResult> {
  const copies = options.copies ?? 1;
  const progress = options.onProgress ?? (() => undefined);
  let telemetry: Record<string, unknown> | undefined;
  const unsubscribe = session.subscribe((event) => {
    if (event.method === "event.big_data" && isRecord(event.params)) telemetry = event.params;
  });

  try {
    progress({ stage: "start" });
    await notPrintedOnError("start", () => session.notify("clean_data", { delay_times: 0 }));
    const jobId = await startJob(session, jpeg.length, copies, options.busyTimeoutMs ?? 30_000);

    await notPrintedOnError(
      "send",
      () =>
        session.sendFile(jobId, jpeg, {
          frameDelayMs: options.frameDelayMs,
          onProgress: (sent, total) => progress({ stage: "send", sent, total }),
        }),
      jobId,
    );

    progress({ stage: "confirm", jobId });
    await confirmJob(session, jobId);

    const jobInfo = await waitForFinish(session, jobId, options, progress);
    return { jobId, jobInfo, telemetry };
  } finally {
    unsubscribe();
  }
}

async function notPrintedOnError<T>(stage: PrintStage, op: () => Promise<T>, jobId?: number): Promise<T> {
  try {
    return await op();
  } catch (e) {
    throw new PrintFailure(stage, "not-printed", `${stageLabel(stage)} failed: ${message(e)}`, jobId);
  }
}

async function startJob(session: PrinterSession, fileSize: number, copies: number, busyTimeoutMs: number): Promise<number> {
  const deadline = Date.now() + busyTimeoutMs;
  let wait = 500;
  for (;;) {
    const reply = await notPrintedOnError("start", () =>
      session.rpc("print_job", { copies, channel: 64, job_type: 0, file_size: fileSize }, { timeoutMs: 30_000 }),
    );
    const result = reply.result;
    if (isRecord(result) && typeof result.job_id === "number") return result.job_id;
    const code = errorCode(reply);
    if (code === ERR_BUSY && Date.now() < deadline) {
      await delay(wait);
      wait = Math.min(wait * 1.5, 3_000);
      continue;
    }
    const reason =
      code === ERR_BUSY
        ? `The printer stayed busy for more than ${busyTimeoutMs / 1000} s (error ${ERR_BUSY}).`
        : `The printer refused the job: ${JSON.stringify(redact(reply.error ?? reply.result))}.`;
    throw new PrintFailure("start", "not-printed", reason);
  }
}

async function confirmJob(session: PrinterSession, jobId: number): Promise<void> {
  let reply: RpcReply;
  try {
    reply = await session.rpc("confirm_job", [jobId]);
  } catch (e) {
    // The printer can have received confirm_job and lost only the reply.
    throw new PrintFailure("confirm", "unknown", `No answer to confirm_job: ${message(e)}`, jobId);
  }
  const result = reply.result;
  if (Array.isArray(result) && result[0] === "OK") return;
  const detail = JSON.stringify(redact(reply));
  // Only an explicit error proves a refusal. Another reply can come from a printer that prints.
  if (reply.error !== undefined) {
    throw new PrintFailure("confirm", "not-printed", `confirm_job was refused: ${detail}.`, jobId);
  }
  throw new PrintFailure("confirm", "unknown", `Unexpected reply to confirm_job: ${detail}.`, jobId);
}

async function waitForFinish(
  session: PrinterSession,
  jobId: number,
  options: PrintOptions,
  progress: (p: PrintProgress) => void,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + (options.finishTimeoutMs ?? 180_000);
  const pollMs = options.pollMs ?? 1_500;
  let seenProcessing = false;
  let jobInfo: Record<string, unknown> = {};
  while (Date.now() < deadline) {
    await delay(pollMs);
    let status: PrinterStatus;
    try {
      const reply = await session.rpc("job_info", [jobId]);
      const first = Array.isArray(reply.result) ? reply.result[0] : undefined;
      if (isRecord(first)) jobInfo = first;
      status = await readStatus(session);
    } catch (e) {
      throw new PrintFailure("wait", "unknown", `Lost track of the job: ${message(e)}`, jobId);
    }
    const jobState = typeof jobInfo.job_state === "string" ? jobInfo.job_state : undefined;
    progress({ stage: "wait", jobId, status, jobState });
    if (status.category === "processing") seenProcessing = true;
    if (jobState === "finished" || (status.category === "idle" && seenProcessing)) {
      // The error is checked only at the end: a transient error during the job must not stop the wait.
      if (status.error !== undefined && status.error !== 0) {
        throw new PrintFailure("wait", "unknown", `The job ended with printer error ${JSON.stringify(status.error)}.`, jobId);
      }
      return jobInfo;
    }
  }
  throw new PrintFailure("wait", "unknown", "The job did not finish in time.", jobId);
}

function errorCode(reply: RpcReply): number | undefined {
  const err = reply.error;
  return isRecord(err) && typeof err.code === "number" ? err.code : undefined;
}

function stageLabel(stage: PrintStage): string {
  return { start: "Job start", send: "File transfer", confirm: "Confirmation", wait: "Print" }[stage];
}

function message(e: unknown): string {
  return e instanceof PrinterError || e instanceof Error ? e.message : String(e);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
