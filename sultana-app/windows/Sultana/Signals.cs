using System.Text.Json;

namespace Sultana;

/// <summary>
/// Things worth flashing the taskbar button for, read from raw bridge frames
/// *before* the firmware's single-session latch sees them, so a turn ending
/// in any session counts, not just the one on the face.
/// </summary>
internal abstract record BridgeSignal
{
    public sealed record TurnEnded(string? SessionId, string? Cause) : BridgeSignal;
    public sealed record NeedsAttention(string? SessionId) : BridgeSignal;

    private static string? Text(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out JsonElement value)
        && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    /// <summary>The agent an agent_event frame came from, or null for other frames.</summary>
    public static string? AgentOf(string frame)
    {
        try
        {
            using JsonDocument document = JsonDocument.Parse(frame);
            JsonElement root = document.RootElement;
            return Text(root, "type") == "agent_event" ? Text(root, "agent") : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static BridgeSignal? From(string frame)
    {
        try
        {
            using JsonDocument document = JsonDocument.Parse(frame);
            JsonElement root = document.RootElement;
            if (Text(root, "type") != "agent_event" || !root.TryGetProperty("event", out JsonElement agentEvent))
            {
                return null;
            }
            string? session = Text(root, "session_id");
            switch (Text(agentEvent, "kind"))
            {
                case "turn.ended":
                    // An aborted turn was stopped on purpose; no need to call anyone.
                    // Errors do flash: the agent has stopped and needs a look.
                    string? cause = Text(agentEvent, "cause");
                    return cause == "aborted" ? null : new TurnEnded(session, cause);
                case "permission.requested":
                    // Codex and OpenCode report permission prompts this way. Claude
                    // does too now, but Claude also sends its own "Claude needs your
                    // permission" notification 6 s later if the prompt is still
                    // waiting; flash on that instead, so a prompt answered straight
                    // away doesn't flash.
                    return Text(root, "agent") == "claude" ? null : new NeedsAttention(session);
                case "notification":
                    // Claude's permission prompt (same test as the firmware's
                    // AttractingAttention trigger in EventRouter.cpp).
                    return Text(agentEvent, "text")?.StartsWith("Claude needs", StringComparison.Ordinal) == true
                        ? new NeedsAttention(session)
                        : null;
                default:
                    return null;
            }
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

/// <summary>
/// Flashes Sultana's taskbar button for signals, per the user's settings: the
/// Windows counterpart of a Dock bounce.
/// </summary>
internal sealed class AttentionController(TaskbarPresence taskbar)
{
    public void Handle(BridgeSignal signal, AppPreferences preferences)
    {
        switch (signal)
        {
            case BridgeSignal.TurnEnded(var session, var cause):
                string reason = $"turn ended ({cause ?? "?"}, {session ?? "no session"})";
                if (preferences.TurnEndFlash == TurnEndFlash.Once) Request(untilActive: false, reason);
                else if (preferences.TurnEndFlash == TurnEndFlash.UntilActive) Request(untilActive: true, reason);
                break;
            case BridgeSignal.NeedsAttention(var session):
                if (preferences.AttentionFlash) Request(untilActive: false, $"needs attention ({session ?? "no session"})");
                break;
        }
    }

    private void Request(bool untilActive, string reason)
    {
        taskbar.Flash(untilActive);
        string kind = untilActive ? "until clicked" : "once";
        Log.App($"flash {kind}: {reason}");
        DebugDump.Shared?.Event($"flash {kind}: {reason}");
    }
}
