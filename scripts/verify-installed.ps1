. "$PSScriptRoot\common.ps1"
$workers = @(Get-Process AtlasMouse | Where-Object Path -eq $Exe)
if ($workers.Count -ne 2) { throw 'Expected one receiver and one safety guard.' }
$owner = $workers | Where-Object MainWindowTitle -eq 'Atlas Mouse'
if (!$owner.MainWindowHandle) { throw 'Dashboard is not open.' }
$listener = Get-NetTCPConnection -LocalPort 8765 -State Listen -OwningProcess $owner.Id
if ($listener.LocalAddress -ne '127.0.0.1') { throw 'Receiver must listen only on loopback.' }
if ((Get-FileHash $Exe).Hash -ne (Get-FileHash "$Root\dist\AtlasMouse-Windows.exe").Hash) {
    throw 'Installed executable differs from release.'
}
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AtlasDialog {
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr len,StringBuilder text,uint flags,uint timeout,out UIntPtr result);
    public static string Label(IntPtr h,int id) {
        var text = new StringBuilder(512);
        UIntPtr result;
        if (SendMessageTimeout(GetDlgItem(h,id),13,(UIntPtr)512,text,2,2000,out result)==IntPtr.Zero)
            throw new Exception("Dashboard control unavailable.");
        return text.ToString();
    }
}
'@
$h = $owner.MainWindowHandle
$status = [AtlasDialog]::Label($h,12)
$connect = [AtlasDialog]::Label($h,30)
$keyboard = [AtlasDialog]::Label($h,90)
[pscustomobject]@{
    Receiver = $owner.Id
    PrivateReady = $status.StartsWith('Private HTTPS ready') -or $status.StartsWith('Connected')
    Paired = $connect -in 'Your phone is paired','Your phone is connected'
    KeyboardOff = $keyboard -eq 'Keyboard off'
    ExecutableBytes = (Get-Item $Exe).Length
}
