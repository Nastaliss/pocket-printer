// JSON-RPC session over the Hannto frame protocol.
// Request flow ported from mizink/printer.py (MIT, mizink contributors).

import { DiagnosticLog, redact } from "../diagnostics/log";
import {
  CH_FILE,
  CH_JSON,
  ENC_HEX,
  ENC_JSON,
  FRAME_OVERHEAD,
  ENCTYPE_MIJIA,
  ENCTYPE_NONE,
  FrameDecoder,
  REQUEST,
  buildFrame,
  type Frame,
} from "../protocol/frame";
import type { Cipher } from "../protocol/rc4";
import type { ByteTransport } from "../transport/types";

export type RpcReply = {
  id: number;
  result?: unknown;
  error?: { code?: number; message?: string } | unknown;
  [key: string]: unknown;
};

export type ErrorKind = "timeout" | "undecodable" | "closed" | "printer";

export class PrinterError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "PrinterError";
  }
}

export interface RpcOptions {
  timeoutMs?: number;
  /** Do not log the request and its reply, for periodic polls. */
  quiet?: boolean;
}

export interface FileOptions {
  onProgress?: (sent: number, total: number) => void;
  /** Pause between file frames. mizink waits 30 ms. */
  frameDelayMs?: number;
}

/** JPEG bytes per file frame. With the 4-byte job id, a body is 928 bytes. */
export const FILE_CHUNK = 924;

export interface SessionOptions {
  log: DiagnosticLog;
  onEvent?: (event: RpcReply) => void;
  onClose?: (error?: Error) => void;
}

interface Pending {
  id: number;
  method: string;
  quiet: boolean;
  resolve: (reply: RpcReply) => void;
  reject: (error: PrinterError) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
/** A frame is at most 950 bytes: a write that takes this long means a dead link. */
const WRITE_TIMEOUT_MS = 10_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

export class PrinterSession {
  private readonly decoder = new FrameDecoder();
  private readonly log: DiagnosticLog;
  private sn = 0;
  private pending?: Pending;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private lastActivity = 0;
  private readonly eventListeners = new Set<(event: RpcReply) => void>();
  private readonly ignoredFrames = new Map<number, number>();

  constructor(
    private readonly transport: ByteTransport,
    private readonly cipher: Cipher,
    private readonly options: SessionOptions,
  ) {
    this.log = options.log;
  }

  async start(): Promise<void> {
    await this.transport.start({
      onData: (chunk) => this.onData(chunk),
      onWarning: (message) => this.log.warn(message),
      onClose: (error) => this.onTransportClose(error),
    });
    this.lastActivity = Date.now();
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  /** Milliseconds since the last frame went out or came in. */
  get idleMs(): number {
    return Date.now() - this.lastActivity;
  }

  /** Send one request and wait for the reply with the same id. Requests run one at a time. */
  rpc(method: string, params: unknown, options: RpcOptions = {}): Promise<RpcReply> {
    return this.enqueue(() => this.send(method, params, options));
  }

  /** Send a request that gets no reply (such as `clean_data`), then wait `settleMs`. */
  notify(method: string, params: unknown, settleMs = 300): Promise<void> {
    return this.enqueue(async () => {
      const id = this.nextSn();
      this.log.info(`-> ${method} id=${id} (no reply expected)`);
      await this.writeFrame(CH_JSON, ENC_JSON, id, this.encodeRpc(id, method, params));
      await delay(settleMs);
    });
  }

  /**
   * Stream a file on the file channel: each frame carries the 4-byte job id
   * and up to FILE_CHUNK bytes. No other request runs during the transfer.
   */
  sendFile(jobId: number, data: Uint8Array, options: FileOptions = {}): Promise<void> {
    return this.enqueue(async () => {
      const total = Math.ceil(data.length / FILE_CHUNK);
      const frameDelayMs = options.frameDelayMs ?? 30;
      this.log.info(`-> file for job ${jobId}: ${data.length} bytes in ${total} frames`);
      for (let i = 0; i < total; i++) {
        if (this.closed) throw new PrinterError("closed", `The link closed after ${i} of ${total} frames.`);
        const chunk = data.subarray(i * FILE_CHUNK, (i + 1) * FILE_CHUNK);
        const body = new Uint8Array(4 + chunk.length);
        new DataView(body.buffer).setUint32(0, jobId, true);
        body.set(chunk, 4);
        await this.writeFrame(CH_FILE, ENC_HEX, this.nextSn(), body, total, i + 1);
        options.onProgress?.(i + 1, total);
        if (frameDelayMs > 0) await delay(frameDelayMs);
      }
    });
  }

  /** Listen to unsolicited messages, such as `event.big_data`. Returns an unsubscribe function. */
  subscribe(listener: (event: RpcReply) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const result = this.queue.then(op, op);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private nextSn(): number {
    return ++this.sn;
  }

  private encodeRpc(id: number, method: string, params: unknown): Uint8Array {
    return encoder.encode(JSON.stringify({ id, method, params }));
  }

  private async writeFrame(
    channel: number,
    encoding: number,
    msgSn: number,
    plain: Uint8Array,
    pkgTotal = 1,
    pkgNum = 1,
  ): Promise<void> {
    if (this.closed) throw new PrinterError("closed", "The connection is closed.");
    const frame = buildFrame({
      channel,
      interactive: REQUEST,
      encoding,
      msgSn,
      body: this.cipher.crypt(plain),
      enctype: ENCTYPE_MIJIA,
      pkgTotal,
      pkgNum,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PrinterError("timeout", "A write to the printer stalled.")), WRITE_TIMEOUT_MS);
    });
    const write = this.transport.write(frame);
    write.catch(() => undefined);
    try {
      await Promise.race([write, stalled]);
    } catch (e) {
      if (e instanceof PrinterError) {
        this.failPending(e);
        void this.close();
        throw e;
      }
      throw new PrinterError("closed", `Write failed: ${errorText(e)}`);
    } finally {
      clearTimeout(timer);
    }
    this.lastActivity = Date.now();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await this.transport.close();
  }

