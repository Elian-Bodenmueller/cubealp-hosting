$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$python=Join-Path $root 'venv\Scripts\pythonw.exe'
$script=Join-Path $root 'reader_client.py'
if(-not (Test-Path -LiteralPath $python)){throw 'Prepare the reader virtual environment first'}
$account=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$action=New-ScheduledTaskAction -Execute $python -Argument ('"'+$script+'"') -WorkingDirectory $root
$principal=New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$triggers=@((New-ScheduledTaskTrigger -AtLogOn -User $account),(New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2)))
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'CubeAlp Reader' -Action $action -Principal $principal -Trigger $triggers -Settings $settings -Description 'Read-only CubeAlp discovery. Preferred PC / laptop fallback; shared SSH lease; pauses on Reddit verification.' -Force|Out-Null
@"
@echo off
"$root\venv\Scripts\python.exe" "$script" --setup-browser
pause
"@ | Set-Content -LiteralPath (Join-Path $root 'Verify Reddit.cmd') -Encoding ASCII
@"
@echo off
"$root\venv\Scripts\python.exe" "$script" --resume
schtasks /Run /TN "CubeAlp Reader"
pause
"@ | Set-Content -LiteralPath (Join-Path $root 'Resume reader.cmd') -Encoding ASCII
Start-ScheduledTask -TaskName 'CubeAlp Reader'
Get-ScheduledTask -TaskName 'CubeAlp Reader' | Select-Object TaskName,State
