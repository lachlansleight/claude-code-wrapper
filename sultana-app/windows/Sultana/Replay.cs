using System.IO;
using System.Text.Json;

namespace Sultana;

/// <summary>
/// Plays a recorded bridge session (JSONL, as written by
/// bridge-server/scripts/record-ws.mjs and read by robot/sultana-bot-v4/host's
/// sultana-replay) into the app in real time, instead of the live bridge.
///
/// Two clocks:
/// - Wall: entries are delivered at their `t` offsets and the app keeps
///   ticking the firmware on its own clock, as it does live.
/// - Log: the replay owns the firmware's clock. It advances it in 1 ms steps
///   from 0, delivering due entries before each tick, which is exactly what
///   sultana-replay does. With the same seed, every frame is byte-identical
///   to the CLI's (checked with the frame hash).
/// </summary>
internal sealed class ReplayController
{
    public enum ClockKind
    {
        Wall,
        Log,
    }

    /// <summary>One line of the log: a frame, or the socket opening or closing.</summary>
    public readonly record struct Entry(uint T, string? Frame, bool Connected);

    /// <summary>How long to keep going after the last entry, so overlays finish.</summary>
    public const uint TailMs = 4000;

    public Action<string>? OnFrame;
    public Action<bool>? OnConnected;
    public Action? OnFinish;

    public bool IsPlaying { get; private set; }
    public string Name { get; private set; } = "";
    public ClockKind Clock { get; private set; } = ClockKind.Wall;

    /// <summary>The simulated time of the next step, in log-clock mode.</summary>
    private uint logClockMs;
    private List<Entry> entries = [];
    private int next;
    private uint startMs;
    private uint endMs;

    /// <exception cref="InvalidDataException">A line isn't a log entry.</exception>
    public static List<Entry> Load(string path)
    {
        var entries = new List<Entry>();
        string[] lines = File.ReadAllLines(path);
        for (int index = 0; index < lines.Length; index++)
        {
            string line = lines[index].Trim();
            if (line.Length == 0 || line.StartsWith('#')) continue;
            Exception Bad(string message) => new InvalidDataException($"Line {index + 1}: {message}");

            JsonDocument document;
            try
            {
                document = JsonDocument.Parse(line);
            }
            catch (JsonException)
            {
                throw Bad("not a JSON object");
            }
            using (document)
            {
                JsonElement entry = document.RootElement;
                if (entry.ValueKind != JsonValueKind.Object) throw Bad("not a JSON object");
                if (!entry.TryGetProperty("t", out JsonElement time) || !time.TryGetDouble(out double milliseconds)
                    || milliseconds < 0)
                {
                    throw Bad("missing \"t\"");
                }
                uint t = (uint)milliseconds;
                if (entries.Count > 0 && t < entries[^1].T) throw Bad("\"t\" goes backwards");
                if (entry.TryGetProperty("connected", out JsonElement connected)
                    && connected.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    entries.Add(new Entry(t, null, connected.GetBoolean()));
                }
                else if (entry.TryGetProperty("frame", out JsonElement frame)
                    && frame.ValueKind is JsonValueKind.Object or JsonValueKind.Array)
                {
                    entries.Add(new Entry(t, frame.GetRawText(), false));
                }
                else if (entry.TryGetProperty("text", out JsonElement text) && text.ValueKind == JsonValueKind.String)
                {
                    entries.Add(new Entry(t, text.GetString(), false));
                }
                else
                {
                    throw Bad("needs \"frame\", \"text\" or \"connected\"");
                }
            }
        }
        return entries;
    }

    /// <summary>
    /// Starts playing. Like sultana-replay, the socket counts as connected at
    /// t=0 unless the log's first entry says otherwise.
    /// </summary>
    public void Start(List<Entry> log, string name, ClockKind clock = ClockKind.Wall)
    {
        entries = log;
        Name = name;
        Clock = clock;
        logClockMs = 0;
        next = 0;
        startMs = MonotonicClock.NowMs();
        endMs = (entries.Count > 0 ? entries[^1].T : 0) + TailMs;
        IsPlaying = true;
        bool startsWithConnection = entries.Count > 0 && entries[0].Frame == null && entries[0].T == 0;
        if (!startsWithConnection) OnConnected?.Invoke(true);
        Log.App($"replay started: {name}, {entries.Count} entries, {clock} clock");
    }

    /// <summary>
    /// Log-clock mode: run the firmware up to the wall time elapsed since the
    /// replay started, one millisecond at a time. Returns whether the screen
    /// changed. The caller must not tick the engine itself.
    /// </summary>
    public bool AdvanceLogClock(SultanaEngine engine)
    {
        if (!IsPlaying || Clock != ClockKind.Log) return false;
        uint target = Math.Min(unchecked(MonotonicClock.NowMs() - startMs), endMs);
        bool changed = false;
        while (IsPlaying && logClockMs <= target)
        {
            engine.ManualClockMs = logClockMs;
            while (next < entries.Count && entries[next].T <= logClockMs) Deliver(entries[next++]);
            if (engine.Tick()) changed = true;
            if (logClockMs == endMs) Stop();
            else logClockMs++;
        }
        return changed;
    }

    /// <summary>Wall-clock mode: deliver the entries that are due.</summary>
    public void Tick()
    {
        if (!IsPlaying || Clock != ClockKind.Wall) return;
        uint elapsed = unchecked(MonotonicClock.NowMs() - startMs);
        while (next < entries.Count && entries[next].T <= elapsed) Deliver(entries[next++]);
        if (elapsed >= endMs) Stop();
    }

    private void Deliver(Entry entry)
    {
        if (entry.Frame != null) OnFrame?.Invoke(entry.Frame);
        else OnConnected?.Invoke(entry.Connected);
    }

    public void Stop()
    {
        if (!IsPlaying) return;
        IsPlaying = false;
        Log.App($"replay finished: {Name}");
        OnFinish?.Invoke();
    }
}
