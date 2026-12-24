import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { settings } from './config/settings.js';
import { codexEnvironment } from './platforms/codex/account.js';

const script = String.raw`
$ErrorActionPreference='Stop'
$pkg=Get-AppxPackage OpenAI.Codex | Select-Object -First 1
$exe=Join-Path $pkg.InstallLocation 'app\ChatGPT.exe'
if(!(Test-Path -LiteralPath $exe)){throw 'missing'}
$session=(Get-Process -Id $PID).SessionId
function Get-PrimaryDesktop {
  $all=Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe' OR Name='codex.exe'" | Where-Object SessionId -eq $session
  $roots=@($all | Where-Object {
    $_.Name -eq 'ChatGPT.exe' -and $_.CommandLine -notmatch '--type=|--user-data-dir'
  })
  if(!$roots.Count){return}
  if($roots.Count -ne 1 -or $roots[0].ExecutablePath -ne $exe){throw 'ambiguous'}
  $root=$roots[0]
  $parents=@($root.ProcessId)+@($all | Where-Object ParentProcessId -eq $root.ProcessId | ForEach-Object ProcessId)
  $service=$all | Where-Object { $_.Name -eq 'codex.exe' -and $_.ParentProcessId -in $parents -and $_.CommandLine -match ' app-server ' -and $_.CommandLine.TrimEnd('"').EndsWith(' '+$env:CODEX_HOME,[StringComparison]::OrdinalIgnoreCase) }
  $proc=Get-Process -Id $root.ProcessId -ErrorAction SilentlyContinue
  if(!$proc){return}
  [pscustomobject]@{Process=$proc;Children=@($all | Where-Object { $_.ParentProcessId -in $parents -and $_.ProcessId -ne $root.ProcessId } | ForEach-Object ProcessId);Matched=[bool]$service;Visible=($proc.MainWindowHandle -ne 0);Key=("$($proc.Id)-$($proc.StartTime.Ticks)")}
}
$old=Get-PrimaryDesktop
if($env:BOT_ACTION -eq 'inspect'){
  if($old){ "$($old.Key) matched=$($old.Matched) visible=$($old.Visible) responding=$($old.Process.Responding)" }else{'closed'}
  exit
}
if($env:BOT_ACTION -eq 'focus'){
  if($old.Matched -and $old.Visible -and (New-Object -ComObject WScript.Shell).AppActivate([int]$old.Process.Id)){'focused'}
  exit
}
if($env:BOT_ACTION -ne 'restart'){throw 'action'}
# Resolve the registered Windows application before closing anything.
$app=(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').ParseName($pkg.PackageFamilyName+'!App')
if(!$app -or $app.Name -ne 'ChatGPT'){throw 'registration'}
function Test-StillHung($snapshot) {
  if(!$snapshot.Visible -or $snapshot.Process.Responding){return $false}
  Start-Sleep -Seconds 3
  $again=Get-PrimaryDesktop
  return ($again.Key -eq $snapshot.Key -and $again.Matched -and $again.Visible -and !$again.Process.Responding)
}
if($old){
  if(!$old.Matched){'unverified';exit}
  if($env:BOT_CONFIRMED){
    $parts=$env:BOT_CONFIRMED.Split(':')
    if($parts.Length -ne 2 -or $old.Key -ne $parts[1]){'changed';exit}
    if($parts[0] -eq 'hung'){
      if(!(Test-StillHung $old)){'changed';exit}
    }elseif($parts[0] -ne 'tray' -or $old.Visible){'changed';exit}
    $old.Process.Kill()
  }elseif(Test-StillHung $old){
    "hung:$($old.Key)"
    exit
  }elseif($old.Visible -and !$old.Process.HasExited){
    if(!$old.Process.CloseMainWindow()){'blocked';exit}
  }
  if(!$old.Process.WaitForExit(10000)){
    $remaining=Get-PrimaryDesktop
    if($remaining -and $remaining.Key -eq $old.Key){
      if(!$remaining.Visible){"tray:$($remaining.Key)"}elseif(Test-StillHung $remaining){"hung:$($remaining.Key)"}else{'blocked'}
      exit
    }
  }
  if($old.Children.Count){
    Wait-Process -Id $old.Children -Timeout 10 -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 3
}
$timer=[Diagnostics.Stopwatch]::StartNew()
$attempts=0
$lastLaunch=-30
$healthySince=0
$key=''
while($timer.Elapsed.TotalSeconds -lt 85){
  $new=Get-PrimaryDesktop
  $now=$timer.Elapsed.TotalSeconds
  if(!$new -and $attempts -lt 2 -and ($now-$lastLaunch) -ge 25){
    $app.InvokeVerb()
    $attempts++
    $lastLaunch=$now
  }
  if($new.Matched -and $new.Visible -and $new.Key -ne $old.Key){
    if(Test-StillHung $new){"hung:$($new.Key)";exit}
    if($new.Process.Responding){
      if($new.Key -ne $key){$key=$new.Key;$healthySince=$now}
      if(($now-$healthySince) -ge 20){"opened:$key";exit}
    }else{$key=''}
  }else{$key=''}
  Start-Sleep -Milliseconds 1500
}
'timeout'
`;
export async function desktopAction(action: 'focus' | 'restart' | 'inspect', confirmed = '') {
  const env = codexEnvironment(resolve(settings.codex.projectHome));
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const { stdout } = await promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 150000,
      env: { ...env, BOT_ACTION: action, BOT_CONFIRMED: confirmed },
    },
  );
  return stdout.trim();
}
export const focusMain = async () => (await desktopAction('focus')) === 'focused';
export const restartMain = (confirmed = '') => desktopAction('restart', confirmed);
