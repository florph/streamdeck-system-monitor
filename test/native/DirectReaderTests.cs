using System.IO.Pipes;
using System.Security.Principal;
using SystemMonitor;
using SysMonitorHelper;
using Xunit;

public class DirectReaderTests
{
    [Theory]
    [InlineData("CPU Package", 53.5f)]
    [InlineData("Core (Tctl/Tdie)", 62f)]
    [InlineData("Core (Tdie)", 56f)]
    public void PrefersPackageOrDieAndExcludesDistance(string name, float celsius)
    {
        var sample = default(CpuSample).Consider("Core Max", 83)
            .Consider("CPU Core #1 Distance to TjMax", 17)
            .Consider("Core (Tctl)", 80)
            .Consider(name, celsius)
            .Consider("CPU Package", float.NaN)
            .Consider("CPU Package", null);
        Assert.Equal(name, sample.Label);
        Assert.Equal(celsius, sample.Celsius);
    }

    [Fact]
    public void HottestActualCoreWinsWhenNoPackageIsAvailable()
    {
        var sample = default(CpuSample).Consider("CPU Core #2", 42).Consider("P-Core #1", 64)
            .Consider("E-Core #1", 53).Consider("P-Core #2 Distance to TjMax", 90);
        Assert.Equal(64, sample.Celsius);
        Assert.False(default(CpuSample).Consider("CPU", 17).Valid);
        Assert.False(default(CpuSample).Consider("CPU Package", 999).Valid);
        Assert.False(new CpuSample((CpuSample.Channel)99, 55).Valid);
    }

    [Fact]
    public async Task ReceivesBuiltInReadingsAndClearsWhenUnavailable()
    {
        var reader = new DirectCpuReader();
        Assert.Equal("off", reader.Current.State);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        string session = Guid.NewGuid().ToString("N");
        using var pipe = DirectCpuReader.CreatePipe(session);
        using var client = new NamedPipeClientStream(".", $"SMC-{session}", PipeDirection.Out,
            PipeOptions.None, TokenImpersonationLevel.Anonymous);
        var connected = pipe.WaitForConnectionAsync(timeout.Token);
        await client.ConnectAsync(timeout.Token);
        await connected;
        var receive = reader.ReceiveAsync(pipe, timeout);
        byte[] data = new byte[CpuSample.Size];
        foreach (float temp in new float[] { 43, 63, 17, 69 })
        {
            default(CpuSample).Consider("CPU Package", temp).Encode(data);
            client.Write(data);
            while (reader.Current.Reading?.TempC != temp)
                await Task.Delay(5, timeout.Token);
            Assert.Equal("active", reader.Current.State);
            Assert.Equal(new CpuTempSensor.Reading(temp, "builtin", "CPU Package"), reader.Current.Reading);
        }
        client.Write(new byte[5 * CpuSample.Size]);
        await receive;
        Assert.Null(reader.Current.Reading);
        Assert.Equal("unsupported", reader.Current.State);
    }
}
