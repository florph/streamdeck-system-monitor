# System Monitor Gauges

Check CPU load, temperatures, NVIDIA GPU activity and memory usage on an Elgato Stream Deck. Put each gauge on its own key or use one key for the whole dashboard. Readings refresh once a second.

![Example CPU ring, GPU history graph, RAM bars and all-in-one dashboard](docs/gauges.svg)

## Install on Windows

1. Open [Releases](../../releases/latest) and download **com.sysmonitor.gauges.streamDeckPlugin** under **Assets**.
2. Double-click the file and accept the installation in Stream Deck.
3. Drag a key from **System Monitor Gauges** onto your deck. Select the key to choose a ring, a graph or bars.

Requires Windows 10 or 11 on x64 and Stream Deck 6.5 or newer. Both Windows helpers include their .NET runtime. GPU readings use NVIDIA's NVML library and require a compatible NVIDIA driver.

| Key | What it shows | Default press |
| --- | --- | --- |
| CPU Gauge | Usage and temperature | Swap the main reading |
| GPU Gauge | NVIDIA GPU usage and temperature | Swap the main reading |
| RAM Gauge | Memory usage in percent and gigabytes | Swap the main reading |
| All-in-One Dashboard | All three usage bars and both temperatures | Toggle °C and °F |

## Enable CPU temperature

Select the CPU key in the Stream Deck app. **Start once** runs the built-in reader for this session. **Enable auto-start** asks Windows for administrator approval once and starts the reader whenever the plugin loads. The signed-in account must be a Windows administrator for auto-start.

The built-in reader uses LibreHardwareMonitor and the bundled HAWK kernel driver. The helper executables are unsigned, so Windows may display an unknown publisher warning. Review the source and the release checksum before granting access. Stream Deck itself can run with normal permissions.

Auto-start copies the CPU reader to a protected folder under Program Files and creates an on-demand Windows task for the signed-in user. The plugin requests the task when it starts. **Stop for now** pauses monitoring until the next launch. **Disable auto-start** removes the task and installed reader after administrator approval. Do this before uninstalling the plugin or replacing the installed reader with a newer version.

If you already run HWiNFO with Shared Memory Support enabled or Core Temp, the plugin can also read those sensors. Neither application is required for the built-in reader. **CPU Temp Source** identifies the selected provider. A missing or unsupported sensor displays `--°`. CPU usage and RAM monitoring work independently.

## Build and test

Use Node.js 22, npm and the .NET 10 SDK. The Windows x64 helpers can be cross-compiled.

```sh
npm ci
npm run typecheck
npm run package
npm test
```

The Elgato CLI validates and packages the plugin. The installer is written to `dist/com.sysmonitor.gauges.streamDeckPlugin`. The tests check the packaged files, settings panels, sensor selection, sample transport and automatic startup configuration. Physical sensor readings, Windows elevation and scheduled task execution require Windows hardware to verify.

See [third-party notices](com.sysmonitor.gauges.sdPlugin/THIRD-PARTY-NOTICES.txt) for the bundled components and their licenses.
