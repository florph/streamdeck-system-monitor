import type { GpuReading, TelemetrySnapshot } from "../types.js";

export const SNAPSHOT_STALE_MS = 4000;
export const WATCHDOG_INTERVAL_MS = 1000;
export const RESTART_DELAY_MS = 2000;

const CPU_TEMP_SOURCES = new Set(["builtin", "hwinfo", "coretemp", "unavailable"]);
const CPU_READER_STATES = new Set([
  "installing",
  "removing",
  "account",
  "setupFailed",
  "off",
  "starting",
  "active",
  "declined",
  "unsupported",
  "failed",
]);

export const EMPTY_SNAPSHOT: TelemetrySnapshot = {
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
  gpus: [],
};

export function staleSnapshot(previous: TelemetrySnapshot = EMPTY_SNAPSHOT, error?: string): TelemetrySnapshot {
  return {
    ...EMPTY_SNAPSHOT,
    error: error ?? previous.error,
    cpuAutoStart: previous.cpuAutoStart,
    cpuReaderOutdated: previous.cpuReaderOutdated,
    cpuReaderState: "off",
    cpuTempC: null,
    cpuTempLabel: undefined,
    cpuTempSource: "unavailable",
    cpuPercent: 0,
    ramPercent: 0,
    ramUsedGb: 0,
    ramTotalGb: 0,
    gpuPercent: null,
    gpuTempC: null,
    gpuVramPercent: null,
    gpuName: null,
    gpus: [],
    ok: false,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOptionalFiniteNumber(value: unknown): boolean {
  return value === undefined || value === null || isFiniteNumber(value);
}

function isGpuReading(value: unknown): value is GpuReading {
  if (!value || typeof value !== "object") return false;
  const gpu = value as Record<string, unknown>;
  return typeof gpu.id === "string" && gpu.id.length > 0
    && typeof gpu.name === "string"
    && isOptionalFiniteNumber(gpu.gpuPercent)
    && isOptionalFiniteNumber(gpu.gpuTempC)
    && isOptionalFiniteNumber(gpu.gpuVramPercent);
}

export function parseSnapshot(value: unknown): TelemetrySnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const snap = value as Record<string, unknown>;
  if (typeof snap.ok !== "boolean") return null;
  if (!isFiniteNumber(snap.cpuPercent) || !isFiniteNumber(snap.ramPercent)
    || !isFiniteNumber(snap.ramUsedGb) || !isFiniteNumber(snap.ramTotalGb)) {
    return null;
  }
  if (typeof snap.cpuTempSource !== "string" || !CPU_TEMP_SOURCES.has(snap.cpuTempSource)) return null;
  if (!isOptionalFiniteNumber(snap.cpuTempC) || !isOptionalFiniteNumber(snap.gpuPercent)
    || !isOptionalFiniteNumber(snap.gpuTempC) || !isOptionalFiniteNumber(snap.gpuVramPercent)) {
    return null;
  }
  if (snap.gpuName !== undefined && snap.gpuName !== null && typeof snap.gpuName !== "string") return null;
  if (snap.error !== undefined && typeof snap.error !== "string") return null;
  if (snap.cpuTempLabel !== undefined && typeof snap.cpuTempLabel !== "string") return null;
  if (snap.cpuAutoStart !== undefined && typeof snap.cpuAutoStart !== "boolean") return null;
  if (snap.cpuReaderOutdated !== undefined && typeof snap.cpuReaderOutdated !== "boolean") return null;
  if (snap.cpuReaderState !== undefined
    && (typeof snap.cpuReaderState !== "string" || !CPU_READER_STATES.has(snap.cpuReaderState))) {
    return null;
  }
  if (snap.gpus !== undefined) {
    if (!Array.isArray(snap.gpus) || !snap.gpus.every(isGpuReading)) return null;
  }
  return snap as TelemetrySnapshot;
}

export function parseSnapshotLine(line: string): TelemetrySnapshot | null {
  try {
    return parseSnapshot(JSON.parse(line) as unknown);
  } catch {
    return null;
  }
}

export function isSnapshotStale(lastValidAt: number, now: number, staleMs = SNAPSHOT_STALE_MS): boolean {
  return lastValidAt > 0 && now - lastValidAt >= staleMs;
}
