import streamDeck, {
  type DidReceiveSettingsEvent,
  type KeyDownEvent,
  SingletonAction,
  type WillAppearEvent,
} from "@elgato/streamdeck";
import {
  loadColor,
  renderMetricSvg,
  renderOverviewSvg,
  tempColor,
  tempToGaugePercent,
} from "../services/gauge-renderer.js";
import { selectGpu } from "../services/gpu.js";
import { telemetryService } from "../services/telemetry-service.js";
import {
  formatTemp,
  type MetricActionSettings,
  nextStyle,
  type OverviewActionSettings,
  type TelemetrySnapshot,
} from "../types.js";

abstract class BaseMetricAction extends SingletonAction<MetricActionSettings> {
  private unsubscribe: (() => void) | null = null;
  protected readonly supportsTempPrimary: boolean = true;

  protected abstract renderForSnapshot(
    snapshot: TelemetrySnapshot,
    settings: MetricActionSettings
  ): string;

  override async onWillAppear(ev: WillAppearEvent<MetricActionSettings>): Promise<void> {
    this.ensureSubscribed();
    await this.renderAction(ev.action, ev.payload.settings, telemetryService.getLatest());
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<MetricActionSettings>): Promise<void> {
    await this.renderAction(ev.action, ev.payload.settings, telemetryService.getLatest());
  }

  override async onKeyDown(ev: KeyDownEvent<MetricActionSettings>): Promise<void> {
    const pressAction = ev.payload.settings.pressAction ?? (this.supportsTempPrimary ? "swapPrimary" : "cycleStyle");
    let updated: MetricActionSettings;

    if (this.supportsTempPrimary && pressAction === "swapPrimary") {
      const nextPrimary = ev.payload.settings.primaryMetric === "temp" ? "percent" : "temp";
      updated = { ...ev.payload.settings, primaryMetric: nextPrimary };
    } else {
      updated = { ...ev.payload.settings, style: nextStyle(ev.payload.settings.style ?? "ring") };
    }

    await ev.action.setSettings(updated);
    await this.renderAction(ev.action, updated, telemetryService.getLatest());
  }

  private ensureSubscribed(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = telemetryService.subscribe((snapshot) => {
      void this.refreshAll(snapshot);
    });
  }

  private async refreshAll(snapshot: TelemetrySnapshot): Promise<void> {
    for (const act of this.actions) {
      try {
        const settings = await act.getSettings();
        await this.renderAction(act, settings, snapshot);
      } catch (err) {
        streamDeck.logger.debug("Failed to refresh metric action:", err);
      }
    }
  }

  private async renderAction(
    act: WillAppearEvent<MetricActionSettings>["action"],
    settings: MetricActionSettings,
    snapshot: TelemetrySnapshot
  ): Promise<void> {
    if (!act.isKey()) return;
    const svg = this.renderForSnapshot(snapshot, settings);
    await act.setImage(svg);
    await act.setTitle("");
  }
}

export class CpuMonitorAction extends BaseMetricAction {
  override readonly manifestId = "com.sysmonitor.gauges.cpu";

  protected override renderForSnapshot(
    snapshot: TelemetrySnapshot,
    settings: MetricActionSettings
  ): string {
    const unit = settings.tempUnit === "F" ? "F" : "C";
    const pct = snapshot.ok ? Math.round(snapshot.cpuPercent) : null;
    const pctText = pct !== null ? `${pct}%` : "--%";
    const tText = formatTemp(snapshot.cpuTempC, unit);
    const tFill = tempToGaugePercent(snapshot.cpuTempC);
    const baseColor = "#38BDF8";
    const isTempPrimary = settings.primaryMetric === "temp";

    if (isTempPrimary) {
      return renderMetricSvg({
        label: settings.title?.trim() || "CPU TEMP",
        primaryText: tText,
        primaryFillPercent: tFill,
        primaryColor: tempColor(snapshot.cpuTempC, baseColor),
        primaryBarLabel: "TEMP",
        secondaryText: pctText,
        secondaryFillPercent: pct,
        secondaryColor: loadColor(pct, baseColor),
        secondaryBarLabel: "LOAD",
        accentColor: baseColor,
        style: settings.style ?? "ring",
        history: telemetryService.getHistory("cpuTemp"),
      });
    }

    return renderMetricSvg({
      label: settings.title?.trim() || "CPU",
      primaryText: pctText,
      primaryFillPercent: pct,
      primaryColor: loadColor(pct, baseColor),
      primaryBarLabel: "LOAD",
      secondaryText: tText,
      secondaryFillPercent: tFill,
      secondaryColor: tempColor(snapshot.cpuTempC, baseColor),
      secondaryBarLabel: "TEMP",
      accentColor: baseColor,
      style: settings.style ?? "ring",
      history: telemetryService.getHistory("cpu"),
    });
  }
}

export class GpuMonitorAction extends BaseMetricAction {
  override readonly manifestId = "com.sysmonitor.gauges.gpu";

