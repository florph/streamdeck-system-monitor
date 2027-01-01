# Changelog

## Unreleased

Robustness and quality fixes for System Monitor Gauges v1.4.0. Package and manifest versions stay at 1.4.0 until the next release.

- All-in-One Dashboard honours helper failure and shows `--%` instead of `0%` or stale CPU/RAM values.
- Telemetry marks data stale and restarts the helper if snapshots stop for about 4 seconds.
- Incomplete helper snapshots are rejected after JSON parsing. Malformed lines are still skipped.
- CPU reader commands are queued while the helper is restarting and flushed when stdin is writable again. A backpressured `write()` is treated as sent so a command is not written twice.
- GPU re-enumeration keeps the existing NVML session when the original DXGI adapter ids match the newly enumerated set.
- Auto-start detects a plugin/Program Files reader mismatch and asks the user to disable and re-enable auto-start. A leftover Program Files folder from a failed install can be recovered without weakening the existing security checks.
- GPU adapters are re-enumerated every 5 seconds. Multiple NVIDIA GPUs are matched to NVML by PCI address. VRAM is shown on the GPU gauge and inspector.
- Action settings are cached from appear, settings updates and key presses instead of calling `getSettings()` on every 1 Hz tick.
- Added unit tests, GitHub Actions CI, and this changelog. CI runs on pull requests and pushes to main. Unit tests import compiled modules through `file:` URLs so they run on Windows.
- Refreshed the CPU reader NuGet lock for the current .NET 10 ILLink package so locked restore still works.

Helpers remain unsigned. Live sensors, UAC, auto-start, GPU hot-plug and multi-GPU behaviour still need a Windows hardware check.
