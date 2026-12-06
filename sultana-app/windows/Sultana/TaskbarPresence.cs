using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace Sultana;

/// <summary>
/// Sultana's icon: the robot's face filling a rounded square. The firmware's
/// round screen is drawn larger than the square and cropped by it, so its
/// black reaches every edge and corner and none of the body shows around it.
///
/// The mood ring isn't shown where the firmware draws it, around the screen's
/// rim: the screen is cut off just inside it, and its colour outlines the
/// icon's own shape instead. With no ring (black), no outline. The Mac's icon
/// (IconArt.swift) does the same.
///
/// Shared by the live taskbar and notification-area icons and the static
/// Sultana.ico, so they always match.
/// </summary>
internal static class IconArt
{
    /// <summary>The screen's diameter as a multiple of the square's side (as on the Mac).</summary>
    public const float ScreenScale = 1.285f;
    /// <summary>The corner radius as a fraction of the side (the Mac icon's 185.4 on 824).</summary>
    public const float CornerFraction = 0.225f;
    /// <summary>
    /// How much of the screen's radius is shown. The firmware's mood ring
    /// starts at 109 of 120 (0.908) and its activity dots end at 106 (0.883).
    /// </summary>
    public const float FaceFraction = 0.9f;
    /// <summary>Where on the screen's radius to read the mood ring's colour from a frame (109 to 115 of 120).</summary>
    public const float RingSampleFraction = 0.935f;
    /// <summary>The outline's width as a fraction of the side, and the least it may be, in pixels.</summary>
    public const float OutlineFraction = 0.055f;
    public const float OutlineMinimum = 1.5f;

    /// <summary>
    /// The icon at <paramref name="size"/> pixels, outlined in the mood ring's
    /// colour if there is one. With no screen yet, a black square.
    /// </summary>
    public static Drawing.Bitmap Render(Drawing.Bitmap? screen, int size, Drawing.Color? ring = null)
    {
        var icon = new Drawing.Bitmap(size, size, Drawing.Imaging.PixelFormat.Format32bppArgb);
        using Drawing.Graphics graphics = Drawing.Graphics.FromImage(icon);
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
        float corner = size * CornerFraction;
        using GraphicsPath shape = RoundedSquare(0, size, corner);
        graphics.FillPath(Drawing.Brushes.Black, shape);

        // The outline is the whole shape in the ring's colour with the face
        // filling a smaller shape inside it, so both of its edges are
        // anti-aliased (a clipped stroke's wouldn't be).
        GraphicsPath inside = shape;
        if (ring is Drawing.Color colour)
        {
            float width = Math.Max(size * OutlineFraction, OutlineMinimum);
            using var brush = new Drawing.SolidBrush(colour);
            graphics.FillPath(brush, shape);
            inside = RoundedSquare(width, size - width * 2, Math.Max(corner - width, 0.5f));
            graphics.FillPath(Drawing.Brushes.Black, inside);
        }
        try
        {
            if (screen == null) return icon;

            // The screen is shrunk first, smoothly, then used to fill the
            // shape, so the shape's edge is anti-aliased too.
            using var shrunk = new Drawing.Bitmap(size, size, Drawing.Imaging.PixelFormat.Format32bppArgb);
            using (Drawing.Graphics small = Drawing.Graphics.FromImage(shrunk))
            {
                small.InterpolationMode = InterpolationMode.HighQualityBicubic;
                small.PixelOffsetMode = PixelOffsetMode.HighQuality;
                small.SmoothingMode = SmoothingMode.AntiAlias;
                small.Clear(Drawing.Color.Black);
                float side = size * ScreenScale;
                small.DrawImage(screen, (size - side) / 2, (size - side) / 2, side, side);
                // Black over everything from the mood ring outwards.
                float face = side * FaceFraction;
                using var rim = new GraphicsPath(FillMode.Alternate);
                rim.AddRectangle(new Drawing.RectangleF(-1, -1, size + 2, size + 2));
                rim.AddEllipse((size - face) / 2, (size - face) / 2, face, face);
                small.FillPath(Drawing.Brushes.Black, rim);
            }
            using var fill = new Drawing.TextureBrush(shrunk, WrapMode.Clamp);
            graphics.FillPath(fill, inside);
            return icon;
        }
        finally
        {
            if (inside != shape) inside.Dispose();
        }
    }

