using System.IO.Pipes;
using System.Security.Principal;
using LibreHardwareMonitor.Hardware;
using LibreHardwareMonitor.KernelDriver;
using SystemMonitor;

if (!OperatingSystem.IsWindows()) return 1;

try
{
    if (args is ["--install" or "--remove", var expectedSid])
        return StartupSetup.Configure(args[0] == "--install", expectedSid);

    string pipe;
    if (args is ["--auto"])
    {
        var startup = CpuStartup.ForUser();
        if (!startup.Reader.Equals(Environment.ProcessPath, StringComparison.OrdinalIgnoreCase)) return 1;
        pipe = startup.Pipe;
    }
    else if (args.Length == 1 && Guid.TryParseExact(args[0], "N", out var session))
        pipe = session.ToString("N");
    else return 1;

    using var output = new NamedPipeClientStream(".", $"SMC-{pipe}",
        PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Anonymous);
    output.Connect(5000);
    HardwareDriver.Kind = HardwareDriverKind.Hawk;
    var computer = new Computer { IsCpuEnabled = true };
    try
    {
        computer.Open();
        byte[] data = new byte[CpuSample.Size];
        while (true)
        {
            CpuSample sample = default;
            foreach (var cpu in computer.Hardware)
            {
                if (cpu.HardwareType != HardwareType.Cpu) continue;
                cpu.Update();
                foreach (var sensor in cpu.Sensors)
                    if (sensor.SensorType == SensorType.Temperature)
                        sample = sample.Consider(sensor.Name, sensor.Value);
            }
            sample.Encode(data);
            output.Write(data);
            Thread.Sleep(1000);
        }
    }
    finally
    {
        computer.Close();
    }
}
catch (IOException) when (args.Length == 1) { return 0; } // The plugin closed its end of the pipe.
catch (Exception) { return 2; }
