using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Sultana;

/// <summary>
/// The sultana Claude Code plugin: whether it's installed, and installing it
/// from the copy beside the app (the ClaudePlugin folder, a one-plugin
/// marketplace made by sultana-app/windows/bridge/embed.mjs) with the user's
/// own `claude` command.
///
/// State comes from Claude Code's files in %USERPROFILE%\.claude (or
/// CLAUDE_CONFIG_DIR): plugins\installed_plugins.json and settings.json.
/// Installing runs
///
///   claude plugin validate &lt;the app's ClaudePlugin folder&gt;   (else stop)
///   claude plugin uninstall sultana@sultana        (fails if not installed)
///   claude plugin marketplace remove sultana       (fails if not added)
///   claude plugin marketplace add &lt;the app's ClaudePlugin folder&gt;
///   claude plugin install sultana@sultana
///
/// so one action installs, updates, re-enables, and repairs a marketplace
/// left pointing at a moved or deleted app. Validating first means a broken
/// copy stops the install before anything is removed.
/// </summary>
internal sealed partial class ClaudePlugin : Observable
{
    public enum Install
    {
        NotInstalled,
        Installed,
        /// <summary>Installed from another build of the app (or elsewhere).</summary>
        Outdated,
        /// <summary>Installed but turned off in Claude Code.</summary>
        Disabled,
    }

    public const string PluginId = "sultana@sultana";
    public const string MarketplaceName = "sultana";

    private Install state = Install.NotInstalled;
    private IReadOnlyList<string> duplicateSenders = [];
    private bool isWorking;
    private string? lastError;
    private string? cli;
    private bool hasLookedForCli;
    private bool isLookingForCli;

    public Install State
    {
        get => state;
        private set => Set(ref state, value);
    }

    /// <summary>
    /// Other things in Claude Code's settings that send hooks to the bridge,
    /// so every hook would arrive twice. Human-readable.
    /// </summary>
    public IReadOnlyList<string> DuplicateSenders
    {
        get => duplicateSenders;
        private set { if (!duplicateSenders.SequenceEqual(value)) { duplicateSenders = value; Changed(); } }
    }

    public bool IsWorking
    {
        get => isWorking;
        private set => Set(ref isWorking, value);
    }

    public string? LastError
    {
        get => lastError;
        private set => Set(ref lastError, value);
    }

    /// <summary>The claude command, once looked for; null while looking or if not found.</summary>
    public string? Cli
    {
        get => cli;
        private set => Set(ref cli, value);
    }

    public bool HasLookedForCli
    {
        get => hasLookedForCli;
        private set => Set(ref hasLookedForCli, value);
    }

    /// <summary>The marketplace beside the app, or null if this build has none.</summary>
    public string? MarketplacePath { get; }
    public string? BundledVersion { get; }
    private readonly string configDirectory;

    public ClaudePlugin()
    {
        string marketplace = Path.Combine(AppPaths.Install, "ClaudePlugin");
        MarketplacePath = Directory.Exists(marketplace) ? marketplace : null;
        configDirectory = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR") is { Length: > 0 } custom
            ? custom
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude");
        BundledVersion = MarketplacePath == null
            ? null
            : Text(ReadJson(Path.Combine(MarketplacePath, "sultana-plugin", ".claude-plugin", "plugin.json")), "version");
    }

    /// <summary>The same steps as the Install button, for pasting into a terminal.</summary>
    public string ManualCommands =>
        $"claude plugin marketplace add \"{MarketplacePath ?? Path.Combine(AppPaths.Install, "ClaudePlugin")}\"\n"
        + $"claude plugin install {PluginId}";

    /// <summary>Re-reads Claude Code's files, and looks for the claude command the first time.</summary>
    public void Refresh()
    {
        JsonNode? installed = ReadJson(Path.Combine(configDirectory, "plugins", "installed_plugins.json"));
        JsonNode? entry = (Child(Child(installed, "plugins"), PluginId) as JsonArray)?.FirstOrDefault();
        string settingsPath = Path.Combine(configDirectory, "settings.json");
        JsonNode? settings = ReadJson(settingsPath);

        if (entry == null)
        {
            State = Install.NotInstalled;
        }
        else if (!(Child(Child(settings, "enabledPlugins"), PluginId) is JsonValue enabled && enabled.TryGetValue(out bool on) && on))
        {
            State = Install.Disabled;
        }
        else if (BundledVersion != null && Text(entry, "version") != BundledVersion)
        {
            State = Install.Outdated;
        }
        else
        {
            State = Install.Installed;
        }

        var duplicates = new List<string>();
        string hooks = Child(settings, "hooks")?.ToJsonString() ?? "";
        if (hooks.Contains("claude-hook-forward") || hooks.Contains("/hooks/claude"))
        {
            duplicates.Add($"Hooks in {settingsPath} also send to the bridge. Remove them.");
        }
        DuplicateSenders = duplicates;

        LookForCli();
    }

    public void InstallPlugin()
    {
        if (MarketplacePath == null)
        {
            LastError = "This build of Sultana doesn't include the plugin.";
            return;
        }
        Run([
            new Step(["plugin", "validate", MarketplacePath], MustSucceed: true),
            new Step(["plugin", "uninstall", PluginId], MustSucceed: false),
            new Step(["plugin", "marketplace", "remove", MarketplaceName], MustSucceed: false),
            new Step(["plugin", "marketplace", "add", MarketplacePath], MustSucceed: true),
            new Step(["plugin", "install", PluginId], MustSucceed: true),
        ]);
    }

