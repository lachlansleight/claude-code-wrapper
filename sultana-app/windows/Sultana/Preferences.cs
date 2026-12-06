using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Threading;
using Microsoft.Win32;

namespace Sultana;

internal enum TurnEndFlash
{
    Off,
    Once,
    UntilActive,
}

internal enum BridgeMode
{
    /// <summary>The app runs the bridge itself (BuiltInBridge) on port 8787.</summary>
    BuiltIn,
    /// <summary>A bridge run some other way, here or on another computer.</summary>
    External,
}

/// <summary>The robot window's size (a setting): a preset, or a custom width.</summary>
internal enum RobotSize
{
    Small,
    Medium,
    Large,
    Custom,
}

internal static class RobotSizes
{
    public static readonly RobotSize[] Presets = [RobotSize.Small, RobotSize.Medium, RobotSize.Large];
    /// <summary>Custom widths run from half of Small to twice Large.</summary>
    public const double MinWidth = 110;
    public const double MaxWidth = 920;

    public static string Label(this RobotSize size) => size.ToString();

    /// <summary>The window's width in device-independent pixels; null for custom.</summary>
    public static double? Width(this RobotSize size) => size switch
    {
        RobotSize.Small => 220,
        RobotSize.Medium => 320,
        RobotSize.Large => 460,
        _ => null,
    };

    public static double Clamp(double width) => Math.Min(Math.Max(width, MinWidth), MaxWidth);
}

internal static class Labels
{
    public static string Label(this TurnEndFlash flash) => flash switch
    {
        TurnEndFlash.Off => "Don't flash",
        TurnEndFlash.Once => "Flash once",
        _ => "Flash until I click it",
    };

    public static string Label(this BridgeMode mode) => mode == BridgeMode.BuiltIn ? "Built-in bridge" : "External bridge";

    /// <summary>Settings are stored under the Mac app's names: camelCase.</summary>
    public static string Stored<T>(T value) where T : struct, Enum
    {
        string name = value.ToString();
        return char.ToLowerInvariant(name[0]) + name[1..];
    }

    public static T? Parse<T>(string? stored) where T : struct, Enum =>
        Enum.TryParse(stored, ignoreCase: true, out T value) && Enum.IsDefined(value) ? value : null;
}

/// <summary>
/// Where settings are kept: %APPDATA%\Sultana\settings.json, one flat JSON
/// object. Any setting can be overridden for one run with a launch argument,
/// which is read without being stored: `Sultana.exe -bridgeMode external
/// -allowNetworkRobots true`.
/// </summary>
internal sealed class SettingsStore
{
    public static SettingsStore Shared { get; } = new();

    private readonly string path = Path.Combine(AppPaths.Settings, "settings.json");
    private readonly JsonObject values;
    private readonly Dictionary<string, string> overrides = new(StringComparer.Ordinal);
    private DispatcherTimer? saveTimer;

    private SettingsStore()
    {
        JsonObject? loaded = null;
        try
        {
            if (File.Exists(path)) loaded = JsonNode.Parse(File.ReadAllText(path)) as JsonObject;
        }
        catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException)
        {
            Log.App($"can't read {path}: {error.Message}");
        }
        values = loaded ?? [];

