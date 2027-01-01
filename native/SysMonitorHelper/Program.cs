using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SysMonitorHelper;

internal sealed class TelemetrySnapshotDto
{
    public bool Ok { get; set; }
    public string? Error { get; set; }
    public double CpuPercent { get; set; }
    public double? CpuTempC { get; set; }
    public string CpuTempSource { get; set; } = "unavailable";
    public bool CpuAutoStart { get; set; }
    public bool CpuReaderOutdated { get; set; }
    public string CpuReaderState { get; set; } = "off";
    public string? CpuTempLabel { get; set; }
    public double? GpuPercent { get; set; }
    public double? GpuTempC { get; set; }
    public double? GpuVramPercent { get; set; }
    public GpuReading[] Gpus { get; set; } = [];
    public string? GpuName { get; set; }
    public double RamPercent { get; set; }
    public double RamUsedGb { get; set; }
    public double RamTotalGb { get; set; }
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(TelemetrySnapshotDto))]
internal partial class TelemetryJsonContext : JsonSerializerContext
{
}

internal static class Program
{
    public static int Main(string[] args)
    {
        bool stream = false;
        int intervalMs = 1000;

        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i].ToLowerInvariant())
            {
                case "--stream":
                    stream = true;
                    break;
                case "--interval" when i + 1 < args.Length:
                    if (int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out int ms))
                    {
                        intervalMs = Math.Clamp(ms, 500, 10000);
                    }
                    break;
            }
        }

        try
        {
            var cpuRam = new CpuRamSensor();
            using var gpu = new GpuMonitor();

            var reader = new DirectCpuReader();
            if (stream && args.Contains("--controls") && Console.IsInputRedirected)
                _ = Task.Run(reader.Listen);
            cpuRam.Prime();
            Thread.Sleep(250);

            if (!stream)
            {
                WriteSnapshot(ReadSnapshot(cpuRam, gpu, reader));
                return 0;
            }

            while (true)
            {
                WriteSnapshot(ReadSnapshot(cpuRam, gpu, reader));
                Thread.Sleep(intervalMs);
            }
        }
        catch (Exception ex)
        {
            WriteSnapshot(new TelemetrySnapshotDto
            {
                Ok = false,
                Error = $"{ex.GetType().Name}: {ex.Message}",
            });
            return 1;
        }
    }

    private static TelemetrySnapshotDto ReadSnapshot(
        CpuRamSensor cpuRam,
        GpuMonitor gpu,
        DirectCpuReader reader)
    {
        double cpuPct = cpuRam.ReadCpuPercent();
        var (ramPct, ramUsed, ramTotal) = cpuRam.ReadRam();
        var status = reader.Current;
        var cpuTemp = status.Reading ?? CpuTempSensor.Read();
        var readings = gpu.Read();
        var selected = readings.FirstOrDefault();

        return new TelemetrySnapshotDto
        {
            Ok = true,
            CpuPercent = cpuPct,
            CpuTempC = cpuTemp is { } reading ? Math.Round(reading.TempC, 1) : null,
            CpuTempSource = cpuTemp?.Source ?? "unavailable",
            CpuReaderState = status.State,
            CpuAutoStart = reader.AutoStart,
            CpuReaderOutdated = reader.ReaderOutdated,
            CpuTempLabel = cpuTemp?.Label,
            Gpus = readings,
            GpuPercent = selected?.GpuPercent,
            GpuTempC = selected?.GpuTempC,
            GpuVramPercent = selected?.GpuVramPercent,
            GpuName = selected?.Name,
            RamPercent = ramPct,
            RamUsedGb = ramUsed,
            RamTotalGb = ramTotal,
        };
    }

    private static void WriteSnapshot(TelemetrySnapshotDto snapshot)
    {
        Console.WriteLine(JsonSerializer.Serialize(snapshot, TelemetryJsonContext.Default.TelemetrySnapshotDto));
        Console.Out.Flush();
    }
}