    /// <summary>
    /// The mood ring's colour in a frame the firmware drew (the top of the
    /// ring), or null if it drew none. For the static icon, which starts from
    /// a picture; the live icons ask the firmware.
    /// </summary>
    public static Drawing.Color? RingColour(Drawing.Bitmap screen)
    {
        int y = (int)MathF.Round(screen.Height / 2f * (1 - RingSampleFraction));
        Drawing.Color colour = screen.GetPixel(screen.Width / 2, y);
        return colour.R == 0 && colour.G == 0 && colour.B == 0 ? null : Drawing.Color.FromArgb(colour.R, colour.G, colour.B);
    }

    private static GraphicsPath RoundedSquare(float origin, float side, float radius)
    {
        float d = radius * 2;
        float far = origin + side - d;
        var path = new GraphicsPath();
        path.AddArc(origin, origin, d, d, 180, 90);
        path.AddArc(far, origin, d, d, 270, 90);
        path.AddArc(far, far, d, d, 0, 90);
        path.AddArc(origin, far, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    /// <summary>
    /// Writes an .ico with the usual sizes: 256 as PNG, the rest as 32-bit
    /// bitmaps, which is what every version of Windows reads.
    /// </summary>
    public static void WriteIco(Drawing.Bitmap? screen, string path)
    {
        int[] sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
        Drawing.Color? ring = screen == null ? null : RingColour(screen);
        var images = new List<byte[]>();
        foreach (int size in sizes)
        {
            using Drawing.Bitmap icon = Render(screen, size, ring);
            using var stream = new MemoryStream();
            if (size == 256)
            {
                icon.Save(stream, Drawing.Imaging.ImageFormat.Png);
            }
            else
            {
                var writer = new BinaryWriter(stream);
                int maskStride = (size + 31) / 32 * 4;
                // BITMAPINFOHEADER; the height counts the colour rows and the mask rows.
                writer.Write(40); writer.Write(size); writer.Write(size * 2);
                writer.Write((short)1); writer.Write((short)32); writer.Write(0);
                writer.Write(size * size * 4 + maskStride * size);
                writer.Write(0); writer.Write(0); writer.Write(0); writer.Write(0);
                for (int y = size - 1; y >= 0; y--)
                {
                    for (int x = 0; x < size; x++) writer.Write(icon.GetPixel(x, y).ToArgb());
                }
                writer.Write(new byte[maskStride * size]);  // the alpha channel does the masking
            }
            images.Add(stream.ToArray());
        }

        using var file = new BinaryWriter(File.Create(path));
        file.Write((short)0); file.Write((short)1); file.Write((short)sizes.Length);
        int offset = 6 + 16 * sizes.Length;
        for (int i = 0; i < sizes.Length; i++)
        {
            file.Write((byte)(sizes[i] == 256 ? 0 : sizes[i])); file.Write((byte)(sizes[i] == 256 ? 0 : sizes[i]));
            file.Write((byte)0); file.Write((byte)0); file.Write((short)1); file.Write((short)32);
            file.Write(images[i].Length); file.Write(offset);
            offset += images[i].Length;
        }
        foreach (byte[] image in images) file.Write(image);
    }
}

/// <summary>
/// Where Sultana lives on the taskbar: the counterpart of the Mac app's Dock
/// icon.
///
///   - A taskbar button whose icon is the robot's face, live. It belongs to a
///     window that is never seen (one transparent pixel, kept minimised);
///     clicking the button doesn't open that window, it asks the app to show
///     the robot. The button flashes when a turn ends.
///   - The same face in the notification area, with the app's menu.
///
/// The firmware renders at its own cadence; the icons are only remade when
/// the pixels changed, and no more often than the frame-rate cap, because
/// every new icon is a round trip to Explorer.
/// </summary>
internal sealed class TaskbarPresence : IDisposable
{
    public int FramesPerSecond = 15;
    public ulong PushCount { get; private set; }

    /// <summary>The taskbar button or the notification-area icon was clicked.</summary>
    public event Action? Reopen;
    /// <summary>The notification-area icon was right-clicked.</summary>
    public event Action? MenuRequested;
    /// <summary>"Close window" was chosen on the taskbar button.</summary>
    public event Action? CloseRequested;

    private readonly Window window;
    private readonly IntPtr handle;
    private readonly Forms.NotifyIcon tray;
    private readonly Drawing.Bitmap screen = new(
        SultanaEngine.ScreenWidth, SultanaEngine.ScreenHeight, Drawing.Imaging.PixelFormat.Format32bppArgb);
    private bool hasScreen;
    private Drawing.Color? ring;
    private bool dirty = true;
    private uint lastPushMs;
    private IntPtr bigIcon;
    private IntPtr smallIcon;
    private IntPtr trayIcon;
    private DispatcherTimer? flashTimer;
    private bool closing;

    public TaskbarPresence()
    {
        window = new Window
        {
            Title = "Sultana",
            WindowStyle = WindowStyle.None,
            AllowsTransparency = true,
            Background = Brushes.Transparent,
            ResizeMode = ResizeMode.NoResize,
            ShowInTaskbar = true,
            ShowActivated = false,
            WindowStartupLocation = WindowStartupLocation.Manual,
            Left = -32000,
            Top = -32000,
            Width = 1,
            Height = 1,
            WindowState = WindowState.Minimized,
        };
        window.SourceInitialized += (_, _) =>
            HwndSource.FromHwnd(new WindowInteropHelper(window).Handle)?.AddHook(WindowMessage);
        // However Windows brings the window back (a click on its button,
        // Alt+Tab), put it away again and show the robot instead.
        window.StateChanged += (_, _) =>
        {
            if (closing || window.WindowState == WindowState.Minimized) return;
            Ui.Post(() =>
            {
                if (!closing) window.WindowState = WindowState.Minimized;
            });
            Clicked();
        };
        window.Closing += (_, close) =>
        {
            if (closing) return;
            close.Cancel = true;
            CloseRequested?.Invoke();
        };
        window.Show();
        handle = new WindowInteropHelper(window).Handle;

        tray = new Forms.NotifyIcon { Text = "Sultana" };
        tray.MouseUp += (_, mouse) =>
        {
            if (mouse.Button == Forms.MouseButtons.Left) Clicked();
            else if (mouse.Button == Forms.MouseButtons.Right) MenuRequested?.Invoke();
        };
        PushIcons();
        tray.Visible = true;
        Log.Taskbar($"taskbar icon {Native.GetSystemMetrics(Native.SM_CXICON)} px, " +
            $"notification icon {Native.GetSystemMetrics(Native.SM_CXSMICON)} px");
    }

    private IntPtr WindowMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message != Native.WM_SYSCOMMAND) return IntPtr.Zero;
        switch (wParam.ToInt64() & 0xFFF0)
        {
            case Native.SC_RESTORE:
            case Native.SC_MAXIMIZE:
                handled = true;
                Clicked();
                break;
            case Native.SC_CLOSE:
                handled = true;
                CloseRequested?.Invoke();
                break;
        }
        return IntPtr.Zero;
    }

