using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace Sultana;

/// <summary>
/// Draws the robot on a transparent background, from RobotLayout: shadows,
/// body, arms, then the firmware's screen inside its border.
/// </summary>
internal sealed class RobotView : Canvas
{
    private readonly RobotLayout geometry;

    private readonly Image contactShadow = new() { Stretch = Stretch.Fill, IsHitTestVisible = false };
    private readonly Image bodyShadow = new() { Stretch = Stretch.Fill, IsHitTestVisible = false };
    private readonly Ellipse body = new();
    private readonly Image rightArmShadow = new() { Stretch = Stretch.Fill, IsHitTestVisible = false };
    private readonly Image leftArmShadow = new() { Stretch = Stretch.Fill, IsHitTestVisible = false };
    private readonly System.Windows.Shapes.Path rightArm = new();
    private readonly System.Windows.Shapes.Path leftArm = new();
    private readonly Ellipse screenBack = new() { Fill = Brushes.Black };
    private readonly Image screen = new() { Stretch = Stretch.Fill };
    private readonly Ellipse faceBorder = new();
    /// <summary>The screen's picture: the panel's own pixels, or shrunk to the display pixels it covers.</summary>
    private WriteableBitmap screenBitmap = new(
        SultanaEngine.ScreenWidth, SultanaEngine.ScreenHeight, 96, 96, PixelFormats.Bgra32, null);
    private ScreenShrinker? shrinker;
    /// <summary>The last frame shown, to draw again when the layout changes.</summary>
    private byte[]? lastPixels;

    private Color armColor = RobotLayout.ParseHex(RobotLayout.DefaultArmColorHex)!.Value;
    private Color bodyColor = RobotLayout.ParseHex(RobotLayout.DefaultBodyColorHex)!.Value;

    private Geometry? rightArmShape;
    private Geometry? leftArmShape;
    private Rect rightArmShadowRegion;
    private Rect leftArmShadowRegion;
    private double scale = 1;
    private Point centre;
    private uint? lastArmUpdate;
    /// <summary>The angle the arms were last drawn at.</summary>
    private double appliedAngle = double.NaN;

    /// <summary>The angle the arms are drawn at: the firmware's offset, lagging like the motor.</summary>
    public double DrawnAngle { get; private set; }

    /// <summary>The arms' fill (a setting).</summary>
    public Color ArmColor
    {
        get => armColor;
        set
        {
            armColor = value;
            var fill = new SolidColorBrush(value);
            fill.Freeze();
            rightArm.Fill = fill;
            leftArm.Fill = fill;
        }
    }

    /// <summary>The body's colour (a setting). Its rim and the face's border are always shaded slightly darker.</summary>
    public Color BodyColor
    {
        get => bodyColor;
        set
        {
            bodyColor = value;
            ApplyBodyColor();
        }
    }

    public RobotView(RobotLayout? layout = null)
    {
        geometry = layout ?? RobotLayout.Standard;
        screen.Source = screenBitmap;
        ArmColor = armColor;
        ApplyBodyColor();
        foreach (UIElement part in (UIElement[])[contactShadow, bodyShadow, body, rightArmShadow, rightArm,
            leftArmShadow, leftArm, screenBack, screen, faceBorder])
        {
            Children.Add(part);
        }
        SizeChanged += (_, _) => Relayout();
    }

    private void ApplyBodyColor()
    {
        var gradient = new RadialGradientBrush();
        foreach (var (location, brightness) in geometry.BodyShading)
        {
            gradient.GradientStops.Add(new GradientStop(RobotLayout.Shade(bodyColor, brightness), location));
        }
        gradient.Freeze();
        body.Fill = gradient;
        var border = new SolidColorBrush(RobotLayout.Shade(bodyColor, geometry.FaceBorderBrightness));
        border.Freeze();
        faceBorder.Stroke = border;
    }

    // ---- Geometry ---------------------------------------------------------------------

    /// <summary>Body-relative design points (y up) to view coordinates (y down).</summary>
    private Point ViewPoint(Point design) => new(centre.X + design.X * scale, centre.Y - design.Y * scale);

