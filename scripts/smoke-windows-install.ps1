$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This install smoke is limited to disposable Windows GitHub runners.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installer = (Resolve-Path "src-tauri/target/release/bundle/nsis/LifeLog_${version}_x64-setup.exe").Path
$instDir = Join-Path $env:LOCALAPPDATA 'LifeLog'
$installed = Join-Path $instDir 'timeflow-desktop.exe'
$bundledCliDir = Join-Path $instDir 'cli'
$root = Join-Path $env:RUNNER_TEMP ('lifelog-release-qa-' + [guid]::NewGuid())
$sentinelDir = Join-Path $env:RUNNER_TEMP ('lifelog-path-sentinel-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force $root, $env:QA_OUTPUT | Out-Null

function Normalize-PathEntry([string]$e) { $e.Trim().Trim('"').TrimEnd('\', '/').ToLowerInvariant() }
function Get-UserPathRaw {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)
    try {
        if ($null -eq $key -or ($key.GetValueNames() -notcontains 'Path')) { return @{ exists = $false; raw = ''; kind = 'ExpandString' } }
        return @{
            exists = $true
            raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            kind = [string]$key.GetValueKind('Path')
        }
    } finally { if ($key) { $key.Dispose() } }
}
function Set-UserPathRaw($state) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
    try {
        if (-not $state.exists) { $key.DeleteValue('Path', $false) }
        else { $kind = [Enum]::Parse([Microsoft.Win32.RegistryValueKind], $state.kind); $key.SetValue('Path', $state.raw, $kind) }
    } finally { $key.Dispose() }
}
function Split-Entries([string]$raw) { @($raw.Split(';') | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 }) }
# Simulate a fresh terminal launched after install (PATH rebuilt from registry).
function Use-FreshPath {
    $m = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment' -Name Path).Path
    $u = [Environment]::ExpandEnvironmentVariables((Get-UserPathRaw).raw)
    $env:Path = ([Environment]::ExpandEnvironmentVariables($m)) + ';' + $u
}

