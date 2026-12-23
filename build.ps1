param([switch]$PackageOnly)
. "$PSScriptRoot\scripts\common.ps1"
Set-Location $Root
if (!(Test-Path $Python)) { throw 'Run setup.ps1 first.' }
Run-Checked npm.cmd run check
Run-Checked npm.cmd test
Run-Checked $Python -m ruff check receiver tests
Run-Checked $Python -m pytest -q
Run-Checked npm.cmd run build
Run-Checked npm.cmd run screens
Run-Checked npm.cmd audit --audit-level=high
# ImageMath is excluded below. See SECURITY.md for the scoped exception.
Run-Checked $Python -m pip_audit --local --progress-spinner off --ignore-vuln CVE-2026-137940
Run-Checked $Python -m PyInstaller --noconfirm --clean --log-level WARN --onedir --windowed --name AtlasMouse `
    --icon receiver/icon.ico --add-data 'apps/controller/dist:controller' `
    --hidden-import uvicorn.protocols.websockets.websockets_sansio_impl `
    --hidden-import uvicorn.protocols.http.h11_impl --hidden-import uvicorn.lifespan.on `
    --hidden-import pystray._win32 --exclude-module PIL.ImageMath --exclude-module PIL._imagingmath `
    --exclude-module pytest --exclude-module pip_audit receiver/run.py
if (Get-ChildItem dist/AtlasMouse -Filter '*imagingmath*' -Recurse) { throw 'Unexpected ImageMath module.' }
$test = Start-Process "$Root\dist\AtlasMouse\AtlasMouse.exe" -ArgumentList '--verify' -PassThru
if (!$test.WaitForExit(25000) -or $test.ExitCode -ne 0) { throw 'Packaged dashboard smoke test failed.' }
Compress-Archive -Path dist/AtlasMouse -DestinationPath dist/AtlasMouse-Windows.zip -Force
Get-FileHash dist/AtlasMouse-Windows.zip
if (!$PackageOnly) { & "$Root\scripts\install.ps1" }
