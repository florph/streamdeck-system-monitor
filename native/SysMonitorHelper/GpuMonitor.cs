using System.Diagnostics;
using static SysMonitorHelper.WindowsGpu;

namespace SysMonitorHelper;

internal sealed record GpuReading(string Id, string Name, double? GpuPercent, double? GpuTempC, double? GpuVramPercent);

internal sealed class EngineUsage(int count)
{
    private readonly long?[] previous = new long?[count];
    private long? lastTime;

    // Each node has a cumulative running time in 100 ns ticks. Parallel engines
    // overlap, so report the busiest engine, as Windows Task Manager does.
    public double? Sample(long now, ReadOnlySpan<long?> running)
    {
        long elapsed = now - (lastTime ?? now);
        lastTime = now;
        double? peak = null;
        for (int i = 0; i < previous.Length; i++)
        {
            if (elapsed > 0 && previous[i] is long before && running[i] is long after && after >= before)
                peak = Math.Max(peak ?? 0, 100.0 * (after - before) / elapsed);
            previous[i] = running[i];
        }
        return peak.HasValue ? Math.Round(Math.Min(100, peak.Value), 1) : null;
    }
}

internal sealed class GpuMonitor : IDisposable
{
    private readonly List<Adapter> adapters = [];
    private readonly NvmlGpuSensor? nvml;

    public GpuMonitor()
    {
        try
        {
            var devices = Enumerate();
            for (int i = 0; i < devices.Count; i++)
            {
                try { adapters.Add(new Adapter(devices[i], i)); }
                catch (Exception ex) { Console.Error.WriteLine($"GPU {i} unavailable: {ex.Message}"); }
            }
        }
        catch (Exception ex) { Console.Error.WriteLine($"GPU enumeration unavailable: {ex.Message}"); }

        // The NVML reader targets device zero. Never pair that device with an
        // arbitrary DXGI adapter on machines with multiple NVIDIA GPUs.
        int nvidiaCount = adapters.Count(a => a.Nvidia);
        if (nvidiaCount <= 1)
        {
            try { nvml = NvmlGpuSensor.TryCreate(); }
            catch (Exception ex) { Console.Error.WriteLine($"NVML unavailable: {ex.Message}"); }
        }
        if (nvml != null && nvidiaCount == 0) adapters.Add(new Adapter(nvml.GpuName));
    }

    public GpuReading[] Read()
    {
        var readings = new List<(GpuReading Value, ulong Dedicated)>();
        foreach (var adapter in adapters)
        {
            try { readings.Add((adapter.Read(adapter.Nvidia ? nvml : null), adapter.VideoBytes)); }
            catch (Exception) { readings.Add((new(adapter.Id, adapter.Name, null, null, null), adapter.VideoBytes)); }
        }
        return Order(readings);
    }

    internal static GpuReading[] Order(IEnumerable<(GpuReading Value, ulong Dedicated)> readings) =>
        readings.OrderByDescending(r => r.Value.GpuPercent.HasValue)
            .ThenByDescending(r => r.Dedicated)
            .ThenByDescending(r => r.Value.GpuTempC.HasValue)
            .Select(r => r.Value).ToArray();

    internal static double? Temperature(uint tenths) => tenths is > 0 and <= 1500 ? tenths / 10.0 : null;

    public void Dispose()
    {
        foreach (var adapter in adapters) adapter.Dispose();
        nvml?.Dispose();
    }

    private sealed class Adapter : IDisposable
    {
        private readonly Luid luid;
        private uint handle;
        private readonly uint segments;
        private readonly long?[] times = [];
        private readonly EngineUsage usage = new(0);
        public string Id { get; }
        public string Name { get; }
        public bool Nvidia { get; }
        public ulong VideoBytes { get; }

        public Adapter(string? name)
        {
            Id = "nvml-0";
            Name = name ?? "NVIDIA GPU";
            Nvidia = true;
        }

        public Adapter(Description device, int index)
        {
            luid = device.Id;
            Nvidia = device.Vendor == NvidiaVendor;
            VideoBytes = device.VideoBytes;
            Name = WindowsGpu.Name(device);
            var open = new OpenAdapter { Id = luid };
            if (D3DKMTOpenAdapterFromLuid(ref open) == 0) handle = open.Handle;
            try
            {
                var address = Query(handle, InfoType.AdapterAddress, out Address pci)
                    ? $"{pci.Bus:x2}:{pci.Device:x2}.{pci.Function}" : $"index-{index}";
                Id = $"{device.Vendor:x4}-{device.Device:x4}-{device.Subsystem:x8}-{address}";
                if (Stats(luid, StatType.Adapter, 0, out var stats))
                {
                    segments = Math.Min(stats.Segments, 256u);
                    times = new long?[Math.Min(stats.Nodes, 256u)];
                    usage = new EngineUsage(times.Length);
                    ReadLoad();
                }
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        private double? ReadLoad()
        {
            for (uint i = 0; i < times.Length; i++)
                times[i] = Stats(luid, StatType.Node, i, out var node) && node.RunningTime >= 0 ? node.RunningTime : null;
            return usage.Sample(Stopwatch.GetElapsedTime(0).Ticks, times);
        }

        private double? ReadVram()
        {
            double limit = 0, used = 0;
            for (uint i = 0; i < segments; i++)
            {
                if (!Stats(luid, StatType.Segment, i, out var segment)) return null;
                if (segment.Aperture != 0) continue; // Exclude shared system memory.
                limit += segment.CommitLimit;
                used += segment.Resident;
            }
            return limit > 0 ? Math.Round(Math.Min(100, used * 100 / limit), 1) : null;
        }

        public GpuReading Read(NvmlGpuSensor? native)
        {
            var (load, temp, vram) = native?.Read() ?? (null, null, null);
            if (handle != 0 || times.Length > 0)
            {
                var windowsLoad = ReadLoad();
                load ??= windowsLoad;
                vram ??= ReadVram();
                if (temp is not (> 0 and <= 150) && Query(handle, InfoType.AdapterPerfData, out Performance data))
                    temp = Temperature(data.Temperature);
            }
            return new(Id, Name, load, temp is > 0 and <= 150 ? temp : null, vram);
        }

        public void Dispose()
        {
            if (handle != 0) D3DKMTCloseAdapter(in handle);
            handle = 0;
        }
    }
}
