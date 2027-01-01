using System.IO.MemoryMappedFiles;
using System.Text;
using static System.Buffers.Binary.BinaryPrimitives;

namespace SysMonitorHelper;

internal static class CpuTempSensor
{
    internal readonly record struct Reading(double TempC, string Source, string Label);

    // ACPI thermal zones can be unrelated to the processor and stay constant.
    // Reopen each sample so a stopped provider cannot leave its mapping alive.
    public static Reading? Read() =>
        ReadMapping(@"Global\HWiNFO_SENS_SM2", ReadHwinfo)
        ?? ReadMapping("CoreTempMappingObjectEx", ReadCoreTemp)
        ?? ReadMapping(@"Global\CoreTempMappingObjectEx", ReadCoreTemp);

    private static Reading? ReadMapping(string name, Func<Stream, Reading?> parse)
    {
        if (!OperatingSystem.IsWindows()) return null;
        try
        {
            using var mapping = MemoryMappedFile.OpenExisting(name, MemoryMappedFileRights.Read);
            using var stream = mapping.CreateViewStream(0, 0, MemoryMappedFileAccess.Read);
            return parse(stream);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // The provider may be absent, starting up or running in another session.
            return null;
        }
    }

    // HWiNFO SM2 uses packed records. Newer revisions append UTF-8 fields,
    // so use the advertised strides and read only the stable prefixes.
    internal static Reading? ReadHwinfo(Stream stream)
    {
        const int headerSize = 44, sensorPrefix = 136, readingPrefix = 292;
        Span<byte> header = stackalloc byte[headerSize];
        if (stream.Length < headerSize) return null;
        stream.ReadExactly(header);
        if (!header[..4].SequenceEqual("HWiS"u8) || ReadUInt32LittleEndian(header[4..]) != 2)
            return null;

        long poll = ReadInt64LittleEndian(header[12..]);
        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (poll < now - 30 || poll > now + 30) return null;

        uint sensors = ReadUInt32LittleEndian(header[20..]);
        uint sensorSize = ReadUInt32LittleEndian(header[24..]);
        uint sensorCount = ReadUInt32LittleEndian(header[28..]);
        uint readings = ReadUInt32LittleEndian(header[32..]);
        uint readingSize = ReadUInt32LittleEndian(header[36..]);
        uint readingCount = ReadUInt32LittleEndian(header[40..]);
        if (sensors < headerSize || sensorSize < sensorPrefix || sensorCount is 0 or > 4096 ||
            readings < sensors + (long)sensorCount * sensorSize ||
            readingSize < readingPrefix || readingCount is 0 or > 65536 ||
            readings + (long)readingCount * readingSize > stream.Length) return null;

        Span<byte> sensor = stackalloc byte[sensorPrefix];
        Span<byte> reading = stackalloc byte[readingPrefix];
        Reading? best = null;
        int bestRank = 0;
        for (int i = 0; i < readingCount; i++)
        {
            stream.Position = readings + (long)i * readingSize;
            stream.ReadExactly(reading);
            if (ReadUInt32LittleEndian(reading) != 1) continue; // temperature
            uint index = ReadUInt32LittleEndian(reading[4..]);
            if (index >= sensorCount) continue;

            string label = Text(reading[12..140]);
            int rank = Rank(label);
            if (rank == 0 || rank < bestRank) continue;

            // A board controller may expose a "CPU" or "CPU Package" channel.
            // Only accept readings belonging to the processor itself.
            stream.Position = sensors + (long)index * sensorSize;
            stream.ReadExactly(sensor);
            string group = Text(sensor[8..136]);
            if (!group.StartsWith("CPU [#", StringComparison.OrdinalIgnoreCase) &&
                !group.Equals("CPU", StringComparison.OrdinalIgnoreCase)) continue;

            double c = ReadDoubleLittleEndian(reading[284..]);
            string unit = Text(reading[268..284]);
            if (unit.EndsWith('F')) c = (c - 32) * 5 / 9;
            else if (!unit.EndsWith('C')) continue;
            if (!Valid(c) || (rank == bestRank && c <= best?.TempC)) continue;
            best = new Reading(c, "hwinfo", label);
            bestRank = rank;
        }

        return best;
    }

    private static string Text(ReadOnlySpan<byte> field)
    {
        int end = field.IndexOf((byte)0);
        return Encoding.ASCII.GetString(end < 0 ? field : field[..end]).Trim();
    }

    private static int Rank(string label) => label.ToLowerInvariant() switch
    {
        "cpu package" or "cpu (tctl/tdie)" or "tctl/tdie" => 5,
        "cpu die (average)" or "cpu die" or "cpu (tdie)" or "cpu (tctl)" => 4,
        "core max" or "core maximum" => 3,
        "core average" or "core temperatures" => 2,
        var s when s.StartsWith("core ") && uint.TryParse(s.AsSpan(5), out _) => 1,
        _ => 0
    };

    // CoreTempSharedDataEx (https://www.alcpu.com/CoreTemp/developers.html).
    // Report the hottest core, never the distance to the thermal limit.
    internal static Reading? ReadCoreTemp(Stream stream)
    {
        const int tjMax = 256 * 4, counts = tjMax + 128 * 4, temps = counts + 8;
        const int flags = temps + 256 * 4 + 4 * 4 + 100;
        Span<byte> data = stackalloc byte[flags + 2];
        if (stream.Length < data.Length) return null;
        stream.ReadExactly(data);
        uint cores = ReadUInt32LittleEndian(data[counts..]);
        uint cpus = ReadUInt32LittleEndian(data[(counts + 4)..]);
        if (cores is 0 or > 256 || cpus is 0 or > 128 || cores * cpus > 256 ||
            data[flags] > 1 || data[flags + 1] > 1) return null;

        bool fahrenheit = data[flags] == 1;
        bool delta = data[flags + 1] == 1;
        double? hottest = null;
        for (int i = 0; i < cores * cpus; i++)
        {
            double value = ReadSingleLittleEndian(data[(temps + i * 4)..]);
            if (delta)
            {
                double limit = ReadUInt32LittleEndian(data[(tjMax + (i / (int)cores) * 4)..]);
                // The limit is absolute, whereas a difference has no 32°F offset.
                if (fahrenheit)
                {
                    limit = (limit - 32) * 5 / 9;
                    value *= 5.0 / 9;
                }
                if (limit is < 50 or > 130 || value < 0) continue;
                value = limit - value;
            }
            else if (fahrenheit)
            {
                value = (value - 32) * 5 / 9;
            }
            if (Valid(value) && (hottest is null || value > hottest))
                hottest = value;
        }

        return hottest is double c ? new Reading(c, "coretemp", "Hottest core") : null;
    }

    private static bool Valid(double c) => c is > 0 and <= 130;
}
