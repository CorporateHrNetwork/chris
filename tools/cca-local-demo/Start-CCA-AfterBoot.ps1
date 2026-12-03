# Private fictional CCA staging only; run as Windows DPAPI owner.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'CRNETWORK-CCA-ManagedPostgres-Staging'
$metaPath = Join-Path $root 'status.json'
$webRoot = Join-Path $env:LOCALAPPDATA 'CRNetwork-CCA-Stage4D-Recovered'
$launcher = Join-Path $PSScriptRoot 'Start-CCA-Staging.ps1'
$pgCtl = 'C:\Program Files\PostgreSQL\16\bin\pg_ctl.exe'
$pgReady = 'C:\Program Files\PostgreSQL\16\bin\pg_isready.exe'
. (Join-Path $PSScriptRoot 'Confirm-CCA-PersistentPostgresListener.ps1')
. (Join-Path $PSScriptRoot 'Invoke-CCA-BoundedNative.ps1')
$cluster = Join-Path $root 'cluster'
if (!(Test-Path $metaPath) -or !(Test-Path $launcher) -or !(Test-Path $pgCtl)) {throw 'CCA_AUTOSTART_PREREQUISITES_MISSING'}
$m = Get-Content $metaPath -Raw | ConvertFrom-Json
if ($m.scope -ne 'FICTIONAL_STAGING_ONLY' -or $m.database -ne 'cca_fictional_services' -or $m.host -ne '127.0.0.1' -or $m.port -notin @(55451,55454)) {throw 'CCA_AUTOSTART_SCOPE_INVALID'}
$port=[int]$m.port
if (!(Confirm-CcaPersistentPostgresListener $cluster -Port $port -AllowAbsent)) {
  Invoke-CcaBoundedNative $pgCtl @('-D',$cluster,'-l',(Join-Path $root 'postgres.log'),'-o',"-p $port -h 127.0.0.1",'-w','-t','20','start') 30 CCA_AUTOSTART_POSTGRES
}
& $pgReady -h 127.0.0.1 -p $port -t 3 | Out-Null
if ($LASTEXITCODE -ne 0) {throw 'CCA_AUTOSTART_POSTGRES_NOT_READY'}
[void](Confirm-CcaPersistentPostgresListener $cluster -Port $port)
try {
  $w = Invoke-WebRequest 'http://127.0.0.2:4184/' -UseBasicParsing -TimeoutSec 3
  if ($w.StatusCode -eq 200) { Write-Output 'PASS: CCA staging web already online'; exit 0 }
} catch { }
$active = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'runStaging\.js' })
if ($active.Count -ne 0) {throw 'CCA_AUTOSTART_STAGING_PROCESS_EXISTS'}
$lock = Join-Path $webRoot 'host-security\writer.lock'
if (Test-Path $lock) {
  $item = Get-Item -LiteralPath $lock
  if (!$item.PSIsContainer -or $item.CreationTime -gt (Get-Date).AddMinutes(-2)) {throw 'CCA_AUTOSTART_LOCK_NOT_STALE'}
  $new = 'writer.lock.stale-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  Rename-Item -LiteralPath $lock -NewName $new -ErrorAction Stop
  Write-Output ('PRESERVED_STALE_LOCK=' + $new)
}
Write-Output 'Starting CCA private recovered web server on 127.0.0.2:4184'
& $launcher -UseRecoveredVault -UsePersistentPostgres
if ($LASTEXITCODE -ne 0) {throw 'CCA_AUTOSTART_STAGING_EXITED'}