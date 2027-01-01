using System.Runtime.InteropServices;

namespace SysMonitorHelper;

internal sealed class CpuRamSensor
{
    [StructLayout(LayoutKind.Sequential)]
    private struct FileTime
    {
        public uint Low;
        public uint High;

        public ulong ToUInt64() => ((ulong)High << 32) | Low;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatusEx
    {
        public uint Length;
        public uint MemoryLoad;
        public ulong TotalPhys;
        public ulong AvailPhys;
        public ulong TotalPageFile;
        public ulong AvailPageFile;
        public ulong TotalVirtual;
        public ulong AvailVirtual;
        public ulong AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetSystemTimes(out FileTime idleTime, out FileTime kernelTime, out FileTime userTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);

    private bool _hasPrev;
    private ulong _prevIdle;
    private ulong _prevKernel;
    private ulong _prevUser;

    public void Prime()
    {
        if (!OperatingSystem.IsWindows()) return;
        if (GetSystemTimes(out var idle, out var kernel, out var user))
        {
            _prevIdle = idle.ToUInt64();
            _prevKernel = kernel.ToUInt64();
            _prevUser = user.ToUInt64();
            _hasPrev = true;
        }
    }

    public double ReadCpuPercent()
    {
        if (!OperatingSystem.IsWindows()) return 0;
        if (!GetSystemTimes(out var idleFt, out var kernelFt, out var userFt))
        {
            return 0;
        }

        ulong idle = idleFt.ToUInt64();
        ulong kernel = kernelFt.ToUInt64();
        ulong user = userFt.ToUInt64();

        if (!_hasPrev)
        {
            _prevIdle = idle;
            _prevKernel = kernel;
            _prevUser = user;
            _hasPrev = true;
            return 0;
        }

        ulong idleDiff = idle >= _prevIdle ? idle - _prevIdle : 0;
        ulong kernelDiff = kernel >= _prevKernel ? kernel - _prevKernel : 0;
        ulong userDiff = user >= _prevUser ? user - _prevUser : 0;

        _prevIdle = idle;
        _prevKernel = kernel;
        _prevUser = user;

        // In Win32 GetSystemTimes, kernelTime includes idleTime.
        ulong total = kernelDiff + userDiff;
        if (total == 0) return 0;

        double busy = total > idleDiff ? total - idleDiff : 0;
        return Math.Round(Math.Clamp((busy / total) * 100.0, 0.0, 100.0), 1);
    }

    public (double Percent, double UsedGb, double TotalGb) ReadRam()
    {
        if (!OperatingSystem.IsWindows()) return (0, 0, 0);

        var mem = new MemoryStatusEx { Length = (uint)Marshal.SizeOf<MemoryStatusEx>() };
        if (!GlobalMemoryStatusEx(ref mem) || mem.TotalPhys == 0)
        {
            return (0, 0, 0);
        }

        double totalGb = mem.TotalPhys / (1024.0 * 1024.0 * 1024.0);
        double usedGb = (mem.TotalPhys - mem.AvailPhys) / (1024.0 * 1024.0 * 1024.0);
        double pct = Math.Clamp((usedGb / totalGb) * 100.0, 0.0, 100.0);

        return (Math.Round(pct, 1), Math.Round(usedGb, 1), Math.Round(totalGb, 1));
    }
}
