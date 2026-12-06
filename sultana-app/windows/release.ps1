# Makes Sultana for Windows for other people's PCs:
# sultana-app\windows\build\release\Sultana-<version>-win-x64.zip, and a
# .sha256 beside it. The zip holds one folder, Sultana, which runs from
# wherever it's extracted and needs nothing installed.
#
#   sultana-app\windows\release.ps1
#   sultana-app\windows\release.ps1 -AllowDirty    build with uncommitted changes
#   sultana-app\windows\release.ps1 -SystemNode    bundle the Node on this machine instead
#                                                  of downloading the pinned release
#   sultana-app\windows\release.ps1 -FrameworkDependent
#                                                  leave the .NET runtime out: a much smaller
#                                                  zip (...-win-x64-needs-dotnet.zip) for PCs
#                                                  that have the .NET 10 Desktop Runtime
#
# Not signed: where the execution policy refuses it, run it for this once with
#   powershell -ExecutionPolicy Bypass -File sultana-app\windows\release.ps1
#
# The version is <Version> in Sultana\Sultana.csproj (keep it the same as the
# Mac app's). The app isn't signed: there's no code-signing certificate yet,
# so Windows SmartScreen warns the first time it's opened (docs/INSTALL.md
# explains). Attach the zip to a GitHub release.
param([switch]$AllowDirty, [switch]$SystemNode, [switch]$FrameworkDependent)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here "publish.ps1")

if (-not $AllowDirty) {
    $changes = & git -C $here status --porcelain
    if ($changes) { throw "There are uncommitted changes. Commit them, or pass -AllowDirty." }
}

$version = Get-SultanaVersion
$published = Publish-Sultana -SystemNode:$SystemNode -SelfContained:(-not $FrameworkDependent)

$release = Join-Path $here "build\release"
$staging = Join-Path $release "Sultana"
if (Test-Path $release) { Remove-Item $release -Recurse -Force }
New-Item -ItemType Directory -Force $release | Out-Null
Copy-Item $published $staging -Recurse

$suffix = if ($FrameworkDependent) { "-needs-dotnet" } else { "" }
$zip = Join-Path $release "Sultana-$version-win-x64$suffix.zip"
Compress-Archive -Path $staging -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $staging -Recurse -Force
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -Path "$zip.sha256" -Value "$hash  $(Split-Path -Leaf $zip)" -Encoding ascii

Write-Host ("{0}  ({1:N0} MB)" -f $zip, ((Get-Item $zip).Length / 1MB))
Write-Host "SHA-256 $hash"
