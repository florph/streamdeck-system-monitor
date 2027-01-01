using System.Diagnostics;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Xml.Linq;

namespace SystemMonitor;

internal sealed record CpuStartup(string Sid, string ProgramFiles)
{
    public string TaskName => $"System Monitor Gauges CPU - {Sid}";
    public string Folder => Path.Combine(ProgramFiles, TaskName);
    public string Reader => Path.Combine(Folder, "SysMonitorCpu.exe");
    public string Pipe => $"Auto-{Sid}-{Process.GetCurrentProcess().SessionId}";
    public bool Installed => File.Exists(Reader);

    public static bool IsReparsePoint(string path) =>
        (Directory.Exists(path) || File.Exists(path)) &&
        (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;

    // Recover a leftover Program Files folder from a crashed install. Never
    // follow a reparse point, and never accept a caller-supplied path.
    public static bool CanRecoverInstallFolder(bool folderExists, bool isReparsePoint) =>
        folderExists && !isReparsePoint;

    public static bool ReadersMatch(string pluginReader, string installedReader)
    {
        if (!File.Exists(pluginReader) || !File.Exists(installedReader)) return true;
        var plugin = new FileInfo(pluginReader);
        var installed = new FileInfo(installedReader);
        if (plugin.Length != installed.Length) return false;
        return SHA256.HashData(File.ReadAllBytes(pluginReader))
            .AsSpan()
            .SequenceEqual(SHA256.HashData(File.ReadAllBytes(installedReader)));
    }

    [SupportedOSPlatform("windows")]
    public static CpuStartup ForUser()
    {
        using var user = WindowsIdentity.GetCurrent();
        var root = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        if (!Path.IsPathFullyQualified(root)) throw new DirectoryNotFoundException();
        return new CpuStartup(user.User!.Value, root);
    }

    // A fixed executable, no triggers and no caller-provided task parameters.
    public string TaskXml()
    {
        XNamespace ns = "http://schemas.microsoft.com/windows/2004/02/mit/task";
        return new XElement(ns + "Task", new XAttribute("version", "1.3"),
            new XElement(ns + "RegistrationInfo",
                new XElement(ns + "Description", "Reads CPU temperature while the Stream Deck System Monitor Gauges plugin is open.")),
            new XElement(ns + "Principals",
                new XElement(ns + "Principal", new XAttribute("id", "Reader"),
                    new XElement(ns + "UserId", Sid),
                    new XElement(ns + "LogonType", "InteractiveToken"),
                    new XElement(ns + "RunLevel", "HighestAvailable"))),
            new XElement(ns + "Settings",
                new XElement(ns + "MultipleInstancesPolicy", "Queue"),
                new XElement(ns + "DisallowStartIfOnBatteries", false),
                new XElement(ns + "StopIfGoingOnBatteries", false),
                new XElement(ns + "AllowStartOnDemand", true),
                new XElement(ns + "ExecutionTimeLimit", "PT0S")),
            new XElement(ns + "Actions", new XAttribute("Context", "Reader"),
                new XElement(ns + "Exec",
                    new XElement(ns + "Command", Reader),
                    new XElement(ns + "Arguments", "--auto"),
                    new XElement(ns + "WorkingDirectory", Folder)))).ToString();
    }
}
