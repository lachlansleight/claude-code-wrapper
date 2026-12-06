using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows.Threading;

namespace Sultana;

/// <summary>
/// Runs the bridge the app carries (bridge\sultana-bridge.exe, a Node runtime,
/// running bridge\bridge.mjs; see sultana-app/windows/bridge/embed.mjs) as a
/// child process and keeps it running.
///
/// The bridge runs with --managed: it prints a JSON line on stdout once it's
/// listening (and one whenever its relay to a hosted bridge changes state),
/// and exits when its stdin closes. The app holds the write end of that pipe,
/// so however the app ends (quit, crash, End Task) the bridge follows and
/// frees the port. Exit status 3 means the port was taken, which is retried
/// every 10 s; any other exit restarts it after 1, 2, 4… up to 30 s. Its
/// stderr goes to %LOCALAPPDATA%\Sultana\Logs\bridge.log.
/// </summary>
internal sealed class BuiltInBridge
{
    /// <param name="Host">Address to listen on: 127.0.0.1, or 0.0.0.0 to let robots connect.</param>
    /// <param name="UpstreamUrl">
    /// A hosted bridge to relay this bridge's events to, the bus there, and
    /// this PC's key for it. All three, or no relay.
    /// </param>
    /// <param name="UpstreamRaw">Relay raw hook payloads as well as agent events.</param>
    public sealed record Configuration(
        string Host, int Port, string Token, bool TurnLogs,
        string? UpstreamUrl = null, string? UpstreamBus = null, string? UpstreamKey = null, bool UpstreamRaw = false);

    public enum State
    {
        Stopped,
        Starting,
        Running,
        PortInUse,
        /// <summary>It exited or couldn't launch, and will be restarted.</summary>
        Failed,
        /// <summary>This build has no bridge to run.</summary>
        Unavailable,
    }

    private const int ExitPortInUse = 3;
    private static readonly TimeSpan PortInUseRetryDelay = TimeSpan.FromSeconds(10);
    private const double MaxRestartDelaySeconds = 30;
    /// <summary>A bridge that ran this long before exiting restarts without backoff.</summary>
    private static readonly TimeSpan HealthyUptime = TimeSpan.FromSeconds(60);
    private const long LogRotationBytes = 2_000_000;

    public static string LogPath => Path.Combine(AppPaths.Logs, "bridge.log");
    public static string RuntimePath => Path.Combine(AppPaths.Install, "bridge", "sultana-bridge.exe");
    public static string ScriptPath => Path.Combine(AppPaths.Install, "bridge", "bridge.mjs");

    public event Action? StatusChanged;
    /// <summary>
    /// The relay's state as the bridge reports it ("connected", "unauthorized",
    /// "bus_not_found", "waiting", "connecting"), or null when the bridge isn't
    /// running or has no relay.
    /// </summary>
    public event Action<string?>? RelayChanged;

    public State Status { get; private set; } = State.Stopped;
    /// <summary>Why it failed.</summary>
    public string? FailureReason { get; private set; }

    private Configuration? configuration;
    private Process? process;
    private StreamWriter? log;
    private DateTime launchedAt = DateTime.MinValue;
    private int failures;
    private DispatcherTimer? restartTimer;

    private void SetStatus(State status, string? reason = null)
    {
        if (Status == status && FailureReason == reason) return;
        Status = status;
        FailureReason = reason;
        Log.Bridge($"built-in bridge: {status}{(reason == null ? "" : $" ({reason})")}");
        StatusChanged?.Invoke();
    }

    /// <summary>
    /// Runs the bridge with this configuration, restarting it if it was
    /// running with another. Does nothing if it already runs with this one.
    /// </summary>
    public void Start(Configuration wanted)
    {
        if (wanted == configuration && Status != State.Stopped) return;
        StopAndWait();
        configuration = wanted;
        failures = 0;
        Launch();
    }

    /// <summary>
    /// Retries now rather than at the next 10 s mark, for when whatever held
    /// the port looks to have gone.
    /// </summary>
    public void RetryIfPortInUse()
    {
        if (Status != State.PortInUse || restartTimer == null) return;
        restartTimer.Stop();
        restartTimer = null;
        Launch();
    }

    /// <summary>
    /// Stops the bridge and waits briefly for it to exit, so the port is free
    /// when this returns.
    /// </summary>
    public void StopAndWait(int timeoutMs = 1000)
    {
        configuration = null;
        restartTimer?.Stop();
        restartTimer = null;
        if (process is Process running)
        {
            process = null;
            try
            {
                // Closing its stdin is how a managed bridge is asked to stop.
                running.StandardInput.Close();
                if (!running.WaitForExit(timeoutMs)) running.Kill(entireProcessTree: true);
            }
            catch (Exception error) when (error is InvalidOperationException or IOException
                or System.ComponentModel.Win32Exception)
            {
                Log.Bridge($"stopping the bridge: {error.Message}");
            }
            running.Dispose();
        }
        CloseLog();
        RelayChanged?.Invoke(null);
        SetStatus(State.Stopped);
    }

