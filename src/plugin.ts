import streamDeck from "@elgato/streamdeck";
import {
  CpuMonitorAction,
  GpuMonitorAction,
  OverviewMonitorAction,
  RamMonitorAction,
} from "./actions/metric-actions.js";
import { telemetryService } from "./services/telemetry-service.js";

streamDeck.logger.setLevel("info");
streamDeck.settings.useLegacySettingsBehavior = true;

streamDeck.actions.registerAction(new CpuMonitorAction());
streamDeck.actions.registerAction(new GpuMonitorAction());
streamDeck.actions.registerAction(new RamMonitorAction());
streamDeck.actions.registerAction(new OverviewMonitorAction());

async function sendTelemetryToPi(): Promise<void> {
  try {
    await streamDeck.ui.sendToPropertyInspector({
      type: "telemetry",
      snapshot: telemetryService.getLatest(),
    });
  } catch {
    // Property Inspector may have closed.
  }
}

streamDeck.ui.onSendToPlugin<{ type: string }>((ev) => {
  if (ev.action.id !== streamDeck.ui.action?.id) return;
  const command = ev.payload?.type;
  if (command === "start-cpu" || command === "stop-cpu" || command === "install-cpu" || command === "remove-cpu") {
    telemetryService.controlCpuReader(command);
  }
});

streamDeck.ui.onDidAppear(async () => {
  telemetryService.start();
  await sendTelemetryToPi();
});

telemetryService.subscribe(() => {
  if (streamDeck.ui.action) {
    void sendTelemetryToPi();
  }
});

await streamDeck.connect();
