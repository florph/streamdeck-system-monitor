using System.Buffers.Binary;

namespace SystemMonitor;

// The elevated process only sends a fixed-size temperature sample. It never
// receives commands or paths from the plugin.
internal readonly record struct CpuSample(CpuSample.Channel Sensor, float Celsius)
{
    internal enum Channel : byte { None, Core, Average, Max, Control, Die, Combined, Package }
    public const int Size = 5;
    public bool Valid => Sensor is >= Channel.Core and <= Channel.Package && Celsius is > 0 and <= 130;
    public string Label => Sensor switch
    {
        Channel.Package => "CPU Package",
        Channel.Combined => "Core (Tctl/Tdie)",
        Channel.Die => "Core (Tdie)",
        Channel.Control => "Core (Tctl)",
        Channel.Max => "Core Max",
        Channel.Average => "Core Average",
        Channel.Core => "Hottest core",
        _ => "Unavailable"
    };

    public CpuSample Consider(string name, float? temperature)
    {
        var channel = name switch
        {
            "CPU Package" => Channel.Package,
            "Core (Tctl/Tdie)" => Channel.Combined,
            "Core (Tdie)" => Channel.Die,
            "Core (Tctl)" => Channel.Control,
            "Core Max" => Channel.Max,
            "Core Average" or "CPU Cores" => Channel.Average,
            "CPU Core" => Channel.Core,
            _ when IsNumberedCore(name) => Channel.Core,
            _ => Channel.None
        };
        var candidate = new CpuSample(channel, temperature ?? float.NaN);
        return candidate.Valid && (channel > Sensor || (channel == Sensor && candidate.Celsius > Celsius))
            ? candidate : this;
    }

    private static bool IsNumberedCore(string name)
    {
        int marker = name.IndexOf('#');
        return marker > 0 && name[..marker] is "CPU Core " or "P-Core " or "E-Core " &&
               uint.TryParse(name.AsSpan(marker + 1), out _);
    }

    public void Encode(Span<byte> buffer)
    {
        buffer[0] = (byte)Sensor;
        BinaryPrimitives.WriteSingleLittleEndian(buffer[1..], Celsius);
    }

    public static CpuSample Decode(ReadOnlySpan<byte> buffer) =>
        new((Channel)buffer[0], BinaryPrimitives.ReadSingleLittleEndian(buffer[1..]));
}