    private Rect Disc(double diameter)
    {
        double side = diameter * scale;
        return new Rect(centre.X - side / 2, centre.Y - side / 2, side, side);
    }

    private static void Place(FrameworkElement element, Rect rect)
    {
        SetLeft(element, rect.X);
        SetTop(element, rect.Y);
        element.Width = rect.Width;
        element.Height = rect.Height;
    }

    /// <summary>The arm outline in view coordinates, unrotated.</summary>
    private Geometry ArmShape(bool mirrored)
    {
        // SVG box (y down) to view coordinates, mirrored for the left arm.
        Point origin = geometry.ArmBoxOrigin;
        var matrix = mirrored
            ? new Matrix(-scale, 0, 0, scale, centre.X - origin.X * scale, centre.Y - origin.Y * scale)
            : new Matrix(scale, 0, 0, scale, centre.X + origin.X * scale, centre.Y - origin.Y * scale);
        Geometry shape = RobotLayout.ArmOutline.Clone();
        shape.Transform = new MatrixTransform(matrix);
        shape.Freeze();
        return shape;
    }

    private Point Pivot(bool mirrored) =>
        ViewPoint(new Point(mirrored ? -geometry.ArmPivot.X : geometry.ArmPivot.X, geometry.ArmPivot.Y));

    /// <summary>The shadow's offset in view coordinates: the light is overhead.</summary>
    private Vector ShadowOffset => new(geometry.ShadowOffset.X * scale, -geometry.ShadowOffset.Y * scale);

    /// <summary>Lays everything out for the view's size and the display's pixel density.</summary>
    public void Relayout()
    {
        if (ActualWidth <= 0 || ActualHeight <= 0) return;
        // The canvas: the largest rect with the layout's aspect ratio, centred in the view.
        double width = Math.Min(ActualWidth, ActualHeight * geometry.Aspect);
        double height = width / geometry.Aspect;
        scale = width / geometry.CanvasRect.Width;
        var canvas = new Rect((ActualWidth - width) / 2, (ActualHeight - height) / 2, width, height);
        centre = new Point(canvas.X - geometry.CanvasRect.X * scale, canvas.Y + geometry.CanvasRect.Bottom * scale);
        double pixelsPerUnit = VisualTreeHelper.GetDpi(this).PixelsPerDip;

        Rect bodyRect = Disc(geometry.BodyDiameter);
        Place(body, bodyRect);

        // The contact shadow: a gradient ellipse, drawn sharp, then blurred.
        Point shadowCentre = ViewPoint(geometry.ContactShadowCenter);
        var ground = new EllipseGeometry(
            shadowCentre, geometry.ContactShadowSize.Width / 2 * scale, geometry.ContactShadowSize.Height / 2 * scale);
        var fade = new RadialGradientBrush(Colors.Black, Color.FromArgb(0, 0, 0, 0));
        var (groundImage, groundRegion) = SoftShadow.Render(
            ground, fade, geometry.ContactShadowBlur * scale, 1, pixelsPerUnit);
        contactShadow.Source = groundImage;
        Place(contactShadow, groundRegion);

        double blur = geometry.ShadowRadius * scale;
        var (bodyImage, bodyRegion) = SoftShadow.Render(
            new EllipseGeometry(bodyRect), Brushes.Black, blur, geometry.ShadowOpacity, pixelsPerUnit);
        bodyShadow.Source = bodyImage;
        bodyRegion.Offset(ShadowOffset);
        Place(bodyShadow, bodyRegion);

        rightArmShape = ArmShape(mirrored: false);
        leftArmShape = ArmShape(mirrored: true);
        rightArm.Data = rightArmShape;
        leftArm.Data = leftArmShape;
        (rightArmShadow.Source, rightArmShadowRegion) = SoftShadow.Render(
            rightArmShape, Brushes.Black, blur, geometry.ShadowOpacity, pixelsPerUnit);
        (leftArmShadow.Source, leftArmShadowRegion) = SoftShadow.Render(
            leftArmShape, Brushes.Black, blur, geometry.ShadowOpacity, pixelsPerUnit);
        Place(rightArmShadow, rightArmShadowRegion);
        Place(leftArmShadow, leftArmShadowRegion);

        Rect screenRect = Disc(geometry.ScreenDiameter);
        Place(screenBack, screenRect);
        // Crisp panel pixels when the screen is enlarged. When it's shrunk, as
        // it is at most sizes on a display that isn't scaled up, each frame is
        // shrunk here to exactly the pixels it covers and drawn one for one:
        // smooth, and far cheaper than having WPF resample it every frame.
        int covered = (int)Math.Round(screenRect.Width * pixelsPerUnit);
        int size = SultanaEngine.ScreenWidth;
        if (covered >= SultanaEngine.ScreenWidth)
        {
            shrinker = null;
        }
        else
        {
            size = Math.Max(covered, 8);
            if (shrinker?.Size != size) shrinker = new ScreenShrinker(size);
            // On whole display pixels, so the picture's pixels land on them.
            screenRect = new Rect(
                Math.Round(screenRect.X * pixelsPerUnit) / pixelsPerUnit,
                Math.Round(screenRect.Y * pixelsPerUnit) / pixelsPerUnit, size / pixelsPerUnit, size / pixelsPerUnit);
        }
        if (screenBitmap.PixelWidth != size)
        {
            screenBitmap = new WriteableBitmap(size, size, 96, 96, PixelFormats.Bgra32, null);
            screen.Source = screenBitmap;
        }
        Place(screen, screenRect);
        screen.Clip = new EllipseGeometry(new Rect(0, 0, screenRect.Width, screenRect.Height));
        RenderOptions.SetBitmapScalingMode(screen, BitmapScalingMode.NearestNeighbor);
        if (lastPixels != null) Show(lastPixels);

        Place(faceBorder, Disc(geometry.FaceDiameter));
        faceBorder.StrokeThickness = geometry.FaceBorderWidth * scale;

        ApplyArmAngle();
    }

