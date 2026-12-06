using System.Globalization;
using System.Windows;
using System.Windows.Media;

namespace Sultana;

/// <summary>
/// The robot drawing, in design points: the units of the Figma frame
/// "SultanaExample" (file SCRATCHPAD, node 3189:9), so numbers copy straight
/// across from the design. Positions are relative to the body's centre, with
/// y pointing up. The same numbers as RobotLayout in
/// sultana-app/macos/SultanaDock/RobotWindow.swift; change both together.
///
/// Back to front: a soft contact shadow on the "ground" under the robot, a
/// body disc whose radial gradient forms a slight ring at the rim, the two
/// arms, then the face (the firmware's screen inside a thin border), so the
/// arms look like they come out of a thin body.
/// </summary>
internal sealed class RobotLayout
{
    public static readonly RobotLayout Standard = new();

    /// <summary>
    /// The window's contents, in body-relative points (y up): room for the
    /// body, the arms and their swing, and below them the shadows.
    /// </summary>
    public Rect CanvasRect = new(-156, -136, 312, 254);
    public double Aspect => CanvasRect.Width / CanvasRect.Height;

    /// <summary>
    /// The body disc. The body colour out to 94% of its radius, then darker
    /// toward the rim (the frame's radial fill, white fading to grey). The
    /// shading multiplies the colour; on a white body the rim's greys are
    /// about 224 and 192.
    /// </summary>
    public double BodyDiameter = 215.5;
    public (double Location, double Brightness)[] BodyShading =
    [
        (0, 1), (0.94231, 1),
        (0.97115, SrgbLevel(217 / 255.0)),
        (1, SrgbLevel(179 / 255.0)),
    ];

    /// <summary>
    /// The design's greys are in macOS's generic grey space (gamma 1.8); this
    /// is the same grey as an sRGB level, which is what the Mac app draws.
    /// </summary>
    private static double SrgbLevel(double gray)
    {
        double linear = Math.Pow(gray, 1.8);
        return linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.Pow(linear, 1 / 2.4) - 0.055;
    }

    /// <summary>A colour with each sRGB channel scaled by brightness.</summary>
    public static Color Shade(Color color, double brightness) => Color.FromRgb(
        (byte)Math.Round(color.R * brightness), (byte)Math.Round(color.G * brightness), (byte)Math.Round(color.B * brightness));

    /// <summary>The face disc in front of the arms: the screen inside a thin border.</summary>
    public double FaceDiameter = 199.84;
    public double FaceBorderWidth = 4;
    /// <summary>The border is the body colour, slightly darker: about #F0F0F0 on a white body.</summary>
    public double FaceBorderBrightness = SrgbLevel(0xEC / 255.0);
    public double ScreenDiameter => FaceDiameter - 2 * FaceBorderWidth;

    /// <summary>
    /// The right arm's outline exactly as in the design's SVG ("Vector 31"):
    /// an 88.7439 x 23.1544 box with y pointing down. Its root is hidden
    /// behind the face.
    /// </summary>
    public static readonly Geometry ArmOutline = Geometry.Parse(
        "M83.7439,0 L0,0 L0,23.1544 L84.3906,12.1452 "
        + "C86.8809,11.8203 88.7439,9.69863 88.7439,7.18723 L88.7439,5 "
        + "C88.7439,2.23858 86.5053,0 83.7439,0 Z");

    /// <summary>
    /// Top-left corner of the right arm's box relative to the body centre
    /// (y up): its root's lower edge sits on the centre line. The left arm
    /// mirrors it.
    /// </summary>
    public Point ArmBoxOrigin = new(58.2646, 23.1544);
    /// <summary>
    /// The right arm's pivot: where it emerges from the face's border, half
    /// way through its thickness there. The design shows only the rest pose,
    /// so this is a choice; change it to move the hinge.
    /// </summary>
    public Point ArmPivot = new(99.75, 14.28);
    public const string DefaultArmColorHex = "#8EE270";
    public const string DefaultBodyColorHex = "#FFFFFF";

    /// <summary>Right arm angle at offset 0, degrees anticlockwise (0 = as drawn).</summary>
    public double RestAngleDegrees = 0;
    /// <summary>+1 if a positive firmware offset raises the arms.</summary>
    public double UpSign = 1;
    /// <summary>
    /// The physical motor lags the angle the firmware commands; the drawn arms
    /// follow at this rate. sultana-bot-v4's stepper is capped at 360°/s
    /// (kMaxSpeed in its hal/Stepper.cpp), geared 1:1 to the arms.
    /// </summary>
    public double ArmDegreesPerSecond = 360;

    /// <summary>
    /// The contact shadow ("Ellipse 25", frame 3190:15): an ellipse, black at
    /// its centre fading to clear at its edge, with a Gaussian blur. It's
    /// behind everything, so the body hides its upper half.
    /// </summary>
    public Point ContactShadowCenter = new(0, -100.22);
    public Size ContactShadowSize = new(206.129, 41.870);
    /// <summary>The blur's standard deviation.</summary>
    public double ContactShadowBlur = 4.85;

    /// <summary>
    /// Soft drop shadow under the body and arms, lit from above. Not in the
    /// design; it keeps the white body visible on light desktops. The offset
    /// has y pointing up, like everything else here.
    /// </summary>
    public double ShadowRadius = 5;
    public Vector ShadowOffset = new(0, -3);
    public double ShadowOpacity = 0.3;

    /// <summary>"#RRGGBB" (sRGB) to a colour; null if it doesn't parse.</summary>
    public static Color? ParseHex(string hex)
    {
        string digits = hex.Trim().Replace("#", "");
        if (digits.Length != 6 || !uint.TryParse(digits, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out uint value))
        {
            return null;
        }
        return Color.FromRgb((byte)(value >> 16), (byte)(value >> 8), (byte)value);
    }

    public static string ToHex(Color color) => $"#{color.R:X2}{color.G:X2}{color.B:X2}";
}
