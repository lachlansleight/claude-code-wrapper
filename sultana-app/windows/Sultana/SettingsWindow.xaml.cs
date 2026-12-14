using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;

namespace Sultana;

/// <summary>
/// Settings, in three tabs: General (start-up, the robot window, the taskbar),
/// Setup (Claude Code's plugin, pairing a robot) and Bridge (this PC's bridge,
/// and signing in to a hosted one). The same settings, in the same places, as
/// the Mac app's SettingsView.
///
/// The window shows what the models say: whenever one changes, Refresh puts
/// every control right, and each control's handler writes straight back to
/// its model.
/// </summary>
internal partial class SettingsWindow : Window
{
    private readonly AppPreferences preferences;
    private readonly AppStatus status;
    private readonly ClaudePlugin plugin;
    private readonly RobotMonitor robots;
    private readonly CloudAccount cloud;
    private readonly PresetSync presets;
    private readonly Action onConnect;
    private readonly DispatcherTimer clock;

    /// <summary>True while Refresh is setting controls, so their handlers don't write back.</summary>
    private bool refreshing;
    private bool revealToken;
    private string token;
    private string? importError;
    private string? loginError;

    private sealed record Choice<T>(T Value, string Label)
    {
        public override string ToString() => Label;
    }

    public SettingsWindow(
        AppPreferences preferences, AppStatus status, ClaudePlugin plugin, RobotMonitor robots, CloudAccount cloud,
        PresetSync presets, Action onOpenDashboard, Action onConnect)
    {
        this.presets = presets;
        this.preferences = preferences;
        this.status = status;
        this.plugin = plugin;
        this.robots = robots;
        this.cloud = cloud;
        this.onConnect = onConnect;
        token = preferences.Token;
        InitializeComponent();
        // Windows 11's look, following the system's light or dark mode.
        ThemeMode = ThemeMode.System;

        SizeBox.ItemsSource = Enum.GetValues<RobotSize>().Select(size => new Choice<RobotSize>(size, size.Label())).ToList();
        TurnEndBox.ItemsSource = Enum.GetValues<TurnEndFlash>().Select(flash => new Choice<TurnEndFlash>(flash, flash.Label())).ToList();
        FpsBox.ItemsSource = AppPreferences.IconFrameRates.Select(fps => new Choice<int>(fps, $"{fps} fps")).ToList();
        ModeBox.ItemsSource = Enum.GetValues<BridgeMode>().Select(mode => new Choice<BridgeMode>(mode, mode.Label())).ToList();
        HostBox.Text = preferences.Host;
        PortBox.Text = $"{preferences.Port}";
        ExternalToken.Password = preferences.Token;
        ServerBox.Text = cloud.Server;

        WireGeneral();
        WireSetup();
        WireBridge(onOpenDashboard);

        // Everything is cheap to set, so any change to any model refreshes the lot.
        void OnChange(object? sender, System.ComponentModel.PropertyChangedEventArgs change)
        {
            // The token is made on the built-in bridge's first run, maybe after this window opened.
            if (sender == preferences && change.PropertyName == nameof(AppPreferences.Token)) token = preferences.Token;
            Refresh();
        }
        Observable[] models = [preferences, status, plugin, robots, cloud, presets];
        foreach (Observable model in models) model.PropertyChanged += OnChange;
        clock = Ui.Every(TimeSpan.FromSeconds(1), RefreshHookNote);
        Closed += (_, _) =>
        {
            foreach (Observable model in models) model.PropertyChanged -= OnChange;
            clock.Stop();
            robots.Stop();
        };
        // Claude Code's settings may have changed while the window was away.
        Activated += (_, _) =>
        {
            plugin.Refresh();
            Refresh();
        };
        Tabs.SelectionChanged += (_, change) =>
        {
            if (refreshing || change.Source != Tabs) return;
            status.SettingsTab = (SettingsTab)Tabs.SelectedIndex;
        };

        plugin.Refresh();
        cloud.RefreshBuses();
        Refresh();
    }

    // ---- Controls to models -----------------------------------------------------------------

