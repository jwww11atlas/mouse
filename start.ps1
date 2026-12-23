. "$PSScriptRoot\scripts\common.ps1"
if (Get-Process AtlasMouse -ErrorAction SilentlyContinue | Where-Object Path -eq $Exe) {
    Write-Host 'Already running. Double-click Atlas Mouse in the system tray.'
} else { Start-Atlas }
