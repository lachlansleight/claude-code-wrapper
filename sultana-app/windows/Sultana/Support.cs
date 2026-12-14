using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Threading;

namespace Sultana;

/// <summary>
/// Logging, to %LOCALAPPDATA%\Sultana\Logs\sultana.log (moved to sultana.log.1
/// at 2 MB) and the debugger. The firmware's own LOG_* output is the "core"
/// category, which is only written when SULTANA_LOG_CORE is set.
/// </summary>
internal static class Log
{
    private const long RotationBytes = 2_000_000;
    private static readonly object Gate = new();
    private static readonly bool LogCore = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("SULTANA_LOG_CORE"));
    private static StreamWriter? writer;

    public static string FilePath => Path.Combine(AppPaths.Logs, "sultana.log");

    public static void App(string message) => Write("app", message);
    public static void Bridge(string message) => Write("bridge", message);
    public static void Taskbar(string message) => Write("taskbar", message);

    public static void Core(string message)
    {
        if (LogCore) Write("core", message);
    }

    private static void Write(string category, string message)
    {
        string line = $"[{DateTime.Now:yyyy-MM-ddTHH:mm:ss.fff}] [{category}] {message}";
        Debug.WriteLine(line);
        lock (Gate)
        {
            try
            {
                if (writer == null)
                {
                    Directory.CreateDirectory(AppPaths.Logs);
                    var file = new FileInfo(FilePath);
                    if (file.Exists && file.Length > RotationBytes) file.MoveTo(FilePath + ".1", overwrite: true);
                    writer = new StreamWriter(new FileStream(FilePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
                    {
                        AutoFlush = true,
                    };
                }
                writer.WriteLine(line);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}

/// <summary>Where the app keeps things, and where it is running from.</summary>
internal static class AppPaths
{
    /// <summary>The folder holding Sultana.exe, the bridge, the plugin and the licences.</summary>
    public static string Install => AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);

    public static string ExecutablePath => Environment.ProcessPath ?? Path.Combine(Install, "Sultana.exe");

    private static string LocalData =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Sultana");

    /// <summary>Settings (settings.json): %APPDATA%\Sultana.</summary>
    public static string Settings =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Sultana");

    public static string Logs => Path.Combine(LocalData, "Logs");

    /// <summary>The built-in bridge's working directory; turn logs go in logs\ under it.</summary>
    public static string BridgeData => Path.Combine(LocalData, "Bridge");

    /// <summary>The face presets this PC has downloaded from the hosted bridge.</summary>
    public static string Presets => Path.Combine(LocalData, "Presets");

    public static string Licenses => Path.Combine(Install, "Licenses");

    public static string Version =>
        Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
        ?? "0.0.0";

    /// <summary>
    /// Somewhere that won't last: Windows' temporary folder, which is where the
    /// app runs from when it's opened straight out of a zip. A plugin
    /// marketplace or start-up entry registered from here would break, so
    /// Settings asks for the folder to be extracted first.
    /// </summary>
    public static bool IsTemporary
    {
        get
        {
            string temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
            return Install.StartsWith(temp + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        }
    }
}

/// <summary>
/// Monotonic milliseconds since launch. This is the clock handed to
/// SultanaCore, which turns it into the firmware's millis(). It stops while
/// the PC sleeps, so waking doesn't look like a long gap to the firmware.
/// </summary>
internal static class MonotonicClock
{
    private static readonly ulong Origin = Ticks();

    private static ulong Ticks()
    {
        Native.QueryUnbiasedInterruptTime(out ulong time);
        return time;
    }

    public static uint NowMs() => unchecked((uint)((Ticks() - Origin) / 10_000));
}

/// <summary>Timers and deferred calls on the app's one thread.</summary>
internal static class Ui
{
    public static Dispatcher Dispatcher => System.Windows.Application.Current.Dispatcher;

    /// <summary>Runs on the UI thread, later, from any thread.</summary>
    public static void Post(Action action) => Dispatcher.BeginInvoke(action);

    public static DispatcherTimer After(TimeSpan delay, Action action)
    {
        var timer = new DispatcherTimer { Interval = delay };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            action();
        };
        timer.Start();
        return timer;
    }

    public static DispatcherTimer Every(TimeSpan interval, Action action)
    {
        var timer = new DispatcherTimer { Interval = interval };
        timer.Tick += (_, _) => action();
        timer.Start();
        return timer;
    }

    /// <summary>Opens a web address, file or folder with whatever Windows uses for it.</summary>
    public static void Open(string target)
    {
        try
        {
            Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
        }
        catch (Exception error)
        {
            Log.App($"can't open {target}: {error.Message}");
        }
    }
}
