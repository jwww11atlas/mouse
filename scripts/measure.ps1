param([ValidateRange(5,600)][int]$Seconds = 30)
. "$PSScriptRoot\common.ps1"
function Snapshot {
    $workers = @(Get-Process AtlasMouse | Where-Object Path -eq $Exe | Sort-Object Id)
    if ($workers.Count -ne 2) { throw 'Expected the installed receiver and button guard.' }
    [pscustomobject]@{
        Ids = $workers.Id -join ','
        CPU = ($workers | Measure-Object CPU -Sum).Sum
        Working = ($workers | Measure-Object WorkingSet64 -Sum).Sum
        Private = ($workers | Measure-Object PrivateMemorySize64 -Sum).Sum
    }
}
$before = Snapshot
$timer = [Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Seconds $Seconds
$after = Snapshot
$timer.Stop()
if ($before.Ids -ne $after.Ids) { throw 'Receiver restarted during measurement.' }
[pscustomobject]@{
    Processes = $after.Ids
    Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
    CPUSeconds = $after.CPU - $before.CPU
    OneCorePercent = [math]::Round(100 * ($after.CPU - $before.CPU) / $timer.Elapsed.TotalSeconds, 3)
    WorkingSetMiB = [math]::Round($after.Working / 1MB, 2)
    PrivateMiB = [math]::Round($after.Private / 1MB, 2)
}
