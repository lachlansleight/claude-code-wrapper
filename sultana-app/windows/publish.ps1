# Shared by install.ps1 and release.ps1: builds the copy of Sultana that goes
# to other people's PCs. Dot-source it, then call Publish-Sultana.

$script:WindowsApp = Split-Path -Parent $MyInvocation.MyCommand.Path

function Get-SultanaVersion {
    $project = [xml](Get-Content (Join-Path $script:WindowsApp "Sultana\Sultana.csproj"))
    return ($project.Project.PropertyGroup | ForEach-Object { $_.Version } | Where-Object { $_ } | Select-Object -First 1).Trim()
}

# Builds a Release copy with the firmware core, the bridge and a Node to run
# it, into sultana-app\windows\build\publish. Returns that folder.
#
# With -SelfContained the copy carries the .NET runtime too, so the PC it runs
# on needs nothing installed (the build downloads that runtime from nuget.org
# the first time). Without it, the PC needs the .NET 10 Desktop Runtime, which
# every PC with the .NET SDK has.
#
# The Node is the release pinned in bridge\node.env, downloaded and checked by
# bridge\fetch-node.mjs; -SystemNode bundles the Node on this machine instead.
function Publish-Sultana {
    param([switch]$SystemNode, [switch]$SelfContained)

    foreach ($tool in "dotnet", "node") {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool isn't installed, or isn't on PATH." }
    }
    $repo = Resolve-Path (Join-Path $script:WindowsApp "..\..")
    if (-not (Test-Path (Join-Path $repo "bridge-server\node_modules\esbuild"))) {
        throw "Run 'npm install' in bridge-server\ first."
    }

    $previousNode = $env:SULTANA_NODE
    try {
        if ($SystemNode) {
            $env:SULTANA_NODE = (Get-Command node).Source
        } else {
            $env:SULTANA_NODE = (& node (Join-Path $script:WindowsApp "bridge\fetch-node.mjs") | Select-Object -Last 1)
            if ($LASTEXITCODE -ne 0) { throw "couldn't get the pinned Node (bridge\node.env)." }
        }
        Write-Host "Bundling Node from $env:SULTANA_NODE"

        $out = Join-Path $script:WindowsApp "build\publish"
        if (Test-Path $out) { Remove-Item $out -Recurse -Force }
        $env:DOTNET_NOLOGO = "1"
        & dotnet publish (Join-Path $script:WindowsApp "Sultana\Sultana.csproj") -c Release -r win-x64 --self-contained $SelfContained.ToString().ToLower() `
            -p:DebugType=none -o $out -v quiet | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed." }
        foreach ($needed in "Sultana.exe", "SultanaCore.dll", "bridge\bridge.mjs", "bridge\sultana-bridge.exe", "ClaudePlugin\.claude-plugin\marketplace.json") {
            if (-not (Test-Path (Join-Path $out $needed))) { throw "the published app is missing $needed." }
        }
        return $out
    } finally {
        $env:SULTANA_NODE = $previousNode
    }
}