    private void WireGeneral()
    {
        OpenAtLogin.Click += (_, _) =>
        {
            try
            {
                LoginItem.SetEnabled(OpenAtLogin.IsChecked == true);
                loginError = null;
            }
            catch (Exception error) when (error is UnauthorizedAccessException or System.Security.SecurityException or IOException)
            {
                loginError = error.Message;
            }
            Refresh();
        };
        OpenStartupApps.Click += (_, _) => Ui.Open("ms-settings:startupapps");
        ShowRobot.Click += (_, _) => preferences.RobotWindowVisible = ShowRobot.IsChecked == true;
        SizeBox.SelectionChanged += (_, _) =>
        {
            if (refreshing || SizeBox.SelectedItem is not Choice<RobotSize> choice) return;
            // Choosing Custom starts from the current preset's width, so the robot doesn't jump.
            if (choice.Value == RobotSize.Custom && preferences.RobotSize.Width() is double width)
            {
                preferences.RobotCustomWidth = width;
            }
            preferences.RobotSize = choice.Value;
        };
        SizeSlider.ValueChanged += (_, _) =>
        {
            if (!refreshing) preferences.RobotCustomWidth = Math.Round(SizeSlider.Value);
        };
        KeepOnTop.Click += (_, _) => preferences.RobotWindowOnTop = KeepOnTop.IsChecked == true;
        BodyColorButton.Click += (_, _) => ChooseColor(preferences.BodyColorHex, hex => preferences.BodyColorHex = hex);
        ArmColorButton.Click += (_, _) => ChooseColor(preferences.ArmColorHex, hex => preferences.ArmColorHex = hex);
        BodyColorReset.Click += (_, _) => preferences.BodyColorHex = RobotLayout.DefaultBodyColorHex;
        ArmColorReset.Click += (_, _) => preferences.ArmColorHex = RobotLayout.DefaultArmColorHex;
        TurnEndBox.SelectionChanged += (_, _) =>
        {
            if (!refreshing && TurnEndBox.SelectedItem is Choice<TurnEndFlash> choice) preferences.TurnEndFlash = choice.Value;
        };
        AttentionBox.Click += (_, _) => preferences.AttentionFlash = AttentionBox.IsChecked == true;
        FpsBox.SelectionChanged += (_, _) =>
        {
            if (!refreshing && FpsBox.SelectedItem is Choice<int> choice) preferences.IconFramesPerSecond = choice.Value;
        };
    }

    private void WireSetup()
    {
        PluginButton.Click += (_, _) => plugin.InstallPlugin();
        PluginRemove.Click += (_, _) => plugin.Remove();
        CopyCommands.Click += (_, _) => Copy(plugin.ManualCommands);
        AllowRobots.Click += (_, _) => preferences.AllowNetworkRobots = AllowRobots.IsChecked == true;
        CopyHost.Click += (_, _) => Copy(RobotHostText);
        CopyToken.Click += (_, _) => Copy(token);
        CopyExternalToken.Click += (_, _) => Copy(preferences.Endpoint.Token);
        RevealToken.Click += (_, _) =>
        {
            revealToken = !revealToken;
            Refresh();
        };
        TokenHidden.PasswordChanged += (_, _) =>
        {
            if (refreshing) return;
            token = TokenHidden.Password;
            Refresh();
        };
        TokenShown.TextChanged += (_, _) =>
        {
            if (refreshing) return;
            token = TokenShown.Text;
            Refresh();
        };
        // The built-in bridge restarts with the new token; robots need it too.
        SaveToken.Click += (_, _) =>
        {
            preferences.SaveToken(token);
            onConnect();
        };
        OpenDevices.Click += (_, _) =>
        {
            if (cloud.DashboardUrl("/devices") is string url) Ui.Open(url);
        };
        // Robots are only polled for while their tab shows.
        IsVisibleChanged += (_, _) => WatchRobots();
        Tabs.SelectionChanged += (_, _) => WatchRobots();
    }

    private void WatchRobots()
    {
        if (IsVisible && Tabs.SelectedIndex == (int)SettingsTab.Setup) robots.Start();
        else robots.Stop();
    }