    private void Clicked()
    {
        StopFlashing();
        Reopen?.Invoke();
    }

    /// <summary>The line shown when the pointer rests on the notification-area icon.</summary>
    public void SetStatus(string status)
    {
        string text = $"Sultana: {status}";
        tray.Text = text.Length > 127 ? text[..127] : text;
    }

    // ---- The live icon ---------------------------------------------------------------------

    public void MarkDirty() => dirty = true;

    /// <summary>Remakes the icons from the latest frame if it changed and the cap allows.</summary>
    /// <param name="pixels">360x360, blue-green-red-alpha; null before the first frame.</param>
    /// <param name="moodRing">The mood ring's colour, drawn as the icons' outline; null for none.</param>
    public void PushIfDue(byte[]? pixels, (byte R, byte G, byte B)? moodRing)
    {
        if (!dirty || pixels == null) return;
        uint now = MonotonicClock.NowMs();
        uint interval = (uint)(1000 / Math.Max(1, FramesPerSecond));
        if (PushCount != 0 && unchecked(now - lastPushMs) < interval) return;

        Drawing.Imaging.BitmapData data = screen.LockBits(
            new Drawing.Rectangle(0, 0, screen.Width, screen.Height), Drawing.Imaging.ImageLockMode.WriteOnly,
            Drawing.Imaging.PixelFormat.Format32bppArgb);
        Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
        screen.UnlockBits(data);
        hasScreen = true;
        ring = moodRing is { } colour ? Drawing.Color.FromArgb(colour.R, colour.G, colour.B) : null;

        PushIcons();
        lastPushMs = now;
        dirty = false;
        PushCount++;
    }

