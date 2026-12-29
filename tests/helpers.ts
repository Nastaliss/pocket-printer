import vectors from "./fixtures/mizink-vectors.json" with { type: "json" };
import {
  CH_FILE,
  CH_JSON,
  ENC_JSON,
  ENCTYPE_MIJIA,
  RESPONSE,
  buildFrame,
  FrameDecoder,
  type Frame,
} from "../src/protocol/frame";
import { Cipher } from "../src/protocol/rc4";
import type { ByteTransport, TransportListener } from "../src/transport/types";

export { vectors };

export function hex(s: string): Uint8Array {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export const SYNTHETIC_KEY = hex(vectors.token);

type Responder = (request: { id: number; method: string; params: unknown }) => unknown;

/**
 * An in-memory printer. It decrypts requests with its own key and answers
 * through `respond`. A request that it cannot decode gets no answer, like the
 * hardware is expected to behave.
 */
export class FakePrinter implements ByteTransport {
  listener?: TransportListener;
  readonly written: Uint8Array[] = [];
  readonly decoded: { id: number; method: string; params: unknown }[] = [];
  /** File-channel frames, with decrypted bodies. */
  readonly fileFrames: Frame[] = [];
  closed = false;
  private readonly decoder = new FrameDecoder();
  private readonly cipher: Cipher;
  chunkSize = Infinity;

  constructor(
    key: Uint8Array = SYNTHETIC_KEY,
    public respond: Responder = () => undefined,
  ) {
    this.cipher = Cipher.fromKey(key);
  }

  async start(listener: TransportListener): Promise<void> {
    this.listener = listener;
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.closed) throw new Error("closed");
    this.written.push(data);
    for (const frame of this.decoder.push(data)) {
      if (frame.channel === CH_FILE) {
        this.fileFrames.push({ ...frame, body: this.cipher.crypt(frame.body) });
        continue;
      }
      let request;
      try {
        request = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(this.cipher.crypt(frame.body)));
      } catch {
        continue;
      }
      this.decoded.push(request);
      const reply = this.respond(request);
      if (reply !== undefined) queueMicrotask(() => this.send(reply));
    }
  }

  /** Send a JSON message to the client, split in chunks of `chunkSize` bytes. */
  send(message: unknown, sn = 100, key?: Uint8Array): void {
    this.feed(this.encode(message, sn, key));
  }

  encode(message: unknown, sn = 100, key?: Uint8Array): Uint8Array {
    const cipher = key ? Cipher.fromKey(key) : this.cipher;
    const body = cipher.crypt(new TextEncoder().encode(JSON.stringify(message)));
    return buildFrame({
      channel: CH_JSON,
      interactive: RESPONSE,
      encoding: ENC_JSON,
      msgSn: sn,
      body,
      enctype: ENCTYPE_MIJIA,
    });
  }

  feed(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i += Math.min(this.chunkSize, bytes.length)) {
      this.listener?.onData(bytes.slice(i, i + this.chunkSize));
    }
  }

  drop(error = new Error("NetworkError: link lost")): void {
    this.closed = true;
    this.listener?.onClose(error);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listener?.onClose();
  }
}
