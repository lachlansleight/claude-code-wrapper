using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;

namespace Sultana;

internal enum SettingsTab
{
    General,
    Setup,
    Bridge,
}

/// <summary>Connection status shown in the Settings window and the menu.</summary>
internal sealed class AppStatus : Observable
{
    private string summary = "Starting…";
    private string? detail;
    private bool isConnected;
    private DateTime? lastClaudeHook;
    private SettingsTab settingsTab = SettingsTab.General;

    /// <summary>"Connected", "Port in use" and the like.</summary>
    public string Summary { get => summary; set => Set(ref summary, value); }
    /// <summary>A sentence more, when the summary isn't the whole story.</summary>
    public string? Detail { get => detail; set => Set(ref detail, value); }
    public bool IsConnected { get => isConnected; set => Set(ref isConnected, value); }
    /// <summary>When the bridge last passed on an event from Claude Code.</summary>
    public DateTime? LastClaudeHook { get => lastClaudeHook; set => Set(ref lastClaudeHook, value); }
    /// <summary>The Settings tab showing; the app picks one when it opens Settings.</summary>
    public SettingsTab SettingsTab { get => settingsTab; set => Set(ref settingsTab, value); }
}

/// <summary>
/// Wires the built-in bridge, the bridge socket, the firmware core, the
/// taskbar icons, the robot window and flashes together. Everything runs on
/// the UI thread. The Mac app's AppDelegate does the same job.
///
///   built-in bridge (child process, or an external bridge)
///        └──relay (optional)──► a bus on a hosted bridge (CloudAccount)
///   hosted bridge ──which face preset──► PresetSync ──blob──► SultanaEngine
///   bridge, or a hosted bus the robot follows instead
///          ──text frame──► BridgeSignal (flash, any session)
///                     └──► SultanaEngine (firmware: latch, verbs, emotion, face)
///   every frame ──► engine.Tick ──pixels changed──► taskbar icons (≤ fps cap)
///                                             └───► robot window (screen + arms)
/// </summary>
internal sealed class AppController
{
    private const string LaunchedBeforeKey = "launchedBefore";

    private readonly AppPreferences preferences = new();
    private readonly AppStatus status = new();
    private readonly SultanaEngine engine = new();
    private readonly BridgeSocket socket = new();
    private readonly BuiltInBridge builtInBridge = new();
    private readonly CloudAccount cloud = new();
    private readonly PresetSync presets;
    private readonly ClaudePlugin claudePlugin = new();
    private readonly ReplayController replay = new();
    private readonly RobotMonitor robotMonitor;
    private readonly TaskbarPresence taskbar;
    private readonly AttentionController attention;
    private readonly RobotWindow robotWindow;
    private Window? menuHost;
    private SettingsWindow? settingsWindow;
    private bool hasFrame;
    private ulong robotFrameChangeCount = ulong.MaxValue;
    /// <summary>The robot window is redrawn at most once in this long: 60 times a second.</summary>
    private const uint RobotDrawIntervalMs = 16;
    private uint lastRobotDrawMs;
    private bool isAsleep;

    public AppController()
    {
        presets = new PresetSync(engine, cloud);
        robotMonitor = new RobotMonitor(preferences);
        taskbar = new TaskbarPresence();
        attention = new AttentionController(taskbar);
        robotWindow = new RobotWindow();
    }

