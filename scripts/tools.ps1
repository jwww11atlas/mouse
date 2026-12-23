# Use installed CLIs, or the locally verified portable copies from the initial build.
$expected = @{
    git='EB67DCD0F977339831558D5CBD0E8896C3B3B78EEF50F707DF403830E2C6E696'
    gh='0F91A3524706CD8DD4842BA269D972952683E5380DBF73C86330195E7A6E8CAB'
    gitleaks='17157E2EE8B76FC8B1D8BEE607A250E34B8A8023C8BC81822D4B5EE4D78FCB7C'
}
foreach ($tool in @('git','gh','gitleaks')) {
    if (!(Get-Command $tool -ErrorAction SilentlyContinue)) {
        $pattern = @{git='MinGit-*.zip.dir\cmd';gh='gh_*.zip.dir\bin';gitleaks='gitleaks_*.zip.dir'}[$tool]
        $bin = Get-Item "$env:LOCALAPPDATA\Temp\opencode\$pattern\$tool.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$bin) { throw "Install $tool and reopen PowerShell." }
        if ((Get-FileHash $bin.FullName).Hash -ne $expected[$tool]) { throw "Unverified $tool. Install the official release." }
        $env:Path = "$($bin.DirectoryName);$env:Path"
    }
}
