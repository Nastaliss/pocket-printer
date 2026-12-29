import { decodeBattery, type DeviceInfo, type PrinterStatus } from "../printer/commands";
import { el } from "./dom";

export type LinkState = "off" | "connecting" | "on";
export type PaperStage = "none" | "feeding" | "printing" | "done" | "failed";

const STATE_TEXT: Record<string, string> = {
  init: "Ready",
  idle: "Ready",
  smart_sheet: "Calibrating",
  decoding: "Receiving",
  pre_heat: "Heating",
  load_paper: "Loading paper",
  printing: "Printing",
};

/** The printer only reports phases, not a percentage: the paper moves for the length of the last print. */
const DEFAULT_PRINTING_MS = 25_000;
const PRINTING_MS_KEY = "pocket-print.printing-ms";

/** The printer drawing, its state and battery chips, the status details, and the print animation. */
export class PrinterCard {
  private readonly ui = {
    card: el<HTMLElement>("printer-card"),
    status: el<HTMLDListElement>("status"),
    chipState: el<HTMLSpanElement>("chip-state"),
    chipBattery: el<HTMLSpanElement>("chip-battery"),
    batteryText: el<HTMLSpanElement>("battery-text"),
    bolt: el<SVGPathElement>("battery-bolt"),
    paper: el<HTMLDivElement>("paper"),
    paperImg: el<HTMLImageElement>("paper-img"),
  };

  /** Text for the state chip while the app works before the printer reports a phase. */
  private activity?: string;

  render(link: LinkState, status: PrinterStatus, info: DeviceInfo, time?: Date): void {
    this.ui.card.dataset.link = link;
    const error = status.error !== undefined && status.error !== 0;
    this.ui.card.dataset.error = String(error);
    this.ui.chipState.textContent = this.activity ?? this.stateText(link, status, error);
    this.renderBattery(link === "on" ? status.battery : undefined);
    this.renderDetails(status, info, time);
  }

  setActivity(text?: string): void {
    this.activity = text;
    if (text) this.ui.chipState.textContent = text;
  }

  startPrint(imageUrl: string): void {
    this.ui.paperImg.src = imageUrl;
    this.ui.paper.style.transitionDuration = "";
    this.setPaper("feeding");
    this.ui.card.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Starts the paper motion when the printer reports the printing phase. */
  printing(): void {
    if (this.ui.paper.dataset.stage !== "feeding") return;
    this.ui.paper.style.transitionDuration = `${this.printingMs}ms`;
    this.setPaper("printing");
  }

  finishPrint(ok: boolean, printingMs?: number): void {
    if (ok && printingMs !== undefined && printingMs > 1000) this.printingMs = printingMs;
    this.activity = undefined;
    this.ui.paper.style.transitionDuration = "";
    this.setPaper(ok ? "done" : "failed");
  }

  private setPaper(stage: PaperStage): void {
    this.ui.paper.dataset.stage = stage;
    this.ui.card.dataset.printing = String(stage === "feeding" || stage === "printing");
  }

  private stateText(link: LinkState, status: PrinterStatus, error: boolean): string {
    if (link === "off") return "Not connected";
    if (link === "connecting") return "Connecting…";
    if (error) return `Error ${JSON.stringify(status.error)}`;
    const sub = String(status.sub_category ?? status.category ?? "");
    return STATE_TEXT[sub] ?? (sub || "Connected");
  }

  private renderBattery(raw: unknown): void {
    const battery = decodeBattery(raw);
    this.ui.chipBattery.hidden = raw === undefined;
    this.ui.chipBattery.dataset.level = String(battery?.level ?? 0);
    this.ui.chipBattery.dataset.charging = String(battery?.charging ?? false);
    this.ui.bolt.style.display = battery?.charging ? "" : "none";
    const text = battery ? `${levelText(battery.level)}${battery.charging ? ", charging" : ""}` : "Unknown";
    this.ui.batteryText.textContent = text;
    this.ui.chipBattery.title = `Battery: ${text} (raw ${JSON.stringify(raw)})`;
  }

  private renderDetails(s: PrinterStatus, info: DeviceInfo, time?: Date): void {
    const rows: [string, unknown][] = [
      ["State", s.category !== undefined ? `${String(s.category)} / ${String(s.sub_category ?? "-")}` : undefined],
      ["Battery", s.battery !== undefined ? `raw ${JSON.stringify(s.battery)}` : undefined],
      ["Error", s.error],
      ["Auto-off in", typeof s.time_left === "number" ? formatDuration(s.time_left) : undefined],
      ["Firmware", info.fw_ver],
      ["Hardware", info.hw_ver],
      ["SKU", info.sku],
      ["Updated", time?.toLocaleTimeString()],
    ];
    this.ui.status.replaceChildren(
      ...rows
        .filter(([, v]) => v !== undefined)
        .flatMap(([k, v]) => {
          const dt = document.createElement("dt");
          dt.textContent = k;
          const dd = document.createElement("dd");
          dd.textContent = typeof v === "string" ? v : JSON.stringify(v);
          return [dt, dd];
        }),
    );
  }

  private get printingMs(): number {
    try {
      const stored = Number(localStorage.getItem(PRINTING_MS_KEY));
      return stored > 0 ? stored : DEFAULT_PRINTING_MS;
    } catch {
      return DEFAULT_PRINTING_MS;
    }
  }

  private set printingMs(ms: number) {
    try {
      localStorage.setItem(PRINTING_MS_KEY, String(Math.round(ms)));
    } catch {
      // Storage can be off: the default duration stays.
    }
  }
}

function levelText(level: number): string {
  if (level >= 3) return "Full";
  if (level === 2) return "Medium";
  if (level === 1) return "Low";
  return "Empty";
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, "0")} s`;
}
