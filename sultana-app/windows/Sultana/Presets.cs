using System.Net.Http;
using System.Text.Json;
using System.Windows.Threading;

namespace Sultana;

/// <summary>
/// Keeps this PC's face preset in step with the hosted bridge.
///
/// A signed-in PC is a device on the hosted bridge, and a device can be given
/// a face preset there: other emotions, verbs, sounds and colours than the
/// ones built in. It is never sent one. Like a robot, it asks which it should
/// run, downloads it if that is a different preset or a newer version, and
/// keeps it on disk so that it is there at the next launch.
///
/// The rules are the robots' own, inside SultanaCore (the "Stored presets"
/// part of sultana_core.h): what to ask, what an answer means, the 30 s trial
/// a new preset is on, and what to run when a trial is cut short. This class
/// is only the errands the core can't run for itself:
///
///   - a connection to the hosted bridge as this PC, following no bus, on
///     which the bridge says `device.preset_changed` when the answer may have
///     changed. The robot's own socket usually watches this PC's bridge and
///     the relay only goes up, so neither would hear it;
///   - the two HTTP requests, made at launch, on connecting, and when told;
///   - telling the app when the engine has started again on another preset.
///
/// A PC that isn't signed in runs the built-in face, and signing out forgets
/// whatever was stored.
///
/// Developer aid: SULTANA_PRESET_DIR keeps the presets somewhere else, so a
/// second copy of the app doesn't share the installed one's store.
/// </summary>
internal sealed class PresetSync : Observable
{
    public static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(60);
    public const int MaxRetries = 5;
    /// <summary>How often to ask again while a preset's trial holds up the next one.</summary>
    public static readonly TimeSpan TrialPollDelay = TimeSpan.FromSeconds(5);
    /// <summary>A little over the core's 30 s trial.</summary>
    public static readonly TimeSpan TrialLength = TimeSpan.FromSeconds(31);

    private const string NameOfKey = "cloudPresetNameOf";
    private const string NameKey = "cloudPresetName";

    private readonly SultanaEngine engine;
    private readonly CloudAccount cloud;
    private readonly BridgeSocket socket = new();
    private readonly SettingsStore store = SettingsStore.Shared;
    private string summary = "Built-in";
    private string? problem;
    private bool started;
    private bool signedIn;
    private bool checking;
    private bool askAgain;
    private int retries;
    private DispatcherTimer? retryTimer;
    private DispatcherTimer? trialTimer;
    /// <summary>Goes up whenever answers still on their way should be ignored.</summary>
    private int generation;

    /// <summary>
    /// The engine has started again, asleep and disconnected: a preset
    /// changed, or this PC signed in or out.
    /// </summary>
    public Action? OnEngineRestarted;

    /// <summary>Which face is running, for Settings.</summary>
    public string Summary
    {
        get => summary;
        private set => Set(ref summary, value);
    }

    /// <summary>A preset that was refused, and why, if there is one.</summary>
    public string? Problem
    {
        get => problem;
        private set => Set(ref problem, value);
    }

    public PresetSync(SultanaEngine engine, CloudAccount cloud)
    {
        this.engine = engine;
        this.cloud = cloud;
    }

    public static string Directory =>
        Environment.GetEnvironmentVariable("SULTANA_PRESET_DIR") is { Length: > 0 } elsewhere ? elsewhere : AppPaths.Presets;

    /// <summary>
    /// Load whatever preset is kept, and start asking. Call once at launch,
    /// before the engine is connected to anything.
    /// </summary>
    public void Start()
    {
        if (started) return;
        started = true;
        socket.Opened += Announce;
        socket.Received += SocketReceived;
        signedIn = cloud.IsSignedIn;
        engine.BeginPresets(signedIn ? Directory : null);
        EngineRestarted();
        cloud.Observe(() => Ui.Post(AccountChanged), nameof(CloudAccount.State));
        Connect();
    }

    /// <summary>Drop the connection (the PC is going to sleep, or the app is quitting).</summary>
    public void Pause() => socket.Stop();

    /// <summary>Connect again, which asks again.</summary>
    public void Resume()
    {
        if (started) Connect();
    }

    /// <summary>What to send as `device.state`, here and on the robot's socket.</summary>
    public string DeviceStateFrame => cloud.DeviceStateFrame(engine.PresetId, engine.PresetVersion);

    // ---- Signing in and out --------------------------------------------------------------

    private void AccountChanged()
    {
        bool now = cloud.IsSignedIn;
        if (now == signedIn) return;  // only showing a pairing code
        signedIn = now;
        generation++;
        checking = false;
        askAgain = false;
        retries = 0;
        retryTimer?.Stop();
        retryTimer = null;
        if (now)
        {
            engine.BeginPresets(Directory);
        }
        else
        {
            engine.ForgetPresets();
            store.Remove(NameOfKey);
            store.Remove(NameKey);
        }
        EngineRestarted();
        Connect();
    }

    private void Connect()
    {
        if (cloud.DeviceEndpoint is BridgeEndpoint endpoint) socket.Start(endpoint);
        else socket.Stop();
    }

    // ---- Asking -----------------------------------------------------------------------------

