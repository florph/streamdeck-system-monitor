using System.Xml.Linq;
using SystemMonitor;
using SysMonitorHelper;
using Xunit;

public sealed class CpuStartupTests
{
    [Fact]
    public void TaskOnlyStartsTheInstalledReaderForTheInteractiveUser()
    {
        var config = new CpuStartup("S-1-5-21-123-456-789-1001", @"C:\Program Files");
        XNamespace ns = "http://schemas.microsoft.com/windows/2004/02/mit/task";
        var xml = XElement.Parse(config.TaskXml());
        string Value(string name) => xml.Descendants(ns + name).Single().Value;
        Assert.Equal(config.Sid, Value("UserId"));
        Assert.Equal("InteractiveToken", Value("LogonType"));
        Assert.Equal("HighestAvailable", Value("RunLevel"));
        Assert.Equal(config.Reader, Value("Command"));
        Assert.Equal(config.Folder, Value("WorkingDirectory"));
        Assert.Equal("--auto", Value("Arguments"));
        Assert.Empty(xml.Descendants(ns + "Triggers"));
        Assert.Equal("Queue", Value("MultipleInstancesPolicy"));
        Assert.Equal("PT0S", Value("ExecutionTimeLimit"));
        Assert.Equal("true", Value("AllowStartOnDemand"));
        Assert.Equal("false", Value("DisallowStartIfOnBatteries"));
        Assert.Equal("false", Value("StopIfGoingOnBatteries"));
    }

    [Fact]
    public void AutomaticLaunchOnlyRunsTheExistingTaskWithoutRequestingElevation()
    {
        var config = new CpuStartup("S-1-5-21-123-456-789-1001", @"C:\Program Files");
        var start = DirectCpuReader.Launch(config, "ignored");
        Assert.Equal("schtasks.exe", Path.GetFileName(start.FileName));
        Assert.Equal(new[] { "/Run", "/TN", config.TaskName }, start.ArgumentList);
        Assert.False(start.UseShellExecute);
        Assert.Empty(start.Verb);
        var manual = DirectCpuReader.Launch(null, "session");
        Assert.Equal("runas", manual.Verb);
        Assert.Equal("session", manual.Arguments);
    }

    [Fact]
    public async Task NewSessionsStartOnlyWhileInstalled()
    {
        var root = Directory.CreateTempSubdirectory();
        var config = new CpuStartup("S-1-5-21-123-456-789-1001", root.FullName);
        try
        {
            var before = new DirectCpuReader();
            before.Listen(config, TextReader.Null, (_, _) => Task.CompletedTask);
            Assert.False(before.AutoStart);
            Assert.Equal("off", before.Current.State);

            Directory.CreateDirectory(config.Folder);
            File.WriteAllText(config.Reader, "mock");
            for (int launch = 0; launch < 2; launch++)
            {
                var reader = new DirectCpuReader();
                var started = new TaskCompletionSource<CpuStartup?>();
                reader.Listen(config, TextReader.Null, (startup, _) =>
                {
                    started.SetResult(startup);
                    return Task.CompletedTask;
                });
                Assert.True(reader.AutoStart);
                Assert.Equal(config, await started.Task.WaitAsync(TimeSpan.FromSeconds(3)));
            }
            File.Delete(config.Reader);
            var after = new DirectCpuReader();
            after.Listen(config, TextReader.Null, (_, _) => Task.CompletedTask);
            Assert.False(after.AutoStart);
            Assert.Equal("off", after.Current.State);
        }
        finally { root.Delete(true); }
    }

    [Fact]
    public void RecoversLeftoverInstallFoldersButRejectsReparsePoints()
    {
        Assert.True(CpuStartup.CanRecoverInstallFolder(folderExists: true, isReparsePoint: false));
        Assert.False(CpuStartup.CanRecoverInstallFolder(folderExists: true, isReparsePoint: true));
        Assert.False(CpuStartup.CanRecoverInstallFolder(folderExists: false, isReparsePoint: false));
    }

    [Fact]
    public void DetectsAVersionMismatchBetweenPluginAndInstalledReaders()
    {
        var root = Directory.CreateTempSubdirectory();
        try
        {
            string plugin = Path.Combine(root.FullName, "plugin.exe");
            string installed = Path.Combine(root.FullName, "installed.exe");
            File.WriteAllText(plugin, "reader-v2");
            File.WriteAllText(installed, "reader-v2");
            Assert.True(CpuStartup.ReadersMatch(plugin, installed));
            File.WriteAllText(installed, "reader-v1");
            Assert.False(CpuStartup.ReadersMatch(plugin, installed));
            Assert.True(CpuStartup.ReadersMatch(plugin, Path.Combine(root.FullName, "missing.exe")));
        }
        finally { root.Delete(true); }
    }
}