    public void Start()
    {
        taskbar.Reopen += Reopen;
        taskbar.MenuRequested += () => ShowMenu(BuildMenu(withStatus: true));
        taskbar.CloseRequested += Quit;
        robotWindow.MenuRequested += () => ShowMenu(BuildMenu(withStatus: false));
        robotWindow.Moved += (x, y) => preferences.RobotWindowPosition = (x, y);
        robotWindow.Pinched += width =>
        {
            preferences.RobotCustomWidth = width;
            preferences.RobotSize = RobotSize.Custom;
        };
        robotWindow.IsVisibleChanged += (_, _) =>
        {
            if (preferences.RobotWindowVisible != robotWindow.IsVisible) preferences.RobotWindowVisible = robotWindow.IsVisible;
        };

        // Each setting drives its part of the app; applying them all once sets things up at launch.
        void ApplyAppearance()
        {
            taskbar.FramesPerSecond = preferences.IconFramesPerSecond;
            robotWindow.KeepsOnTop = preferences.RobotWindowOnTop;
            if (RobotLayout.ParseHex(preferences.ArmColorHex) is Color arm) robotWindow.View.ArmColor = arm;
            if (RobotLayout.ParseHex(preferences.BodyColorHex) is Color body) robotWindow.View.BodyColor = body;
            robotWindow.SetSide(preferences.RobotWidth);
            SetRobotWindowVisible(preferences.RobotWindowVisible);
        }
        preferences.Observe(
            ApplyAppearance, nameof(AppPreferences.IconFramesPerSecond), nameof(AppPreferences.RobotWindowOnTop),
            nameof(AppPreferences.ArmColorHex), nameof(AppPreferences.BodyColorHex), nameof(AppPreferences.RobotWidth),
            nameof(AppPreferences.RobotWindowVisible));
        ApplyAppearance();

        // Hop to the next pass of the message loop before acting on new
        // settings, so several changed together make one reconnection.
        void Reconnect() => Ui.Post(() =>
        {
            if (!replay.IsPlaying) ConnectLive();
        });
        preferences.Observe(Reconnect, nameof(AppPreferences.BridgeMode), nameof(AppPreferences.AllowNetworkRobots));
        // Signing in or out, and what this PC shares and follows.
        cloud.Observe(
            Reconnect, nameof(CloudAccount.State), nameof(CloudAccount.ShareBus), nameof(CloudAccount.ShareRaw),
            nameof(CloudAccount.FollowBus));

        engine.OnSend = socket.Send;
        socket.StatusChanged += UpdateStatus;
        socket.Opened += SocketOpened;
        socket.Closed += SocketClosed;
        socket.Received += SocketReceived;
        builtInBridge.StatusChanged += BuiltInBridgeChanged;
        builtInBridge.RelayChanged += state => cloud.RelayState = state;
        cloud.RefreshBuses();
        replay.OnFrame = HandleFrame;
        replay.OnConnected = engine.SetConnected;
        replay.OnFinish = ReplayFinished;

        CompositionTarget.Rendering += (_, _) => Tick();
        SystemEvents.PowerModeChanged += (_, power) => Ui.Post(() =>
        {
            if (power.Mode == PowerModes.Suspend) SystemWillSleep();
            else if (power.Mode == PowerModes.Resume) SystemDidWake();
        });

        // Developer aids: SULTANA_REPLAY=C:\path\to\log.jsonl replays a recording
        // at launch instead of connecting; SULTANA_REPLAY_CLOCK=log replays it
        // on the log's clock (frame-exact with sultana-replay --seed 1).
        presets.OnEngineRestarted = EngineRestarted;
        if (Environment.GetEnvironmentVariable("SULTANA_REPLAY") is { Length: > 0 } path)
        {
            // On the built-in face, as sultana-replay runs it: no stored
            // preset is loaded and none is asked for.
            bool logClock = Environment.GetEnvironmentVariable("SULTANA_REPLAY_CLOCK") == "log";
            StartReplay(path, logClock ? ReplayController.ClockKind.Log : ReplayController.ClockKind.Wall);
        }
        else
        {
            // The face this PC was given, if it is signed in to the cloud and
            // has one kept, before the engine hears from any bridge.
            presets.Start();
            ConnectLive();
        }
        // The first launch opens Settings ▸ Setup, where Claude Code's plugin
        // is installed and robots are paired.
        bool firstLaunch = SettingsStore.Shared.GetBool(LaunchedBeforeKey) != true;
        if (firstLaunch) SettingsStore.Shared.Set(LaunchedBeforeKey, true);
        if (!preferences.Endpoint.IsComplete && !replay.IsPlaying)
        {
            ShowSettings(SettingsTab.Bridge);
        }
        else if (firstLaunch)
        {
            ShowSettings(SettingsTab.Setup);
        }
        else if (Labels.Parse<SettingsTab>(Environment.GetEnvironmentVariable("SULTANA_DEBUG_SETTINGS")) is SettingsTab tab)
        {
            ShowSettings(tab);
        }
    }

