using System.Text;
using SysMonitorHelper;
using Xunit;
using static System.Buffers.Binary.BinaryPrimitives;

public class SensorTests
{
    private static byte[] Hwinfo(string label, double value, string unit = "°C", bool extended = true)
    {
        int sensorSize = extended ? 392 : 264;
        int readingSize = extended ? 460 : 316;
        int start = 44 + 2 * sensorSize;
        byte[] block = new byte[start + 3 * readingSize];
        "HWiS"u8.CopyTo(block);
        WriteInt32LittleEndian(block.AsSpan(4), 2);
        WriteInt64LittleEndian(block.AsSpan(12), DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        int[] sections = [44, sensorSize, 2, start, readingSize, 3];
        for (int i = 0; i < sections.Length; i++)
            WriteInt32LittleEndian(block.AsSpan(20 + i * 4), sections[i]);
        "Motherboard"u8.CopyTo(block.AsSpan(52));
        "CPU [#0]: Processor: Enhanced"u8.CopyTo(block.AsSpan(52 + sensorSize));

        void Add(int i, int group, string name, double temp)
        {
            var row = block.AsSpan(start + i * readingSize);
            WriteInt32LittleEndian(row, 1);
            WriteInt32LittleEndian(row[4..], group);
            Encoding.ASCII.GetBytes(name, row[12..]);
            Encoding.Latin1.GetBytes(unit, row[268..]);
            WriteDoubleLittleEndian(row[284..], temp);
        }
        Add(0, 0, "CPU Package", 17);
        Add(1, 1, "CPU Package Distance to TjMAX", 17);
        Add(2, 1, label, value);
        return block;
    }

    [Theory]
    [InlineData("CPU Package", false)]
    [InlineData("CPU (Tctl/Tdie)", true)]
    [InlineData("CPU Die (average)", true)]
    [InlineData("Core Max", true)]
    public void FollowsChangingCpuInsteadOfFixedBoardOrDistance(string label, bool extended)
    {
        foreach (double temp in new[] { 42.5, 71.0, 17.0, 17.0, 37.5 })
        {
            using var stream = new MemoryStream(Hwinfo(label, temp, extended: extended));
            Assert.Equal(new CpuTempSensor.Reading(temp, "hwinfo", label), CpuTempSensor.ReadHwinfo(stream));
        }
    }

    [Theory]
    [InlineData("CPU", 17)]
    [InlineData("GPU Temperature", 45)]
    [InlineData("CPU Package", double.NaN)]
    [InlineData("CPU Package", 999)]
    [InlineData("Core 0 Distance to TjMAX", 17)]
    public void RejectsUnrelatedOrInvalidReadings(string label, double temp)
    {
        Assert.Null(CpuTempSensor.ReadHwinfo(new MemoryStream(Hwinfo(label, temp))));
    }

    [Fact]
    public void HandlesFahrenheitAndDropsStaleAndMalformedData()
    {
        byte[] block = Hwinfo("CPU Package", 122, "°F");
        Assert.Equal(50, CpuTempSensor.ReadHwinfo(new MemoryStream(block))?.TempC);
        Assert.Null(CpuTempSensor.ReadHwinfo(new MemoryStream(block[..^1])));
        WriteInt64LittleEndian(block.AsSpan(12), DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 60);
        Assert.Null(CpuTempSensor.ReadHwinfo(new MemoryStream(block)));
        block = Hwinfo("CPU Package", 38);
        WriteUInt32LittleEndian(block.AsSpan(36), uint.MaxValue);
        Assert.Null(CpuTempSensor.ReadHwinfo(new MemoryStream(block)));
    }

    [Theory]
    [InlineData(false, false, 38, 62)]
    [InlineData(true, false, 100.4f, 143.6f)]
    [InlineData(false, true, 62, 38)]
    [InlineData(true, true, 111.6f, 68.4f)]
    public void ReadsCoreTempHottestCore(bool fahrenheit, bool delta, float first, float second)
    {
        var block = new byte[4744];
        WriteInt32LittleEndian(block.AsSpan(1024), fahrenheit ? 212 : 100);
        WriteInt32LittleEndian(block.AsSpan(1536), 2);
        WriteInt32LittleEndian(block.AsSpan(1540), 1);
        WriteSingleLittleEndian(block.AsSpan(1544), first);
        WriteSingleLittleEndian(block.AsSpan(1548), second);
        block[2684] = (byte)(fahrenheit ? 1 : 0);
        block[2685] = (byte)(delta ? 1 : 0);
        var reading = CpuTempSensor.ReadCoreTemp(new MemoryStream(block));
        Assert.NotNull(reading);
        Assert.Equal("coretemp", reading.Value.Source);
        Assert.Equal(62, reading.Value.TempC, 3);
        WriteInt32LittleEndian(block.AsSpan(1536), 257);
        Assert.Null(CpuTempSensor.ReadCoreTemp(new MemoryStream(block)));
        Assert.Null(CpuTempSensor.ReadCoreTemp(new MemoryStream(block[..100])));
    }
}