    // ---- Updates ------------------------------------------------------------------------

    /// <summary>A new frame from the firmware: 360x360, blue-green-red-alpha.</summary>
    public void Show(byte[] pixels)
    {
        lastPixels = pixels;
        int size = screenBitmap.PixelWidth;
        screenBitmap.WritePixels(new Int32Rect(0, 0, size, size), shrinker?.Shrink(pixels) ?? pixels, size * 4, 0);
    }

    /// <summary>
    /// Move the drawn arms toward the firmware's commanded offset, no faster
    /// than ArmDegreesPerSecond.
    /// </summary>
    public void UpdateArms(double commandedDegrees, uint nowMs)
    {
        if (lastArmUpdate is uint last)
        {
            double maxStep = geometry.ArmDegreesPerSecond * unchecked(nowMs - last) / 1000.0;
            DrawnAngle += Math.Clamp(commandedDegrees - DrawnAngle, -maxStep, maxStep);
        }
        else
        {
            DrawnAngle = commandedDegrees;
        }
        lastArmUpdate = nowMs;
        // A change too small to see isn't worth a redraw of the window.
        if (Math.Abs(DrawnAngle - appliedAngle) >= 0.02) ApplyArmAngle();
    }

    /// <summary>The right arm's rotation in view coordinates, where positive is clockwise.</summary>
    private double RightArmDegrees => -(geometry.RestAngleDegrees + geometry.UpSign * DrawnAngle);

    private void ApplyArmAngle()
    {
        if (rightArmShape == null) return;
        appliedAngle = DrawnAngle;
        Turn(rightArm, rightArmShadow, rightArmShadowRegion, Pivot(mirrored: false), RightArmDegrees);
        Turn(leftArm, leftArmShadow, leftArmShadowRegion, Pivot(mirrored: true), -RightArmDegrees);
    }

    /// <summary>
    /// Each arm turns about its pivot. Its shadow turns with it and is then
    /// moved by the offset, so the light stays overhead.
    /// </summary>
    private void Turn(UIElement arm, UIElement shadow, Rect shadowRegion, Point pivot, double degrees)
    {
        arm.RenderTransform = new RotateTransform(degrees, pivot.X, pivot.Y);
        var moved = new TransformGroup();
        moved.Children.Add(new RotateTransform(degrees, pivot.X - shadowRegion.X, pivot.Y - shadowRegion.Y));
        moved.Children.Add(new TranslateTransform(ShadowOffset.X, ShadowOffset.Y));
        shadow.RenderTransform = moved;
    }