    public void Quit() => Application.Current.Shutdown();

    /// <summary>As the app exits: close the socket, stop the bridge (freeing its port), leave the taskbar.</summary>
    public void Stop()
    {
        presets.Pause();
        socket.Stop();
        builtInBridge.StopAndWait();
        taskbar.Dispose();
        SettingsStore.Shared.Flush();
    }

    /// <summary>
    /// Clicking the taskbar button or the notification-area icon (or starting
    /// Sultana again while it runs) shows the robot, or opens Settings when
    /// the connection needs fixing. With the robot already showing, it opens
    /// Settings, so a click always does something.
    /// </summary>
    public void Reopen()
    {
        if (ConnectionNeedsFixing)
        {
            ShowSettings(SettingsTab.Bridge);
        }
        else if (!robotWindow.IsVisible)
        {
            preferences.RobotWindowVisible = true;
        }
        else
        {
            ShowSettings();
        }
    }

    // ---- Tick loop --------------------------------------------------------------------------

    private void Tick()
    {
        if (isAsleep) return;
        // The firmware throttles its own rendering to 33 ms (16 ms while the
        // code streams show), so ticking at the display rate is harmless.
        bool changed;
        if (replay.IsPlaying && replay.Clock == ReplayController.ClockKind.Log)
        {
            changed = replay.AdvanceLogClock(engine);
        }
        else
        {
            replay.Tick();
            changed = engine.Tick();
        }
        if (changed)
        {
            engine.UpdatePixels();
            hasFrame = true;
            taskbar.MarkDirty();
        }
        taskbar.PushIfDue(hasFrame ? engine.Pixels : null, engine.MoodRingColour);

        robotWindow.UpdateMousePassThrough();
        // Every redraw of a transparent window is copied back from the
        // graphics card, which costs a millisecond or two: on a 120 Hz
        // display, 60 a second is as smooth to look at for half the work.
        uint now = MonotonicClock.NowMs();
        if (robotWindow.IsVisible && unchecked(now - lastRobotDrawMs) >= RobotDrawIntervalMs)
        {
            lastRobotDrawMs = now;
            if (robotFrameChangeCount != engine.ChangeCount && hasFrame)
            {
                robotWindow.View.Show(engine.Pixels);
                robotFrameChangeCount = engine.ChangeCount;
            }
            robotWindow.View.UpdateArms(engine.ArmOffsetDegrees, now);
        }
        DebugDump.Shared?.Tick(engine, taskbar, robotWindow, settingsWindow, StatusLine);
    }

    private string StatusLine => status.Detail == null ? status.Summary : $"{status.Summary}: {status.Detail}";

    // ---- Sleep and wake -----------------------------------------------------------------------

    /// <summary>
    /// Stop drawing and close the socket cleanly; the firmware sees an
    /// ordinary disconnect, as the robot would if the bridge vanished.
    /// </summary>
    private void SystemWillSleep()
    {
        isAsleep = true;
        if (!replay.IsPlaying) socket.Stop();
        presets.Pause();
        DebugDump.Shared?.Event("system will sleep");
    }

    /// <summary>
    /// Reconnect straight away rather than waiting for the heartbeat to
    /// notice the old socket is dead.
    /// </summary>
    private void SystemDidWake()
    {
        isAsleep = false;
        if (!replay.IsPlaying) ConnectLive();
        presets.Resume();
        DebugDump.Shared?.Event("system did wake");
    }

    // ---- Frames and connection ------------------------------------------------------------------

    private void HandleFrame(string text)
    {
        if (BridgeSignal.From(text) is BridgeSignal signal) attention.Handle(signal, preferences);
        engine.Inject(text);
    }

    /// <summary>
    /// What the robot watches: a bus on the hosted bridge if it has been told
    /// to follow one, else the bridge on this PC (or the external one).
    /// </summary>
    private BridgeEndpoint RobotEndpoint => cloud.FollowEndpoint ?? preferences.Endpoint;

