const STORAGE_KEY = "pocket-print.token";

/**
 * Keeps the token in memory. With `remember`, it also writes the token to
 * localStorage, which any script on this origin can read.
 * When the browser blocks storage, the token stays in memory only.
 */
export class TokenStore {
  private value = "";
  private readonly storage: Storage | undefined;

  constructor(storage?: Storage) {
    this.storage = storage ?? defaultStorage();
    this.value = this.read() ?? "";
  }

  get token(): string {
    return this.value;
  }

  get isRemembered(): boolean {
    return this.read() != null;
  }

  set(token: string, remember: boolean): void {
    this.value = token;
    this.attempt((s) => (remember && token ? s.setItem(STORAGE_KEY, token) : s.removeItem(STORAGE_KEY)));
  }

  forget(): void {
    this.value = "";
    this.attempt((s) => s.removeItem(STORAGE_KEY));
  }

  private read(): string | null {
    let stored: string | null = null;
    this.attempt((s) => (stored = s.getItem(STORAGE_KEY)));
    return stored;
  }

  private attempt(op: (storage: Storage) => unknown): void {
    if (!this.storage) return;
    try {
      op(this.storage);
    } catch {
      // Blocked storage or a full quota: memory keeps the token.
    }
  }
}

function defaultStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
