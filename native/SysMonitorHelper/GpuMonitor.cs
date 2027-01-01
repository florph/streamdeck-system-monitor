using System.Diagnostics;
using static SysMonitorHelper.WindowsGpu;

namespace SysMonitorHelper;

internal sealed record GpuReading(string Id, string Name, double? GpuPercent, double? GpuTempC, double? GpuVramPercent);

internal readonly record struct NvmlIdentity(int Index, uint? Bus, uint? Device, uint? Function, string? Name);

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
    internal const int RefreshIntervalMs = 5000;

    private readonly List<Adapter> adapters = [];
    private NvmlGpuSensor? nvml;
    private readonly Dictionary<string, NvmlGpuSensor.Device> nvmlByAdapter = [];
    private readonly Stopwatch refreshClock = Stopwatch.StartNew();

    public GpuMonitor()
    {
        RefreshAdapters();
    }

    public GpuReading[] Read()
    {
        if (refreshClock.ElapsedMilliseconds >= RefreshIntervalMs)
        {
            RefreshAdapters();
            refreshClock.Restart();
        }

        var readings = new List<(GpuReading Value, ulong Dedicated)>();
        foreach (var adapter in adapters)
        {
            try
            {
                nvmlByAdapter.TryGetValue(adapter.Id, out var native);
                readings.Add((adapter.Read(native, nvml), adapter.VideoBytes));
            }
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

    internal static bool DxgiIdsUnchanged(IEnumerable<string> previousIds, IEnumerable<string> nextIds)
    {
        var previous = previousIds.Where(id => !IsNvmlOnlyId(id)).ToHashSet();
        var next = nextIds.Where(id => !IsNvmlOnlyId(id)).ToHashSet();
        return previous.SetEquals(next);
    }

    // Pair NVML devices to DXGI adapters by PCI bus/device/function. Never fall
    // back to NVML index order when more than one NVIDIA GPU is present.
    internal static int? MatchNvmlDevice(
        uint? bus,
        uint? device,
        uint? function,
        IReadOnlyList<NvmlIdentity> devices,
        IReadOnlySet<int> used)
    {
        if (bus is null || device is null) return null;
        foreach (var candidate in devices)
        {
            if (used.Contains(candidate.Index)) continue;
            if (candidate.Bus != bus || candidate.Device != device) continue;
            if (function is not null && candidate.Function is not null && candidate.Function != function) continue;
            return candidate.Index;
        }
        return null;
    }

    public void Dispose()
    {
        foreach (var adapter in adapters) adapter.Dispose();
        adapters.Clear();
        nvmlByAdapter.Clear();
        nvml?.Dispose();
        nvml = null;
    }

    private void RefreshAdapters()
    {
        var previous = adapters.ToDictionary(adapter => adapter.Id);
        var previousDxgiIds = previous.Keys.Where(id => !IsNvmlOnlyId(id)).ToArray();
        var next = new List<Adapter>();
        try
        {
            var devices = Enumerate();
            for (int i = 0; i < devices.Count; i++)
            {
                Adapter? created = null;
                try
                {
                    created = new Adapter(devices[i], i);
                    if (previous.Remove(created.Id, out var existing))
                    {
                        created.Dispose();
                        next.Add(existing);
                    }
                    else next.Add(created);
                }
                catch (Exception ex)
                {
                    created?.Dispose();
                    Console.Error.WriteLine($"GPU {i} unavailable: {ex.Message}");
                }
            }
        }
        catch (Exception ex) { Console.Error.WriteLine($"GPU enumeration unavailable: {ex.Message}"); }

        bool dxgiUnchanged = DxgiIdsUnchanged(previousDxgiIds, next.Select(adapter => adapter.Id));
        if (dxgiUnchanged && nvml != null)
        {
            foreach (var leftover in previous.Values)
            {
                if (IsNvmlOnlyId(leftover.Id)) next.Add(leftover);
                else leftover.Dispose();
            }
            adapters.Clear();
            adapters.AddRange(next);
            return;
        }

        foreach (var leftover in previous.Values) leftover.Dispose();
        adapters.Clear();
        adapters.AddRange(next);
        RefreshNvml();
    }

    private static bool IsNvmlOnlyId(string id) => id.StartsWith("nvml-", StringComparison.Ordinal);

    private void RefreshNvml()
    {
        nvmlByAdapter.Clear();
        nvml?.Dispose();
        nvml = null;
        try { nvml = NvmlGpuSensor.TryCreate(); }
        catch (Exception ex) { Console.Error.WriteLine($"NVML unavailable: {ex.Message}"); }
        if (nvml is null) return;

        var identities = nvml.Devices
            .Select(device => new NvmlIdentity(device.Index, device.Bus, device.PciDevice, device.Function, device.Name))
            .ToArray();
        var used = new HashSet<int>();
        foreach (var adapter in adapters.Where(adapter => adapter.Nvidia))
        {
            int? match = MatchNvmlDevice(adapter.PciBus, adapter.PciDevice, adapter.PciFunction, identities, used);
            if (match is int index)
            {
                used.Add(index);
                nvmlByAdapter[adapter.Id] = nvml.Devices.First(device => device.Index == index);
            }
        }

        // Preserve the previous single-NVIDIA behaviour when PCI addresses are missing.
        var unmatchedNvidia = adapters.Where(adapter => adapter.Nvidia && !nvmlByAdapter.ContainsKey(adapter.Id)).ToArray();
        if (unmatchedNvidia.Length == 1 && nvml.Devices.Count == 1 && used.Count == 0)
            nvmlByAdapter[unmatchedNvidia[0].Id] = nvml.Devices[0];

        // Keep the historical NVML-only adapter when DXGI reports no NVIDIA GPU.
        if (adapters.All(adapter => !adapter.Nvidia))
        {
            foreach (var device in nvml.Devices)
            {
                var fallback = new Adapter(device.Name, device.Index);
                adapters.Add(fallback);
                nvmlByAdapter[fallback.Id] = device;
            }
        }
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
        public uint? PciBus { get; }
        public uint? PciDevice { get; }
        public uint? PciFunction { get; }

        public Adapter(string? name, int index = 0)
        {
            Id = index == 0 ? "nvml-0" : $"nvml-{index}";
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
                string address;
                if (Query(handle, InfoType.AdapterAddress, out Address pci))
                {
                    PciBus = pci.Bus;
                    PciDevice = pci.Device;
                    PciFunction = pci.Function;
                    address = $"{pci.Bus:x2}:{pci.Device:x2}.{pci.Function}";
                }
                else address = $"index-{index}";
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

        public GpuReading Read(NvmlGpuSensor.Device? native, NvmlGpuSensor? library)
        {
            var (load, temp, vram) = native is not null && library is not null
                ? library.Read(native)
                : (null, null, null);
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
