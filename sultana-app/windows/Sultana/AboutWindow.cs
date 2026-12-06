using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;

namespace Sultana;

/// <summary>
/// About Sultana, with credits for the third-party code the app ships. The
/// licence texts are in the Licenses folder beside the app (copied there by
/// sultana-app/windows/bridge/embed.mjs).
/// </summary>
internal sealed class AboutWindow : Window
{
    private const string ProjectUrl = "https://github.com/lachlansleight/claude-code-wrapper";

    private static readonly (string Name, string By, string Licence)[] ThirdParty =
    [
        ("Node.js", "runs the built-in bridge", "MIT License"),
        ("ws", "the bridge's WebSocket server", "MIT License"),
        ("ArduinoJson", "by Benoît Blanchon, in the robot's firmware", "MIT License"),
        ("TFT_eSPI", "by Bodmer, drawing code ported from it, parts from Adafruit_GFX", "FreeBSD and BSD licences"),
    ];

    private static AboutWindow? open;

    public static void ShowAbout()
    {
        open ??= new AboutWindow();
        open.Show();
        open.Activate();
    }

    private AboutWindow()
    {
        Title = "About Sultana";
        Width = 420;
        SizeToContent = SizeToContent.Height;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        ThemeMode = ThemeMode.System;
        Closed += (_, _) => open = null;

        var panel = new StackPanel { Margin = new Thickness(24) };
        panel.Children.Add(new TextBlock { Text = "Sultana", FontSize = 22, FontWeight = FontWeights.SemiBold, TextAlignment = TextAlignment.Center });
        panel.Children.Add(new TextBlock { Text = $"Version {AppPaths.Version}", Opacity = 0.7, TextAlignment = TextAlignment.Center, Margin = new Thickness(0, 2, 0, 12) });
        panel.Children.Add(new TextBlock
        {
            Text = "The robot that shows what your coding agent is doing.",
            TextWrapping = TextWrapping.Wrap,
            TextAlignment = TextAlignment.Center,
        });
        panel.Children.Add(Link("github.com/lachlansleight/claude-code-wrapper", ProjectUrl));

        panel.Children.Add(new TextBlock { Text = "Includes", FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 16, 0, 4) });
        foreach (var (name, by, licence) in ThirdParty)
        {
            var line = new TextBlock { TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 2, 0, 2) };
            line.Inlines.Add(new Run(name) { FontWeight = FontWeights.SemiBold });
            line.Inlines.Add(new Run($", {by}: {licence}"));
            panel.Children.Add(line);
        }
        if (Directory.Exists(AppPaths.Licenses))
        {
            TextBlock licences = Link("Show the licence texts", AppPaths.Licenses);
            licences.TextAlignment = TextAlignment.Left;
            panel.Children.Add(licences);
        }
        Content = panel;
    }

    private static TextBlock Link(string text, string target)
    {
        var link = new Hyperlink(new Run(text));
        link.Click += (_, _) => Ui.Open(target);
        return new TextBlock(link) { TextAlignment = TextAlignment.Center, Margin = new Thickness(0, 8, 0, 0) };
    }
}