  protected override renderForSnapshot(
    snapshot: TelemetrySnapshot,
    settings: MetricActionSettings
  ): string {
    const unit = settings.tempUnit === "F" ? "F" : "C";
    const gpu = selectGpu(snapshot, settings.gpuId);
    const pct = gpu?.gpuPercent == null ? null : Math.round(gpu.gpuPercent);
    const pctText = pct !== null ? `${pct}%` : "--%";
    const tText = formatTemp(gpu?.gpuTempC, unit);
    const tFill = tempToGaugePercent(gpu?.gpuTempC);
    const baseColor = "#76B900";
    const isTempPrimary = settings.primaryMetric === "temp";

    if (isTempPrimary) {
      return renderMetricSvg({
        label: settings.title?.trim() || "GPU TEMP",
        primaryText: tText,
        primaryFillPercent: tFill,
        primaryColor: tempColor(gpu?.gpuTempC, baseColor),
        primaryBarLabel: "TEMP",
        secondaryText: pctText,
        secondaryFillPercent: pct,
        secondaryColor: loadColor(pct, baseColor),
        secondaryBarLabel: "LOAD",
        accentColor: baseColor,
        style: settings.style ?? "ring",
        history: telemetryService.gpuHistory.get(gpu, "temperature"),
      });
    }

    return renderMetricSvg({
      label: settings.title?.trim() || "GPU",
      primaryText: pctText,
      primaryFillPercent: pct,
      primaryColor: loadColor(pct, baseColor),
      primaryBarLabel: "LOAD",
      secondaryText: tText,
      secondaryFillPercent: tFill,
      secondaryColor: tempColor(gpu?.gpuTempC, baseColor),
      secondaryBarLabel: "TEMP",
      accentColor: baseColor,
      style: settings.style ?? "ring",
      history: telemetryService.gpuHistory.get(gpu, "load"),
    });
  }
}

export class RamMonitorAction extends BaseMetricAction {
  override readonly manifestId = "com.sysmonitor.gauges.ram";

  protected override renderForSnapshot(
    snapshot: TelemetrySnapshot,
    settings: MetricActionSettings
  ): string {
    const pct = snapshot.ok ? Math.round(snapshot.ramPercent) : null;
    const pctText = pct !== null ? `${pct}%` : "--%";
    const hasGb = snapshot.ok && snapshot.ramTotalGb > 0;
    const usedGbText = hasGb ? `${snapshot.ramUsedGb.toFixed(1)}G` : "--G";
    const usedTotalText = hasGb
      ? `${snapshot.ramUsedGb.toFixed(1)}/${Math.round(snapshot.ramTotalGb)}G`
      : "-- GB";
    const baseColor = "#C084FC";
    const isGbPrimary = settings.primaryMetric === "temp";

    if (isGbPrimary) {
      return renderMetricSvg({
        label: settings.title?.trim() || "RAM GB",
        primaryText: usedGbText,
        primaryFillPercent: pct,
        primaryColor: loadColor(pct, baseColor),
        primaryBarLabel: "USED",
        secondaryText: pctText,
        secondaryFillPercent: pct,
        secondaryColor: baseColor,
        secondaryBarLabel: "USAGE",
        accentColor: baseColor,
        style: settings.style ?? "ring",
        history: telemetryService.getHistory("ram"),
      });
    }

    return renderMetricSvg({
      label: settings.title?.trim() || "RAM",
      primaryText: pctText,
      primaryFillPercent: pct,
      primaryColor: loadColor(pct, baseColor),
      primaryBarLabel: "USAGE",
      secondaryText: usedTotalText,
      secondaryFillPercent: pct,
      secondaryColor: baseColor,
      secondaryBarLabel: "MEMORY",
      accentColor: baseColor,
      style: settings.style ?? "ring",
      history: telemetryService.getHistory("ram"),
    });
  }
}

export class OverviewMonitorAction extends SingletonAction<OverviewActionSettings> {
  override readonly manifestId = "com.sysmonitor.gauges.overview";
  private unsubscribe: (() => void) | null = null;

  override async onWillAppear(ev: WillAppearEvent<OverviewActionSettings>): Promise<void> {
    if (!this.unsubscribe) {
      this.unsubscribe = telemetryService.subscribe((snapshot) => {
        void this.refreshAll(snapshot);
      });
    }
    await this.renderAction(ev.action, ev.payload.settings, telemetryService.getLatest());
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<OverviewActionSettings>): Promise<void> {
    await this.renderAction(ev.action, ev.payload.settings, telemetryService.getLatest());
  }

  override async onKeyDown(ev: KeyDownEvent<OverviewActionSettings>): Promise<void> {
    const nextUnit = ev.payload.settings.tempUnit === "F" ? "C" : "F";
    const updated: OverviewActionSettings = { ...ev.payload.settings, tempUnit: nextUnit };
    await ev.action.setSettings(updated);
    await this.renderAction(ev.action, updated, telemetryService.getLatest());
  }

  private async refreshAll(snapshot: TelemetrySnapshot): Promise<void> {
    for (const act of this.actions) {
      try {
        const settings = await act.getSettings();
        await this.renderAction(act, settings, snapshot);
      } catch (err) {
        streamDeck.logger.debug("Failed to refresh OverviewMonitorAction:", err);
      }
    }
  }

  private async renderAction(
    act: WillAppearEvent<OverviewActionSettings>["action"],
    settings: OverviewActionSettings,
    snapshot: TelemetrySnapshot
  ): Promise<void> {
    if (!act.isKey()) return;
    const gpu = selectGpu(snapshot, settings.gpuId);
    const svg = renderOverviewSvg({
      cpuPercent: snapshot.cpuPercent,
      cpuTempC: snapshot.cpuTempC,
      gpuPercent: gpu?.gpuPercent,
      gpuTempC: gpu?.gpuTempC,
      ramPercent: snapshot.ramPercent,
      tempUnit: settings.tempUnit === "F" ? "F" : "C",
    });
    await act.setImage(svg);
    await act.setTitle("");
  }
}