        string[] arguments = Environment.GetCommandLineArgs();
        for (int i = 1; i + 1 < arguments.Length; i++)
        {
            if (arguments[i].StartsWith('-') && !arguments[i].StartsWith("--"))
            {
                overrides[arguments[i][1..]] = arguments[i + 1];
                i++;
            }
        }
    }

    public bool Has(string key) => overrides.ContainsKey(key) || values.ContainsKey(key);

    public string? GetString(string key)
    {
        if (overrides.TryGetValue(key, out string? value)) return value;
        return values[key] is JsonValue stored && stored.TryGetValue(out string? text) ? text : null;
    }

    public bool? GetBool(string key)
    {
        if (overrides.TryGetValue(key, out string? value))
        {
            return value.ToLowerInvariant() is "true" or "yes" or "1";
        }
        return values[key] is JsonValue stored && stored.TryGetValue(out bool flag) ? flag : null;
    }

    public double? GetDouble(string key)
    {
        if (overrides.TryGetValue(key, out string? value))
        {
            return double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out double parsed) ? parsed : null;
        }
        return values[key] is JsonValue stored && stored.TryGetValue(out double number) ? number : null;
    }

    public int? GetInt(string key) => GetDouble(key) is double number ? (int)Math.Round(number) : null;

    public void Set(string key, string? value) => Store(key, value == null ? null : JsonValue.Create(value));
    public void Set(string key, bool value) => Store(key, JsonValue.Create(value));
    public void Set(string key, double value) => Store(key, JsonValue.Create(value));
    public void Set(string key, int value) => Store(key, JsonValue.Create(value));
    public void Remove(string key) => Store(key, null);

    private void Store(string key, JsonNode? value)
    {
        if (value == null) values.Remove(key);
        else values[key] = value;
        // Sliders change a setting many times a second: write once things settle.
        saveTimer?.Stop();
        saveTimer = Ui.After(TimeSpan.FromMilliseconds(300), Flush);
    }

    /// <summary>Writes the file now (also called as the app quits).</summary>
    public void Flush()
    {
        if (saveTimer == null) return;
        saveTimer.Stop();
        saveTimer = null;
        try
        {
            Directory.CreateDirectory(AppPaths.Settings);
            string temporary = path + ".new";
            File.WriteAllText(temporary, values.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            File.Move(temporary, path, overwrite: true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            Log.App($"can't write {path}: {error.Message}");
        }
    }
}

/// <summary>A model the Settings window watches.</summary>
internal abstract class Observable : INotifyPropertyChanged
{
    public event PropertyChangedEventHandler? PropertyChanged;

    protected void Changed([CallerMemberName] string? property = null) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(property));

    /// <summary>Sets a field and announces it, if the value is new.</summary>
    protected bool Set<T>(ref T field, T value, [CallerMemberName] string? property = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value)) return false;
        field = value;
        Changed(property);
        return true;
    }

    /// <summary>Calls back whenever one of these properties changes.</summary>
    public void Observe(Action action, params string[] properties)
    {
        PropertyChanged += (_, change) =>
        {
            if (properties.Length == 0 || properties.Contains(change.PropertyName)) action();
        };
    }
}

/// <summary>
/// User settings. The bridge token lives in Windows Credential Manager;
/// everything else in settings.json. Environment variables override the
/// stored connection settings without changing them (handy while developing):
/// SULTANA_BRIDGE_MODE (builtIn or external), SULTANA_BRIDGE_PORT and
/// SULTANA_BRIDGE_TOKEN for either mode, SULTANA_BRIDGE_HOST for external.
/// </summary>
internal sealed class AppPreferences : Observable
{
    private static class Key
    {
        public const string BridgeMode = "bridgeMode";
        public const string AllowNetworkRobots = "allowNetworkRobots";
        public const string BridgeTurnLogs = "bridgeTurnLogs";
        public const string Host = "bridgeHost";
        public const string Port = "bridgePort";
        public const string TurnEndFlash = "turnEndFlash";
        public const string AttentionFlash = "attentionFlash";
        public const string IconFramesPerSecond = "iconFramesPerSecond";
        public const string RobotWindowVisible = "robotWindowVisible";
        public const string RobotWindowOnTop = "robotWindowOnTop";
        public const string ArmColorHex = "armColorHex";
        public const string BodyColorHex = "bodyColorHex";
        public const string RobotSize = "robotSize";
        public const string RobotCustomWidth = "robotCustomWidth";
        public const string RobotWindowX = "robotWindowX";
        public const string RobotWindowY = "robotWindowY";
    }

    public static readonly int[] IconFrameRates = [30, 15, 10];
    /// <summary>The sultana plugin's hooks post to this port, so the built-in bridge always uses it.</summary>
    public const int BuiltInPort = 8787;
    public const string TokenCredential = "bridge-token";

    private readonly SettingsStore store = SettingsStore.Shared;

    private BridgeMode bridgeMode;
    private bool allowNetworkRobots;
    private string host;
    private int port;
    private string token;
    private TurnEndFlash turnEndFlash;
    private bool attentionFlash;
    private int iconFramesPerSecond;
    private bool robotWindowVisible;
    private bool robotWindowOnTop;
    private string armColorHex;
    private string bodyColorHex;
    private RobotSize robotSize;
    private double robotCustomWidth;

    public BridgeMode BridgeMode
    {
        get => bridgeMode;
        set { if (Set(ref bridgeMode, value)) store.Set(Key.BridgeMode, Labels.Stored(value)); }
    }

    /// <summary>
    /// Whether the built-in bridge listens on every interface, so robots can
    /// reach it, or only on this PC.
    /// </summary>
    public bool AllowNetworkRobots
    {
        get => allowNetworkRobots;
        set { if (Set(ref allowNetworkRobots, value)) store.Set(Key.AllowNetworkRobots, value); }
    }