    /// <summary>
    /// Starts or stops the built-in bridge to match the settings, and
    /// connects the robot to whatever it should be watching. Safe to call
    /// whenever a setting changes: what is already right is left alone.
    /// </summary>
    private void ConnectLive()
    {
        if (preferences.Mode == BridgeMode.BuiltIn)
        {
            preferences.EnsureToken();
            // The bridge runs even when the robot follows a cloud bus: it is
            // what receives this PC's hooks and relays them.
            builtInBridge.Start(preferences.BuiltInConfiguration(cloud.Relay));
        }
        else
        {
            builtInBridge.StopAndWait();
        }
        BridgeEndpoint endpoint = RobotEndpoint;
        if (socket.Endpoint != endpoint || socket.Status is BridgeSocket.State.Stopped or BridgeSocket.State.NotConfigured)
        {
            cloud.FollowBusMissing = false;
            socket.Start(endpoint);
        }
        else
        {
            socket.RetryNow();
        }
        UpdateStatus();
    }

    /// <summary>
    /// The engine has started again on another face preset (PresetSync): it
    /// is asleep and believes it is disconnected. Tell it where things stand;
    /// if the socket is open, the firmware asks the bridge which sessions are
    /// live and picks up from there.
    /// </summary>
    private void EngineRestarted()
    {
        engine.SetConnected(replay.IsPlaying || socket.IsOpen);
        if (cloud.FollowEndpoint != null && socket.IsOpen) socket.Send(presets.DeviceStateFrame);
        robotFrameChangeCount = ulong.MaxValue;
        DebugDump.Shared?.Event($"engine restarted on preset {engine.PresetId} version {engine.PresetVersion}");
    }

    private void BuiltInBridgeChanged()
    {
        DebugDump.Shared?.Event($"built-in bridge {builtInBridge.Status}");
        if (builtInBridge.Status == BuiltInBridge.State.Running) socket.RetryNow();
        UpdateStatus();
    }

    /// <summary>Clicking the taskbar button opens Settings instead of showing the robot.</summary>
    private bool ConnectionNeedsFixing
    {
        get
        {
            if (replay.IsPlaying) return false;
            if (!RobotEndpoint.IsComplete || socket.Status == BridgeSocket.State.Unauthorized) return true;
            if (cloud.FollowEndpoint != null) return cloud.FollowBusMissing;
            if (preferences.Mode != BridgeMode.BuiltIn || socket.Status == BridgeSocket.State.Connected) return false;
            return builtInBridge.Status is BuiltInBridge.State.Unavailable or BuiltInBridge.State.PortInUse;
        }
    }

