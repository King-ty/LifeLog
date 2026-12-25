param(
    [Parameter(Mandatory = $true)][string]$PreviousInstaller,
    [Parameter(Mandatory = $true)][string]$CurrentInstaller
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This upgrade smoke is limited to disposable Windows GitHub runners.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installed = Join-Path $env:LOCALAPPDATA 'LifeLog/timeflow-desktop.exe'
$cli = "outputs/releases/$version/cli/timeflow-windows-x64.exe"
$root = Join-Path $env:RUNNER_TEMP ('lifelog-upgrade-qa-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force $root, $env:QA_OUTPUT | Out-Null

function Install-App([string]$installer, [string]$expectVersion) {
    $setup = Start-Process -FilePath (Resolve-Path $installer).Path -ArgumentList '/S' -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Installer $installer exited with $($setup.ExitCode)" }
    if (-not (Test-Path $installed)) { throw 'Installed executable not found' }
    $actual = (Get-Item $installed).VersionInfo.ProductVersion
    if ($expectVersion -and $actual -ne $expectVersion) {
        throw "Expected installed version $expectVersion, got $actual"
    }
    return $actual
}

function Start-AndInitialize {
    $env:TIMEFLOW_DIR = $root
    Remove-Item Env:TIMEFLOW_DESKTOP_SMOKE -ErrorAction SilentlyContinue
    $app = Start-Process -FilePath $installed -PassThru
    try {
        $deadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $deadline) {
            $app.Refresh()
            if ($app.HasExited) { throw "App exited unexpectedly: $($app.ExitCode)" }
            if ((Test-Path (Join-Path $root 'manifest.json')) -and $app.MainWindowHandle -ne 0) { break }
            Start-Sleep -Milliseconds 300
        }
        if (-not (Test-Path (Join-Path $root 'manifest.json')) -or $app.MainWindowHandle -eq 0) {
            throw 'Window or workspace did not appear'
        }
    } finally {
        $app.Refresh()
        if (-not $app.HasExited) { Stop-Process -Id $app.Id }
        $app.WaitForExit(10000) | Out-Null
        Remove-Item Env:TIMEFLOW_DIR -ErrorAction SilentlyContinue
    }
}

$previousVersion = Install-App $PreviousInstaller $null
Start-AndInitialize

# Seed synthetic records with the CLI, then capture identity before upgrading.
& $cli --path $root add --text 'Windows 升级前记录' --from '2026-09-18T09:00:00+08:00' --to '2026-09-18T10:00:00+08:00' --json | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seeding entry failed' }
& $cli --path $root note add --text 'Windows 升级前随记' --json | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Seeding note failed' }

$manifestBefore = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$entriesBefore = @(& $cli --path $root list --json | ConvertFrom-Json)

$currentVersion = Install-App $CurrentInstaller $version
Start-AndInitialize

$manifestAfter = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$entriesAfter = @(& $cli --path $root list --json | ConvertFrom-Json)
& $cli --path $root doctor --json | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Upgraded workspace failed doctor' }

if ($manifestBefore.workspaceId -ne $manifestAfter.workspaceId) {
    throw 'workspaceId changed across upgrade'
}
$beforeIds = @($entriesBefore | ForEach-Object { $_.id } | Sort-Object)
$afterIds = @($entriesAfter | ForEach-Object { $_.id } | Sort-Object)
if (($beforeIds -join ',') -ne ($afterIds -join ',')) {
    throw "Entry IDs changed across upgrade: $($beforeIds -join ',') -> $($afterIds -join ',')"
}

[ordered]@{
    passed = $true
    from = $previousVersion
    to = $currentVersion
    workspacePreserved = $true
    entriesPreserved = $afterIds.Count
    limits = 'Silent in-place upgrade only; notification permissions and sleep not checked.'
} | ConvertTo-Json | Set-Content (Join-Path $env:QA_OUTPUT 'upgrade-release.json') -Encoding utf8
