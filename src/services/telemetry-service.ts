import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import streamDeck from "@elgato/streamdeck";
import type { TelemetrySnapshot } from "../types.js";

const HISTORY_LENGTH = 30;

type Listener = (snapshot: TelemetrySnapshot) => void;

class TelemetryService {
  private child: ChildProcess | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<Listener>();
  private latest: TelemetrySnapshot = {
    ok: false,
    cpuPercent: 0,
    cpuTempC: null,
    cpuTempSource: "unavailable",
    gpuPercent: null,
    gpuTempC: null,
    gpuVramPercent: null,
    gpuName: null,
    ramPercent: 0,
    ramUsedGb: 0,
    ramTotalGb: 0,
  };

  private cpuHistory: number[] = [];
  private cpuTempHistory: number[] = [];
  private gpuHistory: number[] = [];
  private gpuTempHistory: number[] = [];
  private ramHistory: number[] = [];

  public getLatest(): TelemetrySnapshot {
    return this.latest;
  }

  public getHistory(metric: "cpu" | "cpuTemp" | "gpu" | "gpuTemp" | "ram"): number[] {
    if (metric === "cpu") return this.cpuHistory;
    if (metric === "cpuTemp") return this.cpuTempHistory;
    if (metric === "gpu") return this.gpuHistory;
    if (metric === "gpuTemp") return this.gpuTempHistory;
    return this.ramHistory;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  }

  public controlCpuReader(command: "start-cpu" | "stop-cpu" | "install-cpu" | "remove-cpu"): void {
    const input = this.child?.stdin;
    if (input?.writable) input.write(command + "\n");
  }

  public start(): void {
    if (this.child) return;

    if (process.platform !== "win32") {
      this.latest = {
        ...this.latest,
        ok: false,
        error: "System Monitor requires Windows.",
      };
      this.notify();
      return;
    }

    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const helperPath = path.join(currentDir, "SysMonitorHelper.exe");
    if (!existsSync(helperPath)) {
      this.latest = {
        ...this.latest,
        ok: false,
        error: `SysMonitorHelper.exe not found at ${helperPath}`,
      };
      streamDeck.logger.error(this.latest.error);
      this.notify();
      return;
    }

    try {
      const child = spawn(helperPath, ["--stream", "--interval", "1000", "--controls"], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.child = child;
      child.stdin.on("error", (err) => streamDeck.logger.warn("Sensor controls unavailable:", err));

      const rl = createInterface({ input: child.stdout });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as TelemetrySnapshot;
          if (parsed.cpuTempSource !== this.latest.cpuTempSource ||
              parsed.cpuTempLabel !== this.latest.cpuTempLabel || !Number.isFinite(parsed.cpuTempC)) {
            this.cpuTempHistory.length = 0;
          }
          this.latest = parsed;
          if (parsed.ok) {
            this.pushHistory(this.cpuHistory, parsed.cpuPercent ?? 0);
            if (Number.isFinite(parsed.cpuTempC)) {
              this.pushHistory(this.cpuTempHistory, this.tempToScale(parsed.cpuTempC));
            }
            this.pushHistory(this.gpuHistory, parsed.gpuPercent ?? 0);
            this.pushHistory(this.gpuTempHistory, this.tempToScale(parsed.gpuTempC));
            this.pushHistory(this.ramHistory, parsed.ramPercent ?? 0);
          }
          this.notify();
        } catch (err) {
          streamDeck.logger.warn("Invalid telemetry JSON:", err);
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        const msg = chunk.toString("utf8").trim();
        if (msg) {
          streamDeck.logger.error("SysMonitorHelper stderr:", msg);
        }
      });

      child.on("exit", (code) => {
        rl.close();
        if (this.child !== child) return;
        this.child = null;
        this.cpuTempHistory.length = 0;
        this.latest = { ...this.latest, ok: false, cpuTempC: null, cpuTempLabel: undefined, cpuReaderState: "off", cpuTempSource: "unavailable" };
        this.notify();
        if (this.listeners.size > 0) {
          streamDeck.logger.warn(`SysMonitorHelper exited with code ${code}, restarting in 2s...`);
          this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            if (this.listeners.size > 0) {
              this.start();
            }
          }, 2000);
        }
      });
    } catch (err) {
      streamDeck.logger.error("Failed to spawn SysMonitorHelper:", err);
    }
  }

  public stop(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      this.child.kill();
      this.child = null;
    }
  }

  private tempToScale(tempC: number | null | undefined): number {
    if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) return 0;
    return Math.max(0, Math.min(100, ((tempC - 20) / 80) * 100));
  }

  private pushHistory(arr: number[], value: number): void {
    arr.push(Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0)));
    if (arr.length > HISTORY_LENGTH) {
      arr.shift();
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.latest);
      } catch (err) {
        streamDeck.logger.error("Telemetry listener error:", err);
      }
    }
  }
}

export const telemetryService = new TelemetryService();