    private void WireBridge(Action onOpenDashboard)
    {
        ModeBox.SelectionChanged += (_, _) =>
        {
            if (!refreshing && ModeBox.SelectedItem is Choice<BridgeMode> choice) preferences.BridgeMode = choice.Value;
        };
        OpenDashboard.Click += (_, _) => onOpenDashboard();
        ShowLog.Click += (_, _) =>
        {
            if (File.Exists(BuiltInBridge.LogPath)) Ui.Open(BuiltInBridge.LogPath);
        };
        HostBox.TextChanged += (_, _) => Refresh();
        PortBox.TextChanged += (_, _) => Refresh();
        ExternalToken.PasswordChanged += (_, _) => Refresh();
        ImportEnv.Click += (_, _) => ImportDotEnv();
        SaveAndConnect.Click += (_, _) =>
        {
            if (!int.TryParse(PortBox.Text, out int port)) return;
            preferences.SaveConnection(HostBox.Text, port, ExternalToken.Password);
            onConnect();
        };
        ServerBox.TextChanged += (_, _) =>
        {
            if (!refreshing) cloud.Server = ServerBox.Text;
        };
        SignIn.Click += (_, _) => cloud.SignIn();
        ReopenPairing.Click += (_, _) => cloud.OpenPairingPage();
        CancelSignIn.Click += (_, _) => cloud.CancelSignIn();
        ShareBox.SelectionChanged += (_, _) =>
        {
            if (!refreshing && ShareBox.SelectedItem is Choice<string?> choice) cloud.ShareBus = choice.Value;
        };
        ShareRaw.Click += (_, _) => cloud.ShareRaw = ShareRaw.IsChecked == true;
        FollowBox.SelectionChanged += (_, _) =>
        {
            if (!refreshing && FollowBox.SelectedItem is Choice<string?> choice) cloud.FollowBus = choice.Value;
        };
        OpenCloudDashboard.Click += (_, _) =>
        {
            if (cloud.DashboardUrl() is string url) Ui.Open(url);
        };
        SignOut.Click += (_, _) => cloud.SignOut();
    }

    private static void Copy(string text)
    {
        try
        {
            Clipboard.SetText(text);
        }
        catch (System.Runtime.InteropServices.ExternalException) { }  // another app has the clipboard open
    }

    private static void ChooseColor(string currentHex, Action<string> chosen)
    {
        Color current = RobotLayout.ParseHex(currentHex) ?? Colors.Gray;
        using var dialog = new System.Windows.Forms.ColorDialog
        {
            FullOpen = true,
            Color = System.Drawing.Color.FromArgb(current.R, current.G, current.B),
        };
        if (dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK)
        {
            chosen(RobotLayout.ToHex(Color.FromRgb(dialog.Color.R, dialog.Color.G, dialog.Color.B)));
        }
    }