    /// <summary>
    /// True if the point (view coordinates) is on the robot itself: the body
    /// or an arm at its current angle. Everything else in the window lets
    /// clicks through.
    /// </summary>
    public bool RobotContains(Point point)
    {
        Rect bodyRect = Disc(geometry.BodyDiameter);
        if ((point - centre).Length <= bodyRect.Width / 2) return true;
        foreach (var (shape, mirrored, degrees) in ((Geometry?, bool, double)[])[
            (rightArmShape, false, RightArmDegrees), (leftArmShape, true, -RightArmDegrees)])
        {
            if (shape == null) continue;
            // Undo the arm's rotation and test against the unrotated outline.
            Point pivot = Pivot(mirrored);
            Point local = new RotateTransform(-degrees, pivot.X, pivot.Y).Transform(point);
            if (shape.FillContains(local)) return true;
        }
        return false;
    }

    /// <summary>The view as drawn (transparent background), for debugging.</summary>
    public byte[]? SnapshotPng()
    {
        if (ActualWidth <= 0 || ActualHeight <= 0) return null;
        var bitmap = new RenderTargetBitmap(
            (int)Math.Ceiling(ActualWidth * 2), (int)Math.Ceiling(ActualHeight * 2), 192, 192, PixelFormats.Pbgra32);
        bitmap.Render(this);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = new MemoryStream();
        encoder.Save(stream);
        return stream.ToArray();
    }
}

/// <summary>
/// Shrinks the firmware's 360x360 screen to a smaller square by averaging:
/// every pixel of the result is the mean of the panel pixels it covers
/// (a box filter), so thin lines dim rather than drop out.
/// </summary>
internal sealed unsafe class ScreenShrinker
{
    private const int Source = SultanaEngine.ScreenWidth;
    /// <summary>Weights are fixed-point, in 4096ths.</summary>
    private const int Shift = 12;

    public int Size { get; }
    private readonly int taps;
    private readonly int[] first;
    private readonly int[] weights;
    /// <summary>The screen shrunk across but not yet down: Source rows of Size pixels, three channels each.</summary>
    private readonly ushort[] rows;
    private readonly byte[] output;

    public ScreenShrinker(int size)
    {
        Size = size;
        double step = (double)Source / size;
        taps = (int)Math.Ceiling(step) + 1;
        first = new int[size];
        weights = new int[size * taps];
        for (int i = 0; i < size; i++)
        {
            double start = i * step, end = start + step;
            first[i] = Math.Min((int)start, Source - taps);
            int total = 0;
            for (int k = 0; k < taps; k++)
            {
                int pixel = first[i] + k;
                double overlap = Math.Max(0, Math.Min(end, pixel + 1) - Math.Max(start, pixel));
                total += weights[i * taps + k] = (int)Math.Round(overlap / step * (1 << Shift));
            }
            // Rounding must not dim or brighten: the weights add up to exactly one.
            int largest = Enumerable.Range(0, taps).MaxBy(k => weights[i * taps + k]);
            weights[i * taps + largest] += (1 << Shift) - total;
        }
        rows = new ushort[Source * size * 3];
        output = new byte[size * size * 4];
    }

