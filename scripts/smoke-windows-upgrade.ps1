# Disposable hosted Windows runner only. The current installer must already
# have passed its clean install and uninstall smoke.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This upgrade smoke is limited to disposable Windows GitHub runners.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installed = Join-Path $env:LOCALAPPDATA 'LifeLog/timeflow-desktop.exe'
$current = "src-tauri/target/release/bundle/nsis/LifeLog_${version}_x64-setup.exe"
$qa = Join-Path $env:RUNNER_TEMP ('lifelog-upgrade-' + [guid]::NewGuid())
$root = Join-Path $qa 'synthetic'
New-Item -ItemType Directory -Force $root, $env:QA_OUTPUT | Out-Null

function Get-PreviousArtifact([string]$name, [string]$expected) {
    gh release download v0.4.1 --repo King-ty/LifeLog --pattern $name --dir $qa
    if ($LASTEXITCODE -ne 0) { throw "Could not obtain $name" }
    $file = Join-Path $qa $name
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expected) {
        throw "Unexpected digest for $name"
    }
    return $file
}
function Install-App([string]$installer, [string]$expected) {
    $setup = Start-Process -FilePath (Resolve-Path $installer).Path -ArgumentList '/S' -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "NSIS exited with $($setup.ExitCode)" }
    if ((Get-Item $installed).VersionInfo.ProductVersion -ne $expected) {
        throw "Installed application does not match $expected"
    }
}
function Invoke-PreviousCli {
    & $oldCli --path $root --timezone Asia/Shanghai @args --json | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the old workspace' }
}

try {
    $previous = Get-PreviousArtifact 'LifeLog_0.4.1_x64-setup.exe' '1c6f1372edd7ba1a743fa5720b9033fb459b5e2c9bbfd07fd611213fac0080e8'
    $oldCli = Get-PreviousArtifact 'timeflow-windows-x64.exe' '1a500381056cd1ec47575adf12fcf8c22851f82e7a12cc7fdf4b7a16edc84101'
    Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:TIMEFLOW_DESKTOP_SMOKE -ErrorAction SilentlyContinue
    $env:TIMEFLOW_DIR = $root
    Install-App $previous '0.4.1'
    $app = Start-Process -FilePath $installed -PassThru
    try {
        $deadline = (Get-Date).AddSeconds(60)
        do {
            Start-Sleep -Milliseconds 500
            $app.Refresh()
            if ($app.HasExited) { throw 'Previous release exited during initialization' }
            $ready = $app.MainWindowHandle -ne 0 -and (Test-Path (Join-Path $root 'manifest.json')) -and (Test-Path (Join-Path $root '.timeflow-local/state.json'))
        } until ($ready -or (Get-Date) -gt $deadline)
        if (-not $ready) { throw 'v0.4.1 could not initialize its workspace' }
    } finally {
        if (-not $app.HasExited) { Stop-Process -Id $app.Id }
        $app.WaitForExit(10000) | Out-Null
    }

    # Two IDs in separate legacy files become one UTC day in the preceding month.
    Invoke-PreviousCli add --text 'Synthetic 一' --from '2025-02-01T06:10' --to '2025-02-01T06:25'
    Invoke-PreviousCli add --text 'Synthetic 二' --from '2025-02-01T06:30' --to '2025-02-01T06:45'
    Invoke-PreviousCli note add --date '2025-02-01' --text 'Synthetic 随记'
    Invoke-PreviousCli start --text 'Synthetic active'
    Install-App $current $version
    node scripts/smoke-windows-upgrade.mjs "$installed" "$qa"
    if ($LASTEXITCODE -ne 0) { throw 'In-place upgrade checks failed' }
    [ordered]@{
        passed = $true
        from = '0.4.1'
        to = $version
        workspacePreserved = $true
        entriesPreserved = 3
        runningTimerPreserved = $true
        notesPreserved = 1
        declinedBeforeApproval = $true
        restarted = $true
    } | ConvertTo-Json | Set-Content (Join-Path $env:QA_OUTPUT 'upgrade-release.json') -Encoding utf8
} finally {
    Remove-Item Env:TIMEFLOW_DIR -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $qa -Recurse -Force -ErrorAction SilentlyContinue
}