  private async send(method: string, params: unknown, options: RpcOptions): Promise<RpcReply> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const quiet = options.quiet ?? false;
    if (this.closed) throw new PrinterError("closed", "The connection is closed.");
    const id = this.nextSn();
    const payload = this.encodeRpc(id, method, params);

    const reply = new Promise<RpcReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = undefined;
        reject(
          new PrinterError(
            "timeout",
            `No reply to ${method} after ${timeoutMs / 1000} s. The token can be wrong, or the printer is asleep.`,
          ),
        );
      }, timeoutMs);
      this.pending = { id, method, quiet, resolve, reject, timer };
    });

    if (!quiet) this.log.info(`-> ${method} id=${id} (${FRAME_OVERHEAD + payload.length} bytes)`);
    try {
      await this.writeFrame(CH_JSON, ENC_JSON, id, payload);
    } catch (e) {
      this.failPending(e instanceof PrinterError ? e : new PrinterError("closed", errorText(e)));
    }
    return reply;
  }

  private onData(chunk: Uint8Array): void {
    this.lastActivity = Date.now();
    for (const frame of this.decoder.push(chunk)) this.onFrame(frame);
  }

  private onFrame(frame: Frame): void {
    const header =
      `ch=${frame.channel} io=${frame.interactive} enc=${frame.encoding} enctype=${frame.enctype} ` +
      `sn=${frame.msgSn} pkg=${frame.pkgNum}/${frame.pkgTotal} len=${frame.body.length}`;
    if (!frame.checksumOk) {
      this.log.warn(`<- frame dropped, bad checksum (${header})`);
      return;
    }
    if (frame.channel !== CH_JSON) {
      const count = (this.ignoredFrames.get(frame.channel) ?? 0) + 1;
      this.ignoredFrames.set(frame.channel, count);
      // One line per power of ten: a file transfer can bring hundreds of such frames.
      if (Number.isInteger(Math.log10(count))) {
        this.log.warn(`<- frame ignored, not JSON, ${count} so far on channel ${frame.channel} (${header})`);
      }
      return;
    }
    if (frame.enctype !== ENCTYPE_MIJIA && frame.enctype !== ENCTYPE_NONE) {
      this.log.warn(`<- frame with an unknown encryption type (${header})`);
    }
    const body = frame.enctype === ENCTYPE_NONE ? frame.body : this.cipher.crypt(frame.body);
    const message = decodeJson(body);
    if (message === undefined) {
      this.log.error(`<- reply cannot be decrypted (${header}). The token is probably wrong.`);
      this.failPending(
        new PrinterError("undecodable", "The printer reply cannot be decrypted. Check the token."),
      );
      return;
    }
    this.dispatch(message, header);
  }

  private dispatch(message: RpcReply, header: string): void {
    const pending = this.pending;
    if (pending && message.id === pending.id) {
      clearTimeout(pending.timer);
      this.pending = undefined;
      if (!pending.quiet) this.log.info(`<- reply to ${pending.method} id=${message.id}: ${JSON.stringify(redact(message))}`);
      pending.resolve(message);
      return;
    }
    if (typeof message.method === "string") {
      this.log.info(`<- event ${message.method}: ${JSON.stringify(redact(message.params))}`);
      this.options.onEvent?.(message);
      for (const listener of this.eventListeners) listener(message);
      return;
    }
    this.log.warn(`<- unexpected message (${header}): ${JSON.stringify(redact(message))}`);
  }

  private failPending(error: PrinterError): void {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = undefined;
    pending.reject(error);
  }

  private onTransportClose(error?: Error): void {
    this.closed = true;
    this.decoder.reset();
    if (error) this.log.error(`Link lost: ${errorText(error)}`);
    else this.log.info("Link closed.");
    this.failPending(new PrinterError("closed", "The connection closed before the reply."));
    this.options.onClose?.(error);
  }
}

function decodeJson(body: Uint8Array): RpcReply | undefined {
  try {
    const value: unknown = JSON.parse(utf8.decode(body));
    if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as RpcReply;
  } catch {
    // Fall through: a wrong key gives random bytes.
  }
  return undefined;
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Throw when the printer answered with an `error` object. */
export function resultOf(reply: RpcReply, method: string): unknown {
  if (reply.error !== undefined) {
    const err = reply.error as { code?: unknown; message?: unknown };
    const code = typeof err?.code === "number" ? err.code : undefined;
    const text = typeof err?.message === "string" ? `: ${err.message}` : "";
    throw new PrinterError("printer", `The printer rejected ${method} (code ${code ?? "?"})${text}.`, code);
  }
  return reply.result;
}
