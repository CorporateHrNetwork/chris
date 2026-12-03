# Compatible with Windows PowerShell 5.1 and the Node staging reader.
param(
 [ValidateSet(55454)][int]$Port=55454,
 [switch]$RecordVerifiedOffsiteRestore
)
$ErrorActionPreference='Stop'

function Update-CcaManagedStatus([string]$StatusPath,[int]$Port,[bool]$RecordRestore) {
 $target=Get-Item -LiteralPath $StatusPath -ErrorAction Stop
 if($target.PSIsContainer -or $target.Name -ne 'status.json' -or
    ($target.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ($target.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint)){
  throw 'CCA_STATUS_PATH_INVALID'
 }
 $path=[IO.Path]::GetFullPath($target.FullName)
 $directory=[IO.Path]::GetDirectoryName($path)
 $status=Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
 if($status.scope -ne 'FICTIONAL_STAGING_ONLY' -or $status.host -ne '127.0.0.1' -or
    $status.database -ne 'cca_fictional_services' -or $status.port -notin @(55451,55454) -or
    $Port -ne 55454){throw 'CCA_STATUS_SCOPE_INVALID'}
 if($RecordRestore -and $status.port -ne $Port){throw 'CCA_RESTORE_STATUS_PORT_MISMATCH'}
 $status.port=$Port
 if($RecordRestore){
  $status | Add-Member -NotePropertyName lastIsolatedOffsiteRestoreUtc -NotePropertyValue ([datetimeoffset]::UtcNow.ToString('o')) -Force
 }
 $token=[guid]::NewGuid().ToString('N')
 $temporary=[IO.Path]::GetFullPath((Join-Path $directory "status-$token.tmp"))
 $backup=[IO.Path]::GetFullPath((Join-Path $directory "status-$token.before.json"))
 $encoding=[Text.UTF8Encoding]::new($false)
 $bytes=$encoding.GetBytes(($status | ConvertTo-Json -Depth 20))
 $originalHash=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
 try {
  $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
  # PS 5.1 can bind a null string argument as an empty path. Supply a
  # real sibling backup path and let File.Replace preserve the previous file.
  [IO.File]::Replace($temporary,$path,$backup)
  $saved=Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
  if($saved.port -ne $Port -or (Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $originalHash){
   throw 'CCA_STATUS_REPLACEMENT_VERIFICATION_FAILED'
  }
  [pscustomobject]@{StatusFile=$path;BackupFile=$backup;Port=$saved.port}
 }finally{
  if([IO.File]::Exists($temporary)){[IO.File]::Delete($temporary)}
 }
}

if($MyInvocation.InvocationName -ne '.'){
 $root=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'CRNETWORK-CCA-ManagedPostgres-Staging'
 Update-CcaManagedStatus (Join-Path $root 'status.json') $Port ([bool]$RecordVerifiedOffsiteRestore)
}
