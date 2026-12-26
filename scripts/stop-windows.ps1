
param(
  [Parameter(Mandatory = $true)][string]$ProjectRoot,
  [Parameter(Mandatory = $true)][string]$PidFile
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = [IO.Path]::GetFullPath($ProjectRoot)
$launcherPath = [IO.Path]::GetFullPath(
  (Join-Path $ProjectRoot 'scripts\launcher.mjs')
)
$serverPath = [IO.Path]::GetFullPath(
  (Join-Path $ProjectRoot 'scripts\server.mjs')
)

function Get-ProcessById([int]$Id) {
  Get-CimInstance Win32_Process -Filter "ProcessId = $Id" -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $PidFile)) {
  Write-Host 'PID file not found. Nothing to stop.'
  exit 0
}

$rawPid = (Get-Content -LiteralPath $PidFile -Raw).Trim()
$launcherPid = 0

if (-not [int]::TryParse($rawPid, [ref]$launcherPid) -or $launcherPid -le 0) {
  Write-Host 'Invalid PID file. No processes were stopped.'
  exit 2
}

$launcher = Get-ProcessById $launcherPid

if ($null -eq $launcher) {
  Remove-Item -LiteralPath $PidFile -Force
  Write-Host 'Launcher already stopped.'
  exit 0
}

$isCorrectLauncher = (
  $launcher.Name -ieq 'node.exe' -and
  $launcher.CommandLine.IndexOf(
    $launcherPath,
    [StringComparison]::OrdinalIgnoreCase
  ) -ge 0
)

if (-not $isCorrectLauncher) {
  Write-Host 'PID does not belong to English Trainer. Nothing was stopped.'
  exit 2
}

# Find only the server belonging to this project.
$serverProcesses = @(
  Get-CimInstance Win32_Process |
    Where-Object {
      $_.Name -ieq 'node.exe' -and
      $_.CommandLine -and
      $_.CommandLine.IndexOf(
        $serverPath,
        [StringComparison]::OrdinalIgnoreCase
      ) -ge 0
    }
)

# Stop the application server first.
foreach ($server in $serverProcesses) {
  try {
    Stop-Process -Id $server.ProcessId -Force -ErrorAction Stop
  }
  catch {
    Write-Host "Could not stop server PID $($server.ProcessId): $($_.Exception.Message)"
  }
}

# Stop the verified launcher.
try {
  Stop-Process -Id $launcherPid -Force -ErrorAction Stop
}
catch {
  Write-Host "Could not stop launcher: $($_.Exception.Message)"
}

Start-Sleep -Milliseconds 1000

$remainingLauncher = Get-ProcessById $launcherPid

$remainingServers = @(
  Get-CimInstance Win32_Process |
    Where-Object {
      $_.Name -ieq 'node.exe' -and
      $_.CommandLine -and
      $_.CommandLine.IndexOf(
        $serverPath,
        [StringComparison]::OrdinalIgnoreCase
      ) -ge 0
    }
)

if ($null -eq $remainingLauncher -and $remainingServers.Count -eq 0) {
  Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  Write-Host 'English Trainer processes stopped successfully.'
}
else {
  Write-Host 'WARNING: Some English Trainer processes are still running.'
  if ($null -ne $remainingLauncher) {
    Write-Host "Launcher PID: $launcherPid"
  }
  foreach ($server in $remainingServers) {
    Write-Host "Server PID: $($server.ProcessId)"
  }
  exit 1
}

# Check whether port 4173 has been released.
$listener = Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue

if ($listener) {
  Write-Host 'WARNING: Port 4173 is still occupied by another process.'
  $listener | Select-Object LocalAddress, LocalPort, OwningProcess | Format-Table
  exit 1
}

Write-Host 'Port 4173 released. English Trainer stopped.'
exit 0
