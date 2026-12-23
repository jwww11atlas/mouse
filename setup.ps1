param([switch]$DependenciesOnly)
. "$PSScriptRoot\scripts\common.ps1"
Set-Location $Root
if (!(Test-Path $Python) -and !(Get-Command py -ErrorAction SilentlyContinue)) { throw 'Install Python 3.12 with the Python launcher.' }
if (!(Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Install Node.js 24 or newer.' }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 24) { throw 'Node.js 24+ required.' }
if (!(Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe")) { Write-Warning 'Install Tailscale before pairing.' }
if (!(Test-Path $Python)) { Run-Checked py -3.12 -m venv .venv }
Run-Checked cargo install cargo-audit --version 0.23.0 --locked --no-default-features --root .tools/audit
Run-Checked $Python -m pip install --disable-pip-version-check -q -r receiver/requirements.txt
Run-Checked npm.cmd ci
Run-Checked .\node_modules\.bin\playwright.cmd install webkit
if (!$DependenciesOnly) { & "$Root\build.ps1" }
