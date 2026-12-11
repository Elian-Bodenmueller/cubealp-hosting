param([ValidateRange(1,30)][int]$MaxScrolls=16,[ValidateRange(1,40)][int]$MaxThreads=20,[ValidateRange(0,7)][int]$StartSearch=0,[ValidateRange(1,20)][int]$PerSearchThreads=4)
$ErrorActionPreference='Stop'
$reader=Join-Path $PSScriptRoot 'pc_physical_browser.ps1'
$lease=[IO.File]::Open((Join-Path $PSScriptRoot 'collection.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
if(-not ('CubeAlpCollectionPower' -as [type])) {
 Add-Type 'using System.Runtime.InteropServices; public static class CubeAlpCollectionPower { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
}
$awakeRequest=[CubeAlpCollectionPower]::SetThreadExecutionState([uint32]2147483649)
$round=Join-Path $PSScriptRoot ('round-'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $round -Force|Out-Null
$utf8=New-Object Text.UTF8Encoding($false)
$state=[ordered]@{state='running';started=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds();searches=@();threads=@();skipped=@();cards=0;folder=$round;current_search=$null}
function Save-State { [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'collection-progress.json'),($state|ConvertTo-Json -Depth 7),$utf8) }
function Read-Browser($mode,$url='',$title='') {
    $request=Join-Path $PSScriptRoot 'reader-request.json'
    [IO.File]::WriteAllText($request,(@{Mode=$mode;Url=$url;Title=$title}|ConvertTo-Json),$utf8)
    $args='-NoProfile -File "'+$reader+'" -RequestFile "'+$request+'"'
    $process=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $round 'reader-output.log') -RedirectStandardError (Join-Path $round 'reader-error.log')
    $processHandle=$process.Handle
    if(-not $process.WaitForExit(30000)){$process.Kill();throw 'Browser accessibility timed out after 30 seconds; no retry or further input sent'}
    $process.WaitForExit()
    $process.Refresh()
    if($process.ExitCode -ne 0){throw ('Browser reader failed: '+(Get-Content -LiteralPath (Join-Path $round 'reader-error.log') -Raw))}
    return (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'physical-browser-last.json') -Encoding UTF8 -Raw|ConvertFrom-Json)
}
$jobs=@(
 'https://www.reddit.com/r/Minecraft/search/?q=server+host&sort=new&t=week',
 'https://www.reddit.com/r/MinecraftServer/search/?q=hosting&sort=new&t=week',
 'https://www.reddit.com/r/ModdedMinecraft/search/?q=server&sort=new&t=week',
 'https://www.reddit.com/r/ModdedMC/search/?q=server&sort=new&t=week',
 'https://www.reddit.com/r/cobblemon/search/?q=server&sort=new&t=week',
 'https://www.reddit.com/r/allthemods/search/?q=server+host&sort=new&t=week',
 'https://www.reddit.com/r/fabricmc/search/?q=server+help&sort=new&t=week',
 'https://www.reddit.com/r/aternos/search/?q=modpack&sort=new&t=week'
)
$opened=@{};$deadline=[DateTime]::UtcNow.AddMinutes(15)
foreach($previous in @(Get-ChildItem -LiteralPath $PSScriptRoot -Directory -Filter 'round-*'|Sort-Object Name -Descending|Select-Object -First 8)) {
    $summaryPath=Join-Path $previous.FullName 'summary.json'
    if(-not (Test-Path -LiteralPath $summaryPath)){continue}
    $prior=Get-Content -LiteralPath $summaryPath -Encoding UTF8 -Raw|ConvertFrom-Json
    foreach($entry in $prior.threads){
        if([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()-[long]$entry.checked_at -lt 21600){$opened[[string]$entry.title]=$true}
    }
}
Save-State
try {
 foreach($url in @($jobs|Select-Object -Skip $StartSearch)) {
    if([DateTime]::UtcNow -gt $deadline){break}
    $page=Read-Browser 'Open' $url
    $seen=@{};$quiet=0;$scrolls=0;$oldest=0;$reason='scroll budget';$boundary=$false;$queryOpened=0
    for($step=0;$step -le $MaxScrolls;$step++) {
       if($page.Text -match '(?i)prove your humanity|verify you are human|blocked by network security'){throw 'Reddit verification/access gate; manual action required'}
       $found=[regex]::Matches($page.Text,'(?m)^([^\r\n]+)\r?\nr/([A-Za-z0-9_]+)\r?\n(?:[\s\u00b7\ufffc]+\r?\n)?vor (\d+)\s*(Min\.|Std\.|Tag(?:en)?|Wochen?)')
       $before=$seen.Count;$fresh=@();$ages=@()
       foreach($match in $found) {
          $title=$match.Groups[1].Value;$community=$match.Groups[2].Value
          $n=[int]$match.Groups[3].Value;$unit=$match.Groups[4].Value
          $age=if($unit -like 'Min*'){$n*60}elseif($unit -like 'Std*'){$n*3600}elseif($unit -like 'Woch*'){$n*604800}else{$n*86400}
          $oldest=[Math]::Max($oldest,$age)
          $ages+=,$age
          $key=$community+':'+$title
          if(-not $seen.ContainsKey($key)) {
             $card=[ordered]@{title=$title;subreddit=$community;age_seconds=$age;query=$url;observed_at=$page.At}
             $seen[$key]=$card;$fresh+=,$card
          }
       }
       $completedCards=0
       foreach($completed in $state.searches){$completedCards+=[int]$completed.cards}
       $state.cards=$completedCards+$seen.Count
       $state.current_search=[ordered]@{url=$url;cards=$seen.Count;scrolls=$scrolls;oldest_seconds=$oldest;coverage_complete=$false;stop_reason='in progress'}
       [IO.File]::WriteAllText((Join-Path $round ('cards-'+$state.searches.Count+'.json')),(@($seen.Values)|ConvertTo-Json -Depth 5),$utf8)
       Save-State
       foreach($card in $fresh) {
          $title=$card.title
          $relevant=$title -match '(?i)host|crash|install|setup|set up|port.?forward|lag|friends|help|error|issue|problem|server files'
          $recruit=$title -match '(?i)\[[^\]]{0,60}\bsmp\b[^\]]{0,60}\]|semi.vanilla|whitelist|anarchy|recruit|looking for players|join (our|my)|server releases|\[fabric\]|\[java\]|save up to|looking to sponsor|cashback|ranked bot practice|hosting our first event'
          if(-not $relevant -or $recruit -or $card.age_seconds -gt 604800 -or $opened.ContainsKey($title) -or $state.threads.Count -ge $MaxThreads -or $queryOpened -ge $PerSearchThreads){continue}
          $opened[$title]=$true
          try { $post=Read-Browser 'OpenPostLink' '' $title }
          catch {
             if($_.Exception.Message.StartsWith('Browser reader failed: Expected one post link or its duplicate title anchor')) {
                $state.skipped+=,[ordered]@{title=$title;query=$url;reason='Title link missing or ambiguous; no input sent'}
                Save-State
                continue
             }
             throw
          }
          if($post.Text -match '(?i)prove your humanity|verify you are human|blocked by network security'){throw 'Reddit verification/access gate on thread; manual action required'}
          $identity=[regex]::Match($post.Url,'^https://www\.reddit\.com/r/[A-Za-z0-9_]+/comments/([a-z0-9]{4,12})/')
          if(-not $identity.Success){throw 'Expected canonical public thread after opening title'}
          $id=$identity.Groups[1].Value;$filename=$id+'.json'
          [IO.File]::WriteAllText((Join-Path $round $filename),($post|ConvertTo-Json -Depth 6),$utf8)
          $state.threads+=,[ordered]@{id=$id;url=$post.Url;title=$title;subreddit=$card.subreddit;query=$url;age_seconds=$card.age_seconds;file=$filename;checked_at=$post.At}
          $queryOpened++
          Save-State
          $page=Read-Browser 'Back'
       }
       if($step -gt 0 -and $seen.Count -eq $before){$quiet++}else{$quiet=0}
       if($ages.Count -ge 3 -and (@($ages|Select-Object -Last 3|Where-Object {$_ -lt 604800}).Count -eq 0) -and $scrolls -ge 2){$boundary=$true;$reason='reached freshness boundary';break}
       if($quiet -ge 3){$reason='loading stopped before verified boundary';break}
       if($step -eq $MaxScrolls -or [DateTime]::UtcNow -gt $deadline){break}
       $page=Read-Browser 'Scroll';$scrolls++
    }
    [IO.File]::WriteAllText((Join-Path $round ('cards-'+$state.searches.Count+'.json')),(@($seen.Values)|ConvertTo-Json -Depth 5),$utf8)
    $state.searches+=,[ordered]@{url=$url;cards=$seen.Count;scrolls=$scrolls;oldest_seconds=$oldest;coverage_complete=$boundary;stop_reason=$reason}
    $state.current_search=$null
    Save-State
 }
 $state.state='finished'
} catch { $state.state='needs_attention';$state.error=$_.Exception.Message }
$state.finished=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
Save-State
[IO.File]::WriteAllText((Join-Path $round 'summary.json'),($state|ConvertTo-Json -Depth 7),$utf8)
$state|ConvertTo-Json -Depth 7
$lease.Dispose()
[CubeAlpCollectionPower]::SetThreadExecutionState([uint32]2147483648)|Out-Null