    /// <summary>
    /// Per-turn hook logs from the built-in bridge, for making fixtures. No UI:
    /// add "bridgeTurnLogs": true to settings.json.
    /// </summary>
    public bool BridgeTurnLogs { get; }

    public string Host
    {
        get => host;
        set { if (Set(ref host, value)) store.Set(Key.Host, value); }
    }

    public int Port
    {
        get => port;
        set { if (Set(ref port, value)) store.Set(Key.Port, value); }
    }

    public string Token
    {
        get => token;
        private set => Set(ref token, value);
    }

    public TurnEndFlash TurnEndFlash
    {
        get => turnEndFlash;
        set { if (Set(ref turnEndFlash, value)) store.Set(Key.TurnEndFlash, Labels.Stored(value)); }
    }

    public bool AttentionFlash
    {
        get => attentionFlash;
        set { if (Set(ref attentionFlash, value)) store.Set(Key.AttentionFlash, value); }
    }

    public int IconFramesPerSecond
    {
        get => iconFramesPerSecond;
        set { if (Set(ref iconFramesPerSecond, value)) store.Set(Key.IconFramesPerSecond, value); }
    }

    public bool RobotWindowVisible
    {
        get => robotWindowVisible;
        set { if (Set(ref robotWindowVisible, value)) store.Set(Key.RobotWindowVisible, value); }
    }

    public bool RobotWindowOnTop
    {
        get => robotWindowOnTop;
        set { if (Set(ref robotWindowOnTop, value)) store.Set(Key.RobotWindowOnTop, value); }
    }

    /// <summary>The robot's arm colour, "#RRGGBB".</summary>
    public string ArmColorHex
    {
        get => armColorHex;
        set { if (Set(ref armColorHex, value)) store.Set(Key.ArmColorHex, value); }
    }

    /// <summary>The robot's body colour, "#RRGGBB"; its rim is shaded darker.</summary>
    public string BodyColorHex
    {
        get => bodyColorHex;
        set { if (Set(ref bodyColorHex, value)) store.Set(Key.BodyColorHex, value); }
    }

    public RobotSize RobotSize
    {
        get => robotSize;
        set
        {
            if (!Set(ref robotSize, value)) return;
            store.Set(Key.RobotSize, Labels.Stored(value));
            Changed(nameof(RobotWidth));
        }
    }

    /// <summary>The width for RobotSize.Custom, in device-independent pixels.</summary>
    public double RobotCustomWidth
    {
        get => robotCustomWidth;
        set
        {
            if (!Set(ref robotCustomWidth, value)) return;
            store.Set(Key.RobotCustomWidth, value);
            Changed(nameof(RobotWidth));
        }
    }

    /// <summary>The robot window's width, whichever kind of size is chosen.</summary>
    public double RobotWidth => robotSize.Width() ?? robotCustomWidth;

    /// <summary>Where the robot window was left, in screen pixels; null until it has been moved.</summary>
    public (int X, int Y)? RobotWindowPosition
    {
        get => store.GetInt(Key.RobotWindowX) is int x && store.GetInt(Key.RobotWindowY) is int y ? (x, y) : null;
        set
        {
            if (value is not (int x, int y)) return;
            store.Set(Key.RobotWindowX, x);
            store.Set(Key.RobotWindowY, y);
        }
    }

    public BridgeMode? EnvironmentMode { get; }
    public string? EnvironmentHost { get; }
    public int? EnvironmentPort { get; }
    public string? EnvironmentToken { get; }
    public bool HasEnvironmentOverride =>
        EnvironmentMode != null || EnvironmentHost != null || EnvironmentPort != null || EnvironmentToken != null;

