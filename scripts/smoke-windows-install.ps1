$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This install smoke is limited to disposable Windows GitHub runners.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installer = (Resolve-Path "src-tauri/target/release/bundle/nsis/LifeLog_${version}_x64-setup.exe").Path
$installed = Join-Path $env:LOCALAPPDATA 'LifeLog/timeflow-desktop.exe'
$root = Join-Path $env:RUNNER_TEMP ('lifelog-release-qa-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force $root, $env:QA_OUTPUT | Out-Null
$setup = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "Installer exited with $($setup.ExitCode)" }
if (-not (Test-Path $installed)) { throw 'Installed executable not found' }
$fileVersion = (Get-Item $installed).VersionInfo.ProductVersion
if ($fileVersion -ne $version) { throw "Wrong installed version: $fileVersion" }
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
    $cli = "outputs/releases/$version/cli/timeflow-windows-x64.exe"
    & $cli --path $root doctor --json
    if ($LASTEXITCODE -ne 0) { throw 'Installed workspace failed doctor' }
    [ordered]@{
        passed = $true
        version = $version
        installerExitCode = $setup.ExitCode
        releaseWindowCreated = $true
        workspaceInitialized = $true
        os = (Get-CimInstance Win32_OperatingSystem).Caption
        arch = $env:PROCESSOR_ARCHITECTURE
        installerSha256 = (Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant()
        limits = 'Initial install and startup only; notification banners, upgrade and sleep not checked.'
    } | ConvertTo-Json | Set-Content (Join-Path $env:QA_OUTPUT 'installed-release.json') -Encoding utf8
} finally {
    # The workspace is disposable, empty of user records; terminate only this PID.
    $app.Refresh()
    if (-not $app.HasExited) { Stop-Process -Id $app.Id }
    Remove-Item Env:TIMEFLOW_DIR -ErrorAction SilentlyContinue
}
