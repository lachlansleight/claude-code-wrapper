# Installing Sultana

Sultana is a little robot face that shows what Claude Code is doing. On a Mac
it lives in your Dock, and can sit on your desktop. If you have the physical
robot, it connects to the app, or through Sultana cloud when it's on another
network.

This page is about the Mac app; for Windows, see [On Windows](#on-windows)
at the end.

You need:
- a Mac with Apple silicon (M1 or later), on macOS 14 Sonoma or newer;
- [Claude Code](https://claude.com/claude-code), installed and working in a
  terminal.

## Install

1. Download `Sultana-<version>.dmg` from the
   [latest release](https://github.com/lachlansleight/claude-code-wrapper/releases/latest).
2. Open it and drag **Sultana** onto **Applications**. Eject the disk image.
3. Open Sultana from your Applications folder. macOS will refuse the first
   time (see below): that's expected. Once it opens, its Settings window
   shows the **Setup** tab.
4. Under **Claude Code**, click **Install Plugin**.
5. Start a new Claude Code session, or run `/reload-plugins` in one that's
   already open. Type anything: the face in the Dock starts working, and
   Settings shows "Last hook from Claude Code … ago".

Optional, on the **General** tab:
- **Open at login**, so Sultana is always there.
- **Show the robot on the desktop**: the whole robot, arms and all, floating
  on your desktop. Drag it to move it. Pick its size (Small, Medium, Large,
  or any size with Custom) and its body and arm colours there too, or pinch
  the robot to resize it.
- When the Dock icon bounces.

If you have the physical robot, **Setup ▸ Robot** has the steps and the
details to type into its setup page, and says when the robot has
connected. For a robot on a different network from your Mac, or agents on
another machine, see [getting-started/CLOUD.md](getting-started/CLOUD.md).

### "Apple could not verify Sultana…"

Sultana isn't signed or notarised by Apple yet, so the first time you open it
macOS says it can't check it for malware, and won't open it. To open it
anyway:

1. Click **Done** on that message (not Move to Bin).
2. Open **System Settings ▸ Privacy & Security**, and scroll down to
   **Security**. Next to "Sultana was blocked to protect your Mac", click
   **Open Anyway**.
3. Confirm with your password or Touch ID, then click **Open Anyway** again
   when asked.

You only do this once per version. (If you're comfortable in Terminal,
`xattr -dr com.apple.quarantine /Applications/Sultana.app` does the same
thing.)

## If something's not right

- **"Couldn't find the claude command"**: install Claude Code first, or run
  the two commands Settings shows in a terminal.
- **"Every hook will arrive twice"**: hooks in your Claude Code settings
  also send to the bridge, as well as the plugin's. Follow the message in
  Settings to remove them.
- **Nothing happens in Claude Code**: plugins load when a session starts.
  Start a new session, or run `/reload-plugins`.
- **Settings ▸ Bridge says port 8787 is in use**: something else, maybe
  another copy of the bridge, is using it. Quit that, and Sultana takes over
  within seconds.
- **The robot won't connect**: turn on *Let robots on my network connect*,
  and check the robot is on the same WiFi as the Mac. With the macOS firewall
  on, allow `sultana-bridge` to accept incoming connections when asked.

## Updating

Download the new release and replace the app in Applications, then open it
the same way as the first time (Open Anyway). Two more things the first
time a new version runs:

- macOS asks whether Sultana may use "Sultana bridge token" in your keychain
  (and "Sultana cloud device key", if you signed in to Sultana cloud).
  Choose **Always Allow**. (Each unsigned version looks like a new app to
  the keychain.)
- If Settings says the plugin is "Installed from another version of
  Sultana", click **Update Plugin**.

## Uninstalling

1. Settings ▸ Setup ▸ Claude Code ▸ **Remove**, and turn off Settings ▸
   General ▸ Open at login. If you signed in to Sultana cloud, remove this
   Mac under Devices in the dashboard: signing out leaves it listed.
2. Quit Sultana and move it to the Bin.
3. To remove everything else it kept:
   ```bash
   rm -rf ~/Library/Logs/Sultana ~/Library/Application\ Support/Sultana
   defaults delete com.lachlansleight.sultana.dock
   security delete-generic-password -s com.lachlansleight.sultana.dock -a bridge-token
   security delete-generic-password -s com.lachlansleight.sultana.dock -a cloud-device-key
   ```

## On Windows

There is a Windows app too: the same face on the taskbar and the same robot
on your desktop, with the same Settings. It needs 64-bit Windows 10 or 11
and [Claude Code](https://claude.com/claude-code). It was built and tested
on Windows 10 and hasn't been run on Windows 11 yet.

No release has a Windows download attached yet, so for now it's built from
the source: [`sultana-app/windows/README.md`](../sultana-app/windows/README.md)
has the three things to install and the one command (it runs
`sultana-app\windows\install.ps1`) that builds it and puts it in the Start
menu.

When a release does have `Sultana-<version>-win-x64.zip`:

1. Download it, right-click it and choose **Extract All…**, and put the
   `Sultana` folder somewhere it can stay (not Downloads, if you clear that
   out).
2. Open **Sultana** in that folder. Windows may say it "protected your PC",
   because the app isn't signed: click **More info**, then **Run anyway**.
   You only do this once per version.
3. The robot appears in the bottom right corner of your screen, and Settings
   opens on **Setup**. Under **Claude Code**, click **Install Plugin**.
4. Start a new Claude Code session, or run `/reload-plugins` in one that's
   already open.

Right-click the robot, or Sultana's icon in the notification area (on
Windows 11, behind the **^**), for its menu: Settings, Keep Robot on Top,
Robot Size, Hide Robot, Quit. Drag the robot to move it.

If the robot won't connect after you turn on *Let robots on my network
connect*, check that you allowed `sultana-bridge` when Windows Firewall
asked.

To uninstall: Settings ▸ Setup ▸ Claude Code ▸ **Remove**, turn off Open
when I sign in to Windows, quit Sultana from its menu, and delete its
folder. To remove everything else it kept, delete `%APPDATA%\Sultana` and
`%LOCALAPPDATA%\Sultana`, and in Credential Manager ▸ Windows Credentials
remove `Sultana/bridge-token` and `Sultana/cloud-device-key`.
