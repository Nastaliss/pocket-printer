const STORAGE_KEY = "pocket-print.token";

/**
 * Keeps the token in memory. With `remember`, it also writes the token to
 * localStorage, which any script on this origin can read.
 */
export class TokenStore {
  private value = "";

  constructor(private readonly storage: Storage | undefined = globalThis.localStorage) {
    this.value = this.storage?.getItem(STORAGE_KEY) ?? "";
  }

  get token(): string {
    return this.value;
  }

  get isRemembered(): boolean {
    return this.storage?.getItem(STORAGE_KEY) != null;
  }

  set(token: string, remember: boolean): void {
    this.value = token;
    if (remember && token) this.storage?.setItem(STORAGE_KEY, token);
    else this.storage?.removeItem(STORAGE_KEY);
  }

  forget(): void {
    this.value = "";
    this.storage?.removeItem(STORAGE_KEY);
  }
}
