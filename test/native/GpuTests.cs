using System.Runtime.InteropServices;
using SysMonitorHelper;
using Xunit;

public class GpuTests
{
    [Theory]
    [InlineData(0x1002u, 0u, true)]
    [InlineData(0x8086u, 0u, true)]
    [InlineData(0x10deu, 0u, true)]
    [InlineData(0x8086u, 1u, false)]
    [InlineData(0x1002u, 2u, false)]
    [InlineData(0x1414u, 0u, false)]
    public void RecognizesPhysicalGraphicsAdapters(uint vendor, uint flags, bool expected) =>
        Assert.Equal(expected, WindowsGpu.Supported(new WindowsGpu.Description { Vendor = vendor, Flags = flags }));

    [Fact]
    public void WindowsLayoutsMatchX64Sdk()
    {
        Assert.Equal(312, Marshal.SizeOf<WindowsGpu.Description>());
        Assert.Equal(296, Marshal.OffsetOf<WindowsGpu.Description>("Id").ToInt32());
        Assert.Equal(12, Marshal.SizeOf<WindowsGpu.OpenAdapter>());
        Assert.Equal(24, Marshal.SizeOf<WindowsGpu.Info>());
        Assert.Equal(64, Marshal.SizeOf<WindowsGpu.Performance>());
        Assert.Equal(56, Marshal.OffsetOf<WindowsGpu.Performance>("Temperature").ToInt32());
        Assert.Equal(808, Marshal.SizeOf<WindowsGpu.Statistics>());
        Assert.Equal(800, Marshal.OffsetOf<WindowsGpu.Statistics>("Index").ToInt32());
    }

    [Fact]
    public void ReportsBusiestEngineAndHandlesIrregularIntervals()
    {
        var engine = new EngineUsage(3);
        Assert.Null(engine.Sample(0, [500, 100, 0]));
        Assert.Equal(80, engine.Sample(1000, [1300, 500, 2]));
        Assert.Equal(50, engine.Sample(1500, [1320, 750, 2]));
        Assert.Equal(0, engine.Sample(2500, [1320, 750, 2]));
        Assert.Equal(100, engine.Sample(2700, [1620, 750, 2]));
    }

    [Fact]
    public void MissingOrResetCountersRequireNewBaseline()
    {
        var engine = new EngineUsage(1);
        Assert.Null(engine.Sample(100, [300]));
        Assert.Null(engine.Sample(200, [null]));
        Assert.Null(engine.Sample(300, [380]));
        Assert.Null(engine.Sample(400, [0]));
        Assert.Equal(40, engine.Sample(500, [40]));
        Assert.Null(new EngineUsage(0).Sample(500, []));
    }

    [Theory]
    [InlineData(631u, 63.1)]
    [InlineData(0u, null)]
    [InlineData(uint.MaxValue, null)]
    [InlineData(2000u, null)]
    public void DriverTemperatureIsTenthsOrUnavailable(uint raw, double? expected) =>
        Assert.Equal(expected, GpuMonitor.Temperature(raw));

    [Fact]
    public void PreferReadableDiscreteCardAndKeepUnavailableAdaptersSelectable()
    {
        GpuReading intel = new("a", "Intel Iris Xe", 70, null, null);
        GpuReading radeon = new("b", "AMD Radeon", 0, 45, 20);
        GpuReading offline = new("c", "NVIDIA", null, null, null);
        var readings = GpuMonitor.Order([(intel, 128), (offline, 16384), (radeon, 8192)]);
        Assert.Equal(new[] { radeon, intel, offline }, readings);
    }

    [Fact]
    public void MatchesNvmlDevicesByPciAddressInsteadOfIndex()
    {
        NvmlIdentity[] devices =
        [
            new(0, 1, 0, 0, "NVIDIA A"),
            new(1, 5, 0, 0, "NVIDIA B"),
        ];
        var used = new HashSet<int>();
        Assert.Equal(1, GpuMonitor.MatchNvmlDevice(5, 0, 0, devices, used));
        used.Add(1);
        Assert.Equal(0, GpuMonitor.MatchNvmlDevice(1, 0, 0, devices, used));
        Assert.Null(GpuMonitor.MatchNvmlDevice(9, 0, 0, devices, used));
        Assert.Null(GpuMonitor.MatchNvmlDevice(null, 0, 0, devices, used));
        Assert.True(NvmlGpuSensor.TryParseBusId("00000000:05:00.0", out uint bus, out uint device, out uint function));
        Assert.Equal(5u, bus);
        Assert.Equal(0u, device);
        Assert.Equal(0u, function);
    }

    [Fact]
    public void DoesNotPairTheWrongNvmlFunction()
    {
        NvmlIdentity[] devices = [new(0, 1, 0, 1, "NVIDIA")];
        Assert.Null(GpuMonitor.MatchNvmlDevice(1, 0, 0, devices, new HashSet<int>()));
        Assert.Equal(0, GpuMonitor.MatchNvmlDevice(1, 0, 1, devices, new HashSet<int>()));
    }

    [Fact]
    public void UnchangedDxgiIdsIgnoreNvmlFallbackAdapters()
    {
        Assert.True(GpuMonitor.DxgiIdsUnchanged(
            ["10de-2204-00000000-01:00.0", "nvml-0"],
            ["10de-2204-00000000-01:00.0"]));
        Assert.True(GpuMonitor.DxgiIdsUnchanged(
            ["amd", "intel"],
            ["intel", "amd"]));
        Assert.False(GpuMonitor.DxgiIdsUnchanged(["amd"], ["amd", "intel"]));
        Assert.False(GpuMonitor.DxgiIdsUnchanged(["amd"], []));
        // Leftover ids after a keep-loop are not the original adapter set.
        Assert.False(GpuMonitor.DxgiIdsUnchanged([], ["amd"]));
    }
}
