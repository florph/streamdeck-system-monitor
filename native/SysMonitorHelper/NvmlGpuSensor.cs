using System.Runtime.InteropServices;
using System.Text;

namespace SysMonitorHelper;

[StructLayout(LayoutKind.Sequential)]
internal struct NvmlUtilization
{
    public uint Gpu;
    public uint Memory;
}

[StructLayout(LayoutKind.Sequential)]
internal struct NvmlMemory
{
    public ulong Total;
    public ulong Free;
    public ulong Used;
}

internal sealed unsafe class NvmlGpuSensor : IDisposable
{
    private readonly nint _libHandle;
    private readonly delegate* unmanaged[Cdecl]<int> _shutdown;
    private readonly delegate* unmanaged[Cdecl]<uint, nint*, int> _getHandleByIndex;
    private readonly delegate* unmanaged[Cdecl]<nint, byte*, uint, int> _getName;
    private readonly delegate* unmanaged[Cdecl]<nint, uint, uint*, int> _getTemperature;
    private readonly delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int> _getUtilization;
    private readonly delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int> _getMemoryInfo;
    private nint _deviceHandle;
    private string? _gpuName;
    private bool _disposed;

    private NvmlGpuSensor(
        nint libHandle,
        delegate* unmanaged[Cdecl]<int> shutdown,
        delegate* unmanaged[Cdecl]<uint, nint*, int> getHandleByIndex,
        delegate* unmanaged[Cdecl]<nint, byte*, uint, int> getName,
        delegate* unmanaged[Cdecl]<nint, uint, uint*, int> getTemperature,
        delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int> getUtilization,
        delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int> getMemoryInfo,
        nint deviceHandle,
        string? gpuName)
    {
        _libHandle = libHandle;
        _shutdown = shutdown;
        _getHandleByIndex = getHandleByIndex;
        _getName = getName;
        _getTemperature = getTemperature;
        _getUtilization = getUtilization;
        _getMemoryInfo = getMemoryInfo;
        _deviceHandle = deviceHandle;
        _gpuName = gpuName;
    }

    public static NvmlGpuSensor? TryCreate()
    {
        if (!OperatingSystem.IsWindows()) return null;

        nint libHandle = nint.Zero;
        if (!NativeLibrary.TryLoad("nvml.dll", out libHandle))
        {
            string fallback = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "NVIDIA Corporation",
                "NVSMI",
                "nvml.dll");
            if (!NativeLibrary.TryLoad(fallback, out libHandle))
            {
                return null;
            }
        }

        if (!TryGetExport(libHandle, "nvmlInit_v2", out nint initPtr) &&
            !TryGetExport(libHandle, "nvmlInit", out initPtr))
        {
            NativeLibrary.Free(libHandle);
            return null;
        }

        TryGetExport(libHandle, "nvmlShutdown", out nint shutdownPtr);
        if (!TryGetExport(libHandle, "nvmlDeviceGetHandleByIndex_v2", out nint handlePtr) &&
            !TryGetExport(libHandle, "nvmlDeviceGetHandleByIndex", out handlePtr))
        {
            NativeLibrary.Free(libHandle);
            return null;
        }

        TryGetExport(libHandle, "nvmlDeviceGetName", out nint namePtr);
        TryGetExport(libHandle, "nvmlDeviceGetTemperature", out nint tempPtr);
        TryGetExport(libHandle, "nvmlDeviceGetUtilizationRates", out nint utilPtr);
        TryGetExport(libHandle, "nvmlDeviceGetMemoryInfo", out nint memPtr);

        var init = (delegate* unmanaged[Cdecl]<int>)initPtr;
        if (init() != 0)
        {
            NativeLibrary.Free(libHandle);
            return null;
        }

        var getHandle = (delegate* unmanaged[Cdecl]<uint, nint*, int>)handlePtr;
        nint devHandle = nint.Zero;
        if (getHandle(0, &devHandle) != 0 || devHandle == nint.Zero)
        {
            if (shutdownPtr != nint.Zero)
            {
                ((delegate* unmanaged[Cdecl]<int>)shutdownPtr)();
            }
            NativeLibrary.Free(libHandle);
            return null;
        }

        string? gpuName = null;
        if (namePtr != nint.Zero)
        {
            byte* buf = stackalloc byte[96];
            new Span<byte>(buf, 96).Clear();
            var getNameFn = (delegate* unmanaged[Cdecl]<nint, byte*, uint, int>)namePtr;
            if (getNameFn(devHandle, buf, 96) == 0)
            {
                int len = 0;
                while (len < 96 && buf[len] != 0) len++;
                gpuName = Encoding.ASCII.GetString(buf, len).Trim();
            }
        }

        return new NvmlGpuSensor(
            libHandle,
            (delegate* unmanaged[Cdecl]<int>)shutdownPtr,
            getHandle,
            (delegate* unmanaged[Cdecl]<nint, byte*, uint, int>)namePtr,
            (delegate* unmanaged[Cdecl]<nint, uint, uint*, int>)tempPtr,
            (delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int>)utilPtr,
            (delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int>)memPtr,
            devHandle,
            gpuName);
    }

    private static bool TryGetExport(nint lib, string name, out nint ptr)
    {
        return NativeLibrary.TryGetExport(lib, name, out ptr);
    }

    public string? GpuName => _gpuName;

    public (double? LoadPercent, double? TempC, double? VramPercent) Read()
    {
        double? load = null;
        double? temp = null;
        double? vram = null;

        if (_deviceHandle == nint.Zero)
        {
            return (null, null, null);
        }

        if (_getTemperature != null)
        {
            uint t = 0;
            // NVML_TEMPERATURE_GPU = 0
            if (_getTemperature(_deviceHandle, 0, &t) == 0)
            {
                temp = t;
            }
        }

        if (_getUtilization != null)
        {
            NvmlUtilization util = default;
            if (_getUtilization(_deviceHandle, &util) == 0)
            {
                load = Math.Clamp(util.Gpu, 0u, 100u);
            }
        }

        if (_getMemoryInfo != null)
        {
            NvmlMemory mem = default;
            if (_getMemoryInfo(_deviceHandle, &mem) == 0 && mem.Total > 0)
            {
                vram = Math.Round(Math.Clamp((mem.Used / (double)mem.Total) * 100.0, 0.0, 100.0), 1);
            }
        }

        return (load, temp, vram);
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            if (_shutdown != null) _shutdown();
        }
        catch
        {
            // Ignore shutdown errors.
        }
        if (_libHandle != nint.Zero)
        {
            NativeLibrary.Free(_libHandle);
        }
    }
}
