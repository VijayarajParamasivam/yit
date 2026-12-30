# media-buttons.ps1 <title part> [next|prev|pause|play|toggle]: show, and press, the Windows media buttons of the player whose song title matches
param([string]$title, [string]$press, [int]$times = 1)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$as=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op,$type){ $t=$as.MakeGenericMethod($type).Invoke($null,@($op)); $null=$t.Wait(5000); $t.Result }
$mgr=Wait-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
foreach($s in $mgr.GetSessions()){
  $p=Wait-Op ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if($title -and $p.Title -notlike "*$title*"){ continue }
  $i=$s.GetPlaybackInfo(); $c=$i.Controls
  "$($s.SourceAppUserModelId) | $($p.Title) | $($i.PlaybackStatus) | pause:$($c.IsPauseEnabled) play:$($c.IsPlayEnabled) next:$($c.IsNextEnabled) prev:$($c.IsPreviousEnabled)"
  for($n=0; $press -and $n -lt $times; $n++){
    if($n){ Start-Sleep -Milliseconds 350 }
    $op=switch($press){ 'next'{$s.TrySkipNextAsync()} 'prev'{$s.TrySkipPreviousAsync()} 'pause'{$s.TryPauseAsync()} 'play'{$s.TryPlayAsync()} 'toggle'{$s.TryTogglePlayPauseAsync()} }
    "pressed ${press}: " + (Wait-Op $op ([bool]))
  }
}