    private void Launch()
    {
        if (configuration is not Configuration settings) return;
        if (!File.Exists(RuntimePath) || !File.Exists(ScriptPath))
        {
            SetStatus(State.Unavailable);
            return;
        }
        Directory.CreateDirectory(AppPaths.BridgeData);

        var start = new ProcessStartInfo(RuntimePath)
        {
            WorkingDirectory = AppPaths.BridgeData,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (string argument in (string[])[ScriptPath, "--managed", "--host", settings.Host, "--port", $"{settings.Port}"])
        {
            start.ArgumentList.Add(argument);
        }
        if (settings.TurnLogs)
        {
            start.ArgumentList.Add("--turn-logs");
            start.ArgumentList.Add("--data-dir");
            start.ArgumentList.Add(AppPaths.BridgeData);
        }
        // Nothing from the environment the app was started from (a shell's
        // BRIDGE_LOG_FILE or Firebase settings) reaches the bridge: only what
        // Windows itself needs a process to have.
        start.Environment.Clear();
        foreach (string name in (string[])["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP", "USERPROFILE",
            "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "USERNAME", "COMPUTERNAME", "PROCESSOR_ARCHITECTURE"])
        {
            if (Environment.GetEnvironmentVariable(name) is string value) start.Environment[name] = value;
        }
        start.Environment["PATH"] = Environment.SystemDirectory;
        start.Environment["BRIDGE_TOKEN"] = settings.Token;
        if (settings is { UpstreamUrl: string url, UpstreamBus: string bus, UpstreamKey: string key })
        {
            start.ArgumentList.Add("--upstream");
            start.ArgumentList.Add(url);
            start.ArgumentList.Add("--upstream-bus");
            start.ArgumentList.Add(bus);
            if (settings.UpstreamRaw) start.ArgumentList.Add("--upstream-raw");
            // Like the token, the key goes in the environment so a process list can't show it.
            start.Environment["BRIDGE_UPSTREAM_KEY"] = key;
        }

        var child = new Process { StartInfo = start, EnableRaisingEvents = true };
        child.OutputDataReceived += (_, line) =>
        {
            if (line.Data is string text) Ui.Post(() => ReceivedLine(text, child));
        };
        child.ErrorDataReceived += (_, line) =>
        {
            if (line.Data is string text) Ui.Post(() => WriteLog(text, child));
        };
        child.Exited += (_, _) => Ui.Post(() => Ended(child));

        RelayChanged?.Invoke(null);
        OpenLog($"starting {string.Join(' ', start.ArgumentList)}");
        try
        {
            child.Start();
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            Log.Bridge($"can't launch the bridge: {error.Message}");
            failures++;
            SetStatus(State.Failed, $"couldn't start: {error.Message}");
            ScheduleRestart(RestartDelay());
            return;
        }
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        process = child;
        launchedAt = DateTime.UtcNow;
        SetStatus(State.Starting);
    }

    /// <summary>
    /// Watches stdout for the bridge's status lines: one once it's listening,
    /// and one whenever its relay's state changes.
    /// </summary>
    private void ReceivedLine(string line, Process child)
    {
        if (child != process) return;
        try
        {
            using JsonDocument message = JsonDocument.Parse(line);
            if (message.RootElement.ValueKind != JsonValueKind.Object) return;
            string? name = message.RootElement.TryGetProperty("event", out JsonElement value) ? value.GetString() : null;
            if (name == "listening")
            {
                SetStatus(State.Running);
            }
            else if (name == "relay")
            {
                RelayChanged?.Invoke(
                    message.RootElement.TryGetProperty("state", out JsonElement state) ? state.GetString() : null);
            }
        }
        catch (JsonException) { }
    }

    private void Ended(Process child)
    {
        if (child != process) return;  // stopped on purpose
        process = null;
        int code = child.ExitCode;
        child.Dispose();
        if (code == ExitPortInUse)
        {
            CloseLog();
            SetStatus(State.PortInUse);
            ScheduleRestart(PortInUseRetryDelay);
            return;
        }
        if (DateTime.UtcNow - launchedAt >= HealthyUptime) failures = 0;
        failures++;
        string reason = $"exited with status {code}";
        WriteNote($"the bridge {reason}");
        CloseLog();
        SetStatus(State.Failed, reason);
        ScheduleRestart(RestartDelay());
    }

    private TimeSpan RestartDelay() =>
        TimeSpan.FromSeconds(Math.Min(MaxRestartDelaySeconds, Math.Pow(2, Math.Max(failures, 1) - 1)));

    private void ScheduleRestart(TimeSpan delay)
    {
        restartTimer?.Stop();
        restartTimer = Ui.After(delay, () =>
        {
            restartTimer = null;
            Launch();
        });
    }

    // ---- The bridge's log -------------------------------------------------------

    /// <summary>
    /// The bridge log, opened for appending with a dated note, after moving
    /// it to bridge.log.1 if it has grown too big.
    /// </summary>
    private void OpenLog(string note)
    {
        CloseLog();
        try
        {
            Directory.CreateDirectory(AppPaths.Logs);
            var file = new FileInfo(LogPath);
            if (file.Exists && file.Length > LogRotationBytes) file.MoveTo(LogPath + ".1", overwrite: true);
            log = new StreamWriter(new FileStream(LogPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
            {
                AutoFlush = true,
            };
            WriteNote(note);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            Log.Bridge($"can't open {LogPath}: {error.Message}");
        }
    }

    private void WriteNote(string note) => log?.WriteLine($"[{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ssZ}] [sultana] {note}");

    private void WriteLog(string line, Process child)
    {
        if (child == process) log?.WriteLine(line);
    }

    private void CloseLog()
    {
        log?.Dispose();
        log = null;
    }
}
