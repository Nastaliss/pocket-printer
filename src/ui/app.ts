import { DiagnosticLog, type LogEntry } from "../diagnostics/log";
import { decodeBattery, readDeviceInfo, readStatus, type DeviceInfo, type PrinterStatus } from "../printer/commands";
import { KeepAlive } from "../printer/keepalive";
import { printJpeg } from "../printer/printJob";
import { PrinterError, PrinterSession } from "../printer/session";
import { Cipher } from "../protocol/rc4";
import { parseToken } from "../protocol/token";
import { TokenStore } from "../storage/tokenStore";
import { SerialTransport, describePort, requestPrinterPort, webSerialSupport } from "../transport/serial";
import { el } from "./dom";
import { PhotoPanel } from "./photoPanel";
import { PrintPanel } from "./printPanel";
import { PrinterCard } from "./printerCard";

// Assumption: 3 is full (Xiaomi Home shows 100 %). The lower levels are not observed yet.
const LOW_BATTERY_LEVEL = 1;

declare const __APP_VERSION__: string;
declare const __UPSTREAM_COMMIT__: string;

export class App {
  private readonly log = new DiagnosticLog();
  private readonly tokens = new TokenStore();
  private readonly photo = new PhotoPanel(this.log, () => {
    // Work on the photo counts as activity: the link must stay open for the print.
    this.keepAlive?.noteUserAction();
    this.renderLink();
  });
  private readonly card = new PrinterCard();
  private readonly printPanel = new PrintPanel(this.log, this.card, (status) => this.showStatus(status));
  private session?: PrinterSession;
  private keepAlive?: KeepAlive;
  private connecting = false;
  private printing = false;
  private lastPrintUncertain = false;
  private status: PrinterStatus = {};
  private statusTime?: Date;
  private info: DeviceInfo = {};

  private readonly ui = {
    support: el<HTMLParagraphElement>("support"),
    token: el<HTMLInputElement>("token"),
    tokenToggle: el<HTMLButtonElement>("token-toggle"),
    tokenState: el<HTMLParagraphElement>("token-state"),
    remember: el<HTMLInputElement>("remember"),
    forget: el<HTMLButtonElement>("forget"),
    tokenSection: el<HTMLElement>("token-section"),
    linkState: el<HTMLParagraphElement>("link-state"),
    showAll: el<HTMLInputElement>("show-all"),
    connect: el<HTMLButtonElement>("connect"),
    disconnect: el<HTMLButtonElement>("disconnect"),
    readStatus: el<HTMLButtonElement>("read-status"),
    readInfo: el<HTMLButtonElement>("read-info"),
    logList: el<HTMLOListElement>("log"),
    copyLog: el<HTMLButtonElement>("copy-log"),
    clearLog: el<HTMLButtonElement>("clear-log"),
    print: el<HTMLButtonElement>("print"),
  };

  init(): void {
    if (!this.checkSupport()) return;
    this.log.subscribe((entry) => this.appendLog(entry));
    this.ui.token.value = this.tokens.token;
    this.ui.remember.checked = this.tokens.isRemembered;
    this.onTokenInput();

    this.ui.token.addEventListener("input", () => this.onTokenInput());
    this.ui.remember.addEventListener("change", () => this.saveToken());
    this.ui.tokenToggle.addEventListener("click", () => this.toggleTokenVisibility());
    this.ui.forget.addEventListener("click", () => this.forgetToken());
    document.getElementById("token-form")?.addEventListener("submit", (e) => e.preventDefault());

    this.ui.connect.addEventListener("click", () => void this.connect());
    this.ui.disconnect.addEventListener("click", () => void this.disconnect());
    this.ui.readStatus.addEventListener("click", () => void this.refreshStatus());
    this.ui.readInfo.addEventListener("click", () => void this.refreshInfo());
    this.ui.copyLog.addEventListener("click", () => void this.copyReport());
    this.ui.clearLog.addEventListener("click", () => this.clearLog());
    this.ui.print.addEventListener("click", () => void this.print());
    this.photo.init();
    window.addEventListener("pagehide", () => void this.session?.close());

    this.log.info(`Pocket Print ${__APP_VERSION__}, protocol from mizink ${__UPSTREAM_COMMIT__.slice(0, 7)}.`);
    this.renderLink();
  }