    /// <summary>
    /// A short status ("Connected", "Port in use") and, when there's more to
    /// say, a sentence of detail.
    /// </summary>
    private (string Summary, string? Detail, bool Connected) ConnectionDescription()
    {
        if (replay.IsPlaying) return ("Replaying", $"Playing {replay.Name}.", false);
        BridgeSocket.State link = socket.Status;
        if (cloud.FollowEndpoint != null && cloud.FollowBus is string bus)
        {
            string place = cloud.ServerName;
            return link switch
            {
                BridgeSocket.State.Stopped => ("Disconnected", null, false),
                BridgeSocket.State.NotConfigured => ("Not set up", "Sign in to Sultana cloud again.", false),
                BridgeSocket.State.Connecting => ("Connecting…", $"To {place}.", false),
                BridgeSocket.State.Connected => cloud.FollowBusMissing
                    ? ("No bus", "The bus the robot follows no longer exists. Choose another.", false)
                    : ("Connected", $"Following {cloud.NameOfBus(bus)} on {place}.", true),
                BridgeSocket.State.Unauthorized =>
                    ("Key rejected", $"{place} didn't accept this PC's key. Sign out and in again.", false),
                _ => ("Disconnected", $"Can't reach {place}: {socket.RetryReason}", false),
            };
        }
        BridgeEndpoint endpoint = preferences.Endpoint;
        if (preferences.Mode == BridgeMode.External)
        {
            string place = endpoint.DisplayName;
            return link switch
            {
                BridgeSocket.State.Stopped => ("Disconnected", null, false),
                BridgeSocket.State.NotConfigured => ("Not set up", "Add the bridge's host, port and token.", false),
                BridgeSocket.State.Connecting => ("Connecting…", null, false),
                BridgeSocket.State.Connected => ("Connected", null, true),
                BridgeSocket.State.Unauthorized => ("Token rejected", $"{place} rejected the token.", false),
                _ => ("Disconnected", $"Can't reach {place}: {socket.RetryReason}", false),
            };
        }
        // While something else holds the port, the socket reaches that
        // instead, which works if it's a bridge that takes our token.
        int port = endpoint.Port;
        return (link, builtInBridge.Status) switch
        {
            (BridgeSocket.State.Connected, BuiltInBridge.State.PortInUse) =>
                ("Connected", $"To the bridge that was already running on port {port}, not Sultana's own.", true),
            (BridgeSocket.State.Connected, _) => ("Connected", null, true),
            (BridgeSocket.State.Unauthorized, BuiltInBridge.State.PortInUse) =>
                ("Token rejected", $"The bridge already running on port {port} rejected the token.", false),
            (BridgeSocket.State.Unauthorized, _) => ("Token rejected", "The built-in bridge rejected the token.", false),
            (_, BuiltInBridge.State.Unavailable) => ("Unavailable", "This build of Sultana doesn't include the bridge.", false),
            (_, BuiltInBridge.State.PortInUse) => ("Port in use", $"Something else is using port {port}.", false),
            (_, BuiltInBridge.State.Failed) => ("Restarting…", $"The bridge {builtInBridge.FailureReason}.", false),
            (_, BuiltInBridge.State.Running) => ("Connecting…", null, false),
            _ => ("Starting…", null, false),
        };
    }

    private void UpdateStatus()
    {
        var (summary, detail, connected) = ConnectionDescription();
        status.Summary = summary;
        status.Detail = detail;
        status.IsConnected = connected;
        taskbar.SetStatus(summary);
    }

    private void SocketOpened()
    {
        // On a hosted bridge, say what this is, so the dashboard can show it.
        if (cloud.FollowEndpoint != null) socket.Send(presets.DeviceStateFrame);
        engine.SetConnected(true);
        DebugDump.Shared?.Event($"connected to {socket.Endpoint?.DisplayName ?? "?"}");
        UpdateStatus();
    }

    private void SocketClosed()
    {
        engine.SetConnected(false);
        DebugDump.Shared?.Event("disconnected");
        // Lost the bridge that held the built-in bridge's port: take it over.
        if (preferences.Mode == BridgeMode.BuiltIn) builtInBridge.RetryIfPortInUse();
        UpdateStatus();
    }

    private void SocketReceived(string text)
    {
        if (replay.IsPlaying) return;
        if (cloud.FollowEndpoint != null && HandleCloudFrame(text)) return;
        if (BridgeSignal.AgentOf(text) == "claude"
            && (status.LastClaudeHook is not DateTime last || (DateTime.Now - last).TotalSeconds >= 1))
        {
            status.LastClaudeHook = DateTime.Now;
        }
        HandleFrame(text);
    }

