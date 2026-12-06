# Builds Sultana for Windows and installs it as a normal app: a Release copy
# in %LOCALAPPDATA%\Programs\Sultana, with a Start menu shortcut.
#
#   sultana-app\windows\install.ps1                 build, install, open
#   sultana-app\windows\install.ps1 -Dest DIR       install somewhere else
#   sultana-app\windows\install.ps1 -NoOpen         don't open it afterwards
#   sultana-app\windows\install.ps1 -SystemNode     bundle the Node on this machine instead
#                                                   of downloading the pinned release
#   sultana-app\windows\install.ps1 -SelfContained  carry the .NET runtime too, as releases
#                                                   do (otherwise the installed copy uses
#                                                   the one that came with the .NET SDK)
#
# Not signed: where the execution policy refuses it, run it for this once with
#   powershell -ExecutionPolicy Bypass -File sultana-app\windows\install.ps1
#
# Needs the .NET 10 SDK, Node.js 20+ (with `npm install` run in
# bridge-server\) and a mingw-w64 g++; README.md has the details. Re-run it to
# update after pulling changes: a copy running from the destination is quit
# first.
param(
    [string]$Dest = (Join-Path $env:LOCALAPPDATA "Programs\Sultana"),
    [switch]$NoOpen,
    [switch]$SystemNode,
    [switch]$SelfContained
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here "publish.ps1")
$published = Publish-Sultana -SystemNode:$SystemNode -SelfContained:$SelfContained

# Quit a copy running from the destination, so its files can be replaced.
$target = Join-Path $Dest "Sultana.exe"
Get-Process Sultana -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and ($_.Path -ieq $target) } |
    ForEach-Object {
        Write-Host "Quitting the running copy..."
        $_.CloseMainWindow() | Out-Null
        if (-not $_.WaitForExit(3000)) { $_ | Stop-Process -Force }
    }

Write-Host "Installing to $Dest"
New-Item -ItemType Directory -Force $Dest | Out-Null
# /MIR: the destination ends up exactly the published folder, old files gone.
robocopy $published $Dest /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying to $Dest failed (robocopy exit $LASTEXITCODE)" }

$shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Sultana.lnk"
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$link.TargetPath = $target
$link.WorkingDirectory = $Dest
$link.Description = "The robot that shows what your coding agent is doing"
$link.Save()

Write-Host "Installed Sultana $(Get-SultanaVersion). It's in the Start menu."
if (-not $NoOpen) { Start-Process $target }