  /** Replaces the page with an explanation when the browser cannot talk to the printer. */
  private checkSupport(): boolean {
    const support = webSerialSupport();
    if (support === "ok") return true;
    document.body.classList.add("unsupported");
    this.ui.support.hidden = false;
    this.ui.support.textContent =
      support === "insecure-context"
        ? "This page must load over HTTPS or from localhost. The browser blocks Web Serial here."
        : "This browser cannot print: it has no Web Serial API. Use Chrome 138 or later on Android, " +
          "or Chrome or Chromium 117 or later on a computer. Firefox, Safari and all iOS browsers do not work.";
    return false;
  }

  private onTokenInput(): void {
    const check = parseToken(this.ui.token.value);
    this.ui.tokenState.className = `state ${check.ok ? "ok" : "bad"}`;
    this.ui.tokenState.textContent = check.ok ? "Format OK: 24 hexadecimal characters." : check.reason;
    this.log.setSecret(check.ok ? this.normalizedToken() : undefined);
    this.saveToken();
  }

  private normalizedToken(): string {
    return this.ui.token.value.replace(/\s+/g, "");
  }

  private saveToken(): void {
    this.tokens.set(this.normalizedToken(), this.ui.remember.checked);
  }

  private toggleTokenVisibility(): void {
    const show = this.ui.token.type === "password";
    this.ui.token.type = show ? "text" : "password";
    this.ui.tokenToggle.textContent = show ? "Hide" : "Show";
    this.ui.tokenToggle.setAttribute("aria-pressed", String(show));
  }

  private forgetToken(): void {
    this.tokens.forget();
    this.ui.token.value = "";
    this.ui.remember.checked = false;
    this.onTokenInput();
    this.log.info("Token removed from memory and from local storage.");
  }

  private async connect(): Promise<void> {
    if (this.session?.isOpen || this.connecting) return;
    const check = parseToken(this.ui.token.value);
    if (!check.ok) {
      this.log.error(`Connection not started. Token format: ${check.reason}`);
      this.ui.token.focus();
      return;
    }
    this.connecting = true;
    this.renderLink("Choose the printer in the list…");
    let port: SerialPort;
    try {
      port = await requestPrinterPort(this.ui.showAll.checked);
    } catch (e) {
      this.connecting = false;
      const cancelled = e instanceof DOMException && e.name === "NotFoundError";
      this.log.warn(cancelled ? "No port selected." : `Port request failed: ${errorText(e)}`);
      this.renderLink();
      return;
    }

    this.log.info(`Port selected: ${describePort(port)}.`);
    const session = new PrinterSession(new SerialTransport(port), Cipher.fromKey(check.key), {
      log: this.log,
      onClose: () => this.onSessionClosed(session),
    });
    try {
      this.renderLink("Opening the Bluetooth link…");
      await session.start();
      this.session = session;
      this.log.info("Port open.");
    } catch (e) {
      this.log.error(`Cannot open the port: ${errorText(e)}. Is the printer on and paired?`);
      this.connecting = false;
      this.renderLink();
      return;
    }
    this.connecting = false;
    this.renderLink();

    if (!(await this.refreshStatus())) {
      this.log.warn("The first status request failed. The keep-alive stays off.");
      return;
    }
    if (this.session === session && session.isOpen) await this.refreshInfo();
    if (this.session === session && session.isOpen) this.startKeepAlive(session);
  }

  private startKeepAlive(session: PrinterSession): void {
    this.keepAlive = new KeepAlive(session, {
      onStatus: (status) => {
        const summary = statusSummary(status);
        if (summary !== statusSummary(this.status)) this.log.info(`Keep-alive: status is now ${summary}.`);
        this.showStatus(status);
      },
      onExpire: () => {
        this.log.info("No action for 5 minutes. The app releases the link.");
        void this.disconnect();
      },
      onError: (e) => this.log.warn(`Keep-alive status failed: ${errorText(e)}`),
    });
    this.keepAlive.start();
  }

  private async disconnect(): Promise<void> {
    this.keepAlive?.stop();
    await this.session?.close();
  }

  private onSessionClosed(session: PrinterSession): void {
    if (this.session !== session) return;
    this.keepAlive?.stop();
    this.keepAlive = undefined;
    this.session = undefined;
    // The next printer, or the same one later, can have another battery level.
    this.status = {};
    this.statusTime = undefined;
    this.info = {};
    this.renderLink();
  }

