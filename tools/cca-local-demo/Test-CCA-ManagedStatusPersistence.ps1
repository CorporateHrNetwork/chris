# Regression test. Uses an isolated temporary fixture and never touches installed status.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Set-CCA-ManagedPostgresStatus.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('cca status '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
try {
 $file=Join-Path $root 'status.json'
 $label="staging $([char]0x00e9)"
 $sample='{"scope":"FICTIONAL_STAGING_ONLY","host":"127.0.0.1","database":"cca_fictional_services","port":55451,"keep":{"enabled":true,"label":"LABEL"}}'.Replace('LABEL',$label)
 [IO.File]::WriteAllText($file,$sample,[Text.UTF8Encoding]::new($false))
 $written=Update-CcaManagedStatus $file 55454 $false
 if([IO.File]::ReadAllText($written.BackupFile) -cne $sample){throw 'ORIGINAL_BACKUP_DIFFERS'}
 $bytes=[IO.File]::ReadAllBytes($file)
 if($bytes[0] -ne 123){throw 'UNEXPECTED_UTF8_BOM'}
 $status=[IO.File]::ReadAllText($file) | ConvertFrom-Json
 if($status.port -ne 55454 -or $status.keep.label -cne $label -or !$status.keep.enabled -or $status.lastIsolatedOffsiteRestoreUtc){
  throw 'STATUS_FIELDS_INCORRECT'
 }
 $recorded=Update-CcaManagedStatus $file 55454 $true
 if(!(Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).lastIsolatedOffsiteRestoreUtc){throw 'RESTORE_EVIDENCE_MISSING'}
 if((Get-Content -LiteralPath $recorded.BackupFile -Raw | ConvertFrom-Json).lastIsolatedOffsiteRestoreUtc){throw 'RESTORE_BACKUP_CHANGED'}
 [IO.File]::WriteAllText($file,$sample.Replace('FICTIONAL_STAGING_ONLY','UNEXPECTED'))
 $hash=(Get-FileHash -LiteralPath $file).Hash
 try {Update-CcaManagedStatus $file 55454 $false;throw 'INVALID_SCOPE_ACCEPTED'}
 catch {if($_.Exception.Message -ne 'CCA_STATUS_SCOPE_INVALID'){throw}}
 if((Get-FileHash -LiteralPath $file).Hash -ne $hash){throw 'INVALID_SCOPE_MODIFIED'}
 'PASS: atomic replace, exact previous bytes, BOM-free JSON, restore evidence, scope rejection'
}finally {Remove-Item -LiteralPath $root -Recurse -Force}