    /// <summary>The frame (blue-green-red-alpha), shrunk. The result is reused by the next call.</summary>
    public byte[] Shrink(byte[] frame)
    {
        fixed (byte* source = frame, result = output)
        fixed (ushort* across = rows)
        fixed (int* weight = weights, start = first)
        {
            for (int y = 0; y < Source; y++)
            {
                byte* line = source + y * Source * 4;
                ushort* shrunk = across + y * Size * 3;
                for (int x = 0; x < Size; x++)
                {
                    byte* pixel = line + start[x] * 4;
                    int* w = weight + x * taps;
                    int blue = 0, green = 0, red = 0;
                    for (int k = 0; k < taps; k++, pixel += 4)
                    {
                        blue += pixel[0] * w[k];
                        green += pixel[1] * w[k];
                        red += pixel[2] * w[k];
                    }
                    // Kept to four more bits than a byte, so the second pass rounds once.
                    shrunk[x * 3] = (ushort)(blue >> (Shift - 4));
                    shrunk[x * 3 + 1] = (ushort)(green >> (Shift - 4));
                    shrunk[x * 3 + 2] = (ushort)(red >> (Shift - 4));
                }
            }
            const int round = 1 << (Shift + 3);
            for (int y = 0; y < Size; y++)
            {
                int* w = weight + y * taps;
                ushort* top = across + start[y] * Size * 3;
                byte* line = result + y * Size * 4;
                for (int x = 0; x < Size; x++)
                {
                    ushort* pixel = top + x * 3;
                    int blue = 0, green = 0, red = 0;
                    for (int k = 0; k < taps; k++, pixel += Size * 3)
                    {
                        blue += pixel[0] * w[k];
                        green += pixel[1] * w[k];
                        red += pixel[2] * w[k];
                    }
                    line[x * 4] = (byte)Math.Min(255, (blue + round) >> (Shift + 4));
                    line[x * 4 + 1] = (byte)Math.Min(255, (green + round) >> (Shift + 4));
                    line[x * 4 + 2] = (byte)Math.Min(255, (red + round) >> (Shift + 4));
                    line[x * 4 + 3] = 255;
                }
            }
        }
        return output;
    }
}

/// <summary>
/// A shape's shadow as a picture: the shape filled, then blurred with a
/// Gaussian. Rendered once per layout rather than with a live effect, so
/// turning an arm only moves a bitmap.
/// </summary>
internal static class SoftShadow
{
    /// <summary>A blur is smooth enough to render small and stretch: this many pixels of standard deviation.</summary>
    private const double EnoughBlurPixels = 4;

    /// <param name="shape">In the view's coordinates.</param>
    /// <param name="sigma">The blur's standard deviation, in the view's units.</param>
    /// <returns>The picture, and where it goes in the view: the shape's bounds plus room for the blur.</returns>
    public static (BitmapSource Image, Rect Region) Render(
        Geometry shape, Brush fill, double sigma, double opacity, double pixelsPerUnit)
    {
        double density = pixelsPerUnit * Math.Min(1, EnoughBlurPixels / Math.Max(sigma * pixelsPerUnit, 0.001));
        Rect region = shape.Bounds;
        region.Inflate(3 * sigma, 3 * sigma);
        int width = Math.Max(1, (int)Math.Ceiling(region.Width * density));
        int height = Math.Max(1, (int)Math.Ceiling(region.Height * density));
        region.Width = width / density;
        region.Height = height / density;

        var visual = new DrawingVisual();
        using (DrawingContext context = visual.RenderOpen())
        {
            context.PushTransform(new ScaleTransform(density, density));
            context.PushTransform(new TranslateTransform(-region.X, -region.Y));
            context.DrawGeometry(fill, null, shape);
        }
        var sharp = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
        sharp.Render(visual);
        int stride = width * 4;
        var pixels = new byte[stride * height];
        sharp.CopyPixels(pixels, stride, 0);

        var alpha = new float[width * height];
        for (int i = 0; i < alpha.Length; i++) alpha[i] = pixels[i * 4 + 3];
        Blur(alpha, width, height, sigma * density);
        Array.Clear(pixels);
        for (int i = 0; i < alpha.Length; i++)
        {
            pixels[i * 4 + 3] = (byte)Math.Clamp(Math.Round(alpha[i] * opacity), 0, 255);  // black, premultiplied
        }
        var image = BitmapSource.Create(width, height, 96, 96, PixelFormats.Pbgra32, null, pixels, stride);
        image.Freeze();
        return (image, region);
    }

