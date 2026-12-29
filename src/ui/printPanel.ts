import { redact, type DiagnosticLog } from "../diagnostics/log";
import type { PrinterStatus } from "../printer/commands";
import { PrintFailure, type PrintProgress, type PrintResult } from "../printer/printJob";
import { el } from "./dom";
import type { PrinterCard } from "./printerCard";

/** Progress bar position of each printer phase, after the file transfer. */
const PHASE_PROGRESS: Record<string, number> = {
  smart_sheet: 0.7,
  decoding: 0.72,
  pre_heat: 0.78,
  load_paper: 0.84,
  printing: 0.9,
};

/** Shows the progress and the outcome of one print. */
export class PrintPanel {
  private lastPhase = "";
  private printingSince?: number;
  private readonly ui = {
    state: el<HTMLParagraphElement>("print-state"),
    progress: el<HTMLProgressElement>("print-progress"),
  };

  constructor(
    private readonly log: DiagnosticLog,
    private readonly card: PrinterCard,
    private readonly onStatus: (status: PrinterStatus) => void,
  ) {}

  begin(bytes: number, imageUrl: string): void {
    this.lastPhase = "";
    this.printingSince = undefined;
    this.ui.progress.hidden = false;
    this.ui.progress.value = 0;
    this.card.startPrint(imageUrl);
    this.log.info(`Print started: ${bytes} bytes.`);
  }

  update(p: PrintProgress): void {
    switch (p.stage) {
      case "start":
        this.card.setActivity("Starting");
        this.show("Starting the job…");
        break;
      case "send":
        this.card.setActivity("Sending");
        this.ui.progress.value = (0.6 * p.sent) / p.total;
        this.show(`Sending the photo: ${p.sent} / ${p.total}`);
        break;
      case "confirm":
        this.ui.progress.value = 0.62;
        this.show("Confirming the job…");
        break;
      case "wait":
        this.card.setActivity(undefined);
        this.onWait(p.status, p.jobState);
        break;
    }
  }

  succeeded(result: PrintResult): void {
    this.ui.progress.value = 1;
    this.ui.progress.hidden = true;
    const printingMs = this.printingSince === undefined ? undefined : performance.now() - this.printingSince;
    this.card.finishPrint(true, printingMs);
    this.show("Printed.");
    if (printingMs !== undefined) this.log.info(`Printing phase: ${Math.round(printingMs)} ms.`);
    this.log.info(`Print finished: job ${result.jobId}, ${JSON.stringify(redact(result.jobInfo))}.`);
    if (result.telemetry) this.log.info(`Printer counters: ${JSON.stringify(redact(result.telemetry))}.`);
  }

  /** Returns true when the printer can still print the failed job. */
  failed(e: unknown): boolean {
    const failure = e instanceof PrintFailure ? e : undefined;
    const uncertain = failure?.certainty !== "not-printed";
    const detail = e instanceof Error ? e.message : String(e);
    this.ui.progress.hidden = true;
    this.card.finishPrint(false);
    const verdict = uncertain
      ? "Result unknown: the printer can still print. Check it before you print again."
      : "Nothing was printed. You can try again.";
    this.show(`${verdict} (${detail})`, true);
    this.log.error(`Print failed at stage ${failure?.stage ?? "?"}, ${failure?.certainty ?? "unknown"}: ${detail}`);
    return uncertain;
  }

  private onWait(status: PrinterStatus, jobState?: string): void {
    this.onStatus(status);
    const phase = `${String(status.category)}/${String(status.sub_category)}, job ${jobState ?? "?"}`;
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.log.info(`Print phase: ${phase}, error ${JSON.stringify(status.error)}.`);
    }
    if (status.sub_category === "printing" && this.printingSince === undefined) {
      this.printingSince = performance.now();
      this.card.printing();
    }
    const position = PHASE_PROGRESS[String(status.sub_category)];
    if (position !== undefined) this.ui.progress.value = Math.max(this.ui.progress.value, position);
    this.show("The printer is working. Do not pull the paper.");
  }

  private show(text: string, bad = false): void {
    this.ui.state.className = `state center ${bad ? "bad" : ""}`;
    this.ui.state.textContent = text;
  }
}
