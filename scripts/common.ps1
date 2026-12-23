$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
$HomeDir = Join-Path $env:LOCALAPPDATA 'Atlas Mouse'
$AppDir = Join-Path $HomeDir 'app'
$Exe = Join-Path $AppDir 'AtlasMouse.exe'
$Shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Atlas Mouse.lnk'
$Python = Join-Path $Root '.venv\Scripts\python.exe'

function Run-Checked {
    param([string]$Program, [Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)." }
}
function Stop-Atlas {
    $old = @(Get-Process AtlasMouse -ErrorAction SilentlyContinue | Where-Object Path -eq $Exe)
    if ($old.Count) {
        $evt = [Threading.EventWaitHandle]::OpenExisting('Local\AtlasMouseStop')
        try { [void]$evt.Set() } finally { $evt.Dispose() }
        foreach ($proc in $old) {
            if (!$proc.WaitForExit(12000)) { throw 'Exit Atlas Mouse from the tray before upgrading.' }
        }
    }
}
function Start-Atlas {
    if (!(Test-Path $Exe)) { throw 'Run setup.ps1 first.' }
    $proc = Start-Process $Exe -PassThru
    $end = (Get-Date).AddSeconds(20)
    do {
        Start-Sleep -Milliseconds 350
        $proc.Refresh()
        if ($proc.HasExited) { throw 'Atlas Mouse exited during startup.' }
        $listener = Get-NetTCPConnection -State Listen -LocalPort 8765 -OwningProcess $proc.Id -ErrorAction SilentlyContinue
        if ($proc.MainWindowHandle -and $listener.LocalAddress -eq '127.0.0.1') {
            $client = New-Object System.Net.WebClient
            $client.Proxy = $null
            try { [void]$client.DownloadString('http://127.0.0.1:8765/'); throw 'Unexpected public response.' }
            catch [System.Net.WebException] {
                if ([int]$_.Exception.Response.StatusCode -ne 403) { throw }
            } finally { $client.Dispose() }
            Write-Host "Dashboard open. Receiver PID $($proc.Id) online; unauthenticated access refused."
            return
        }
    } while ((Get-Date) -lt $end)
    throw 'Dashboard or receiver failed to start. Inspect the tray and port 8765.'
}
