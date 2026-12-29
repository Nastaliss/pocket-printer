export interface TransportListener {
  onData(chunk: Uint8Array): void;
  /** A read error that the port survived. */
  onWarning?(message: string): void;
  /** Called once, when the link is gone. `error` is absent after a local close. */
  onClose(error?: Error): void;
}

/** A bidirectional byte stream to the printer. */
export interface ByteTransport {
  start(listener: TransportListener): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