  private async refreshStatus(): Promise<boolean> {
    const session = this.session;
    if (!session) return false;
    this.keepAlive?.noteUserAction();
    try {
      this.showStatus(await readStatus(session));
      return true;
    } catch (e) {
      this.reportFailure("Status", e);
      return false;
    }
  }

  private async refreshInfo(): Promise<void> {
    const session = this.session;
    if (!session) return;
    this.keepAlive?.noteUserAction();
    try {
      this.info = await readDeviceInfo(session);
      this.renderLink();
    } catch (e) {
      this.reportFailure("Device info", e);
    }
  }

  private reportFailure(what: string, e: unknown): void {
    this.log.error(`${what} failed: ${errorText(e)}`);
    if (e instanceof PrinterError) this.renderLink(e.message, true);
  }

  private showStatus(status: PrinterStatus): void {
    this.status = status;
    this.statusTime = new Date();
    this.renderLink();
  }

  private async print(): Promise<void> {
    const session = this.session;
    const jpeg = this.photo.printable;
    if (!session || !jpeg || this.printing) return;
    if (
      this.lastPrintUncertain &&
      !confirm("The result of the last print is unknown. Check the printer first. Print again?")
    ) {
      return;
    }
    const battery = decodeBattery(this.status.battery);
    if (
      battery &&
      !battery.charging &&
      battery.level <= LOW_BATTERY_LEVEL &&
      !confirm(`The battery level is ${battery.level}. Print anyway?`)
    ) {
      return;
    }

    this.printing = true;
    this.keepAlive?.stop();
    this.photo.setEnabled(false);
    this.renderLink();
    this.printPanel.begin(jpeg.length, this.photo.imageUrl ?? "");
    try {
      const result = await printJpeg(session, jpeg, { onProgress: (p) => this.printPanel.update(p) });
      this.lastPrintUncertain = false;
      this.printPanel.succeeded(result);
    } catch (e) {
      this.lastPrintUncertain = this.printPanel.failed(e);
    } finally {
      this.printing = false;
      this.photo.setEnabled(true);
      if (this.session === session && session.isOpen) this.keepAlive?.start();
      this.renderLink();
    }
  }

  private renderLink(message?: string, bad = false): void {
    const open = this.session?.isOpen ?? false;
    // A print needs a fresh status: the battery check before the print uses it.
    const statusKnown = this.statusTime !== undefined;
    this.ui.print.disabled = !open || !statusKnown || this.printing || this.connecting || !this.photo.printable;
    this.ui.print.textContent = this.printing ? "Printing…" : "Print";
    this.ui.connect.hidden = open;
    this.ui.connect.disabled = this.connecting;
    this.ui.connect.textContent = this.connecting ? "Connecting…" : "Connect";
    this.ui.disconnect.hidden = !open;
    this.ui.readStatus.disabled = !open;
    this.ui.readInfo.disabled = !open;
    this.ui.tokenSection.hidden = open;
    this.ui.linkState.className = `state center ${bad ? "bad" : ""}`;
    this.ui.linkState.textContent = message ?? "";
    const link = open ? "on" : this.connecting ? "connecting" : "off";
    this.card.render(link, open ? this.status : {}, this.info, this.statusTime);
  }

  private appendLog(entry: LogEntry): void {
    const li = document.createElement("li");
    li.className = entry.level;
    li.textContent = `${entry.time.toLocaleTimeString()} ${entry.message}`;
    this.ui.logList.append(li);
    while (this.ui.logList.childElementCount > 500) this.ui.logList.firstElementChild?.remove();
    this.ui.logList.scrollTop = this.ui.logList.scrollHeight;
  }

  private clearLog(): void {
    this.log.clear();
    this.ui.logList.replaceChildren();
  }

  private async copyReport(): Promise<void> {
    const header = [
      `Pocket Print ${__APP_VERSION__} diagnostic report`,
      `mizink reference: ${__UPSTREAM_COMMIT__}`,
      `Browser: ${navigator.userAgent}`,
      `Date: ${new Date().toISOString()}`,
      "",
    ].join("\n");
    const report = this.log.report(header);
    try {
      await navigator.clipboard.writeText(report);
      this.log.info("Report copied to the clipboard.");
    } catch (e) {
      this.log.warn(`Clipboard write failed: ${errorText(e)}`);
    }
  }
}

function statusSummary(s: PrinterStatus): string {
  return `${String(s.category)}/${String(s.sub_category)}, battery ${String(s.battery)}, error ${JSON.stringify(s.error)}`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}