    public void Remove()
    {
        Run([
            new Step(["plugin", "uninstall", PluginId], MustSucceed: true),
            new Step(["plugin", "marketplace", "remove", MarketplaceName], MustSucceed: false),
        ]);
    }

    // ---- Running claude ---------------------------------------------------------------

    private sealed record Step(string[] Arguments, bool MustSucceed);

    private async void Run(Step[] steps)
    {
        if (isWorking) return;
        IsWorking = true;
        LastError = null;
        string? known = cli;
        var (found, error) = await Task.Run(() =>
        {
            string? command = known ?? FindCli();
            if (command == null) return ((string?)null, (string?)"Couldn't find the claude command.");
            foreach (Step step in steps)
            {
                var (status, output) = RunCli(command, step.Arguments);
                if (status != 0 && step.MustSucceed)
                {
                    string detail = output.Length == 0 ? $"exit status {status}" : output;
                    return (command, $"claude {string.Join(' ', step.Arguments)} failed: {detail}");
                }
            }
            return (command, null);
        });
        Cli = found;
        HasLookedForCli = true;
        IsWorking = false;
        LastError = error;
        Refresh();
    }

    private async void LookForCli()
    {
        if (hasLookedForCli || isLookingForCli) return;
        isLookingForCli = true;
        string? found = await Task.Run(FindCli);
        isLookingForCli = false;
        Cli = found;
        HasLookedForCli = true;
    }

    /// <summary>
    /// Where Claude Code's installers put it, then anywhere on PATH. (An app
    /// started at login can have an older PATH than a new terminal, hence the
    /// usual places first.)
    /// </summary>
    public static string? FindCli()
    {
        string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string programs = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string[] candidates =
        [
            Path.Combine(home, ".local", "bin", "claude.exe"),  // native installer
            Path.Combine(home, ".claude", "local", "claude.exe"),  // older local install
            Path.Combine(home, ".claude", "local", "claude.cmd"),
            Path.Combine(roaming, "npm", "claude.cmd"),
            Path.Combine(programs, "nodejs", "claude.cmd"),
            Path.Combine(home, ".bun", "bin", "claude.exe"),
            Path.Combine(local, "Volta", "bin", "claude.exe"),
        ];
        if (candidates.FirstOrDefault(File.Exists) is string usual) return usual;

        foreach (string directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            if (directory.Length == 0) continue;
            foreach (string extension in (string[])[".exe", ".cmd", ".bat"])
            {
                try
                {
                    string candidate = Path.Combine(directory.Trim('"'), "claude" + extension);
                    if (File.Exists(candidate)) return candidate;
                }
                catch (ArgumentException) { }
            }
        }
        return null;
    }

    private static (int Status, string Output) RunCli(string command, string[] arguments)
    {
        var start = new ProcessStartInfo
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        if (Path.GetExtension(command).ToLowerInvariant() is ".cmd" or ".bat")
        {
            // An npm-installed claude is a batch file, which only cmd.exe can
            // run. With /s, cmd strips the outermost quotes and takes the rest
            // as it is.
            if (arguments.Any(argument => argument.Contains('"')))
            {
                return (-1, "Sultana is in a folder whose name has a quotation mark in it, which this can't handle.");
            }
            string line = string.Join(' ', arguments.Prepend(command).Select(argument => $"\"{argument}\""));
            start.FileName = Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe";
            start.Arguments = $"/d /s /c \"{line}\"";
        }
        else
        {
            start.FileName = command;
            foreach (string argument in arguments) start.ArgumentList.Add(argument);
        }
        // An npm-installed claude runs on Node, so its own directory (where that Node lives) goes first.
        start.Environment["PATH"] =
            $"{Path.GetDirectoryName(command)}{Path.PathSeparator}{Environment.GetEnvironmentVariable("PATH")}";
        start.Environment["NO_COLOR"] = "1";
        start.Environment["TERM"] = "dumb";

        var output = new StringBuilder();
        try
        {
            using var process = new Process { StartInfo = start };
            DataReceivedEventHandler collect = (_, line) =>
            {
                if (line.Data != null) lock (output) output.AppendLine(line.Data);
            };
            process.OutputDataReceived += collect;
            process.ErrorDataReceived += collect;
            process.Start();
            process.StandardInput.Close();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            if (!process.WaitForExit(60_000))
            {
                process.Kill(entireProcessTree: true);
                return (-1, "claude took more than a minute.");
            }
            process.WaitForExit();  // lets the output finish arriving
            return (process.ExitCode, TerminalEscapes().Replace(output.ToString(), "").Trim());
        }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return (-1, error.Message);
        }
    }

    [GeneratedRegex(@"\x1B\[[0-9;?]*[A-Za-z]")]
    private static partial Regex TerminalEscapes();

    private static JsonNode? ReadJson(string path)
    {
        try
        {
            return File.Exists(path) ? JsonNode.Parse(File.ReadAllText(path)) : null;
        }
        catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>A member of a JSON object; null if the node isn't an object or has no such member.</summary>
    private static JsonNode? Child(JsonNode? node, string name) => node is JsonObject json ? json[name] : null;

    private static string? Text(JsonNode? node, string name) =>
        node is JsonObject json && json[name] is JsonValue value && value.TryGetValue(out string? text) ? text : null;
}
