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

[StructLayout(LayoutKind.Sequential)]
internal unsafe struct NvmlPciInfo
{
    public fixed byte BusIdLegacy[16];
    public uint Domain;
    public uint Bus;
    public uint Device;
    public uint PciDeviceId;
    public uint PciSubSystemId;
    public fixed byte BusId[32];
}

internal sealed unsafe class NvmlGpuSensor : IDisposable
{
    internal sealed class Device
    {
        public int Index { get; }
        public nint Handle { get; }
        public string? Name { get; }
        public uint? Bus { get; }
        public uint? PciDevice { get; }
        public uint? Function { get; }

        public Device(int index, nint handle, string? name, uint? bus, uint? pciDevice, uint? function)
        {
            Index = index;
            Handle = handle;
            Name = name;
            Bus = bus;
            PciDevice = pciDevice;
            Function = function;
        }
    }

    private readonly nint _libHandle;
    private readonly delegate* unmanaged[Cdecl]<int> _shutdown;
    private readonly delegate* unmanaged[Cdecl]<nint, byte*, uint, int> _getName;
    private readonly delegate* unmanaged[Cdecl]<nint, uint, uint*, int> _getTemperature;
    private readonly delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int> _getUtilization;
    private readonly delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int> _getMemoryInfo;
    private readonly List<Device> _devices = [];
    private bool _disposed;

    private NvmlGpuSensor(
        nint libHandle,
        delegate* unmanaged[Cdecl]<int> shutdown,
        delegate* unmanaged[Cdecl]<nint, byte*, uint, int> getName,
        delegate* unmanaged[Cdecl]<nint, uint, uint*, int> getTemperature,
        delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int> getUtilization,
        delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int> getMemoryInfo)
    {
        _libHandle = libHandle;
        _shutdown = shutdown;
        _getName = getName;
        _getTemperature = getTemperature;
        _getUtilization = getUtilization;
        _getMemoryInfo = getMemoryInfo;
    }

    public IReadOnlyList<Device> Devices => _devices;
    public string? GpuName => _devices.Count > 0 ? _devices[0].Name : null;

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

        if (!TryGetExport(libHandle, "nvmlDeviceGetCount_v2", out nint countPtr) &&
            !TryGetExport(libHandle, "nvmlDeviceGetCount", out countPtr))
        {
            NativeLibrary.Free(libHandle);
            return null;
        }

        TryGetExport(libHandle, "nvmlDeviceGetName", out nint namePtr);
        TryGetExport(libHandle, "nvmlDeviceGetTemperature", out nint tempPtr);
        TryGetExport(libHandle, "nvmlDeviceGetUtilizationRates", out nint utilPtr);
        TryGetExport(libHandle, "nvmlDeviceGetMemoryInfo", out nint memPtr);
        if (!TryGetExport(libHandle, "nvmlDeviceGetPciInfo_v3", out nint pciPtr) &&
            !TryGetExport(libHandle, "nvmlDeviceGetPciInfo_v2", out pciPtr) &&
            !TryGetExport(libHandle, "nvmlDeviceGetPciInfo", out pciPtr))
        {
            pciPtr = nint.Zero;
        }

        var init = (delegate* unmanaged[Cdecl]<int>)initPtr;
        if (init() != 0)
        {
            NativeLibrary.Free(libHandle);
            return null;
        }

        var sensor = new NvmlGpuSensor(
            libHandle,
            (delegate* unmanaged[Cdecl]<int>)shutdownPtr,
            (delegate* unmanaged[Cdecl]<nint, byte*, uint, int>)namePtr,
            (delegate* unmanaged[Cdecl]<nint, uint, uint*, int>)tempPtr,
            (delegate* unmanaged[Cdecl]<nint, NvmlUtilization*, int>)utilPtr,
            (delegate* unmanaged[Cdecl]<nint, NvmlMemory*, int>)memPtr);

        var getCount = (delegate* unmanaged[Cdecl]<uint*, int>)countPtr;
        uint count = 0;
        if (getCount(&count) != 0 || count == 0)
        {
            sensor.Dispose();
            return null;
        }

