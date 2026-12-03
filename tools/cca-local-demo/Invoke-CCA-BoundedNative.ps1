# Windows PowerShell 5.1 native execution with a deadline for the exact child.
function Invoke-CcaBoundedNative {
 param(
  [Parameter(Mandatory)][string]$FilePath,
  [Parameter(Mandatory)][string[]]$ArgumentList,
  [Parameter(Mandatory)][ValidateRange(1,3600)][int]$TimeoutSeconds,
  [Parameter(Mandatory)][ValidatePattern('^CCA_[A-Z_]+$')][string]$Stage
 )

 $start=[Diagnostics.ProcessStartInfo]::new()
 $start.FileName=$FilePath
 # Windows CRT quoting: double backslashes before quotes and before the closing quote.
 $start.Arguments=($ArgumentList | ForEach-Object {
  '"' + ($_ -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
 }) -join ' '
 $start.UseShellExecute=$false
 $start.CreateNoWindow=$true
 $start.RedirectStandardOutput=$true
 $start.RedirectStandardError=$true
 $child=[Diagnostics.Process]::new()
 $child.StartInfo=$start
 try {
  try {
   if(!$child.Start()){throw 'START_RETURNED_FALSE'}
  }catch{throw "${Stage}_START_FAILED"}
  # Drain both streams without returning native output or credentials to task logs.
  $stdout=$child.StandardOutput.ReadToEndAsync()
  $stderr=$child.StandardError.ReadToEndAsync()
  if(!$child.WaitForExit($TimeoutSeconds*1000)){
   try {if(!$child.HasExited){$child.Kill()}}
   catch {if(!$child.HasExited){throw "${Stage}_CANCELLATION_FAILED"}}
   if(!$child.WaitForExit(5000)){throw "${Stage}_CANCELLATION_FAILED"}
   throw "${Stage}_TIMEOUT"
  }
  if($child.ExitCode -ne 0){throw "${Stage}_FAILED (exit $($child.ExitCode))"}
 }finally{$child.Dispose()}
}
