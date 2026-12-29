import type { ByteTransport, TransportListener } from "./types";

/** Bluetooth Serial Port Profile service class. */
export const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";

export type SerialSupport = "ok" | "insecure-context" | "no-web-serial";

export function webSerialSupport(): SerialSupport {
  if (!window.isSecureContext) return "insecure-context";
  if (!("serial" in navigator)) return "no-web-serial";
  return "ok";
}

/** Must run inside a user gesture. Rejects with NotFoundError when the user cancels the picker. */
export function requestPrinterPort(showAllPorts: boolean): Promise<SerialPort> {
  const allowedBluetoothServiceClassIds = [SPP_UUID];
  if (showAllPorts) return navigator.serial.requestPort({ allowedBluetoothServiceClassIds });
  return navigator.serial.requestPort({
    filters: [{ bluetoothServiceClassId: SPP_UUID }],
    allowedBluetoothServiceClassIds,
  });
}

export function describePort(port: SerialPort): string {
  const info = port.getInfo();
  if (info.bluetoothServiceClassId !== undefined) {
    return `Bluetooth service ${String(info.bluetoothServiceClassId)}`;
  }
  if (info.usbVendorId !== undefined) {
    return `USB ${info.usbVendorId.toString(16)}:${(info.usbProductId ?? 0).toString(16)}`;
  }
  return "serial port without identification";
}

export class SerialTransport implements ByteTransport {
  private listener?: TransportListener;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private readLoop?: Promise<void>;
  private closing = false;
  private finished = false;

  constructor(private readonly port: SerialPort) {}

  async start(listener: TransportListener): Promise<void> {
    this.listener = listener;
    // RFCOMM ignores the baud rate, but the API requires one.
    await this.port.open({ baudRate: 115200 });
    if (!this.port.writable) {
      await this.port.close().catch(() => undefined);
      throw new Error("The port has no writable stream.");
    }
    this.writer = this.port.writable.getWriter();
    this.readLoop = this.runReadLoop();
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.writer || this.finished) throw new Error("The port is not open.");
    await this.writer.write(data);
  }

  async close(): Promise<void> {
    if (this.finished || this.closing) return this.readLoop;
    this.closing = true;
    await this.reader?.cancel().catch(() => undefined);
    await this.readLoop;
  }

  private async runReadLoop(): Promise<void> {
    let fatal: Error | undefined;
    // After a non-fatal error (framing, overrun) the port exposes a new readable stream.
    while (!this.closing && this.port.readable) {
      const reader = this.port.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) this.listener?.onData(value);
        }
        if (!this.closing) fatal = new Error("The serial stream ended.");
        break;
      } catch (e) {
        if (this.closing) break;
        const err = e instanceof Error ? e : new Error(String(e));
        if (err.name === "NetworkError" || !this.port.readable) {
          fatal = err;
          break;
        }
        this.listener?.onWarning?.(`Read error, the port continues: ${err.name}: ${err.message}`);
      } finally {
        reader.releaseLock();
      }
    }
    await this.release();
    this.finished = true;
    this.listener?.onClose(this.closing ? undefined : fatal ?? new Error("The port closed."));
  }

  private async release(): Promise<void> {
    try {
      this.writer?.releaseLock();
    } catch {
      // A pending write keeps the lock; port.close() then fails, and the link is gone anyway.
    }
    await this.port.close().catch(() => undefined);
  }
}