    /// <summary>
    /// Frames only a hosted bridge sends, which the firmware core has no use
    /// for. True if the frame was one of them.
    /// </summary>
    private bool HandleCloudFrame(string text)
    {
        // Cheap test first: nearly every frame is an agent event.
        if (!text.Contains("\"device.set_bus\"") && !text.Contains("\"hello\"") && !text.Contains("\"subscribed\"")
            && !text.Contains("\"device.preset_changed\""))
        {
            return false;
        }
        try
        {
            using JsonDocument document = JsonDocument.Parse(text);
            JsonElement frame = document.RootElement;
            if (frame.ValueKind != JsonValueKind.Object || !frame.TryGetProperty("type", out JsonElement kind)) return false;
            bool hasBus = frame.TryGetProperty("bus", out JsonElement bus);
            switch (kind.GetString())
            {
                case "device.set_bus":
                    // The dashboard moving this PC's robot to another bus.
                    // Setting it reconnects (the observers in Start).
                    if (hasBus && bus.ValueKind == JsonValueKind.String && bus.GetString() is { Length: > 0 } wanted)
                    {
                        cloud.FollowBus = wanted;
                    }
                    return true;
                case "device.preset_changed":
                    // Also sent to this PC's own connection, where PresetSync
                    // acts on it. Here it is only kept from the firmware.
                    return true;
                case "hello":
                case "subscribed":
                    // A null bus means the one asked for isn't there any more.
                    if (kind.GetString() == "hello" || hasBus)
                    {
                        cloud.FollowBusMissing = !(hasBus && bus.ValueKind == JsonValueKind.String);
                        UpdateStatus();
                    }
                    return kind.GetString() == "subscribed";
                default:
                    return false;
            }
        }
        catch (JsonException)
        {
            return false;
        }
    }

    // ---- Robot window -------------------------------------------------------------------------------

    private void SetRobotWindowVisible(bool visible)
    {
        if (visible && !robotWindow.IsVisible)
        {
            robotWindow.ShowAt(preferences.RobotWindowPosition);
            robotFrameChangeCount = ulong.MaxValue;
        }
        else if (!visible && robotWindow.IsVisible)
        {
            robotWindow.Hide();
        }
    }

    // ---- Menus ----------------------------------------------------------------------------------------

    /// <summary>
    /// The app's menu, for the notification-area icon and a right-click on
    /// the robot (which has no window chrome, so this is how it's sized,
    /// pinned and put away).
    /// </summary>
    private ContextMenu BuildMenu(bool withStatus)
    {
        var menu = new ContextMenu();
        MenuItem Item(string title, Action? action, bool isChecked = false)
        {
            var item = new MenuItem { Header = title, IsCheckable = isChecked, IsChecked = isChecked, IsEnabled = action != null };
            if (action != null) item.Click += (_, _) => action();
            return item;
        }
        if (withStatus)
        {
            menu.Items.Add(Item(status.Summary, null));
            if (status.Detail != null) menu.Items.Add(Item(status.Detail, null));
            menu.Items.Add(new Separator());
        }
        menu.Items.Add(Item(
            robotWindow.IsVisible ? "Hide Robot" : "Show Robot",
            () => preferences.RobotWindowVisible = !robotWindow.IsVisible));
        menu.Items.Add(Item(
            "Keep Robot on Top", () => preferences.RobotWindowOnTop = !preferences.RobotWindowOnTop,
            preferences.RobotWindowOnTop));
        MenuItem sizes = Item("Robot Size", () => { });
        foreach (RobotSize preset in RobotSizes.Presets)
        {
            sizes.Items.Add(Item(preset.Label(), () => preferences.RobotSize = preset, preferences.RobotSize == preset));
        }
        sizes.Items.Add(new Separator());
        sizes.Items.Add(Item("Hold Ctrl and scroll on the robot to resize freely", null));
        menu.Items.Add(sizes);
        menu.Items.Add(new Separator());
        menu.Items.Add(replay.IsPlaying ? Item("Stop Replay", replay.Stop) : Item("Replay Log…", OpenReplay));
        menu.Items.Add(Item("Open Dashboard", OpenDashboard));
        menu.Items.Add(Item("Settings…", () => ShowSettings()));
        menu.Items.Add(Item("About Sultana", () => AboutWindow.ShowAbout()));
        menu.Items.Add(new Separator());
        menu.Items.Add(Item("Quit Sultana", Quit));
        return menu;
    }