    /// <summary>Ask the bridge which preset to run, and do what the answer calls for.</summary>
    public async void Check()
    {
        if (!signedIn) return;
        if (checking)
        {
            // Told again while asking: what was asked may be out of date.
            askAgain = true;
            return;
        }
        checking = true;
        retryTimer?.Stop();
        retryTimer = null;
        int asked = generation;
        var (status, body) = await cloud.Send(HttpMethod.Post, "/api/device/preset/check", engine.PresetCheckBody());
        if (asked != generation) return;
        RememberName(body);
        SultanaEngine.PresetAction action = engine.PresetCheckAnswer(status, body);
        if (action == SultanaEngine.PresetAction.Fetch)
        {
            Note(action);
            var (blobStatus, blob) = await cloud.Send(HttpMethod.Get, engine.PresetBlobPath, null);
            if (asked != generation) return;
            action = engine.PresetBlob(blobStatus, blob);
        }
        Act(action);
    }

    private void Note(SultanaEngine.PresetAction action) =>
        DebugDump.Shared?.Event(
            $"preset: {action.ToString().ToLowerInvariant()}, running {engine.PresetId} version {engine.PresetVersion}");

    private void Act(SultanaEngine.PresetAction action)
    {
        Note(action);
        switch (action)
        {
            case SultanaEngine.PresetAction.Restarted:
                retries = 0;
                EngineRestarted();
                FinishAsking();
                // Say what is running now, and learn whether that is still wanted.
                Check();
                break;
            case SultanaEngine.PresetAction.AskAgain:
                FinishAsking();
                Check();
                break;
            case SultanaEngine.PresetAction.AskLater:
                FinishAsking();
                if (retries < MaxRetries)
                {
                    retries++;
                    AskAfter(RetryDelay);
                }
                break;
            case SultanaEngine.PresetAction.Wait:
                FinishAsking();
                AskAfter(TrialPollDelay);
                break;
            default:
                retries = 0;
                FinishAsking();
                break;
        }
        Describe();
    }

    private void FinishAsking()
    {
        checking = false;
        if (askAgain)
        {
            askAgain = false;
            Check();
        }
    }

    private void AskAfter(TimeSpan delay)
    {
        retryTimer?.Stop();
        retryTimer = Ui.After(delay, Check);
    }

    // ---- The engine starting again ----------------------------------------------------------

    private void EngineRestarted()
    {
        Log.App($"face preset: {engine.PresetId} version {engine.PresetVersion}{(engine.PresetOnTrial ? " (on trial)" : "")}");
        OnEngineRestarted?.Invoke();
        Announce();
        Describe();
        // When the trial is over the preset is kept, and anything refused
        // before it is forgotten: say so in Settings, and to the bridge.
        trialTimer?.Stop();
        trialTimer = null;
        if (engine.PresetOnTrial)
        {
            trialTimer = Ui.After(TrialLength, () =>
            {
                Describe();
                Check();
            });
        }
    }

    private void Announce()
    {
        if (socket.IsOpen) socket.Send(DeviceStateFrame);
    }

    private void SocketReceived(string text)
    {
        // This connection follows no bus, so little arrives on it: the
        // bridge's greeting, and word that the preset may have changed. Either
        // is a reason to ask. The frame itself carries nothing to trust.
        if (!text.Contains("\"hello\"") && !text.Contains("\"device.preset_changed\"")) return;
        try
        {
            using JsonDocument document = JsonDocument.Parse(text);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("type", out JsonElement kind)
                || kind.ValueKind != JsonValueKind.String
                || kind.GetString() is not ("hello" or "device.preset_changed"))
            {
                return;
            }
        }
        catch (JsonException)
        {
            return;
        }
        Check();
    }

    // ---- For Settings ------------------------------------------------------------------------

    /// <summary>The bridge's answer carries the preset's name, which the blob doesn't.</summary>
    private void RememberName(byte[]? answer)
    {
        if (answer == null) return;
        try
        {
            using JsonDocument document = JsonDocument.Parse(answer);
            if (document.RootElement.ValueKind == JsonValueKind.Object
                && document.RootElement.TryGetProperty("preset", out JsonElement preset)
                && preset.ValueKind == JsonValueKind.Object
                && preset.TryGetProperty("id", out JsonElement id) && id.ValueKind == JsonValueKind.String
                && preset.TryGetProperty("name", out JsonElement name) && name.ValueKind == JsonValueKind.String)
            {
                store.Set(NameOfKey, id.GetString());
                store.Set(NameKey, name.GetString());
            }
        }
        catch (JsonException) { }
    }

    private string NameOf(string id) =>
        store.GetString(NameOfKey) == id && store.GetString(NameKey) is { Length: > 0 } name ? name : id;

    private void Describe()
    {
        if (engine.PresetIsBuiltIn)
        {
            Summary = "Built-in";
        }
        else
        {
            string trying = engine.PresetOnTrial ? ", trying it out" : "";
            Summary = $"{NameOf(engine.PresetId)}, version {engine.PresetVersion}{trying}";
        }
        Problem = engine.RefusedPreset is { } refused
            ? $"Version {refused.Version} of {NameOf(refused.Id)} wasn't used: {refused.Reason}."
            : null;
    }
}
