import { readStatus, type PrinterStatus } from "./commands";
import type { PrinterSession } from "./session";

export interface KeepAliveOptions {
  /** The printer drops an idle link after about 15 s. */
  intervalMs?: number;
  /** Release the link after this long without a user action. */
  maxIdleMs?: number;
  onStatus?: (status: PrinterStatus) => void;
  onExpire?: () => void;
  onError?: (error: unknown) => void;
}

/**
 * Keeps the RFCOMM link open with `mixed_status`. It does not send `retime`,
 * so the printer still powers off after its own idle delay (about 10 min).
 */
export class KeepAlive {
  private timer?: ReturnType<typeof setInterval>;
  private lastUserAction = Date.now();
  private readonly intervalMs: number;
  private readonly maxIdleMs: number;

  constructor(
    private readonly session: PrinterSession,
    private readonly options: KeepAliveOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 5_000;
    this.maxIdleMs = options.maxIdleMs ?? 5 * 60_000;
  }

  start(): void {
    this.stop();
    this.lastUserAction = Date.now();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  noteUserAction(): void {
    this.lastUserAction = Date.now();
  }

  private async tick(): Promise<void> {
    if (!this.session.isOpen) return this.stop();
    if (Date.now() - this.lastUserAction >= this.maxIdleMs) {
      this.stop();
      this.options.onExpire?.();
      return;
    }
    // Half the interval: timer jitter must not skip every other tick and stretch the gap toward the 15 s drop.
    if (this.session.idleMs < this.intervalMs / 2) return;
    try {
      this.options.onStatus?.(await readStatus(this.session, { quiet: true }));
    } catch (e) {
      this.options.onError?.(e);
    }
  }
}
