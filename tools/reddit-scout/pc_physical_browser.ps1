param(
    [ValidateSet('Observe','Scroll','Open','OpenPostLink','Back','RejectOptionalCookies')][string]$Mode='Observe',
    [string]$Url='',
    [string]$Title='',
    [string]$RequestFile=''
)
$ErrorActionPreference='Stop'
if($RequestFile) {
    $requestPath=[IO.Path]::GetFullPath($RequestFile)
    if(-not $requestPath.StartsWith($PSScriptRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Reader request must be inside its workspace'}
    $request=Get-Content -LiteralPath $requestPath -Encoding UTF8 -Raw|ConvertFrom-Json
    if($request.Mode -notin @('Observe','Scroll','Open','OpenPostLink','Back','RejectOptionalCookies')){throw 'Invalid reader request mode'}
    $Mode=[string]$request.Mode;$Url=[string]$request.Url;$Title=[string]$request.Title
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$scope=[System.Windows.Automation.TreeScope]::Descendants
$all=[System.Windows.Automation.Condition]::TrueCondition
if(-not ('CubeAlpWindow' -as [type])) {
    Add-Type 'using System; using System.Text; using System.Runtime.InteropServices; public static class CubeAlpWindow { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint f,bool i,uint a); [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr h,int n,StringBuilder b,int l,out int r); [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h); }'
}
function Require-UnlockedDesktop {
    $handle=[CubeAlpWindow]::OpenInputDesktop(0,$false,1)
    if($handle -eq [IntPtr]::Zero){throw 'Desktop unavailable or locked; browser input paused'}
    $name=New-Object Text.StringBuilder 256;$required=0
    [CubeAlpWindow]::GetUserObjectInformation($handle,2,$name,512,[ref]$required)|Out-Null
    [CubeAlpWindow]::CloseDesktop($handle)|Out-Null
    if($name.ToString() -ne 'Default'){throw 'Desktop locked; browser input paused'}
}
function Find-Type($element,$type) {
    return $element.FindAll($scope,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty,$type)))
}
function Get-Page {
    Require-UnlockedDesktop
    $windows=@(Get-Process msedge -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0})
    $candidates=@()
    foreach($window in $windows) {
    $root=[System.Windows.Automation.AutomationElement]::FromHandle($window.MainWindowHandle)
    $address=$null; $currentUrl=''
    foreach($edit in (Find-Type $root ([System.Windows.Automation.ControlType]::Edit))) {
        $pattern=$null
        if($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)) {
            $candidate=$pattern.Current.Value
            if($candidate -match '^https://www\.reddit\.com/r/[A-Za-z0-9_]+/') {$address=$edit;$currentUrl=$candidate;break}
        }
    }
    if(-not $address){continue}
    [CubeAlpWindow]::SetForegroundWindow($window.MainWindowHandle)|Out-Null
    $documents=@(Find-Type $root ([System.Windows.Automation.ControlType]::Document))
    for($attempt=0;$attempt -lt 8 -and $documents.Count -lt 1;$attempt++) {
        Start-Sleep -Milliseconds 500
        $root=[System.Windows.Automation.AutomationElement]::FromHandle($window.MainWindowHandle)
        $documents=@(Find-Type $root ([System.Windows.Automation.ControlType]::Document))
    }
    if($documents.Count -lt 1){throw ('Reddit document not exposed by Edge accessibility in mode '+$Mode+' at '+$currentUrl)}
    $candidates += @{Window=$window;Root=$root;Address=$address;Url=$currentUrl;Document=$documents[0]}
    }
    if($candidates.Count -ne 1){throw 'Expected one Edge window with a verified public Reddit URL; no input sent'}
    return $candidates[0]
}
function Snapshot($page) {
    $text='';$pattern=$null
    if($page.Document.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern,[ref]$pattern)) {$text=$pattern.DocumentRange.GetText(120000)}
    $links=@()
    foreach($link in (Find-Type $page.Document ([System.Windows.Automation.ControlType]::Hyperlink))) {
        if($link.Current.Name){$links += $link.Current.Name}
    }
    $scrollable=$false;$pattern=$null
    if($page.Document.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern,[ref]$pattern)) {$scrollable=$pattern.Current.VerticallyScrollable}
    $snapshot=[ordered]@{Source='elianpc_physical_edge';At=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds();Url=$page.Url;WindowTitle=$page.Window.MainWindowTitle;Text=$text;Links=@($links|Select-Object -Unique);Scrollable=$scrollable}
    $json=$snapshot|ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'physical-browser-last.json'),$json,(New-Object Text.UTF8Encoding($false)))
    return $json
}
$page=Get-Page
if($Mode -eq 'RejectOptionalCookies') {
    $button=$page.Document.FindFirst($scope,(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'Optionale Cookies ablehnen')))
    if(-not $button){throw 'Optional-cookie rejection button not present'}
    $pattern=$null
    if(-not $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){throw 'Button does not expose InvokePattern'}
    $pattern.Invoke()
    Start-Sleep -Milliseconds 700
}
elseif($Mode -eq 'Scroll') {
    $pattern=$null
    if(-not $page.Document.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern,[ref]$pattern) -or -not $pattern.Current.VerticallyScrollable){throw 'Main document does not expose vertical scrolling; no input sent'}
    $pattern.SetScrollPercent([System.Windows.Automation.ScrollPattern]::NoScroll,100)
    Start-Sleep -Seconds 2
}
elseif($Mode -eq 'OpenPostLink') {
    if($page.Url -notmatch '/(?:search/|new/)'){throw 'Post links may only be opened from a search/feed'}
    $links=@()
    foreach($link in (Find-Type $page.Document ([System.Windows.Automation.ControlType]::Hyperlink))) {
        if($link.Current.Name -ceq $Title){$links += $link}
    }
    if($links.Count -lt 1 -or $links.Count -gt 2){throw 'Expected one post link or its duplicate title anchor'}
    $pattern=$null
    if(-not $links[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){throw 'Post link does not expose InvokePattern'}
    $pattern.Invoke()
    Start-Sleep -Seconds 3
}
elseif($Mode -eq 'Back') {
    Add-Type -AssemblyName System.Windows.Forms
    [CubeAlpWindow]::SetForegroundWindow($page.Window.MainWindowHandle)|Out-Null
    if([CubeAlpWindow]::GetForegroundWindow() -ne $page.Window.MainWindowHandle){throw 'Could not verify browser focus'}
    [System.Windows.Forms.SendKeys]::SendWait('%{LEFT}')
    Start-Sleep -Seconds 2
}
elseif($Mode -eq 'Open') {
    if($Url -notmatch '^https://www\.reddit\.com/r/[A-Za-z0-9_]{2,30}/(?:search/\?q=[A-Za-z0-9+%_-]+&sort=new&t=week|new/|comments/[a-z0-9]{4,12}/)$'){throw 'Only public Reddit searches, feeds and canonical threads allowed'}
    Add-Type -AssemblyName System.Windows.Forms
    [CubeAlpWindow]::SetForegroundWindow($page.Window.MainWindowHandle)|Out-Null
    $page.Address.SetFocus()
    if([CubeAlpWindow]::GetForegroundWindow() -ne $page.Window.MainWindowHandle){throw 'Browser focus could not be verified; no navigation sent'}
    $pattern=$null
    if(-not $page.Address.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)){throw 'Address bar not editable'}
    $pattern.SetValue($Url)
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    Start-Sleep -Seconds 3
}
Snapshot (Get-Page)
