. "$PSScriptRoot\common.ps1"
$staging = Join-Path $HomeDir "stage-$([guid]::NewGuid())"
$backup = Join-Path $HomeDir "previous-$([guid]::NewGuid())"
New-Item $HomeDir -ItemType Directory -Force | Out-Null
if ((Test-Path $AppDir) -and !(Test-Path "$AppDir\.atlas-install")) { throw 'Unrecognized installation directory. No changes made.' }
Copy-Item "$Root\dist\AtlasMouse" $staging -Recurse
New-Item "$staging\.atlas-install" -ItemType File | Out-Null
Stop-Atlas
if (Test-Path $AppDir) { Move-Item $AppDir $backup }
try {
    Move-Item $staging $AppDir
    Start-Atlas
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
    $link.TargetPath = $Exe
    $link.WorkingDirectory = $AppDir
    $link.Save()
} catch {
    Stop-Atlas
    if (Test-Path "$AppDir\.atlas-install") { Move-Item $AppDir $staging }
    if (Test-Path $backup) { Move-Item $backup $AppDir; Start-Atlas }
    throw
}
if (Test-Path "$backup\.atlas-install") { Remove-Item $backup -Recurse -Force }