    public AppPreferences()
    {
        string? storedHost = store.GetString(Key.Host);
        int storedPort = store.GetInt(Key.Port) ?? 0;
        host = storedHost ?? "127.0.0.1";
        port = storedPort == 0 ? BuiltInPort : storedPort;
        // Someone who typed in a bridge at another address or port keeps
        // using it, unless they have chosen a mode since.
        bool pointsElsewhere = !IsLoopback(host) || (storedPort != 0 && storedPort != BuiltInPort);
        bridgeMode = Labels.Parse<BridgeMode>(store.GetString(Key.BridgeMode))
            ?? (storedHost != null && pointsElsewhere ? BridgeMode.External : BridgeMode.BuiltIn);
        allowNetworkRobots = store.GetBool(Key.AllowNetworkRobots) ?? false;
        BridgeTurnLogs = store.GetBool(Key.BridgeTurnLogs) ?? false;
        turnEndFlash = Labels.Parse<TurnEndFlash>(store.GetString(Key.TurnEndFlash)) ?? TurnEndFlash.Once;
        attentionFlash = store.GetBool(Key.AttentionFlash) ?? true;
        int fps = store.GetInt(Key.IconFramesPerSecond) ?? 0;
        iconFramesPerSecond = IconFrameRates.Contains(fps) ? fps : 15;
        robotWindowVisible = store.GetBool(Key.RobotWindowVisible) ?? true;
        robotWindowOnTop = store.GetBool(Key.RobotWindowOnTop) ?? false;
        string storedArm = store.GetString(Key.ArmColorHex) ?? "";
        armColorHex = RobotLayout.ParseHex(storedArm) == null ? RobotLayout.DefaultArmColorHex : storedArm;
        string storedBody = store.GetString(Key.BodyColorHex) ?? "";
        bodyColorHex = RobotLayout.ParseHex(storedBody) == null ? RobotLayout.DefaultBodyColorHex : storedBody;
        double storedWidth = store.GetDouble(Key.RobotCustomWidth) ?? 0;
        robotCustomWidth = storedWidth > 0 ? RobotSizes.Clamp(storedWidth) : 320;
        robotSize = Labels.Parse<RobotSize>(store.GetString(Key.RobotSize)) ?? RobotSize.Medium;

        static string? Variable(string name) =>
            Environment.GetEnvironmentVariable(name) is { Length: > 0 } value ? value : null;
        EnvironmentMode = Labels.Parse<BridgeMode>(Variable("SULTANA_BRIDGE_MODE"));
        EnvironmentHost = Variable("SULTANA_BRIDGE_HOST");
        EnvironmentPort = int.TryParse(Variable("SULTANA_BRIDGE_PORT"), out int environmentPort) ? environmentPort : null;
        EnvironmentToken = Variable("SULTANA_BRIDGE_TOKEN");
        // With a token from the environment, Credential Manager is never touched.
        token = EnvironmentToken == null ? (CredentialStore.Read(TokenCredential) ?? "") : "";
    }

    public static bool IsLoopback(string host) => host is "127.0.0.1" or "localhost" or "::1";

    public BridgeMode Mode => EnvironmentMode ?? bridgeMode;

    /// <summary>The endpoint to connect to, environment overrides applied.</summary>
    public BridgeEndpoint Endpoint => Mode == BridgeMode.BuiltIn
        ? new BridgeEndpoint("127.0.0.1", EnvironmentPort ?? BuiltInPort, EnvironmentToken ?? token)
        : new BridgeEndpoint(EnvironmentHost ?? host, EnvironmentPort ?? port, EnvironmentToken ?? token);

    /// <summary>
    /// How to run the built-in bridge; <paramref name="relay"/> is where it
    /// should pass this PC's events on to, if anywhere (CloudAccount.Relay).
    /// </summary>
    public BuiltInBridge.Configuration BuiltInConfiguration(CloudRelay? relay) => new(
        Host: allowNetworkRobots ? "0.0.0.0" : "127.0.0.1",
        Port: EnvironmentPort ?? BuiltInPort,
        Token: EnvironmentToken ?? token,
        TurnLogs: BridgeTurnLogs,
        UpstreamUrl: relay?.Url,
        UpstreamBus: relay?.Bus,
        UpstreamKey: relay?.Key,
        UpstreamRaw: relay?.Raw ?? false);

    /// <summary>
    /// The built-in bridge needs a token for the clients that connect to it
    /// (this app and robots), so make one the first time it runs.
    /// </summary>
    public void EnsureToken()
    {
        if (EnvironmentToken != null || token.Length > 0) return;
        string made = Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
        CredentialStore.Write(TokenCredential, made);
        Token = made;
    }

    public void SaveToken(string newToken)
    {
        string trimmed = newToken.Trim();
        if (trimmed.Length == 0 || trimmed == token) return;
        CredentialStore.Write(TokenCredential, trimmed);
        Token = trimmed;
    }

    public void SaveConnection(string newHost, int newPort, string newToken)
    {
        Host = newHost.Trim();
        Port = newPort;
        SaveToken(newToken);
    }
}

/// <summary>
/// Open at login, through the per-user Run key. It records where the app is
/// now, so put Sultana somewhere permanent before turning it on. Windows lets
/// people switch start-up apps off in Task Manager, which it records
/// separately; that shows here as <see cref="State.TurnedOffInWindows"/>.
/// </summary>
internal static class LoginItem
{
    public enum State
    {
        Disabled,
        Enabled,
        TurnedOffInWindows,
    }

    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string ApprovedKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    private const string ValueName = "Sultana";

    private static string Command => $"\"{AppPaths.ExecutablePath}\"";

