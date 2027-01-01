using System.Security.AccessControl;
using System.Security.Principal;
using SystemMonitor;

internal static class StartupSetup
{
    // Only reached by a user-requested UAC launch of the bundled reader.
    public static int Configure(bool install, string expectedSid)
    {
        var startup = CpuStartup.ForUser();
        using var identity = WindowsIdentity.GetCurrent();
        if (expectedSid != startup.Sid ||
            !new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
            return 3;

        dynamic scheduler = Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service", true)!)!;
        scheduler.Connect();
        dynamic root = scheduler.GetFolder(@"\");
        if (!install)
        {
            if (Directory.Exists(startup.Folder) && CpuStartup.IsReparsePoint(startup.Folder))
                return 4;
            if (!startup.Installed && !Directory.Exists(startup.Folder))
            {
                try { root.DeleteTask(startup.TaskName, 0); }
                catch (Exception ex) when (ex.HResult == unchecked((int)0x80070002)) { }
                return 0;
            }
            // The previous reader can still be unwinding Computer.Close().
            if (startup.Installed)
            {
                for (int i = 0; i < 50; i++)
                {
                    try
                    {
                        using var file = File.Open(startup.Reader, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                        break;
                    }
                    catch (Exception ex) when (i < 49 && ex is IOException or UnauthorizedAccessException) { Thread.Sleep(100); }
                }
            }
            try { root.DeleteTask(startup.TaskName, 0); }
            catch (Exception ex) when (ex.HResult == unchecked((int)0x80070002)) { }
            if (File.Exists(startup.Reader)) File.Delete(startup.Reader);
            if (Directory.Exists(startup.Folder)) Directory.Delete(startup.Folder, recursive: false);
            return 0;
        }

        // Never point an elevated task at the editable Stream Deck plugin folder.
        // The owner is Administrators. The logged-in user has read/execute only.
        if (Directory.Exists(startup.Folder))
        {
            if (!CpuStartup.CanRecoverInstallFolder(true, CpuStartup.IsReparsePoint(startup.Folder)))
                return 4;
            try { root.DeleteTask(startup.TaskName, 0); }
            catch (Exception ex) when (ex.HResult == unchecked((int)0x80070002)) { }
            foreach (var file in Directory.GetFiles(startup.Folder))
            {
                if (CpuStartup.IsReparsePoint(file)) return 4;
                File.Delete(file);
            }
            if (Directory.GetDirectories(startup.Folder).Length > 0) return 4;
            Directory.Delete(startup.Folder, recursive: false);
        }

        var security = new DirectorySecurity();
        security.SetSecurityDescriptorSddlForm(
            $"O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;{startup.Sid})");
        new DirectoryInfo(startup.Folder).Create(security);
        try
        {
            // Copy only the running self-contained binary, never an input path.
            using (var source = File.OpenRead(Environment.ProcessPath!))
            using (var target = new FileStream(startup.Reader, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                source.CopyTo(target);

            var fileSecurity = new FileSecurity();
            fileSecurity.SetOwner(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null));
            new FileInfo(startup.Reader).SetAccessControl(fileSecurity);

            const int create = 2, noExtraPrincipalRights = 16, interactiveToken = 3;
            string rights = $"O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGX;;;{startup.Sid})";
            root.RegisterTask(startup.TaskName, startup.TaskXml(), create | noExtraPrincipalRights,
                startup.Sid, null, interactiveToken, rights);
            return 0;
        }
        catch
        {
            File.Delete(startup.Reader);
            Directory.Delete(startup.Folder, recursive: false);
            throw;
        }
    }
}
