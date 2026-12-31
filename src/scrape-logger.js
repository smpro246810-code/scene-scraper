import fs from "node:fs";
import path from "node:path";

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export class ScrapeLogger {
  constructor({ logDir = "reports", startedAt = new Date() } = {}) {
    this.startedAt = startedAt;
    this.rows = [];
    this.runDir = path.resolve(logDir);
    fs.mkdirSync(this.runDir, { recursive: true });

    const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
    this.baseName = `scrape-${stamp}`;
    this.txtPath = path.join(this.runDir, `${this.baseName}.txt`);
    this.csvPath = path.join(this.runDir, `${this.baseName}.csv`);
    this.logPath = path.join(this.runDir, `${this.baseName}.log`);
    fs.writeFileSync(this.logPath, "", "utf8");
    this.originalConsole = null;
  }

  startConsoleCapture() {
    this.originalConsole = {
      log: console.log,
      warn: console.warn,
      error: console.error,
    };

    const append = (level, args) => {
      const message = args
        .map((value) => {
          if (typeof value === "string") return value;
          try {
            return JSON.stringify(value);
          } catch {
            return String(value);
          }
        })
        .join(" ");
      fs.appendFileSync(
        this.logPath,
        `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}\n`,
        "utf8",
      );
    };

    console.log = (...args) => append("log", args);
    console.warn = (...args) => append("warn", args);
    console.error = (...args) => append("error", args);
  }

  stopConsoleCapture() {
    if (!this.originalConsole) return;
    console.log = this.originalConsole.log;
    console.warn = this.originalConsole.warn;
    console.error = this.originalConsole.error;
    this.originalConsole = null;
  }

  addRow(row) {
    this.rows.push({
      timestamp: new Date().toISOString(),
      sceneId: row.sceneId ?? "",
      sourceUrl: row.sourceUrl ?? "",
      title: row.title ?? "",
      performer: row.performer ?? "",
      status: row.status ?? "error",
      action: row.action ?? "",
      missingFields: row.missingFields ?? [],
      scrapeErrors: row.scrapeErrors ?? [],
      saveErrors: row.saveErrors ?? [],
      details: row.details ?? "",
    });
  }

  finalize(summary = {}) {
    this.stopConsoleCapture();
    const csvColumns = [
      "timestamp",
      "sceneId",
      "sourceUrl",
      "title",
      "performer",
      "status",
      "action",
      "missingFields",
      "scrapeErrors",
      "saveErrors",
      "details",
    ];
    const csvRows = [csvColumns.join(",")];
    for (const row of this.rows) {
      csvRows.push(
        csvColumns
          .map((column) =>
            csvEscape(Array.isArray(row[column]) ? row[column].join("; ") : row[column]),
          )
          .join(","),
      );
    }
    fs.writeFileSync(this.csvPath, `${csvRows.join("\n")}\n`, "utf8");

    const successful = this.rows.filter((row) => row.status === "saved").length;
    const failed = this.rows.length - successful;
    const lines = [
      "Scene Scrape Report",
      `Started: ${this.startedAt.toISOString()}`,
      `Finished: ${new Date().toISOString()}`,
      `Mode: ${summary.mode ?? "unknown"}`,
      `Target: ${summary.target ?? ""}`,
      `Scenes recorded: ${this.rows.length}`,
      `Scenes saved: ${successful}`,
      `Scenes failed/skipped: ${failed}`,
      `Include video stills: ${summary.includeVideoStills ? "yes" : "no"}`,
      `Detailed log: ${this.logPath}`,
      `CSV report: ${this.csvPath}`,
      "",
    ];

    for (const [index, row] of this.rows.entries()) {
      lines.push(`[${index + 1}] ${row.status.toUpperCase()} - ${row.title || "(untitled)"}`);
      lines.push(`Scene ID: ${row.sceneId || "(missing)"}`);
      lines.push(`Source URL: ${row.sourceUrl || "(missing)"}`);
      lines.push(`Performer: ${row.performer || "(missing)"}`);
      if (row.action) lines.push(`Database action: ${row.action}`);
      lines.push(
        `Missing fields: ${row.missingFields.length ? row.missingFields.join(", ") : "none"}`,
      );
      lines.push(
        `Scrape errors: ${row.scrapeErrors.length ? row.scrapeErrors.join(" | ") : "none"}`,
      );
      lines.push(`Save errors: ${row.saveErrors.length ? row.saveErrors.join(" | ") : "none"}`);
      if (row.details) lines.push(`Details: ${row.details}`);
      lines.push("");
    }

    fs.writeFileSync(this.txtPath, `${lines.join("\n")}\n`, "utf8");
    return { txtPath: this.txtPath, csvPath: this.csvPath };
  }

  logSaved() {}
}