    public static State Status
    {
        get
        {
            using RegistryKey? run = Registry.CurrentUser.OpenSubKey(RunKey);
            if (run?.GetValue(ValueName) is not string command
                || !string.Equals(command, Command, StringComparison.OrdinalIgnoreCase))
            {
                return State.Disabled;
            }
            using RegistryKey? approved = Registry.CurrentUser.OpenSubKey(ApprovedKey);
            // An odd first byte means switched off (Task Manager, or Settings ▸ Apps ▸ Startup).
            if (approved?.GetValue(ValueName) is byte[] flags && flags.Length > 0 && (flags[0] & 1) != 0)
            {
                return State.TurnedOffInWindows;
            }
            return State.Enabled;
        }
    }

    public static void SetEnabled(bool enabled)
    {
        using RegistryKey run = Registry.CurrentUser.CreateSubKey(RunKey);
        if (enabled)
        {
            run.SetValue(ValueName, Command);
            using RegistryKey? approved = Registry.CurrentUser.OpenSubKey(ApprovedKey, writable: true);
            approved?.DeleteValue(ValueName, throwOnMissingValue: false);
        }
        else
        {
            run.DeleteValue(ValueName, throwOnMissingValue: false);
        }
    }
}

/// <summary>
/// The app's secrets, stored as generic credentials in Windows Credential
/// Manager (encrypted for this Windows account): the bridge token, and this
/// PC's key on a hosted bridge. They show there as "Sultana/…".
/// </summary>
internal static class CredentialStore
{
    private static string Target(string account) => $"Sultana/{account}";

    public static string? Read(string account)
    {
        if (!Native.CredRead(Target(account), Native.CRED_TYPE_GENERIC, 0, out IntPtr pointer)) return null;
        try
        {
            var credential = Marshal.PtrToStructure<Native.CREDENTIAL>(pointer);
            if (credential.CredentialBlob == IntPtr.Zero || credential.CredentialBlobSize == 0) return null;
            return Marshal.PtrToStringUni(credential.CredentialBlob, (int)credential.CredentialBlobSize / 2);
        }
        finally
        {
            Native.CredFree(pointer);
        }
    }

    public static bool Write(string account, string value)
    {
        byte[] blob = Encoding.Unicode.GetBytes(value);
        IntPtr target = Marshal.StringToCoTaskMemUni(Target(account));
        IntPtr user = Marshal.StringToCoTaskMemUni("Sultana");
        IntPtr data = Marshal.AllocCoTaskMem(blob.Length);
        try
        {
            Marshal.Copy(blob, 0, data, blob.Length);
            var credential = new Native.CREDENTIAL
            {
                Type = Native.CRED_TYPE_GENERIC,
                TargetName = target,
                UserName = user,
                CredentialBlob = data,
                CredentialBlobSize = (uint)blob.Length,
                Persist = Native.CRED_PERSIST_LOCAL_MACHINE,
            };
            bool written = Native.CredWrite(ref credential, 0);
            if (!written) Log.App($"credential write failed: {Marshal.GetLastWin32Error()}");
            return written;
        }
        finally
        {
            Marshal.FreeCoTaskMem(target);
            Marshal.FreeCoTaskMem(user);
            Marshal.FreeCoTaskMem(data);
        }
    }

    public static void Delete(string account) => Native.CredDelete(Target(account), Native.CRED_TYPE_GENERIC, 0);
}

/// <summary>Values worth importing from the bridge's .env file.</summary>
internal sealed class DotEnv
{
    public string? Token { get; }
    public int? Port { get; }
    public string? Host { get; }

    public DotEnv(string path)
    {
        foreach (string raw in File.ReadAllLines(path))
        {
            string line = raw.Trim();
            int equals = line.IndexOf('=');
            if (line.StartsWith('#') || equals < 0) continue;
            string key = line[..equals].Trim();
            string value = line[(equals + 1)..].Trim();
            if (value.Length >= 2 && (value[0] == '"' || value[0] == '\'') && value[^1] == value[0])
            {
                value = value[1..^1];
            }
            switch (key)
            {
                case "BRIDGE_TOKEN": Token = value; break;
                case "BRIDGE_PORT": Port = int.TryParse(value, out int port) ? port : null; break;
                case "BRIDGE_HOST": Host = value; break;
            }
        }
    }

    /// <summary>A host to connect to: the bind address, unless it binds everywhere.</summary>
    public string? ConnectHost => string.IsNullOrEmpty(Host) ? null : Host is "0.0.0.0" or "::" ? "127.0.0.1" : Host;
}
