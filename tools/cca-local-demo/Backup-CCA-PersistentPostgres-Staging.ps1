# Internal-only encrypted backup of CRNETWORK CCA fictional PostgreSQL staging.
# Uses existing CCA public recovery certificate; no changes to CHRiS databases.
param([switch]$UploadOffsite,[switch]$UseRecoveryPort)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$root=Join-Path $env:LOCALAPPDATA 'CRNETWORK-CCA-ManagedPostgres-Staging'
$original=Join-Path $env:LOCALAPPDATA 'CRNETWORK-CCA-Database-Staging'
$cert=Join-Path $original 'backup-keys\recovery-public.pem'
$openssl=Join-Path $env:ProgramFiles 'Git\usr\bin\openssl.exe'
$pgBin='C:\Program Files\PostgreSQL\16\bin'
$remote='cca_backup:CRNETWORK-CCA-Staging-Backups/Managed-Postgres-CCA'
$store=Join-Path $root 'encrypted-backups'
$working=Join-Path $store ('work-'+[Guid]::NewGuid().ToString('N'))
$timestamp=(Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$basename='cca-managed-postgres-'+$timestamp+'-'+([guid]::NewGuid().ToString('N').Substring(0,8))
$publicArchive=Join-Path $store ($basename+'.cms')
$manifest=Join-Path $store ($basename+'.json')
$plaintext=Join-Path $working 'db.dump'
$recipient=[IO.Path]::GetFullPath($cert)
$dpapiPath=Join-Path $root 'protected-credentials\admin.dpapi'
$entropy=[Text.Encoding]::UTF8.GetBytes('CCA managed postgres fictional staging credentials v1')
if(!(Test-Path (Join-Path $root 'status.json')) -or !(Test-Path $dpapiPath) -or
   !(Test-Path $cert) -or !(Test-Path $openssl)) {throw 'CCA_BACKUP_PREREQUISITE_MISSING'}
$status=Get-Content (Join-Path $root 'status.json') -Raw | ConvertFrom-Json
if($status.scope -ne 'FICTIONAL_STAGING_ONLY' -or $status.database -ne 'cca_fictional_services' -or
   $status.host -ne '127.0.0.1' -or $status.port -notin @(55451,55454)) { throw 'CCA_BACKUP_SCOPE_INVALID' }
. (Join-Path $PSScriptRoot 'Confirm-CCA-PersistentPostgresListener.ps1')
. (Join-Path $PSScriptRoot 'Invoke-CCA-BoundedNative.ps1')
$port=[int]$status.port
if($UseRecoveryPort){$port=55454}
[void](Confirm-CcaPersistentPostgresListener (Join-Path $root 'cluster') -Port $port)
if(!(Test-Path $store)){New-Item -ItemType Directory -Path $store -Force | Out-Null}
New-Item -ItemType Directory -Path $working -Force | Out-Null
$plain=$null
$previousConnectTimeout=$env:PGCONNECT_TIMEOUT
try {
 $blob=[IO.File]::ReadAllBytes($dpapiPath)
 $plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 $env:PGCONNECT_TIMEOUT='8'
 $env:PGPASSWORD=[Text.Encoding]::UTF8.GetString($plain)
 try {
  Invoke-CcaBoundedNative (Join-Path $pgBin 'pg_dump.exe') @('-w','-Fc','--lock-wait-timeout=30s','-h','127.0.0.1','-p',"$port",'-U','cca_staging_admin','-d','cca_fictional_services','-f',$plaintext) 300 CCA_PERSISTENT_PG_DUMP
 }finally{
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  [Array]::Clear($plain,0,$plain.Length)
  $plain=$null
 }
 $plaintextHash=(Get-FileHash -LiteralPath $plaintext -Algorithm SHA256).Hash
 Invoke-CcaBoundedNative $openssl @('cms','-encrypt','-binary','-aes-256-gcm','-outform','DER','-in',$plaintext,'-out',$publicArchive,$recipient) 120 CCA_PERSISTENT_BACKUP_ENCRYPTION
 # Validate CMS DER structure without exposing or decrypting document contents.
 Invoke-CcaBoundedNative $openssl @('cms','-cmsout','-inform','DER','-in',$publicArchive,'-noout') 60 CCA_PERSISTENT_CMS_STRUCTURE
 $sha=(Get-FileHash -LiteralPath $publicArchive -Algorithm SHA256).Hash
 [ordered]@{
  schemaVersion=1
  scope='CCA_FICTIONAL_PERSISTENT_STAGING'
  database='cca_fictional_services'
  createdUtc=(Get-Date).ToUniversalTime().ToString('o')
  encryptedFile=([IO.Path]::GetFileName($publicArchive))
  encryption='CMS_AES_256_GCM'
  publicCertificateSource='CCA_STAGING_RECOVERY_PUBLIC'
  archiveSha256=$sha
  sourceDumpSha256=$plaintextHash
  offsiteUploaded=$false
 } | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $manifest -Encoding ASCII
 if($UploadOffsite){
  $rclone=(Get-Command rclone.exe -CommandType Application -ErrorAction Stop).Source
  $remoteOptions=@('--retries','3','--low-level-retries','5','--contimeout','15s','--timeout','40s','--log-level','ERROR')
  Invoke-CcaBoundedNative $rclone (@('copyto',$publicArchive,($remote+'/'+[IO.Path]::GetFileName($publicArchive)))+$remoteOptions) 180 CCA_OFFSITE_ARCHIVE_UPLOAD
  $verifiedCopy=Join-Path $working 'offsite.cms'
  Invoke-CcaBoundedNative $rclone (@('copyto',($remote+'/'+[IO.Path]::GetFileName($publicArchive)),$verifiedCopy)+$remoteOptions) 180 CCA_OFFSITE_ARCHIVE_READBACK
  if((Get-FileHash -LiteralPath $verifiedCopy -Algorithm SHA256).Hash -ne $sha){throw 'CCA_OFFSITE_ARCHIVE_SHA_MISMATCH'}
  $data=Get-Content $manifest -Raw | ConvertFrom-Json
  $data.offsiteUploaded=$true
  $candidateManifest=Join-Path $working ([IO.Path]::GetFileName($manifest))
  $data | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $candidateManifest -Encoding ASCII
  $remoteManifest=$remote+'/'+[IO.Path]::GetFileName($manifest)
  Invoke-CcaBoundedNative $rclone (@('copyto',$candidateManifest,$remoteManifest)+$remoteOptions) 180 CCA_OFFSITE_MANIFEST_UPLOAD
  $verifiedManifest=Join-Path $working 'offsite.json'
  Invoke-CcaBoundedNative $rclone (@('copyto',$remoteManifest,$verifiedManifest)+$remoteOptions) 180 CCA_OFFSITE_MANIFEST_READBACK
  if((Get-FileHash -LiteralPath $candidateManifest).Hash -ne (Get-FileHash -LiteralPath $verifiedManifest).Hash){throw 'CCA_OFFSITE_MANIFEST_SHA_MISMATCH'}
  Copy-Item -LiteralPath $candidateManifest -Destination $manifest -Force
 }
 Write-Output ('PASS: CCA persistent staging encrypted PostgreSQL backup verified. OFFSITE='+[bool]$UploadOffsite)
 Write-Output ('ARCHIVE='+[IO.Path]::GetFileName($publicArchive))
 Write-Output ('MANIFEST='+[IO.Path]::GetFileName($manifest))
 Write-Output 'NOTE: This does not prove recovery-key decryption or isolated restore; a separate restore test remains mandatory.'
}finally{
 if($null -ne $plain){[Array]::Clear($plain,0,$plain.Length)}
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 if($null -eq $previousConnectTimeout){Remove-Item Env:PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue}
 else{$env:PGCONNECT_TIMEOUT=$previousConnectTimeout}
 Remove-Item -LiteralPath $working -Recurse -Force -ErrorAction SilentlyContinue
}