$original = Get-UserPathRaw
$savedPath = $env:Path
# Seed an unrelated PATH entry to prove add/remove never disturbs other entries.
try {
    $helperSeed = Join-Path $env:RUNNER_TEMP 'lifelog-seed-path.ps1'
    @'
param([string]$Dir)
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
try {
    $raw = if ($key.GetValueNames() -contains 'Path') { [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } else { '' }
    $next = if ([string]::IsNullOrEmpty($raw)) { $Dir } else { $raw.TrimEnd(';') + ';' + $Dir }
    $key.SetValue('Path', $next, [Microsoft.Win32.RegistryValueKind]::ExpandString)
} finally { $key.Dispose() }
'@ | Set-Content $helperSeed -Encoding utf8
    & $helperSeed -Dir $sentinelDir
    Remove-Item $helperSeed -Force

    $setup = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Installer exited with $($setup.ExitCode)" }
    if (-not (Test-Path $installed)) { throw 'Installed executable not found' }
    $fileVersion = (Get-Item $installed).VersionInfo.ProductVersion
    if ($fileVersion -ne $version) { throw "Wrong installed version: $fileVersion" }
    if (Test-Path (Join-Path $bundledCliDir 'lifelog-host.exe')) { throw 'Unexpected CLI sidecar' }
    foreach ($name in @('lifelog.exe', 'cli-path.ps1')) {
        if (-not (Test-Path (Join-Path $bundledCliDir $name))) { throw "Missing bundled CLI file: $name" }
    }
    $afterInstall = Split-Entries (Get-UserPathRaw).raw | ForEach-Object { Normalize-PathEntry $_ }
    if ($afterInstall -notcontains (Normalize-PathEntry $bundledCliDir)) { throw 'Bundled CLI dir not added to user Path' }
    if ($afterInstall -notcontains (Normalize-PathEntry $sentinelDir)) { throw 'Pre-existing user Path entry lost during install' }

    $env:TIMEFLOW_DIR = $root
    Remove-Item Env:TIMEFLOW_DESKTOP_SMOKE -ErrorAction SilentlyContinue
    $app = Start-Process -FilePath $installed -PassThru
    try {
        $deadline = (Get-Date).AddSeconds(60)
        $manifest = Join-Path $root 'manifest.json'
        $meta = Join-Path $root '.timeflow-local/state.json'
        while ((Get-Date) -lt $deadline) {
            $app.Refresh()
            if ($app.HasExited) { throw "Release app exited unexpectedly: $($app.ExitCode)" }
            if ((Test-Path $manifest) -and (Test-Path $meta) -and $app.MainWindowHandle -ne 0) { break }
            Start-Sleep -Milliseconds 300
        }
        if (-not (Test-Path $manifest) -or -not (Test-Path $meta) -or $app.MainWindowHandle -eq 0) {
            throw 'Release window or initialized workspace did not appear'
        }
        Get-Content $manifest -Raw | ConvertFrom-Json | Out-Null
        # Bare `lifelog` resolved through registry-refreshed PATH (the bundled CLI).
        Use-FreshPath
        $resolvedCli = (Get-Command lifelog.exe -CommandType Application).Source
        if ((Normalize-PathEntry (Split-Path $resolvedCli)) -ne (Normalize-PathEntry $bundledCliDir)) {
            throw "Expected bare lifelog to resolve to bundled CLI, got $resolvedCli"
        }
        & lifelog.exe --path $root add --from 2026-01-01T09:00:00Z --to 2026-01-01T10:00:00Z --text 'windows-gui-cli-smoke' --json | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Bundled CLI add failed through registry PATH' }
        $listJson = & lifelog.exe --path $root list --json
        if ($LASTEXITCODE -ne 0 -or ($listJson | ConvertFrom-Json).Count -lt 1) { throw 'Bundled CLI list failed' }
        & lifelog.exe --path $root doctor --json | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Bundled CLI doctor failed' }
        # Standalone build also still passes against the same workspace.
        $standalone = "outputs/releases/$version/cli/lifelog-windows-x64.exe"
        & $standalone --path $root doctor --json | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Installed workspace failed standalone doctor' }
    } finally {
        # The workspace is disposable; terminate only this PID.
        $app.Refresh()
        if (-not $app.HasExited) { Stop-Process -Id $app.Id; $app.WaitForExit() }
        Remove-Item Env:TIMEFLOW_DIR -ErrorAction SilentlyContinue
    }

    # Silent uninstall (not an update): PATH entry and bundled files cleaned up.
    $uninstall = Join-Path $instDir 'uninstall.exe'
    Start-Process -FilePath $uninstall -ArgumentList '/S' | Out-Null
    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline -and ((Test-Path $installed) -or (Test-Path (Join-Path $bundledCliDir 'lifelog.exe')))) {
        Start-Sleep -Milliseconds 300
    }
    if ((Test-Path $installed) -or (Test-Path (Join-Path $bundledCliDir 'lifelog.exe'))) { throw 'Uninstall left app/CLI files behind' }
    $afterUninstall = Split-Entries (Get-UserPathRaw).raw | ForEach-Object { Normalize-PathEntry $_ }
    if ($afterUninstall -contains (Normalize-PathEntry $bundledCliDir)) { throw 'Uninstall left bundled CLI dir in user Path' }
    if ($afterUninstall -notcontains (Normalize-PathEntry $sentinelDir)) { throw 'Uninstall disturbed unrelated user Path entry' }

    [ordered]@{
        passed = $true
        version = $version
        installerExitCode = $setup.ExitCode
        releaseWindowCreated = $true
        workspaceInitialized = $true
        bundledCliInPath = $true
        bundledCliRoundtrip = $true
        uninstallCleanedPathAndFiles = $true
        os = (Get-CimInstance Win32_OperatingSystem).Caption
        arch = $env:PROCESSOR_ARCHITECTURE
        installerSha256 = (Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant()
        limits = 'Install, PATH/CLI roundtrip and uninstall cleanup checked; notifications and sleep not checked here.'
    } | ConvertTo-Json | Set-Content (Join-Path $env:QA_OUTPUT 'installed-release.json') -Encoding utf8
} finally {
    $env:Path = $savedPath
    Set-UserPathRaw $original
    Remove-Item Env:TIMEFLOW_DIR -ErrorAction SilentlyContinue
}
