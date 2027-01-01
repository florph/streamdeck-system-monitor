using System.ComponentModel;
using System.Diagnostics;
using System.IO.Pipes;
using SystemMonitor;

namespace SysMonitorHelper;

internal sealed class DirectCpuReader
{
    internal sealed record Status(string State, CpuTempSensor.Reading? Reading = null);
    private volatile Status _status = new("off");
    public Status Current => _status;

    public bool AutoStart => _autoStart;
    public bool ReaderOutdated => _readerOutdated;
    private volatile bool _autoStart;
    private volatile bool _readerOutdated;

    // Setup and removal are explicit. At startup only run an existing task,
    // never request elevation or silently reinstall a missing task.
    public void Listen()
    {
        if (!OperatingSystem.IsWindows()) return;
        Listen(CpuStartup.ForUser(), Console.In, RunAsync);
    }

    internal void Listen(CpuStartup startup, TextReader commands, Func<CpuStartup?, CancellationToken, Task> run)
    {
        _autoStart = startup.Installed;
        RefreshOutdated(startup);
        CancellationTokenSource? session = null;
        Task? task = null;
        void Start()
        {
            if (task is { IsCompleted: false }) return;
            session?.Dispose();
            session = new CancellationTokenSource();
            var token = session.Token;
            var automatic = _autoStart ? startup : null;
            _status = new("starting");
            task = Task.Run(() => run(automatic, token));
        }

        try
        {
            if (_autoStart) Start();
            while (commands.ReadLine() is { } command)
            {
                if (command == "start-cpu") Start();
                if (command == "stop-cpu") session?.Cancel();
                if (command is not ("install-cpu" or "remove-cpu")) continue;

                bool install = command == "install-cpu";
                if (install == _autoStart || _status.State == "starting") continue;
                session?.Cancel();
                task?.GetAwaiter().GetResult();
                if (Configure(startup, install) && _autoStart) Start();
            }
        }
        finally
        {
            session?.Cancel();
            session?.Dispose();
        }
    }

    private void RefreshOutdated(CpuStartup startup)
    {
        string pluginReader = Path.Combine(AppContext.BaseDirectory, "SysMonitorCpu.exe");
        _readerOutdated = _autoStart && !CpuStartup.ReadersMatch(pluginReader, startup.Reader);
    }

    private bool Configure(CpuStartup startup, bool install)
    {
        _status = new(install ? "installing" : "removing");
        try
        {
            string operation = install ? "--install" : "--remove";
            using var process = Process.Start(Prompt($"{operation} {startup.Sid}"));
            if (process is null) throw new IOException();
            process.WaitForExit();
            _autoStart = startup.Installed;
            RefreshOutdated(startup);
            if (process.ExitCode == 3) { _status = new("account"); return false; }
            if (process.ExitCode != 0 || _autoStart != install) throw new IOException();
            _status = new("off");
            return true;
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223) { _status = new("declined"); }
        catch (Exception) { _status = new("setupFailed"); }
        return false;
    }

    private static ProcessStartInfo Prompt(string arguments) => new()
    {
        FileName = Path.Combine(AppContext.BaseDirectory, "SysMonitorCpu.exe"),
        WorkingDirectory = Environment.SystemDirectory,
        Arguments = arguments,
        UseShellExecute = true,
        Verb = "runas"
    };

    internal static ProcessStartInfo Launch(CpuStartup? startup, string session)
    {
        if (startup is null) return Prompt(session);
        return new ProcessStartInfo
        {
            FileName = Path.Combine(Environment.SystemDirectory, "schtasks.exe"),
            ArgumentList = { "/Run", "/TN", startup.TaskName },
            UseShellExecute = false,
            CreateNoWindow = true,
            // Keep task scheduler messages out of the JSON telemetry stream.
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
    }

    internal static NamedPipeServerStream CreatePipe(string session) =>
        new($"SMC-{session}", PipeDirection.In, 1, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);

    private async Task RunAsync(CpuStartup? startup, CancellationToken token)
    {
        try
        {
            string session = startup?.Pipe ?? Guid.NewGuid().ToString("N");
            using var pipe = CreatePipe(session);
            token.ThrowIfCancellationRequested();
            using var process = Process.Start(Launch(startup, session));
            if (process is null) throw new IOException();
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            if (startup is not null)
            {
                await process.WaitForExitAsync(timeout.Token);
                if (process.ExitCode != 0) throw new IOException();
            }
            await pipe.WaitForConnectionAsync(timeout.Token);
            await ReceiveAsync(pipe, timeout);
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223) { _status = new("declined"); }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { _status = new("off"); }
        catch (Exception) { _status = new("failed"); }
    }

    internal async Task ReceiveAsync(Stream input, CancellationTokenSource timeout)
    {
        byte[] data = new byte[CpuSample.Size];
        int misses = 0;
        while (true)
        {
            await input.ReadExactlyAsync(data, timeout.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            var sample = CpuSample.Decode(data);
            if (sample.Valid)
            {
                misses = 0;
                _status = new("active", new CpuTempSensor.Reading(sample.Celsius, "builtin", sample.Label));
            }
            else
            {
                _status = new("starting");
                if (++misses >= 5)
                {
                    _status = new("unsupported");
                    return;
                }
            }
        }
    }
}
