using System.Windows;

namespace Sultana;

/// <summary>
/// Sultana for Windows: the robot's face on the taskbar and the robot on the
/// desktop. AppController does the work; this starts it, once.
/// </summary>
public partial class App : Application
{
    private AppController? controller;
    private Mutex? instance;
    private EventWaitHandle? reopen;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // Developer aid: Sultana.exe --make-icon frame.png Sultana.ico draws
        // the app's icon around a frame the firmware rendered (see README.md).
        if (e.Args.Length == 3 && e.Args[0] == "--make-icon")
        {
            using var frame = new System.Drawing.Bitmap(e.Args[1]);
            IconArt.WriteIco(frame, e.Args[2]);
            Shutdown();
            return;
        }

        // One Sultana at a time: starting it again shows the one already
        // running. A copy given its own bridge port (SULTANA_BRIDGE_PORT, for
        // running a development build beside the installed app) counts apart.
        string name = $"Sultana.{Environment.GetEnvironmentVariable("SULTANA_BRIDGE_PORT") ?? "app"}";
        instance = new Mutex(initiallyOwned: true, $@"Local\{name}.Running", out bool first);
        reopen = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\{name}.Reopen");
        if (!first)
        {
            reopen.Set();
            Shutdown();
            return;
        }
        var listener = new Thread(() =>
        {
            while (reopen.WaitOne()) Dispatcher.BeginInvoke(() => controller?.Reopen());
        })
        {
            IsBackground = true,
            Name = "Reopen listener",
        };
        listener.Start();

        DispatcherUnhandledException += (_, crash) => Log.App($"unhandled exception: {crash.Exception}");
        // Its own identity on the taskbar, whatever folder it runs from.
        Native.SetCurrentProcessExplicitAppUserModelID("LachlanSleight.Sultana");

        controller = new AppController();
        controller.Start();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        controller?.Stop();
        base.OnExit(e);
    }
}