    /// <summary>A separable Gaussian blur; outside the picture counts as clear.</summary>
    private static void Blur(float[] values, int width, int height, double sigma)
    {
        if (sigma < 0.1) return;
        int radius = (int)Math.Ceiling(3 * sigma);
        var kernel = new float[2 * radius + 1];
        float sum = 0;
        for (int i = -radius; i <= radius; i++) sum += kernel[i + radius] = (float)Math.Exp(-i * i / (2 * sigma * sigma));
        for (int i = 0; i < kernel.Length; i++) kernel[i] /= sum;

        var pass = new float[values.Length];
        for (int y = 0; y < height; y++)
        {
            for (int x = 0; x < width; x++)
            {
                float total = 0;
                for (int k = Math.Max(-radius, -x); k <= Math.Min(radius, width - 1 - x); k++)
                {
                    total += values[y * width + x + k] * kernel[k + radius];
                }
                pass[y * width + x] = total;
            }
        }
        for (int y = 0; y < height; y++)
        {
            for (int x = 0; x < width; x++)
            {
                float total = 0;
                for (int k = Math.Max(-radius, -y); k <= Math.Min(radius, height - 1 - y); k++)
                {
                    total += pass[(y + k) * width + x] * kernel[k + radius];
                }
                values[y * width + x] = total;
            }
        }
    }
}

/// <summary>
/// The robot window: just the robot, floating on the desktop. A borderless,
/// transparent window with no title bar or buttons and no taskbar button,
/// which never takes the keyboard from the app you're working in and passes
/// clicks outside the robot's shape through to whatever is behind it. It can
/// float above every other window.
/// </summary>
internal sealed class RobotWindow : Window
{
    public RobotView View { get; }
    private readonly double aspect;
    private IntPtr handle;
    private bool passesClicks;
    private (Native.POINT Cursor, Native.RECT Window)? drag;

    /// <summary>Right-click on the robot.</summary>
    public event Action? MenuRequested;
    /// <summary>
    /// A pinch (or Ctrl+scroll) on the robot asks for this width; the app
    /// stores it as a custom size, which comes back through SetSide.
    /// </summary>
    public event Action<double>? Pinched;
    /// <summary>The window was moved; its top-left corner in screen pixels.</summary>
    public event Action<int, int>? Moved;

    public bool KeepsOnTop
    {
        get => Topmost;
        set => Topmost = value;
    }

    /// <summary>The window's width in device-independent pixels.</summary>
    public double Side => Width;

    public RobotWindow(RobotLayout? layout = null)
    {
        layout ??= RobotLayout.Standard;
        aspect = layout.Aspect;
        View = new RobotView(layout);
        Title = "Sultana";
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Focusable = false;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Width = 320;
        Height = 320 / aspect;
        Content = View;

        View.MouseLeftButtonDown += (_, _) => BeginDrag();
        View.MouseMove += (_, _) => ContinueDrag();
        View.MouseLeftButtonUp += (_, _) => EndDrag();
        View.LostMouseCapture += (_, _) => EndDrag();
        View.MouseRightButtonUp += (_, press) =>
        {
            press.Handled = true;
            MenuRequested?.Invoke();
        };
        PreviewMouseWheel += (_, wheel) =>
        {
            // A touchpad pinch arrives as Ctrl+scroll.
            if ((Keyboard.Modifiers & ModifierKeys.Control) == 0) return;
            wheel.Handled = true;
            Pinched?.Invoke(RobotSizes.Clamp(Side * (1 + wheel.Delta / 120.0 * 0.05)));
        };
        DpiChanged += (_, _) => View.Relayout();
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        handle = new WindowInteropHelper(this).Handle;
        // Not in Alt+Tab, and a click on the robot doesn't take focus from the app in use.
        Native.SetExStyle(handle, Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE, on: true);
        HwndSource.FromHwnd(handle)?.AddHook(WindowMessage);
    }