    private IntPtr MakeIcon(int size)
    {
        using Drawing.Bitmap icon = IconArt.Render(hasScreen ? screen : null, size, ring);
        return icon.GetHicon();
    }

    private void PushIcons()
    {
        IntPtr big = MakeIcon(Native.GetSystemMetrics(Native.SM_CXICON));
        IntPtr small = MakeIcon(Native.GetSystemMetrics(Native.SM_CXSMICON));
        IntPtr notification = MakeIcon(Native.GetSystemMetrics(Native.SM_CXSMICON));
        Native.SendMessage(handle, Native.WM_SETICON, Native.ICON_BIG, big);
        Native.SendMessage(handle, Native.WM_SETICON, Native.ICON_SMALL, small);
        Drawing.Icon? previous = tray.Icon;
        tray.Icon = Drawing.Icon.FromHandle(notification);
        previous?.Dispose();
        foreach (IntPtr old in (IntPtr[])[bigIcon, smallIcon, trayIcon])
        {
            if (old != IntPtr.Zero) Native.DestroyIcon(old);
        }
        (bigIcon, smallIcon, trayIcon) = (big, small, notification);
    }

    /// <summary>The icon as drawn, large, for debugging.</summary>
    public byte[] SnapshotPng()
    {
        using Drawing.Bitmap icon = IconArt.Render(hasScreen ? screen : null, 256, ring);
        using var stream = new MemoryStream();
        icon.Save(stream, Drawing.Imaging.ImageFormat.Png);
        return stream.ToArray();
    }

    // ---- Flashing ----------------------------------------------------------------------------

    /// <summary>
    /// Flashes the taskbar button: a few times, or until it's clicked. Windows
    /// leaves a button lit after flashing; for a few flashes that's put out
    /// again, so it's as passing as a single Dock bounce. Does nothing while
    /// one of Sultana's own windows is in front.
    /// </summary>
    public void Flash(bool untilActive)
    {
        Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out uint process);
        if (process == (uint)Environment.ProcessId) return;
        flashTimer?.Stop();
        flashTimer = null;
        var info = new Native.FLASHWINFO
        {
            Size = (uint)Marshal.SizeOf<Native.FLASHWINFO>(),
            Hwnd = handle,
            Flags = untilActive ? Native.FLASHW_TRAY | Native.FLASHW_TIMERNOFG : Native.FLASHW_TRAY,
            Count = untilActive ? uint.MaxValue : 3,
        };
        Native.FlashWindowEx(ref info);
        if (!untilActive) flashTimer = Ui.After(TimeSpan.FromSeconds(4), StopFlashing);
    }

    public void StopFlashing()
    {
        flashTimer?.Stop();
        flashTimer = null;
        var info = new Native.FLASHWINFO
        {
            Size = (uint)Marshal.SizeOf<Native.FLASHWINFO>(), Hwnd = handle, Flags = Native.FLASHW_STOP,
        };
        Native.FlashWindowEx(ref info);
    }

    public void Dispose()
    {
        closing = true;
        tray.Visible = false;
        tray.Dispose();
        window.Close();
        foreach (IntPtr icon in (IntPtr[])[bigIcon, smallIcon, trayIcon])
        {
            if (icon != IntPtr.Zero) Native.DestroyIcon(icon);
        }
        screen.Dispose();
    }
}
