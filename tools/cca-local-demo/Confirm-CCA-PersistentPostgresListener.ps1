function Confirm-CcaPersistentPostgresListener {
 param([Parameter(Mandatory)][string]$Cluster,[ValidateSet(55451,55454)][int]$Port=55451,[switch]$AllowAbsent)

 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop |
  Where-Object {$_.LocalPort -eq $Port -and $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::')})
 if(!$listeners.Count){
  if($AllowAbsent){return $false}
  throw 'CCA_PERSISTENT_POSTGRES_LISTENER_MISSING'
 }
 $pidFile=Join-Path $Cluster 'postmaster.pid'
 if(!(Test-Path -LiteralPath $pidFile -PathType Leaf)){
  throw 'CCA_PERSISTENT_POSTGRES_PORT_OWNERSHIP_UNVERIFIED'
 }
 $clusterPid=0
 $firstLine=[string](Get-Content -LiteralPath $pidFile -TotalCount 1 -ErrorAction Stop)
 if(![int]::TryParse($firstLine,[ref]$clusterPid) -or $clusterPid -le 0){
  throw 'CCA_PERSISTENT_POSTGRES_PORT_OWNERSHIP_UNVERIFIED'
 }
 foreach($listener in $listeners){
  if($listener.OwningProcess -ne $clusterPid -or $listener.LocalAddress -ne '127.0.0.1'){
   throw 'CCA_PERSISTENT_POSTGRES_PORT_OWNERSHIP_UNVERIFIED'
  }
 }
 $process=Get-Process -Id $clusterPid -ErrorAction Stop
 if($process.ProcessName -ne 'postgres'){
  throw 'CCA_PERSISTENT_POSTGRES_PORT_OWNERSHIP_UNVERIFIED'
 }
 return $true
}
