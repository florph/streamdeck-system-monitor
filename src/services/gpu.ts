import type { GpuReading, TelemetrySnapshot } from "../types.js";

export function selectGpu(snapshot: TelemetrySnapshot, id?: string): GpuReading | undefined {
  if (!snapshot.ok) return undefined;
  // A missing pinned card must not silently display another card's measurements.
  return id ? snapshot.gpus?.find(gpu => gpu.id === id) : snapshot.gpus?.[0];
}

type Series = { load: number[]; temperature: number[] };

export class GpuHistory {
  private readonly samples = new Map<string, Series>();

  update(snapshot: TelemetrySnapshot): void {
    const devices = snapshot.ok ? snapshot.gpus ?? [] : [];
    for (const id of this.samples.keys()) {
      if (!devices.some(gpu => gpu.id === id)) this.samples.delete(id);
    }
    for (const gpu of devices) {
      const series = this.samples.get(gpu.id) ?? { load: [], temperature: [] };
      this.append(series.load, gpu.gpuPercent);
      this.append(series.temperature, gpu.gpuTempC == null ? null : (gpu.gpuTempC - 20) * 1.25);
      this.samples.set(gpu.id, series);
    }
  }

  get(gpu: GpuReading | undefined, metric: keyof Series): number[] {
    return gpu ? this.samples.get(gpu.id)?.[metric] ?? [] : [];
  }

  private append(values: number[], value: number | null | undefined): void {
    if (value == null || !Number.isFinite(value)) {
      values.length = 0;
      return;
    }
    values.push(Math.max(0, Math.min(100, value)));
    if (values.length > 30) values.shift();
  }
}