        var getHandle = (delegate* unmanaged[Cdecl]<uint, nint*, int>)handlePtr;
        var getPci = pciPtr == nint.Zero ? null : (delegate* unmanaged[Cdecl]<nint, NvmlPciInfo*, int>)pciPtr;
        for (uint i = 0; i < count; i++)
        {
            nint devHandle = nint.Zero;
            if (getHandle(i, &devHandle) != 0 || devHandle == nint.Zero) continue;
            sensor._devices.Add(sensor.ReadIdentity((int)i, devHandle, getPci));
        }

        if (sensor._devices.Count == 0)
        {
            sensor.Dispose();
            return null;
        }

        return sensor;
    }

    private Device ReadIdentity(int index, nint handle, delegate* unmanaged[Cdecl]<nint, NvmlPciInfo*, int> getPci)
    {
        string? name = ReadName(handle);
        uint? bus = null, device = null, function = null;
        if (getPci != null)
        {
            NvmlPciInfo pci = default;
            if (getPci(handle, &pci) == 0)
            {
                bus = pci.Bus;
                device = pci.Device;
                string busId = ReadFixedAscii(pci.BusId, 32);
                if (busId.Length == 0) busId = ReadFixedAscii(pci.BusIdLegacy, 16);
                if (TryParseBusId(busId, out uint parsedBus, out uint parsedDevice, out uint parsedFunction))
                {
                    bus = parsedBus;
                    device = parsedDevice;
                    function = parsedFunction;
                }
            }
        }
        return new Device(index, handle, name, bus, device, function);
    }

    private string? ReadName(nint handle)
    {
        if (_getName == null) return null;
        byte* buf = stackalloc byte[96];
        new Span<byte>(buf, 96).Clear();
        if (_getName(handle, buf, 96) != 0) return null;
        int len = 0;
        while (len < 96 && buf[len] != 0) len++;
        return Encoding.ASCII.GetString(buf, len).Trim();
    }

    private static string ReadFixedAscii(byte* buf, int length)
    {
        int len = 0;
        while (len < length && buf[len] != 0) len++;
        return Encoding.ASCII.GetString(buf, len).Trim();
    }

    internal static bool TryParseBusId(string busId, out uint bus, out uint device, out uint function)
    {
        bus = device = function = 0;
        // NVML bus ids look like 00000000:01:00.0 or 0000:01:00.0
        int first = busId.IndexOf(':');
        int second = first < 0 ? -1 : busId.IndexOf(':', first + 1);
        int dot = busId.LastIndexOf('.');
        if (first < 0 || second < 0 || dot < second) return false;
        return uint.TryParse(busId.AsSpan(first + 1, second - first - 1), System.Globalization.NumberStyles.HexNumber, null, out bus)
            && uint.TryParse(busId.AsSpan(second + 1, dot - second - 1), System.Globalization.NumberStyles.HexNumber, null, out device)
            && uint.TryParse(busId.AsSpan(dot + 1), System.Globalization.NumberStyles.HexNumber, null, out function);
    }

    private static bool TryGetExport(nint lib, string name, out nint ptr)
    {
        return NativeLibrary.TryGetExport(lib, name, out ptr);
    }

    public (double? LoadPercent, double? TempC, double? VramPercent) Read() =>
        _devices.Count > 0 ? Read(_devices[0]) : (null, null, null);

    public (double? LoadPercent, double? TempC, double? VramPercent) Read(Device device)
    {
        double? load = null;
        double? temp = null;
        double? vram = null;

        if (device.Handle == nint.Zero)
        {
            return (null, null, null);
        }

        if (_getTemperature != null)
        {
            uint t = 0;
            if (_getTemperature(device.Handle, 0, &t) == 0)
            {
                temp = t;
            }
        }

        if (_getUtilization != null)
        {
            NvmlUtilization util = default;
            if (_getUtilization(device.Handle, &util) == 0)
            {
                load = Math.Clamp(util.Gpu, 0u, 100u);
            }
        }

        if (_getMemoryInfo != null)
        {
            NvmlMemory mem = default;
            if (_getMemoryInfo(device.Handle, &mem) == 0 && mem.Total > 0)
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
