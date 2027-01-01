# System Monitor Gauges

Check CPU load, temperatures, AMD, Intel or NVIDIA GPU activity and memory usage on an Elgato Stream Deck. Put each gauge on its own key or use one key for the whole dashboard. Readings refresh once a second.

![Example CPU ring, GPU history graph, RAM bars and all-in-one dashboard](docs/gauges.svg)

## Install on Windows

1. Open [Releases](../../releases/latest) and download **com.sysmonitor.gauges.streamDeckPlugin** under **Assets**.
2. Double-click the file and accept the installation in Stream Deck.
3. Drag a key from **System Monitor Gauges** onto your deck. Select the key to choose a ring, a graph or bars.

Requires Windows 10 or 11 on x64 and Stream Deck 6.5 or newer. Both Windows helpers include their .NET runtime.

| Key | What it shows | Default press |
| --- | --- | --- |
| CPU Gauge | Usage and temperature | Swap the main reading |
| GPU Gauge | Selected GPU usage and temperature when available | Swap the main reading |
| RAM Gauge | Memory usage in percent and gigabytes | Swap the main reading |
| All-in-One Dashboard | All three usage bars and both temperatures | Toggle °C and °F |

## Choose a graphics card

Select **GPU Gauge** or **All-in-One Dashboard** and open **Graphics card**. **Automatic** prefers the GPU with the most dedicated video memory among adapters reporting usage. You can choose a different GPU for each key, including two separate keys for integrated and discrete graphics. Graphs keep a separate history for each adapter.

The plugin reads AMD Radeon, Intel Arc, Intel integrated graphics and NVIDIA cards through the Windows graphics driver. It also uses NVML when one NVIDIA GPU is installed. GPU monitoring needs no separate monitoring app and runs independently of the optional CPU reader.

- Windows reports the busiest GPU engine, so percentages can differ from vendor utilities.
- A driver may report usage without temperature, especially on integrated graphics. Missing readings show `--%` or `--°`.
- Restart the plugin after adding or removing a GPU or updating the driver. If a saved card is missing, select another card or **Automatic**.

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

The Elgato CLI validates and packages the plugin. The installer and its SHA-256 checksum are written to `dist/`. The tests check the packaged files, settings panels, sensor selection, sample transport and automatic startup configuration. Physical sensor readings, Windows elevation and scheduled task execution require Windows hardware to verify.

## Licence and credits

The original code, artwork and documentation for System Monitor Gauges are
available under the [MIT licence](LICENSE). You can use, change, share or sell
copies if you keep the copyright and permission notice. I built this plugin
with AI assistance as a free alternative to paid monitoring plugins.

Third-party components keep their own licences. See the
[notices and source links](com.sysmonitor.gauges.sdPlugin/THIRD-PARTY-NOTICES.txt)
and [additional licences and module source](com.sysmonitor.gauges.sdPlugin/licenses).
The installer includes these materials along with a copy of the MIT licence.
This is an independent community project.

### Redistributing a build

Keep the notices and licence files with the installer. LibreHardwareMonitor
and BlackSharp are used under MPL 2.0. If you modify their covered files,
make the corresponding source available under the MPL and update the links.

LibreHardwareMonitor also embeds PawnIO modules even when HAWK is selected.
The [module source archive](com.sysmonitor.gauges.sdPlugin/licenses/PawnIO.Modules-0.2.11-source.zip)
contains the 14 corresponding modules, headers and upstream compilation workflow.
The [upstream compiler](https://github.com/namazso/PawnIO.Modules/tree/52a7e536dff3e53c96917a28caac5e0fa6510696/_pawn)
is a separate build tool. To use a rebuilt library, replace the
LibreHardwareMonitorLib package reference in the CPU helper with your own
build, refresh its NuGet lock file and run the packaging steps above.
Review the notices and module sources whenever dependencies change.
