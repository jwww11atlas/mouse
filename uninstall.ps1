param([switch]$RemoveSettings)
. "$PSScriptRoot\scripts\common.ps1"
Stop-Atlas
if (Test-Path "$AppDir\.atlas-install") { Remove-Item $AppDir -Recurse -Force }
Remove-Item $Shortcut -ErrorAction SilentlyContinue
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'Atlas Mouse' -ErrorAction SilentlyContinue
if ($RemoveSettings) { Remove-Item "$HomeDir\settings.dpapi" -ErrorAction SilentlyContinue }
Write-Host 'Check tailscale serve status. If Atlas owned HTTPS port 443, run tailscale serve --https=443 off.'