    private static IntPtr WindowMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // WPF answers this itself, with "activate"; the robot's answer is no.
        if (message == Native.WM_MOUSEACTIVATE)
        {
            handled = true;
            return Native.MA_NOACTIVATE;
        }
        return IntPtr.Zero;
    }

    /// <summary>
    /// Shows the window without activating it, where it was left
    /// (<paramref name="position"/>, in screen pixels) if that is still on a
    /// display, else in the bottom right corner of the main one, by the
    /// notification area (and clear of Settings, which opens in the middle).
    /// </summary>
    public void ShowAt((int X, int Y)? position)
    {
        if (IsVisible) return;
        Show();
        if (!Native.GetWindowRect(handle, out Native.RECT rect)) return;
        if (position is (int x, int y))
        {
            var wanted = new Native.RECT { Left = x, Top = y, Right = x + rect.Width, Bottom = y + rect.Height };
            if (Native.MonitorFromRect(wanted, Native.MONITOR_DEFAULTTONULL) != IntPtr.Zero)
            {
                MoveTo(x, y);
                return;
            }
        }
        var info = new Native.MONITORINFO { Size = System.Runtime.InteropServices.Marshal.SizeOf<Native.MONITORINFO>() };
        if (Native.GetMonitorInfo(Native.MonitorFromPoint(default, Native.MONITOR_DEFAULTTOPRIMARY), ref info))
        {
            int margin = (int)(24 * VisualTreeHelper.GetDpi(this).PixelsPerDip);
            MoveTo(info.Work.Right - rect.Width - margin, info.Work.Bottom - rect.Height - margin);
            ReportPosition();
        }
    }

    private void MoveTo(int x, int y) => Native.SetWindowPos(
        handle, IntPtr.Zero, x, y, 0, 0, Native.SWP_NOSIZE | Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);

    private void ReportPosition()
    {
        if (handle != IntPtr.Zero && Native.GetWindowRect(handle, out Native.RECT rect)) Moved?.Invoke(rect.Left, rect.Top);
    }

    /// <summary>
    /// Resizes about the window's centre, within the allowed widths, at the
    /// layout's proportions.
    /// </summary>
    public void SetSide(double newSide)
    {
        double clamped = RobotSizes.Clamp(newSide);
        if (Math.Abs(clamped - Width) < 0.01) return;
        bool placed = handle != IntPtr.Zero && IsVisible && Native.GetWindowRect(handle, out _);
        Native.RECT before = default;
        if (placed) Native.GetWindowRect(handle, out before);
        Width = clamped;
        Height = clamped / aspect;
        if (placed && Native.GetWindowRect(handle, out Native.RECT after))
        {
            MoveTo(before.Left + (before.Width - after.Width) / 2, before.Top + (before.Height - after.Height) / 2);
            ReportPosition();
        }
    }

    // ---- Dragging ---------------------------------------------------------------------------

    // The window never activates, and Windows' own move loop expects a window
    // that does, so the robot is moved by hand: with the cursor, in screen pixels.
    private void BeginDrag()
    {
        if (!Native.GetCursorPos(out Native.POINT cursor) || !Native.GetWindowRect(handle, out Native.RECT rect)) return;
        // Above the windows it was behind, without taking focus.
        Native.SetWindowPos(
            handle, Native.HWND_TOP, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
        drag = (cursor, rect);
        View.CaptureMouse();
    }

    private void ContinueDrag()
    {
        if (drag is not var (start, rect) || !Native.GetCursorPos(out Native.POINT cursor)) return;
        MoveTo(rect.Left + cursor.X - start.X, rect.Top + cursor.Y - start.Y);
    }

    private void EndDrag()
    {
        if (drag == null) return;
        drag = null;
        View.ReleaseMouseCapture();
        ReportPosition();
    }

    /// <summary>
    /// Only the robot catches the mouse: anywhere else in the (rectangular,
    /// transparent) window, shadows included, clicks fall through to the
    /// windows behind. Call often (every frame); it's a point-in-shape test.
    /// </summary>
    public void UpdateMousePassThrough()
    {
        if (!IsVisible || handle == IntPtr.Zero) return;
        // Keep catching events for the rest of a press that began on the robot.
        if (!passesClicks && Native.AnyMouseButtonDown) return;
        if (!Native.GetCursorPos(out Native.POINT cursor)) return;
        bool onRobot = View.RobotContains(View.PointFromScreen(new Point(cursor.X, cursor.Y)));
        if (passesClicks == onRobot)
        {
            passesClicks = !onRobot;
            Native.SetExStyle(handle, Native.WS_EX_TRANSPARENT, passesClicks);
        }
    }
}
