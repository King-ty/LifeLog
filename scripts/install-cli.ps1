# Install, inspect (-Check) or uninstall the standalone LifeLog CLI on Windows x64
# (`lifelog.exe` + its sidecar `lifelog-host.exe`) for the current user.
#
# Installs into its own directory (default: %LOCALAPPDATA%\LifeLog\cli-standalone)
# so it never collides with a desktop-app installation ($LOCALAPPDATA\LifeLog\cli).
# Adds/removes its exact directory in HKCU\Environment\Path using the registry
# API directly (preserving unexpanded entries and REG_EXPAND_SZ, broadcasting
# WM_SETTINGCHANGE), verifies published .sha256 files (fail closed), and shares
# the default workspace (~/.local/share/timeflow or TIMEFLOW_DIR) and OS-keychain
# credentials with the desktop app (never modified).
#
# Usage:
#   install-cli.ps1 [-From DIR | -Tag vX.Y.Z] [-Dir DIR] [-Node] [-NoPath]
#                   [-Overwrite] [-AllowUnverified] [-ForcePath] [-Check]
#   install-cli.ps1 -Uninstall [-Dir DIR]
param(
    [string]$From,
    [string]$Tag,
    [string]$Dir,
    [switch]$Node,
    [switch]$NoPath,
    [switch]$Overwrite,
    [switch]$AllowUnverified,
    [switch]$ForcePath,
    [switch]$Check,
    [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 5) { throw 'PowerShell 5.1+ is required' }
if ($env:PROCESSOR_ARCHITECTURE -notin @('AMD64', 'x86')) { throw "Unsupported architecture: $env:PROCESSOR_ARCHITECTURE (windows-x64 builds only)" }
$repo = if ($env:LIFELOG_RELEASE_REPO) { $env:LIFELOG_RELEASE_REPO } else { 'King-ty/LifeLog' }
$base = Join-Path $env:LOCALAPPDATA 'LifeLog'
$guiCliDir = Join-Path $base 'cli'
if (-not $Dir) { $Dir = Join-Path $base 'cli-standalone' }
$Dir = [System.IO.Path]::GetFullPath($Dir.Trim().Trim('"')).TrimEnd('\', '/')
$guiNorm = [System.IO.Path]::GetFullPath($guiCliDir).TrimEnd('\', '/').ToLowerInvariant()
if ($Dir.ToLowerInvariant() -eq $guiNorm) { throw "Choose a -Dir outside the desktop app's bundled CLI dir ($guiCliDir)" }
$state = Join-Path $base 'cli-standalone-install.json'
$norm = { param([string]$e) $e.Trim().Trim('"').TrimEnd('\', '/').ToLowerInvariant() }

function Get-UserPathState {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)
    try {
        if ($null -eq $key -or ($key.GetValueNames() -notcontains 'Path')) {
            return @{ exists = $false; raw = ''; kind = [Microsoft.Win32.RegistryValueKind]::ExpandString }
        }
        $kind = $key.GetValueKind('Path')
        if ($kind -eq [Microsoft.Win32.RegistryValueKind]::String) {
            $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
        }
        $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        return @{ exists = $true; raw = $raw; kind = $kind }
    } finally { if ($key) { $key.Dispose() } }
}
function Split-Entries([string]$raw) { @($raw.Split(';') | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 }) }
function Test-PathHas([string]$target) {
    $n = & $norm $target
    foreach ($e in Split-Entries (Get-UserPathState).raw) { if ((& $norm $e) -eq $n) { return $true } }
    return $false
}
function Send-EnvBroadcast {
    try {
        if (-not ('LifelogCliEnvBroadcast' -as [type])) {
            Add-Type -Namespace '' -Name 'LifelogCliEnvBroadcast' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint flags, uint timeout, out System.UIntPtr result);
'@
        }
        $res = [System.UIntPtr]::Zero
        [void][LifelogCliEnvBroadcast]::SendMessageTimeout([System.IntPtr]0xffff, 0x1a, [System.UIntPtr]::Zero, 'Environment', 0x2, 3000, [ref]$res)
    } catch { Write-Verbose "Broadcast skipped: $_" }
}
function Set-UserPath([string]$action, [string]$target) {
    $n = & $norm $target
    $st = Get-UserPathState
    $entries = @(Split-Entries $st.raw)
    $has = $false
    foreach ($e in $entries) { if ((& $norm $e) -eq $n) { $has = $true } }
    if ($action -eq 'add') { if ($has) { return $false }; $entries += $target }
    else { if (-not $has) { return $false }; $entries = @($entries | Where-Object { (& $norm $_) -ne $n }) }
    $next = ($entries -join ';')
    if ($next.Length -gt 32000) { throw 'User Path would exceed registry limits; refusing to write' }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
    try { $key.SetValue('Path', $next, $st.kind); $key.Flush() } finally { $key.Dispose() }
    Send-EnvBroadcast
    return $true
}
function Write-AtomicJson($obj, [string]$path) {
    $dir = Split-Path $path
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    $tmp = "$path.lifelog-$PID.tmp"
    ($obj | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath $tmp -Encoding utf8
    Move-Item -LiteralPath $tmp -Destination $path -Force
}
function Show-WorkspaceNote {
    $ws = if ($env:TIMEFLOW_DIR) { $env:TIMEFLOW_DIR } else { Join-Path $HOME '.local\share\timeflow' }
    if (Test-Path (Join-Path $ws 'manifest.json')) {
        Write-Host "Workspace: reusing existing workspace at $ws (shared storage & Windows Credential Manager; untouched)."
    } else {
        Write-Host "Workspace: none yet at $ws — run 'lifelog init' to create it (shared default with desktop app)."
    }
}
function Read-Manifest {
    if (-not (Test-Path -LiteralPath $state)) { return $null }
    try { return (Get-Content -LiteralPath $state -Raw | ConvertFrom-Json) } catch { return $null }
}

if ($Uninstall) {
    $removed = 0; $kept = 0
    $mf = Read-Manifest
    if ($mf) {
        $mdir = [string]$mf.dir
        if ($mdir) { $Dir = [System.IO.Path]::GetFullPath($mdir).TrimEnd('\', '/') }
        foreach ($f in @($mf.files)) {
            $p = [string]$f.path
            if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { continue }
            $isLink = (Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint
            $cur = if ($isLink) { '' } else { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }
            if ($cur -and $cur -eq [string]$f.sha256) { Remove-Item -LiteralPath $p -Force; $removed++; Write-Host "Removed $p" }
            else { $kept++; Write-Host "Kept $p (changed or replaced since install)" }
        }
        if ($mf.pathManaged -eq $true) {
            if (Set-UserPath remove $Dir) { Write-Host 'Removed CLI directory from user PATH' }
        } elseif ($mf.pathManaged -eq $null -and (Test-PathHas $Dir)) {
            # Pre-v2 manifest fallback: remove exact recorded dir only.
            if (Set-UserPath remove $Dir) { Write-Host 'Removed CLI directory from user PATH' }
        }
        Remove-Item -LiteralPath $state -Force
    } else {
        Write-Host 'No standalone install manifest found; nothing removed.'
    }
    Write-Host "Uninstall done (removed=$removed, kept=$kept). Desktop-app installs, other PATH entries, workspace data and credentials are untouched."
    Show-WorkspaceNote
    return
}

$target = 'windows-x64'
$cliAsset = "lifelog-$target.exe"
$hostAsset = "lifelog-host-$target.exe"
$nodeAsset = 'lifelog-cli-node.mjs'
if ($From) {
    $From = [System.IO.Path]::GetFullPath($From)
    if (-not (Test-Path $From -PathType Container)) { throw "-From directory not found: $From" }
}
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ('lifelog-cli-stage-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force $stage | Out-Null
try {
    if (-not $From -and -not $Tag) {
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $latest = Invoke-RestMethod -UseBasicParsing -Headers @{ 'User-Agent' = 'lifelog-cli-installer' } -Uri "https://api.github.com/repos/$repo/releases/latest"
            $Tag = [string]$latest.tag_name
        } catch { $Tag = '' }
        if (-not $Tag) { throw 'Could not resolve latest release tag; pass -Tag vX.Y.Z or -From DIR' }
    }
    $fetch = {
        param([string]$asset)
        $dest = Join-Path $stage $asset
        if ($From) {
            $src = Join-Path $From $asset
            if (Test-Path -LiteralPath $src -PathType Leaf) { Copy-Item -LiteralPath $src -Destination $dest -Force; return $true }
            return $false
        }
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$repo/releases/download/$Tag/$asset" -OutFile $dest
            return $true
        } catch { Remove-Item -LiteralPath $dest -ErrorAction SilentlyContinue; return $false }
    }
    $assets = @($cliAsset, $hostAsset)
    if ($Node) { $assets += $nodeAsset }
    foreach ($a in $assets) {
        if (-not (& $fetch $a)) { throw "Missing asset: $a ($(if ($From) { $From } else { "release $Tag" }))" }
        $staged = Join-Path $stage $a
        if (& $fetch "$a.sha256") {
            $expected = ((Get-Content (Join-Path $stage "$a.sha256") -TotalCount 1) -split '\s+')[0].ToLowerInvariant()
            $actual = (Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash.ToLowerInvariant()
            if (-not $expected -or $expected -ne $actual) { throw "SHA-256 mismatch for $a; refusing to install" }
        } elseif (-not $AllowUnverified) {
            throw "No published checksum ($a.sha256); pass -AllowUnverified only for local unhashed builds"
        } else {
            Write-Host "WARNING: installing $a without a published checksum (-AllowUnverified)"
        }
    }
    $destCli = Join-Path $Dir 'lifelog.exe'
    $destHost = Join-Path $Dir 'lifelog-host.exe'
    $destNode = Join-Path $Dir $nodeAsset
    if (Test-Path -LiteralPath $Dir) {
        $item = Get-Item -LiteralPath $Dir -Force
        if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Install path must be a real directory: $Dir" }
    }
    $mf = Read-Manifest
    $recorded = @{}
    if ($mf) { foreach ($f in @($mf.files)) { $recorded[(& $norm ([string]$f.path))] = [string]$f.sha256 } }
    $checkSlot = {
        param([string]$d, [string]$s)
        if (Test-Path -LiteralPath $d) {
            $it = Get-Item -LiteralPath $d -Force
            if ($it.PSIsContainer) { throw "Destination exists and is a directory: $d" }
            $isLink = $it.Attributes -band [IO.FileAttributes]::ReparsePoint
            if ($Overwrite) { return }
            if (-not $isLink) {
                $cur = (Get-FileHash -LiteralPath $d -Algorithm SHA256).Hash.ToLowerInvariant()
                $srcHash = (Get-FileHash -LiteralPath $s -Algorithm SHA256).Hash.ToLowerInvariant()
                if ($cur -eq $srcHash) { return }
                if ($recorded.ContainsKey((& $norm $d)) -and $recorded[(& $norm $d)] -eq $cur) { return }
            }
            throw "Refusing to overwrite $d (not installed here or modified; pass -Overwrite)"
        }
    }
    & $checkSlot $destCli (Join-Path $stage $cliAsset)
    & $checkSlot $destHost (Join-Path $stage $hostAsset)
    if ($Node) { & $checkSlot $destNode (Join-Path $stage $nodeAsset) }
    $guiOnPath = (Test-Path (Join-Path $guiCliDir 'lifelog.exe')) -and (Test-PathHas $guiCliDir)
    $wantPath = (-not $NoPath) -and ((-not $guiOnPath) -or $ForcePath)
    $hasPathNow = Test-PathHas $Dir
    Write-Host "Target: $target (source: $(if ($From) { $From } else { "release $Tag" }))"
    Write-Host "Install dir: $Dir"
    if ($guiOnPath) {
        Write-Host "Desktop-app CLI already on PATH ($guiCliDir); $(if ($wantPath) { 'adding standalone dir too (-ForcePath; desktop entry stays earlier if it precedes)' } else { 'leaving PATH unchanged (pass -ForcePath to also add standalone dir)' })"
    } else {
        Write-Host "PATH plan: $(if (-not $wantPath) { 'skip (-NoPath)' } elseif ($hasPathNow) { 'already present' } else { 'append to user PATH' })"
    }
    Show-WorkspaceNote
    if ($Check) { Write-Host 'Dry run (-Check): nothing was written.'; return }
    New-Item -ItemType Directory -Force $Dir | Out-Null
    $installOne = {
        param([string]$src, [string]$dst)
        $tmp = "$dst.lifelog-$PID.tmp"
        Copy-Item -LiteralPath $src -Destination $tmp -Force
        if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
        Move-Item -LiteralPath $tmp -Destination $dst -Force
    }
    & $installOne (Join-Path $stage $cliAsset) $destCli
    & $installOne (Join-Path $stage $hostAsset) $destHost
    Write-Host "Installed $destCli and $destHost"
    if ($Node) { & $installOne (Join-Path $stage $nodeAsset) $destNode; Write-Host "Installed $destNode (Node.js 22.13+)" }
    $pathChanged = $false
    if ($wantPath) { $pathChanged = Set-UserPath add $Dir }
    # Preserve ownership of still-matching previously installed files (e.g. earlier -Node).
    $installedNorm = @((& $norm $destCli), (& $norm $destHost))
    if ($Node) { $installedNorm += (& $norm $destNode) }
    $files = @()
    foreach ($d in @($destCli, $destHost) + $(if ($Node) { @($destNode) } else { @() })) {
        $files += [ordered]@{ path = $d; sha256 = (Get-FileHash -LiteralPath $d -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    if ($mf) {
        foreach ($f in @($mf.files)) {
            $p = [string]$f.path
            if ($installedNorm -contains (& $norm $p)) { continue }
            if (Test-Path -LiteralPath $p -PathType Leaf) {
                $cur = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
                if ($cur -eq [string]$f.sha256) { $files += [ordered]@{ path = $p; sha256 = $cur } }
            }
        }
    }
    # Track PATH ownership across reinstalls (also true once we previously added it).
    $managed = [bool]$pathChanged -or [bool]($mf -and $mf.pathManaged -eq $true) -or ($wantPath -and $hasPathNow)
    Write-AtomicJson ([ordered]@{ version = 1; target = $target; dir = $Dir; pathManaged = $managed; files = $files }) $state
    Write-Host "Manifest: $state"
    $ok = $false
    foreach ($probe in @('--version', 'help')) {
        & $destCli $probe *> $null
        if ($LASTEXITCODE -eq 0) { $ok = $true; break }
    }
    if ($ok) { Write-Host 'Verified: lifelog runs.' } else { Write-Host 'Note: open a new terminal and run lifelog help to verify.' }
    Write-Host 'Open a new terminal and run: lifelog help'
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
