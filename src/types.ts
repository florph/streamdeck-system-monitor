import type { JsonObject } from "@elgato/utils";

export type VisualStyle = "ring" | "graph" | "bars";
export type TempUnit = "C" | "F";
export type PrimaryMetric = "percent" | "temp";
export type KeyPressAction = "swapPrimary" | "cycleStyle";

export type GpuReading = {
  id: string;
  name: string;
  gpuPercent?: number | null;
  gpuTempC?: number | null;
  gpuVramPercent?: number | null;
};

export type TelemetrySnapshot = {
  gpus?: GpuReading[];
  ok: boolean;
  error?: string;
  cpuPercent: number;
  cpuTempC?: number | null;
  cpuAutoStart?: boolean;
  cpuReaderOutdated?: boolean;
  cpuReaderState?: "installing" | "removing" | "account" | "setupFailed" | "off" | "starting" | "active" | "declined" | "unsupported" | "failed";
  cpuTempSource: "builtin" | "hwinfo" | "coretemp" | "unavailable";
  cpuTempLabel?: string;
  gpuPercent?: number | null;
  gpuTempC?: number | null;
  gpuVramPercent?: number | null;
  gpuName?: string | null;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
};

export type MetricActionSettings = JsonObject & {
  gpuId?: string;
  style?: VisualStyle;
  primaryMetric?: PrimaryMetric;
  pressAction?: KeyPressAction;
  tempUnit?: TempUnit;
  title?: string;
};

export type OverviewActionSettings = JsonObject & {
  gpuId?: string;
  tempUnit?: TempUnit;
};

export function formatTemp(tempC: number | null | undefined, unit: TempUnit = "C"): string {
  if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) {
    return "--°";
  }
  if (unit === "F") {
    return `${Math.round((tempC * 9) / 5 + 32)}°F`;
  }
  return `${Math.round(tempC)}°C`;
}

export function nextStyle(current?: VisualStyle): VisualStyle {
  if (current === "graph") return "bars";
  if (current === "bars") return "ring";
  return "graph";
}
