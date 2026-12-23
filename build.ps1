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
# Pillow is confined to the reference Python test environment.
Run-Checked $Python -m pip_audit --local --progress-spinner off --ignore-vuln CVE-2026-137940
$audit = "$Root\.tools\audit\bin\cargo-audit.exe"
if (!(Test-Path $audit)) { throw 'Run setup.ps1 -DependenciesOnly to install cargo-audit.' }
Run-Checked $audit audit --file native/Cargo.lock
Run-Checked cargo fmt --manifest-path native/Cargo.toml --check
Run-Checked cargo test --manifest-path native/Cargo.toml --locked --release '--' --include-ignored
Run-Checked cargo build --manifest-path native/Cargo.toml --locked --release
if (Test-Path dist/AtlasMouse) { Remove-Item dist/AtlasMouse -Recurse -Force }
New-Item dist/AtlasMouse -ItemType Directory | Out-Null
Copy-Item native/target/release/atlas-mouse.exe dist/AtlasMouse/AtlasMouse.exe
Copy-Item native/target/release/atlas-mouse.exe dist/AtlasMouse-Windows.exe -Force
foreach ($artifact in @('AtlasMouse\AtlasMouse.exe','AtlasMouse-Windows.exe')) {
    $test = Start-Process "$Root\dist\$artifact" -ArgumentList '--verify' -PassThru
    if (!$test.WaitForExit(45000) -or $test.ExitCode -ne 0) { throw "Packaged dashboard smoke test failed: $artifact" }
}
Compress-Archive -Path dist/AtlasMouse -DestinationPath dist/AtlasMouse-Windows.zip -Force
Get-FileHash dist/AtlasMouse-Windows.zip,dist/AtlasMouse-Windows.exe
if (!$PackageOnly) { & "$Root\scripts\install.ps1" }
