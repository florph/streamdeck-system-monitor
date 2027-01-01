using System.Runtime.InteropServices;

namespace SysMonitorHelper;

// Win64 layouts from dxgi.h and d3dkmthk.h. LUID identifies an adapter within
// this boot only. Use PCI identity for persisted Stream Deck settings.
internal static unsafe class WindowsGpu
{
    internal const uint NvidiaVendor = 0x10de;
    internal enum InfoType : uint { AdapterAddress = 6, AdapterPerfData = 62 }
    internal enum StatType : uint { Adapter = 0, Segment = 3, Node = 5 }

    internal static bool Supported(Description device) =>
        (device.Flags & 3) == 0 && // Exclude remote and software adapters.
        device.Vendor is 0x1002 or 0x8086 or NvidiaVendor;

    [StructLayout(LayoutKind.Sequential)]
    internal struct Luid
    {
        public uint Low;
        public int High;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct Description
    {
        public fixed char Name[128];
        public uint Vendor, Device, Subsystem, Revision;
        public nuint VideoBytes, SystemBytes, SharedBytes;
        public Luid Id;
        public uint Flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct OpenAdapter
    {
        public Luid Id;
        public uint Handle;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct Info
    {
        public uint Handle, Type;
        public void* Data;
        public uint Size;
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct Address
    {
        public uint Bus, Device, Function;
    }

    [StructLayout(LayoutKind.Explicit, Size = 64)]
    internal struct Performance
    {
        [FieldOffset(0)] public uint PhysicalAdapterIndex;
        [FieldOffset(56)] public uint Temperature;
    }

    // D3DKMT_QUERYSTATISTICS overlays adapter, node and segment data at 0x18.
    // Include the complete output union even though only its prefix is read.
    [StructLayout(LayoutKind.Explicit, Size = 0x328)]
    internal struct Statistics
    {
        [FieldOffset(0)] public uint Type;
        [FieldOffset(4)] public Luid Id;
        [FieldOffset(0x18)] public uint Segments;
        [FieldOffset(0x1c)] public uint Nodes;
        [FieldOffset(0x18)] public long RunningTime;
        [FieldOffset(0x18)] public ulong CommitLimit;
        [FieldOffset(0x28)] public ulong Resident;
        [FieldOffset(0x40)] public uint Aperture;
        [FieldOffset(0x320)] public uint Index;
    }

    [DllImport("dxgi.dll", ExactSpelling = true)]
    private static extern int CreateDXGIFactory1(in Guid iid, out nint factory);
    [DllImport("gdi32.dll", ExactSpelling = true)]
    internal static extern int D3DKMTOpenAdapterFromLuid(ref OpenAdapter open);
    [DllImport("gdi32.dll", ExactSpelling = true)]
    internal static extern int D3DKMTCloseAdapter(in uint handle);
    [DllImport("gdi32.dll", ExactSpelling = true)]
    private static extern int D3DKMTQueryAdapterInfo(in Info query);
    [DllImport("gdi32.dll", ExactSpelling = true)]
    private static extern int D3DKMTQueryStatistics(ref Statistics query);

    internal static bool Query<T>(uint handle, InfoType type, out T result) where T : unmanaged
    {
        T data = default;
        var info = new Info { Handle = handle, Type = (uint)type, Data = &data, Size = (uint)sizeof(T) };
        bool ok = handle != 0 && D3DKMTQueryAdapterInfo(in info) == 0;
        result = data;
        return ok;
    }

    internal static bool Stats(Luid id, StatType type, uint index, out Statistics result)
    {
        result = new Statistics { Id = id, Type = (uint)type, Index = index };
        return D3DKMTQueryStatistics(ref result) == 0;
    }

    internal static List<Description> Enumerate()
    {
        List<Description> devices = [];
        if (!OperatingSystem.IsWindows() || !Environment.Is64BitProcess) return devices;
        Guid iid = new("770aae78-f26f-4dba-a829-253c83d1b387"); // IDXGIFactory1
        if (CreateDXGIFactory1(in iid, out var factory) < 0) return devices;
        try
        {
            // Use the two COM methods directly so the trimmed helper needs no RCWs.
            var enumAdapters1 = (delegate* unmanaged[Stdcall]<nint, uint, nint*, int>)(*(nint**)factory)[12];
            for (uint i = 0; ; i++)
            {
                nint adapter = 0;
                if (enumAdapters1(factory, i, &adapter) < 0) break;
                try
                {
                    var getDesc1 = (delegate* unmanaged[Stdcall]<nint, Description*, int>)(*(nint**)adapter)[10];
                    Description desc = default;
                    if (getDesc1(adapter, &desc) == 0 && Supported(desc))
                        devices.Add(desc);
                }
                finally { Marshal.Release(adapter); }
            }
        }
        finally { Marshal.Release(factory); }
        return devices;
    }

    internal static string Name(Description desc) => new string(desc.Name, 0, 128).TrimEnd('\0', ' ');
}
