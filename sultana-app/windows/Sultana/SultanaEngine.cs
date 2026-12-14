using System.Runtime.InteropServices;
using System.Text;

namespace Sultana;

/// <summary>
/// The sultana-bot-v4 firmware's behaviour, face and motion code, running
/// in-process through SultanaCore.dll (robot/sultana-bot-v4/host/core/sultana_core.h,
/// built by sultana-app/windows/core/build-core.mjs).
///
/// Feed it the bridge's WebSocket text frames with <see cref="Inject"/>, call
/// <see cref="Tick"/> often, and read back the screen from <see cref="Pixels"/>
/// and the arm angle from <see cref="ArmOffsetDegrees"/>. The core is a single
/// global instance and must only be used from one thread, so this class is too.
/// </summary>
internal sealed unsafe class SultanaEngine
{
    public const int ScreenWidth = 360;
    public const int ScreenHeight = 360;
    private const int PixelCount = ScreenWidth * ScreenHeight;
    private const string Library = "SultanaCore";

    public const ulong FrameHashSeed = 1_469_598_103_934_665_603;

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void TextCallback(byte* text, IntPtr user);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_init(uint nowMs, uint rngSeed);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_set_send_callback(TextCallback? callback, IntPtr user);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_set_log_callback(TextCallback? callback, IntPtr user);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_set_connected([MarshalAs(UnmanagedType.U1)] bool connected, uint nowMs);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.U1)]
    private static extern bool sultana_core_inject(byte* json, nuint length, uint nowMs);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.U1)]
    private static extern bool sultana_core_tick(uint nowMs);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern ushort* sultana_core_frame565();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern uint sultana_core_frame_count();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_frame_rgba(byte* output);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern float sultana_core_arm_offset_deg();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_led_ring_rgb(byte* output);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern nuint sultana_core_state_json(byte* output, nuint capacity);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern byte* sultana_core_preset_id();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern uint sultana_core_preset_version();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_presets_begin(byte* directory);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern void sultana_core_presets_forget();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern nuint sultana_core_presets_check_body(byte* output, nuint capacity);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sultana_core_presets_check_answer(int httpStatus, byte* json, nuint length);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern nuint sultana_core_presets_blob_path(byte* output, nuint capacity);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    private static extern int sultana_core_presets_blob(int httpStatus, byte* bytes, nuint length);

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.U1)]
    private static extern bool sultana_core_presets_on_trial();

    [DllImport(Library, CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.U1)]
    private static extern bool sultana_core_presets_refused(
        byte* id, nuint idCapacity, uint* version, byte* reason, nuint reasonCapacity);

    /// <summary>Frames the firmware sends back to the bridge (request_sessions).</summary>
    public Action<string>? OnSend;

    /// <summary>Increments whenever the screen's pixels change.</summary>
    public ulong ChangeCount { get; private set; }

    /// <summary>
    /// When set, every call hands the firmware this time instead of the
    /// monotonic clock. Exact (log-clock) replays drive time from the log.
    /// </summary>
    public uint? ManualClockMs;

    /// <summary>
    /// When non-null, every frame the firmware pushes is folded into this
    /// FNV-1a hash, exactly like `sultana-replay --frame-hash`, so a replay in
    /// the app can be checked against the CLI frame for frame.
    /// </summary>
    public ulong? FrameHash;

    /// <summary>Frames pushed since the last reset.</summary>
    public uint FramesPushed => sultana_core_frame_count();

    /// <summary>
    /// The screen, 360x360, four bytes a pixel in the order blue, green, red,
    /// alpha (255): what WPF calls Bgra32 and GDI+ Format32bppArgb. Current
    /// after <see cref="UpdatePixels"/>.
    /// </summary>
    public byte[] Pixels { get; } = new byte[PixelCount * 4];

    public uint Seed { get; private set; }

    private readonly ushort[] lastFrame = new ushort[PixelCount];
    // The core keeps these pointers, so the delegates must outlive it.
    private readonly TextCallback sendCallback;
    private readonly TextCallback logCallback;

    private uint Now => ManualClockMs ?? MonotonicClock.NowMs();

    public SultanaEngine(uint? seed = null)
    {
        Seed = seed ?? RandomSeed();
        sendCallback = (text, _) =>
        {
            if (text != null) OnSend?.Invoke(Marshal.PtrToStringUTF8((IntPtr)text) ?? "");
        };
        logCallback = (text, _) =>
        {
            if (text != null) Log.Core(Marshal.PtrToStringUTF8((IntPtr)text) ?? "");
        };
        sultana_core_set_send_callback(sendCallback, IntPtr.Zero);
        sultana_core_set_log_callback(logCallback, IntPtr.Zero);
        sultana_core_init(MonotonicClock.NowMs(), Seed);
    }

    public static uint RandomSeed() => (uint)Random.Shared.NextInt64(1, (long)uint.MaxValue + 1);

    /// <summary>
    /// Back to the state the robot boots into: asleep, disconnected.
    /// Optionally with a new RNG seed.
    /// </summary>
    public void Reset(uint? seed = null)
    {
        if (seed is uint newSeed) Seed = newSeed;
        sultana_core_init(Now, Seed);
        StartedAgain();
    }

    /// <summary>
    /// The core has gone back to asleep and disconnected, by Reset() or
    /// because its face preset changed.
    /// </summary>
    private void StartedAgain()
    {
        Array.Clear(lastFrame);
        ChangeCount++;
    }

    // ---- Face presets -------------------------------------------------------------------

    /// <summary>
    /// What the core says to do next in the exchange with the hosted bridge
    /// (the SULTANA_PRESETS_* values in sultana_core.h).
    /// </summary>
    public enum PresetAction
    {
        /// <summary>Nothing more to do.</summary>
        Nothing = 0,
        /// <summary>Download the blob and hand it to <see cref="PresetBlob"/>.</summary>
        Fetch = 1,
        /// <summary>The preset changed and the engine started again: asleep and disconnected, until told otherwise.</summary>
        Restarted = 2,
        /// <summary>Ask again now: there is a refusal to report.</summary>
        AskAgain = 3,
        /// <summary>The bridge couldn't be asked. Ask again in a minute.</summary>
        AskLater = 4,
        /// <summary>A preset is on trial; ask again once it isn't.</summary>
        Wait = 5,
    }

    /// <summary>The preset the engine is running: "builtin", or a stored preset's ID.</summary>
    public string PresetId => Marshal.PtrToStringUTF8((IntPtr)sultana_core_preset_id()) ?? "builtin";

    public uint PresetVersion => sultana_core_preset_version();

    public bool PresetIsBuiltIn => PresetId == "builtin";

    /// <summary>A new preset is on trial until the engine has run 30 s on it.</summary>
    public bool PresetOnTrial => sultana_core_presets_on_trial();

    /// <summary>A preset the core refused and won't fetch again, with the reason.</summary>
    public (string Id, uint Version, string Reason)? RefusedPreset
    {
        get
        {
            byte* id = stackalloc byte[24];
            byte* reason = stackalloc byte[64];
            uint version = 0;
            if (!sultana_core_presets_refused(id, 24, &version, reason, 64)) return null;
            return (Marshal.PtrToStringUTF8((IntPtr)id) ?? "", version, Marshal.PtrToStringUTF8((IntPtr)reason) ?? "");
        }
    }

    /// <summary>
    /// Keep downloaded presets in <paramref name="directory"/> and run
    /// whichever is kept there. Null is a PC that isn't signed in: the
    /// built-in, with anything stored left alone. The engine starts again.
    /// </summary>
    public void BeginPresets(string? directory)
    {
        if (directory == null)
        {
            sultana_core_presets_begin(null);
        }
        else
        {
            // The core takes the path as UTF-8, whatever the system's code page.
            byte[] utf8 = Encoding.UTF8.GetBytes(directory + "\0");
            fixed (byte* path = utf8)
            {
                sultana_core_presets_begin(path);
            }
        }
        StartedAgain();
    }

    /// <summary>
    /// Signing out: forget every stored preset and run the built-in. The
    /// engine starts again.
    /// </summary>
    public void ForgetPresets()
    {
        sultana_core_presets_forget();
        StartedAgain();
    }

    /// <summary>The body of the request that asks the bridge which preset to run.</summary>
    public byte[] PresetCheckBody()
    {
        byte* buffer = stackalloc byte[512];
        nuint length = sultana_core_presets_check_body(buffer, 512);
        return new ReadOnlySpan<byte>(buffer, (int)length).ToArray();
    }

    /// <summary>The bridge's answer to that request. A null status means there was none.</summary>
    public PresetAction PresetCheckAnswer(int? status, byte[]? body)
    {
        body ??= [];
        fixed (byte* bytes = body)
        {
            return Finish(sultana_core_presets_check_answer(status ?? 0, bytes, (nuint)body.Length));
        }
    }

    /// <summary>Where to GET the preset's blob from.</summary>
    public string PresetBlobPath
    {
        get
        {
            byte* buffer = stackalloc byte[96];
            nuint length = sultana_core_presets_blob_path(buffer, 96);
            return Encoding.UTF8.GetString(buffer, (int)length);
        }
    }

    /// <summary>The downloaded blob. A null status means the download got no answer.</summary>
    public PresetAction PresetBlob(int? status, byte[]? bytes)
    {
        bytes ??= [];
        fixed (byte* blob = bytes)
        {
            return Finish(sultana_core_presets_blob(status ?? 0, blob, (nuint)bytes.Length));
        }
    }

    private PresetAction Finish(int raw)
    {
        PresetAction action = Enum.IsDefined(typeof(PresetAction), raw) ? (PresetAction)raw : PresetAction.Nothing;
        if (action == PresetAction.Restarted) StartedAgain();
        return action;
    }

    public void SetConnected(bool connected) => sultana_core_set_connected(connected, Now);

    /// <summary>One received WebSocket text frame. False if it wasn't JSON.</summary>
    public bool Inject(string text)
    {
        byte[] utf8 = Encoding.UTF8.GetBytes(text);
        fixed (byte* bytes = utf8)
        {
            return sultana_core_inject(bytes, (nuint)utf8.Length, Now);
        }
    }

    /// <summary>One iteration of the firmware's loop(). True if the screen changed.</summary>
    public bool Tick()
    {
        if (!sultana_core_tick(Now)) return false;
        ushort* frame = sultana_core_frame565();
        if (frame == null) return false;
        var pushed = new ReadOnlySpan<ushort>(frame, PixelCount);
        if (FrameHash is ulong hash)
        {
            foreach (byte b in MemoryMarshal.AsBytes(pushed)) hash = unchecked((hash ^ b) * 1_099_511_628_211);
            FrameHash = hash;
        }
        if (pushed.SequenceEqual(lastFrame)) return false;
        pushed.CopyTo(lastFrame);
        ChangeCount++;
        return true;
    }

    /// <summary>Refreshes <see cref="Pixels"/> from the firmware's last frame.</summary>
    public void UpdatePixels()
    {
        fixed (byte* pixels = Pixels)
        {
            // Red, green, blue, alpha from the core; swap to blue, green, red, alpha.
            sultana_core_frame_rgba(pixels);
            for (byte* p = pixels, end = pixels + PixelCount * 4; p < end; p += 4)
            {
                (p[0], p[2]) = (p[2], p[0]);
            }
        }
    }

    /// <summary>
    /// The arm offset the firmware last commanded, in degrees (±45,
    /// fractional). The robot's gear mirrors it: one arm at +θ, the other at −θ.
    /// </summary>
    public double ArmOffsetDegrees => sultana_core_arm_offset_deg();

    /// <summary>
    /// The mood ring's colour as the screen shows it (rounded to the panel's
    /// 5, 6 and 5 bits, like every pixel of the frame), or null when the
    /// firmware draws no ring (black).
    /// </summary>
    public (byte R, byte G, byte B)? MoodRingColour
    {
        get
        {
            byte* rgb = stackalloc byte[3];
            sultana_core_led_ring_rgb(rgb);
            if (rgb[0] == 0 && rgb[1] == 0 && rgb[2] == 0) return null;
            return ((byte)((rgb[0] & 0xF8) | (rgb[0] >> 5)), (byte)((rgb[1] & 0xFC) | (rgb[1] >> 6)),
                (byte)((rgb[2] & 0xF8) | (rgb[2] >> 5)));
        }
    }

    /// <summary>Debug snapshot: verb, expression, valence/activation, latch, …</summary>
    public string StateJson()
    {
        byte* buffer = stackalloc byte[1024];
        nuint length = sultana_core_state_json(buffer, 1024);
        return Encoding.UTF8.GetString(buffer, (int)length);
    }
}
