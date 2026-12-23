. "$PSScriptRoot\common.ps1"
. "$PSScriptRoot\tools.ps1"
Set-Location $Root
$account = gh api user --jq .login
if ($LASTEXITCODE -or !$account) { throw 'Run gh auth login --hostname github.com --web --git-protocol https, then gh auth setup-git.' }
$repo = "$account/mouse"
if (git status --porcelain) { throw 'Commit reviewed changes before publishing.' }
if ((git branch --show-current) -ne 'main') { throw 'Switch to the reviewed main branch.' }
if (!(Test-Path 'dist\AtlasMouse-Windows.zip')) { throw 'Run build.ps1 first.' }
Run-Checked gitleaks git --redact --no-banner .
$existing = gh api --paginate 'user/repos?affiliation=owner&per_page=100' --jq '.[].name'
if ($LASTEXITCODE) { throw 'Could not verify repository ownership.' }
if ($existing -contains 'mouse') { throw "Existing repository $repo left untouched. Review ownership and history manually." }
if (git remote) { throw 'This checkout already has a remote. Review it manually.' }
# Create without pushing. A failed lookup or concurrent creation can never authorize an overwrite.
Run-Checked gh repo create $repo --public --description 'Private iPhone air mouse for Windows'
Run-Checked git remote add origin "https://github.com/$repo.git"
Run-Checked git push -u origin main
Run-Checked gh api --method POST "repos/$repo/pages" -f build_type=workflow
Run-Checked gh workflow run pages.yml --repo $repo --ref main
Run-Checked gh release create v1.1.0 dist/AtlasMouse-Windows.exe dist/AtlasMouse-Windows.zip --repo $repo --target main --title 'Atlas Mouse 1.1.0' --generate-notes
Write-Host "https://github.com/$repo"
Write-Host "https://$account.github.io/mouse/"
