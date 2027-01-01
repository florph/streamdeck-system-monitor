import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import streamDeck from "@elgato/streamdeck";
import { CpuCommandQueue, type CpuReaderCommand } from "./cpu-commands.js";
import { GpuHistory } from "./gpu.js";
import {
  EMPTY_SNAPSHOT,
  RESTART_DELAY_MS,
  SNAPSHOT_STALE_MS,
  WATCHDOG_INTERVAL_MS,
  isSnapshotStale,
  parseSnapshotLine,
  staleSnapshot,
} from "./snapshot.js";
import type { TelemetrySnapshot } from "../types.js";

const HISTORY_LENGTH = 30;

type Listener = (snapshot: TelemetrySnapshot) => void;

export type TelemetryServiceOptions = {
  platform?: NodeJS.Platform;
  helperPath?: string;
  helperExists?: (path: string) => boolean;
  spawnHelper?: (helperPath: string) => ChildProcess;
  now?: () => number;
  staleMs?: number;
  watchdogIntervalMs?: number;
  restartDelayMs?: number;
  log?: {
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
  };
};

function defaultHelperPath(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "SysMonitorHelper.exe");
}

function defaultSpawn(helperPath: string): ChildProcess {
  return spawn(helperPath, ["--stream", "--interval", "1000", "--controls"], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

export class TelemetryService {
  private child: ChildProcess | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<Listener>();
  private latest: TelemetrySnapshot = { ...EMPTY_SNAPSHOT };
  private lastValidAt = 0;
  private generation = 0;
  private starting = false;
  private readonly commands = new CpuCommandQueue();

  private cpuHistory: number[] = [];
  private cpuTempHistory: number[] = [];
  readonly gpuHistory = new GpuHistory();
  private ramHistory: number[] = [];

  private readonly platform: NodeJS.Platform;
  private readonly helperPath: string;
  private readonly helperExists: (path: string) => boolean;
  private readonly spawnHelper: (helperPath: string) => ChildProcess;
  private readonly now: () => number;
  private readonly staleMs: number;
  private readonly watchdogIntervalMs: number;
  private readonly restartDelayMs: number;
  private readonly log: NonNullable<TelemetryServiceOptions["log"]>;

  constructor(options: TelemetryServiceOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.helperPath = options.helperPath ?? defaultHelperPath();
    this.helperExists = options.helperExists ?? existsSync;
    this.spawnHelper = options.spawnHelper ?? defaultSpawn;
    this.now = options.now ?? Date.now;
    this.staleMs = options.staleMs ?? SNAPSHOT_STALE_MS;
    this.watchdogIntervalMs = options.watchdogIntervalMs ?? WATCHDOG_INTERVAL_MS;
    this.restartDelayMs = options.restartDelayMs ?? RESTART_DELAY_MS;
    this.log = options.log ?? {
      warn: (...args) => streamDeck.logger.warn(...args),
      error: (...args) => streamDeck.logger.error(...args),
    };
  }

  public getLatest(): TelemetrySnapshot {
    return this.latest;
  }

  public getHistory(metric: "cpu" | "cpuTemp" | "ram"): number[] {
    if (metric === "cpu") return this.cpuHistory;
    if (metric === "cpuTemp") return this.cpuTempHistory;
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

  public controlCpuReader(command: CpuReaderCommand): void {
    this.commands.enqueue(command);
    this.flushCommands();
  }

  public start(): void {
    if (this.child || this.starting) return;

    if (this.platform !== "win32") {
      this.latest = staleSnapshot(this.latest, "System Monitor requires Windows.");
      this.notify();
      return;
    }

    if (!this.helperExists(this.helperPath)) {
      this.latest = staleSnapshot(this.latest, `SysMonitorHelper.exe not found at ${this.helperPath}`);
      this.log.error(this.latest.error);
      this.notify();
      return;
    }

    this.starting = true;
    const generation = ++this.generation;
    try {
      const child = this.spawnHelper(this.helperPath);
      this.child = child;
      this.lastValidAt = this.now();
      child.stdin?.on("error", (err) => this.log.warn("Sensor controls unavailable:", err));
      child.stdin?.on("drain", () => this.flushCommands());
      this.flushCommands();
      this.startWatchdog(generation);

      if (!child.stdout) {
        this.log.error("SysMonitorHelper stdout is unavailable");
        child.kill();
        return;
      }

      const rl = createInterface({ input: child.stdout });
      rl.on("line", (line) => {
        if (this.child !== child || generation !== this.generation) return;
        const trimmed = line.trim();
        if (!trimmed) return;
        const parsed = parseSnapshotLine(trimmed);
        if (!parsed) {
          this.log.warn("Invalid telemetry JSON");
          return;
        }
        if (parsed.cpuTempSource !== this.latest.cpuTempSource ||
            parsed.cpuTempLabel !== this.latest.cpuTempLabel || !Number.isFinite(parsed.cpuTempC)) {
          this.cpuTempHistory.length = 0;
        }
        this.gpuHistory.update(parsed);
        this.latest = parsed;
        this.lastValidAt = this.now();
        if (parsed.ok) {
          this.pushHistory(this.cpuHistory, parsed.cpuPercent ?? 0);
          if (Number.isFinite(parsed.cpuTempC)) {
            this.pushHistory(this.cpuTempHistory, this.tempToScale(parsed.cpuTempC));
          }
          this.pushHistory(this.ramHistory, parsed.ramPercent ?? 0);
        } else {
          this.clearUsageHistory();
        }
        this.notify();
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const msg = chunk.toString("utf8").trim();
        if (msg) {
          this.log.error("SysMonitorHelper stderr:", msg);
        }
      });

      child.on("exit", (code) => {
        rl.close();
        if (this.child !== child || generation !== this.generation) return;
        this.child = null;
        this.clearWatchdog();
        this.markStale();
        this.notify();
        if (this.listeners.size > 0) {
          this.log.warn(`SysMonitorHelper exited with code ${code}, restarting in ${this.restartDelayMs}ms...`);
          this.scheduleRestart();
        }
      });
    } catch (err) {
      this.child = null;
      this.log.error("Failed to spawn SysMonitorHelper:", err);
      this.markStale();
      this.notify();
      if (this.listeners.size > 0) this.scheduleRestart();
    } finally {
      this.starting = false;
    }
  }

  public stop(): void {
    this.generation += 1;
    this.clearRestartTimer();
    this.clearWatchdog();
    this.commands.clear();
    if (this.child) {
      const child = this.child;
      this.child = null;
      child.kill();
    }
  }

  private flushCommands(): void {
    const input = this.child?.stdin;
    this.commands.flush((command) => {
      if (!input?.writable) return false;
      // write() returning false means the chunk was accepted; wait for drain
      // before sending more, but do not leave this command queued.
      input.write(command + "\n");
      return true;
    });
  }

  private startWatchdog(generation: number): void {
    this.clearWatchdog();
    this.watchdogTimer = setInterval(() => {
      if (generation !== this.generation || !this.child) return;
      if (!isSnapshotStale(this.lastValidAt, this.now(), this.staleMs)) return;
      this.log.warn("SysMonitorHelper stopped writing snapshots, restarting...");
      this.markStale();
      this.notify();
      const hung = this.child;
      hung.kill();
    }, this.watchdogIntervalMs);
  }

  private scheduleRestart(): void {
    if (this.restartTimer || this.listeners.size === 0) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.listeners.size > 0) {
        this.start();
      }
    }, this.restartDelayMs);
  }

  private markStale(): void {
    this.cpuTempHistory.length = 0;
    this.clearUsageHistory();
    this.latest = staleSnapshot(this.latest);
    this.gpuHistory.update(this.latest);
    this.lastValidAt = 0;
  }

  private clearUsageHistory(): void {
    this.cpuHistory.length = 0;
    this.ramHistory.length = 0;
  }

  private clearRestartTimer(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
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
        this.log.error("Telemetry listener error:", err);
      }
    }
  }
}

export const telemetryService = new TelemetryService();
