using System.Globalization;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Sultana;

/// <summary>
/// Developer aid: when SULTANA_DEBUG_DIR is set, writes the taskbar icon as
/// drawn (taskbar.png), the robot window while it's open (robot.png), the
/// Settings window while it's open (settings.png; SULTANA_DEBUG_SETTINGS=&lt;tab&gt;
/// opens it at launch) and a state snapshot (state.json) once a second, and
/// appends connection, bridge, flash and replay events to events.log.
/// </summary>
internal sealed class DebugDump
{
    public static DebugDump? Shared { get; } =
        Environment.GetEnvironmentVariable("SULTANA_DEBUG_DIR") is { Length: > 0 } directory ? new DebugDump(directory) : null;

    private readonly string directory;
    private uint lastWriteMs;
    private ulong lastPushCount;

    private DebugDump(string directory)
    {
        this.directory = directory;
        Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "events.log"), "");
        Log.App($"debug dump enabled: {directory}");
    }

    public void Event(string line)
    {
        string stamp = (MonotonicClock.NowMs() / 1000.0).ToString("0.000", CultureInfo.InvariantCulture).PadLeft(9);
        try
        {
            File.AppendAllText(Path.Combine(directory, "events.log"), $"{stamp} {line}\n");
        }
        catch (IOException) { }
    }

    public void Tick(SultanaEngine engine, TaskbarPresence taskbar, RobotWindow robot, Window? settings, string status)
    {
        uint now = MonotonicClock.NowMs();
        if (unchecked(now - lastWriteMs) < 1000) return;
        double elapsed = lastWriteMs == 0 ? 1 : unchecked(now - lastWriteMs) / 1000.0;
        double iconFps = (taskbar.PushCount - lastPushCount) / elapsed;
        lastWriteMs = now;
        lastPushCount = taskbar.PushCount;

        try
        {
            File.WriteAllText(
                Path.Combine(directory, "state.json"),
                $"{{\"status\": {JsonSerializer.Serialize(status)}, \"icon_pushes\": {taskbar.PushCount}, "
                + $"\"icon_fps\": {iconFps.ToString("0.0", CultureInfo.InvariantCulture)}, "
                + $"\"arm_drawn_deg\": {robot.View.DrawnAngle.ToString("0.00", CultureInfo.InvariantCulture)}, "
                + $"\"core\": {engine.StateJson()}}}\n");
            File.WriteAllBytes(Path.Combine(directory, "taskbar.png"), taskbar.SnapshotPng());
            if (robot.IsVisible && robot.View.SnapshotPng() is byte[] png)
            {
                File.WriteAllBytes(Path.Combine(directory, "robot.png"), png);
            }
            if (settings is { IsVisible: true, Content: FrameworkElement content } && content.ActualWidth > 0)
            {
                // The window's own background, then its contents (which don't include it).
                var size = new Size(content.ActualWidth, content.ActualHeight);
                var picture = new DrawingVisual();
                using (DrawingContext context = picture.RenderOpen())
                {
                    context.DrawRectangle(settings.Background ?? Brushes.White, null, new Rect(size));
                    context.DrawRectangle(new VisualBrush(content), null, new Rect(size));
                }
                var bitmap = new RenderTargetBitmap(
                    (int)Math.Ceiling(size.Width), (int)Math.Ceiling(size.Height), 96, 96, PixelFormats.Pbgra32);
                bitmap.Render(picture);
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(bitmap));
                using FileStream stream = File.Create(Path.Combine(directory, "settings.png"));
                encoder.Save(stream);
            }
        }
        catch (IOException) { }
    }
}
