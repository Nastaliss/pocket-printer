export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  time: Date;
  level: LogLevel;
  message: string;
}

/** Device identifiers that a shared report does not need. */
const IDENTIFYING_KEYS = new Set(["mac", "did", "uid", "token", "key", "ssid", "bssid", "ip", "localip"]);
// Firmware 1.1.4_0086 adds sn_all and sn_alps; match every serial-number field, known or not.
const SERIAL_KEY = /^sn(_|$)|serial/;
const REDACTED = "[redacted]";

function isIdentifying(key: string): boolean {
  const k = key.toLowerCase();
  return IDENTIFYING_KEYS.has(k) || SERIAL_KEY.test(k);
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = isIdentifying(k) ? REDACTED : redact(v);
    }
    return out;
  }
  return value;
}

/**
 * In-page diagnostic log. It never writes to the console. Callers must not
 * pass frame bodies: a ciphertext next to its plaintext gives the keystream,
 * which is as secret as the token.
 */
export class DiagnosticLog {
  private readonly entries: LogEntry[] = [];
  private readonly listeners = new Set<(entry: LogEntry) => void>();
  private secret?: RegExp;

  constructor(private readonly limit = 500) {}

  /** Scrub this hexadecimal value from every later message, as a second line of defence. */
  setSecret(hex: string | undefined): void {
    this.secret = hex && /^[0-9a-f]+$/i.test(hex) ? new RegExp(hex, "gi") : undefined;
  }

  add(level: LogLevel, message: string): void {
    const text = this.secret ? message.replace(this.secret, REDACTED) : message;
    const entry = { time: new Date(), level, message: text };
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.shift();
    for (const l of this.listeners) l(entry);
  }

  info(message: string): void {
    this.add("info", message);
  }

  warn(message: string): void {
    this.add("warn", message);
  }

  error(message: string): void {
    this.add("error", message);
  }

  subscribe(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  all(): readonly LogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries.length = 0;
  }

  report(header: string): string {
    const lines = this.entries.map(
      (e) => `${e.time.toISOString()} ${e.level.toUpperCase().padEnd(5)} ${e.message}`,
    );
    return [header, ...lines].join("\n");
  }
}
