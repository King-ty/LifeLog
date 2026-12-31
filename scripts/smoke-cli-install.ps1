# Real-binary smoke for scripts/install-cli.ps1. Limited to disposable Windows
# GitHub runners; backs up and restores HKCU\Environment\Path in `finally`.
# Usage: smoke-cli-install.ps1 -Assets DIR
param([Parameter(Mandatory = $true)][string]$Assets)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This smoke runs only on disposable Windows GitHub runners.'
}
$root = Split-Path $PSScriptRoot -Parent
$qa = Join-Path $env:RUNNER_TEMP ('lifelog-cli-install-' + [guid]::NewGuid())
$dir = Join-Path $qa 'standalone dir'
$ws = Join-Path $qa 'ws'
$sentinel = Join-Path $qa 'sentinel entry'
$state = Join-Path (Join-Path $env:LOCALAPPDATA 'LifeLog') 'cli-standalone-install.json'
$norm = { param([string]$e) $e.Trim().Trim('"').TrimEnd('\', '/').ToLowerInvariant() }
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
if ($null -eq $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
$savedExists = $key.GetValueNames() -contains 'Path'
$savedRaw = if ($savedExists) { [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } else { '' }
$savedKind = if ($savedExists) { $key.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$key.Dispose()
$entriesOf = {
    param([string]$raw)
    @($raw.Split(';') | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 } | ForEach-Object { & $norm $_ })
}
$getEntries = {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $false)
    try { $r = [string]$k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
    finally { if ($k) { $k.Dispose() } }
    & $entriesOf $r
}
New-Item -ItemType Directory -Force $qa | Out-Null
try {
    # Seed unrelated entry; verify installer/uninstaller leave it intact.
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try { $k.SetValue('Path', (($savedRaw.TrimEnd(';')) + $(if ($savedRaw) { ';' } else { '' }) + $sentinel), [Microsoft.Win32.RegistryValueKind]::ExpandString) } finally { $k.Dispose() }
    $installer = Join-Path $root 'scripts/install-cli.ps1'
    $dry = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $installer -From $Assets -Dir $dir -Check
    if ($LASTEXITCODE -ne 0) { throw 'Dry-run failed' }
    if (Test-Path $dir) { throw 'Dry-run created install dir' }
    $withNode = (Test-Path (Join-Path $Assets 'lifelog-cli-node.mjs')) -and (Test-Path (Join-Path $Assets 'lifelog-cli-node.mjs.sha256'))
    $nodeArg = @()
    if ($withNode) { $nodeArg = @('-Node') }
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $installer -From $Assets -Dir $dir @nodeArg | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Standalone install failed' }
    if (-not ((& $getEntries) -contains (& $norm $dir))) { throw 'Installer did not add standalone dir to PATH' }
    if (-not ((& $getEntries) -contains (& $norm $sentinel))) { throw 'Sentinel PATH entry lost' }
    # Fresh terminal environment from registry; workspace pinned to temp.
    $m = [Environment]::ExpandEnvironmentVariables((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment' -Name Path).Path)
    $u = [Environment]::ExpandEnvironmentVariables(([string]([Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames))))
    $env:Path = "$m;$u"
    $env:LIFELOG_HOST_EPHEMERAL_VAULT = '1'
    $resolved = (Get-Command lifelog.exe -CommandType Application).Source
    if ((& $norm (Split-Path $resolved)) -ne (& $norm $dir)) { throw "Bare lifelog did not resolve to standalone dir: $resolved" }
    & lifelog.exe init --path $ws --json | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'init via PATH failed' }
    & lifelog.exe add --path $ws --from 2026-01-01T09:00:00Z --to 2026-01-01T10:00:00Z --text 'win-cli-install-smoke' --json | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'add via PATH failed' }
    $list = & lifelog.exe list --path $ws --json | ConvertFrom-Json
    if (-not (@($list) | Where-Object { $_.description -eq 'win-cli-install-smoke' })) { throw 'installed CLI did not persist record' }
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $installer -From $Assets -Dir $dir | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Re-install failed' }
    if ((@((& $getEntries) | Where-Object { $_ -eq (& $norm $dir) })).Count -ne 1) { throw 'Duplicate PATH entries after re-install' }
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $installer -Uninstall | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Uninstall failed' }
    if ((Test-Path (Join-Path $dir 'lifelog.exe')) -or (Test-Path (Join-Path $dir 'lifelog-host.exe'))) { throw 'Files left after uninstall' }
    if ($withNode -and (Test-Path (Join-Path $dir 'lifelog-cli-node.mjs'))) { throw 'Node bundle left after uninstall' }
    if ((& $getEntries) -contains (& $norm $dir)) { throw 'PATH entry left after uninstall' }
    if (-not ((& $getEntries) -contains (& $norm $sentinel))) { throw 'Sentinel lost during uninstall' }
    if (Test-Path $state) { throw 'Manifest left after uninstall' }
    if (-not (Test-Path (Join-Path $ws 'manifest.json'))) { throw 'Workspace removed by uninstall' }
    Write-Host 'Windows CLI installer smoke passed: dry-run, install, registry PATH resolution, real run, dedup, uninstall.'
} finally {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
        if (-not $savedExists) { $k.DeleteValue('Path', $false) } else { $k.SetValue('Path', $savedRaw, $savedKind) }
    } finally { $k.Dispose() }
    Remove-Item -LiteralPath $qa -Recurse -Force -ErrorAction SilentlyContinue
}
