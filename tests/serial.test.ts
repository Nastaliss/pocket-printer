import { describe, expect, it, vi } from "vitest";
import { SerialTransport } from "../src/transport/serial";

/** A SerialPort double built on real web streams, to check the lock handling. */
class FakePort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  readonly written: Uint8Array[] = [];
  closeCalls = 0;
  private controller?: ReadableStreamDefaultController<Uint8Array>;

  async open(): Promise<void> {
    this.readable = new ReadableStream({ start: (c) => void (this.controller = c) });
    this.writable = new WritableStream({ write: (chunk) => void this.written.push(chunk) });
  }

  push(bytes: number[]): void {
    this.controller?.enqueue(new Uint8Array(bytes));
  }

  fail(name: string): void {
    const err = new DOMException("link lost", name);
    this.controller?.error(err);
    if (name === "NetworkError") this.readable = null;
  }

  async close(): Promise<void> {
    this.closeCalls++;
    if (this.readable?.locked || this.writable?.locked) throw new TypeError("streams are locked");
    this.readable = null;
    this.writable = null;
  }

  getInfo() {
    return {};
  }
}

async function started() {
  const port = new FakePort();
  const transport = new SerialTransport(port as unknown as SerialPort);
  const onData = vi.fn();
  const onClose = vi.fn();
  await transport.start({ onData, onClose });
  return { port, transport, onData, onClose };
}

describe("SerialTransport", () => {
  it("passes chunks through and writes bytes", async () => {
    const { port, transport, onData } = await started();
    port.push([1, 2, 3]);
    await vi.waitFor(() => expect(onData).toHaveBeenCalledWith(new Uint8Array([1, 2, 3])));
    await transport.write(new Uint8Array([9]));
    expect(port.written).toEqual([new Uint8Array([9])]);
  });

  it("releases both locks and closes the port on a local close", async () => {
    const { port, transport, onClose } = await started();
    await transport.close();
    expect(port.closeCalls).toBe(1);
    expect(port.readable).toBeNull();
    expect(onClose).toHaveBeenCalledWith(undefined);
    await transport.close();
    expect(onClose).toHaveBeenCalledOnce();
    await expect(transport.write(new Uint8Array([1]))).rejects.toThrow("not open");
  });

  it("reports a lost link once and closes the port", async () => {
    const { port, onClose } = await started();
    port.fail("NetworkError");
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onClose.mock.calls[0]![0]).toMatchObject({ name: "NetworkError" });
    expect(port.closeCalls).toBe(1);
  });
});