    private void ImportDotEnv()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Choose the bridge's .env file (for example bridge-server\\src\\.env)",
            Filter = "Environment files (.env)|.env;*.env|All files (*.*)|*.*",
        };
        if (dialog.ShowDialog(this) != true) return;
        try
        {
            var env = new DotEnv(dialog.FileName);
            if (env.Token != null) ExternalToken.Password = env.Token;
            if (env.Port is int port) PortBox.Text = $"{port}";
            if (env.ConnectHost != null) HostBox.Text = env.ConnectHost;
            importError = env.Token == null ? "No BRIDGE_TOKEN in that file." : null;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            importError = error.Message;
        }
        Refresh();
    }

    // ---- Models to controls -------------------------------------------------------------------

    private static void Show(UIElement element, bool visible) =>
        element.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>Sets a line of text, hiding it when there's nothing to say.</summary>
    private static void Say(TextBlock block, string? text)
    {
        block.Text = text ?? "";
        Show(block, !string.IsNullOrEmpty(text));
    }

    private static void Select<T>(ComboBox box, T value)
    {
        box.SelectedItem = box.Items.OfType<Choice<T>>().FirstOrDefault(
            choice => EqualityComparer<T>.Default.Equals(choice.Value, value));
    }

    /// <summary>Gives a box its choices, leaving it alone (and open, if it is) when they haven't changed.</summary>
    private static void Offer(ComboBox box, List<Choice<string?>> choices)
    {
        if (box.ItemsSource is List<Choice<string?>> current && current.SequenceEqual(choices)) return;
        box.ItemsSource = choices;
    }

    private static readonly Brush Good =new SolidColorBrush(Color.FromRgb(0x10, 0x9A, 0x4A));
    private static readonly Brush Caution = new SolidColorBrush(Color.FromRgb(0xC4, 0x69, 0x1A));

    private void Colour(TextBlock block, bool good)
    {
        if (good) block.Foreground = Good;
        else block.ClearValue(TextBlock.ForegroundProperty);
        block.Opacity = good ? 1 : 0.7;
    }

    private void Refresh()
    {
        refreshing = true;
        try
        {
            if (Tabs.SelectedIndex != (int)status.SettingsTab) Tabs.SelectedIndex = (int)status.SettingsTab;
            RefreshGeneral();
            RefreshSetup();
            RefreshBridge();
            RefreshCloud();
        }
        finally
        {
            refreshing = false;
        }
    }

    private void RefreshGeneral()
    {
        LoginItem.State login = LoginItem.Status;
        OpenAtLogin.IsChecked = login != LoginItem.State.Disabled;
        OpenAtLogin.IsEnabled = !AppPaths.IsTemporary;
        Show(LoginApprovalRow, login == LoginItem.State.TurnedOffInWindows);
        Say(LoginError, loginError);

        ShowRobot.IsChecked = preferences.RobotWindowVisible;
        Select(SizeBox, preferences.RobotSize);
        Show(SizeSlider, preferences.RobotSize == RobotSize.Custom);
        if (Math.Abs(SizeSlider.Value - preferences.RobotCustomWidth) > 0.5) SizeSlider.Value = preferences.RobotCustomWidth;
        KeepOnTop.IsChecked = preferences.RobotWindowOnTop;
        BodyColorButton.Background = new SolidColorBrush(RobotLayout.ParseHex(preferences.BodyColorHex) ?? Colors.Gray);
        ArmColorButton.Background = new SolidColorBrush(RobotLayout.ParseHex(preferences.ArmColorHex) ?? Colors.Gray);
        Show(BodyColorReset, !preferences.BodyColorHex.Equals(RobotLayout.DefaultBodyColorHex, StringComparison.OrdinalIgnoreCase));
        Show(ArmColorReset, !preferences.ArmColorHex.Equals(RobotLayout.DefaultArmColorHex, StringComparison.OrdinalIgnoreCase));

        Select(TurnEndBox, preferences.TurnEndFlash);
        AttentionBox.IsChecked = preferences.AttentionFlash;
        Select(FpsBox, preferences.IconFramesPerSecond);
    }

    private void RefreshSetup()
    {
        Show(TemporaryWarning, AppPaths.IsTemporary);

        // Claude Code
        PluginState.Text = plugin.State switch
        {
            ClaudePlugin.Install.NotInstalled => "Not installed",
            ClaudePlugin.Install.Installed => "Installed",
            ClaudePlugin.Install.Outdated => "Installed from another version of Sultana",
            _ => "Installed, but turned off",
        };
        Colour(PluginState, plugin.State == ClaudePlugin.Install.Installed);
        PluginButton.Content = plugin.State switch
        {
            ClaudePlugin.Install.NotInstalled => "Install Plugin",
            ClaudePlugin.Install.Installed => "Reinstall",
            ClaudePlugin.Install.Outdated => "Update Plugin",
            _ => "Turn On",
        };
        PluginButton.IsEnabled = !plugin.IsWorking && plugin.MarketplacePath != null && !AppPaths.IsTemporary;
        PluginButton.FontWeight = plugin.State == ClaudePlugin.Install.NotInstalled ? FontWeights.SemiBold : FontWeights.Normal;
        Show(PluginBusy, plugin.IsWorking);
        Show(PluginRemove, plugin.State != ClaudePlugin.Install.NotInstalled);
        PluginRemove.IsEnabled = !plugin.IsWorking;
        RefreshHookNote();
        Say(DuplicateNote, plugin.DuplicateSenders.Count == 0
            ? null
            : string.Join("\n", plugin.DuplicateSenders.Select(warning => $"Every hook will arrive twice. {warning}")));
        Say(PluginError, plugin.LastError);
        bool cliMissing = plugin.HasLookedForCli && plugin.Cli == null;
        Show(ManualPanel, plugin.LastError != null || cliMissing);
        ManualNote.Text = plugin.LastError == null
            ? "Couldn't find the claude command. Install Claude Code, or run these in a terminal:"
            : "Or run these in a terminal:";
        ManualCommands.Text = plugin.ManualCommands;

        // Robot
        bool builtIn = preferences.Mode == BridgeMode.BuiltIn;
        Show(AllowRobots, builtIn);
        AllowRobots.IsChecked = preferences.AllowNetworkRobots;
        RobotStatus.Text = robots.Status switch
        {
            RobotMonitor.State.Checking => "Checking…",
            RobotMonitor.State.Unavailable => robots.Reason ?? "",
            _ => robots.Robots.Count switch
            {
                1 => $"Connected at {robots.Robots[0].Address}",
                > 1 => $"{robots.Robots.Count} connected: {string.Join(", ", robots.Robots.Select(robot => robot.Address))}",
                _ => builtIn && !preferences.AllowNetworkRobots ? "Can't connect until you let it" : "None connected",
            },
        };
        Colour(RobotStatus, robots.Status == RobotMonitor.State.Connected && robots.Robots.Count > 0);

        var steps = new List<string>();
        if (builtIn && !preferences.AllowNetworkRobots) steps.Add("Turn on Let robots on my network connect, above.");
        steps.Add("Hold the robot's BOOT button while you plug it in, until its screen says CONFIG MODE.");
        steps.Add("On your phone or this PC, join the robot-… WiFi network it shows, then open the address under it in a browser (usually http://192.168.4.1).");
        steps.Add("Enter your WiFi network and password, and the bridge host, port and token below. Save, and the robot restarts and connects.");
        RobotStepsText.Text = Numbered(steps);
        RobotHost.Text = RobotHostText;
        RobotPort.Text = $"{preferences.Endpoint.Port}";

        Show(RobotTokenRow, builtIn);
        Show(ExternalTokenRow, !builtIn);
        Show(TokenHidden, !revealToken);
        Show(TokenShown, revealToken);
        if (TokenHidden.Password != token) TokenHidden.Password = token;
        if (TokenShown.Text != token) TokenShown.Text = token;
        RevealToken.Content = revealToken ? "Hide" : "Show";
        CopyToken.IsEnabled = token.Length > 0;
        CopyExternalToken.IsEnabled = preferences.Endpoint.Token.Length > 0;
        Show(SaveTokenRow, builtIn && token != preferences.Token);
        SaveToken.IsEnabled = token.Trim().Length > 0;

        // Setting up a robot that reaches agents through the hosted bridge: it
        // needs no address or token, only WiFi and a code typed into the dashboard.
        CloudRobotStepsText.Text = Numbered([
            "Hold the robot's BOOT button while you plug it in, until its screen says CONFIG MODE.",
            "Join the robot-… WiFi network it shows, then open the address under it in a browser.",
            "Enter your WiFi network and password, choose Sultana cloud, and save. The robot restarts and shows a code.",
            "In the dashboard, choose Add a robot or a Mac, enter the code, and pick the bus it should follow.",
            cloud.IsSignedIn
                ? "Under Bridge ▸ Sultana cloud here, share this PC's agents to the same bus."
                : "Sign in under Bridge ▸ Sultana cloud here, and share this PC's agents to the same bus.",
        ]);
    }

    private static string Numbered(IEnumerable<string> steps) =>
        string.Join("\n", steps.Select((step, index) => $"{index + 1}.  {step}"));

    /// <summary>
    /// What the robot's portal calls the bridge host: this PC, unless an
    /// external bridge runs on another computer.
    /// </summary>
    private string RobotHostText
    {
        get
        {
            string host = preferences.Endpoint.Host;
            return AppPreferences.IsLoopback(host) ? LocalNetwork.Ipv4Address() ?? "this PC's IP address" : host;
        }
    }

    /// <summary>"Last hook from Claude Code 3 secs ago", kept current by a one-second timer.</summary>
    private void RefreshHookNote()
    {
        if (status.LastClaudeHook is DateTime last)
        {
            Say(HookNote, $"Last hook from Claude Code {Ago(DateTime.Now - last)} ago");
        }
        else if (plugin.State != ClaudePlugin.Install.NotInstalled)
        {
            Say(HookNote, "No hooks from Claude Code yet. Plugins load when a session starts: start a new one, or run /reload-plugins in one that's open.");
        }
        else
        {
            Say(HookNote, null);
        }
    }

    private static string Ago(TimeSpan span)
    {
        static string Count(int number, string unit) => $"{number} {unit}{(number == 1 ? "" : "s")}";
        if (span.TotalSeconds < 60) return Count(Math.Max(0, (int)span.TotalSeconds), "sec");
        if (span.TotalMinutes < 60) return Count((int)span.TotalMinutes, "min");
        if (span.TotalHours < 24) return Count((int)span.TotalHours, "hr");
        return Count((int)span.TotalDays, "day");
    }

    private void RefreshBridge()
    {
        bool builtIn = preferences.Mode == BridgeMode.BuiltIn;
        Select(ModeBox, preferences.BridgeMode);
        ModeBox.IsEnabled = preferences.EnvironmentMode == null;
        Show(BridgeUrlRow, builtIn);
        BridgeUrl.Text = $"http://{preferences.Endpoint.Host}:{preferences.Endpoint.Port}";
        StatusText.Text = status.Summary;
        Colour(StatusText, status.IsConnected);
        Say(StatusDetail, status.Detail);
        Show(BuiltInPanel, builtIn);
        Show(ExternalPanel, !builtIn);
        OpenDashboard.IsEnabled = status.IsConnected || cloud.FollowBus != null;
        SaveAndConnect.IsEnabled = int.TryParse(PortBox.Text, out _) && HostBox.Text.Length > 0 && ExternalToken.Password.Length > 0;
        Say(ImportError, importError);
        Show(EnvironmentNote, preferences.HasEnvironmentOverride);
    }

    private void RefreshCloud()
    {
        bool builtIn = preferences.Mode == BridgeMode.BuiltIn;
        Show(SignedOutPanel, cloud.State == CloudAccount.Phase.SignedOut);
        Show(PairingPanel, cloud.State == CloudAccount.Phase.Pairing);
        Show(SignedInPanel, cloud.State == CloudAccount.Phase.SignedIn);
        if (ServerBox.Text != cloud.Server && !ServerBox.IsKeyboardFocused) ServerBox.Text = cloud.Server;
        ServerBox.IsEnabled = !cloud.ServerFromEnvironment;
        PairingCode.Text = cloud.PairingCode ?? "";
        CloudDevice.Text = cloud.DeviceName is string name ? $"{name} on {cloud.ServerName}" : $"Signed in to {cloud.ServerName}";

        Offer(ShareBox, BusChoices("Nowhere", cloud.ShareBus));
        Select(ShareBox, cloud.ShareBus);
        ShareBox.IsEnabled = builtIn;
        if (!builtIn)
        {
            Say(ShareNote, "Sharing is done by the built-in bridge. An external bridge can relay by itself: start it with --upstream.");
            ShareNote.ClearValue(TextBlock.ForegroundProperty);
            ShareNote.Opacity = 0.7;
        }
        else
        {
            Say(ShareNote, cloud.RelayDescription);
            ShareNote.Foreground = cloud.RelayIsHealthy ? Good : Caution;
            ShareNote.Opacity = 1;
        }
        ShareRaw.IsChecked = cloud.ShareRaw;
        ShareRaw.IsEnabled = cloud.ShareBus != null && builtIn;
        Offer(FollowBox, BusChoices("This PC", cloud.FollowBus));
        Select(FollowBox, cloud.FollowBus);
        // The face preset this PC was given in the cloud dashboard.
        FaceSummary.Text = presets.Summary;
        Say(FaceProblem, presets.Problem);
        Say(CloudError, cloud.LastError);
    }

    /// <summary>
    /// The account's buses, plus the one currently chosen if the list doesn't
    /// have it (not loaded yet, or deleted), so the box can show it.
    /// </summary>
    private List<Choice<string?>> BusChoices(string none, string? selected)
    {
        var choices = new List<Choice<string?>> { new(null, none) };
        choices.AddRange(cloud.Buses.Select(bus => new Choice<string?>(bus.Id, bus.Name)));
        if (selected != null && cloud.Buses.All(bus => bus.Id != selected))
        {
            choices.Add(new Choice<string?>(selected, cloud.Buses.Count == 0 ? selected : $"{selected} (deleted)"));
        }
        return choices;
    }
}
