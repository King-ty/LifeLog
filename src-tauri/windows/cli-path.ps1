# Manage the current user's Path for LifeLog's bundled/standalone CLI.
# Reads/writes HKCU\Environment directly (preserving unexpanded entries and
# REG_EXPAND_SZ), normalizes entries for dedup, and broadcasts WM_SETTINGCHANGE.
# Usage: cli-path.ps1 -Action add|remove|check [-Dir PATH] [-SkipBroadcast]
# -Dir may instead come from $env:LIFELOG_CLI_DIR (avoids command-line quoting).
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('add', 'remove', 'check')][string]$Action,
    [string]$Dir = $env:LIFELOG_CLI_DIR,
    [switch]$SkipBroadcast
)
$ErrorActionPreference = 'Stop'
function Normalize-Entry([string]$entry) {
    $trimmed = $entry.Trim().Trim('"').TrimEnd('\', '/')
    return $trimmed.ToLowerInvariant()
}
if ([string]::IsNullOrWhiteSpace($Dir)) { throw 'Target directory is required' }
$full = [System.IO.Path]::GetFullPath($Dir.Trim().Trim('"')).TrimEnd('\', '/')
$norm = Normalize-Entry $full
if ($Action -eq 'add' -and -not [System.IO.Path]::IsPathRooted($full)) {
    throw "Target directory must be absolute: $full"
}
$base = [Microsoft.Win32.Registry]::CurrentUser
$key = $base.OpenSubKey('Environment', $true)
if ($null -eq $key) { $key = $base.CreateSubKey('Environment') }
try {
    $exists = $key.GetValueNames() -contains 'Path'
    $raw = if ($exists) { [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } else { '' }
    $kind = if ($exists) { $key.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
    if ($kind -eq [Microsoft.Win32.RegistryValueKind]::String -and $raw.Contains('%')) {
        $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    }
    $entries = @()
    if (-not [string]::IsNullOrEmpty($raw)) {
        foreach ($piece in $raw.Split(';')) {
            $t = $piece.Trim()
            if ($t.Length -gt 0) { $entries += $t }
        }
    }
    $matched = $false
    foreach ($e in $entries) {
        $n = Normalize-Entry $e
        if ($n -eq $norm) { $matched = $true }
    }
    if ($Action -eq 'check') {
        if ($matched) { exit 0 } else { exit 1 }
    }
    if ($Action -eq 'add') {
        if ($matched) { exit 0 }
        $entries += $full
    } else {
        if (-not $matched) { exit 0 }
        $entries = @($entries | Where-Object { (Normalize-Entry $_) -ne $norm })
    }
    $next = ($entries -join ';')
    if ($next.Contains('%')) { $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString }
    if ($next.Length -gt 32000) { throw 'User Path would exceed registry limits; refusing to write' }
    $key.SetValue('Path', $next, $kind)
    $key.Flush()
} finally {
    $key.Dispose()
}
if (-not $SkipBroadcast) {
    try {
        if (-not ('LifelogEnvBroadcast' -as [type])) {
            Add-Type -Namespace '' -Name 'LifelogEnvBroadcast' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint flags, uint timeout, out System.UIntPtr result);
'@
        }
        $res = [System.UIntPtr]::Zero
        [void][LifelogEnvBroadcast]::SendMessageTimeout([System.IntPtr]0xffff, 0x1a, [System.UIntPtr]::Zero, 'Environment', 0x2, 3000, [ref]$res)
    } catch {
        # Open terminals/explorers may need restart; never fail install on broadcast.
        Write-Verbose "Environment broadcast skipped: $_"
    }
}
exit 0