    /// <summary>
    /// Opens a menu at the pointer. A menu only closes when you click
    /// elsewhere if its app is the one in front, and nothing of Sultana's
    /// usually is, so an unseen one-pixel window comes forward to own it.
    /// </summary>
    private void ShowMenu(ContextMenu menu)
    {
        menuHost ??= new Window
        {
            WindowStyle = WindowStyle.None,
            AllowsTransparency = true,
            Background = Brushes.Transparent,
            ResizeMode = ResizeMode.NoResize,
            ShowInTaskbar = false,
            Topmost = true,
            Width = 1,
            Height = 1,
            WindowStartupLocation = WindowStartupLocation.Manual,
            // The menu takes its look from the window it belongs to: Windows 11's, light or dark.
            ThemeMode = ThemeMode.System,
        };
        menuHost.Show();
        IntPtr handle = new WindowInteropHelper(menuHost).Handle;
        if (Native.GetCursorPos(out Native.POINT cursor))
        {
            Native.SetWindowPos(handle, IntPtr.Zero, cursor.X, cursor.Y, 0, 0, Native.SWP_NOSIZE | Native.SWP_NOZORDER);
        }
        Native.SetForegroundWindow(handle);
        menu.PlacementTarget = menuHost;
        menu.Placement = PlacementMode.MousePoint;
        menu.Closed += (_, _) => menuHost.Hide();
        menu.IsOpen = true;
    }

    // ---- Settings and replay ----------------------------------------------------------------------------

    private void ShowSettings(SettingsTab tab)
    {
        status.SettingsTab = tab;
        ShowSettings();
    }

    public void ShowSettings()
    {
        if (settingsWindow == null)
        {
            settingsWindow = new SettingsWindow(
                preferences, status, claudePlugin, robotMonitor, cloud, presets, OpenDashboard,
                onConnect: () =>
                {
                    if (replay.IsPlaying) replay.Stop();
                    else ConnectLive();
                });
            settingsWindow.Closed += (_, _) => settingsWindow = null;
        }
        settingsWindow.Show();
        if (settingsWindow.WindowState == WindowState.Minimized) settingsWindow.WindowState = WindowState.Normal;
        settingsWindow.Activate();
    }

    /// <summary>
    /// The bridge's own dashboard, in the browser: the event feed and the
    /// settings of robots connected to this PC. The token rides in the
    /// address's fragment, which the browser keeps to itself.
    /// </summary>
    public void OpenDashboard()
    {
        BridgeEndpoint endpoint = preferences.Endpoint;
        Ui.Open($"http://{endpoint.Host}:{endpoint.Port}/#token={Uri.EscapeDataString(endpoint.Token)}");
    }

    private void OpenReplay()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Choose a bridge recording (.jsonl, from bridge-server/scripts/record-ws.mjs)",
            Filter = "Bridge recordings (*.jsonl)|*.jsonl|All files (*.*)|*.*",
        };
        if (dialog.ShowDialog() == true) StartReplay(dialog.FileName);
    }

    private void StartReplay(string path, ReplayController.ClockKind clock = ReplayController.ClockKind.Wall)
    {
        string name = Path.GetFileName(path);
        try
        {
            List<ReplayController.Entry> entries = ReplayController.Load(path);
            socket.Stop();
            if (clock == ReplayController.ClockKind.Log)
            {
                // Same starting point as sultana-replay: core initialised at
                // t=0 with seed 1, every pushed frame hashed.
                engine.ManualClockMs = 0;
                engine.FrameHash = SultanaEngine.FrameHashSeed;
                engine.Reset(seed: 1);
            }
            else
            {
                engine.Reset();
            }
            replay.Start(entries, name, clock);
            UpdateStatus();
            DebugDump.Shared?.Event($"replay started {name} ({clock.ToString().ToLowerInvariant()} clock)");
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException)
        {
            MessageBox.Show(error.Message, $"Can't replay {name}", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void ReplayFinished()
    {
        if (replay.Clock == ReplayController.ClockKind.Log && engine.FrameHash is ulong hash)
        {
            string summary = $"frame-hash {hash:x16} ({engine.FramesPushed} frames)";
            Log.App($"replay finished (log clock): {summary}");
            DebugDump.Shared?.Event($"replay finished (log clock): {summary}");
        }
        else
        {
            DebugDump.Shared?.Event("replay finished");
        }
        engine.FrameHash = null;
        engine.ManualClockMs = null;
        engine.Reset(SultanaEngine.RandomSeed());
        ConnectLive();
    }
}
