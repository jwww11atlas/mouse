# Atlas Mouse

Use an iPhone as a relative air mouse, touchpad, keyboard or media remote for Windows 10/11. The iPhone talks to a per-user Windows tray application through private Tailscale HTTPS. GitHub Pages is optional.

## Quick setup

**[Download Atlas Mouse for Windows](https://github.com/jwww11atlas/mouse/releases/latest/download/AtlasMouse-Windows.exe)** and double-click the file. Keep it in a permanent folder. If Atlas is already installed, open it from Start instead. You don't need a terminal or a controller address.

1. **Connect Tailscale.** Install [Tailscale](https://tailscale.com/download) on Windows and iPhone. Sign in on both with the same personal account. In Atlas Mouse → Connect, check the displayed login and PC name before choosing **Use this account**. Changing accounts removes existing pairings.
2. **Follow the Connect prompts.** Atlas skips completed steps. If prompted, select **Open DNS settings** and enable **HTTPS Certificates** in your browser. Leave Atlas open. It checks for the change for ten minutes, then sets up private Tailscale Serve. If certificates were already available, choose **Set up private connection**. Atlas leaves existing sites alone and refuses input with Funnel enabled.
3. **Choose Show pairing QR** and scan with iPhone Camera. Approve the phone on Windows, create a passkey and sign in on your phone. Add the private page to your Home Screen. You can skip the public website entirely.

Use a private tailnet you administer with MFA, device approval, MagicDNS and [restricted access](SECURITY.md). Certificate issuance may publish your PC's DNS name in certificate transparency logs. Never enable Funnel, open a firewall port, or replace someone else's HTTPS site.

The dashboard close button minimizes to the tray. Open Atlas again to show it. **Exit** in the tray stops the receiver. Startup is opt-in. If Ctrl + Alt + F12 is reserved, choose another F-key in Settings.

## Pair and control

1. Unlock Windows. For another phone, choose **Pair new device** from the tray. Scan the QR with iPhone Camera and open it in Safari. Complete pairing within **60 seconds**. If it expires, choose **Show new pairing QR**. An ordinary controller QR contains no pairing secret.
2. Check the requesting Tailscale device name and ID on Windows. Approve only the phone in your hand. On iPhone tap **Create passkey**. Follow Apple's verification prompts; Face ID requires an enrolled face and enabled passkey support. The OS can offer a device passcode instead. If the timer expires, request a new QR.
3. In Safari on the **private** HTTPS controller, tap Share → Add to Home Screen → Open as Web App if offered → Add. Open that icon, tap **Sign in**, and verify the passkey. Safari and Home Screen storage can be separate. Use the installed app for your preferred profiles.
4. Open **Settings → Calibrate air mouse**, allow motion and aim at the monitor center. Hold still for two seconds. Turn right, pause, return to center, pause, tilt up, pause, then return to center. The steps advance automatically. Use a natural wrist range (at least 10° each way). The phone learns your grip, compensates for coupled axes and measures stationary noise. Test the dot locally; hold **Test on PC** for actual cursor movement. Adjust sensitivity and save. Orientation-specific axis corrections and biases stay in the profile; speed and dead zone are shared across its orientations.
5. Hold the pad and turn your wrist to move. Release to reposition. At the bottom, tap **L** to left-click or **R** to right-click. Settings → Motion → **Swap left and right buttons** reverses their positions. Hold either for 220 ms to aim instead. Slide between them to scroll independently, or tap the strip while idle for middle-click. Release before clicking. Use Trackpad for dragging. Hold **Precision** for small targets. Tap **Recenter** and stay still for 0.7 seconds to remeasure drift. The gyro measures relative movement and cannot locate the monitor. With Settings → Motion → **Move without holding** enabled, tap the pad to pause for clicks and tap again to resume.
6. For thumb control, turn on **Joystick** in the upper-right corner. This disables motion input, including shake gestures, and works without sensor permission. Touch anywhere on the blue thumb to start at rest. Move slightly for fine adjustments or push to the rim to reach full speed over 0.2 seconds. Ease back to slow down immediately or release to stop. Turn the switch off to return to motion control. Starting calibration also exits joystick mode.
6. Trackpad: one finger moves, taps click, two fingers scroll or tap for right-click, hold 440 ms then move to drag. Customize three-finger swipes separately. The optional scroll strip is the rightmost 36 CSS pixels. A custom multi-tap mapping waits 240 ms; default clicks send immediately.
7. Keyboard is off at launch. Enable it in the Windows tray only when needed. The native text field clears after input. Composition sends at commit, autocorrect is requested off, native repeat depends on iOS, and Backspace also has a dedicated button. Shift/Ctrl/Alt modify the next arrow; editing shortcuts use Windows Ctrl combinations. Paste operates on the Windows clipboard. Pasting into the iPhone field deliberately sends that text (up to 256 UTF-16 units and 20 tabs/newlines). No automatic clipboard access.
8. Media uses Windows media keys, browser keys, F11 and a Core Audio **set** slider. The slider does not read current volume. The target application must handle these keys. Desktop Settings controls the permitted media and editing shortcuts.
9. **Settings** saves changes automatically to the selected profile on this phone. Adjust joystick, trackpad and scroll speeds on the first screen. Joystick speed defaults to 100% of the existing limit. Open **Motion** for sensitivity or **Trackpad & gestures** to change tap actions. Unlock **Layout editor** to reposition tools and groups separately for each orientation. Use **Manage profiles** to export a backup before clearing website data.

**Resize the Air Mouse controls:** In Settings, adjust **L / Scroll / R height** from 15% to 45% of the pad. Each profile saves its own height for both motion and joystick modes. The default is 35%, with a minimum touch height of 44 pixels.

**Stop immediately:** press Ctrl + Alt + F12 (or the configured F-key) to disconnect and pause. Resume locally. Use Devices to revoke the phone. Remove its passkey in Apple Passwords separately. If a device is lost, revoke it in Tailscale too.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| 403 or blank private page | Exact dashboard URL, PC unlocked, receiver resumed, emergency shortcut registered, Serve target, same Tailscale login and visible peer. Direct loopback requests should return 403. |
| Sign-in fails | Confirm Windows time, iCloud Passwords & Keychain, Face ID, approved node and passkey. Reinstalled Tailscale can create a new node. Revoke the old device before pairing again. |
| Cursor still | Grant Safari motion permission, try Trackpad, check the hold area or Continuous setting, recalibrate and check invert switches. Elevated windows, UAC and lock screens are intentionally unsupported. |
| High latency | Check Settings → Power & diagnostics. Prefer a direct Tailscale connection over a relay. Test with `tailscale ping` followed by the phone's Tailscale name. RTT excludes sensor, render and OS input time. |
| Disconnect after idle | Sign in again. The 5-minute default is adjustable from 30 to 900 seconds. A new sign-in replaces the previous session. |
| Application already running | Use the system tray. If port 8765 is occupied, close the conflicting listener yourself. The app does not stop unrelated programs. |

## Build, test and uninstall

The Windows app uses Rust, Win32 dialogs, a single-threaded Tokio receiver and a separate button guard that waits on a pipe. The executable embeds the phone controller. Python is only used for reference tests and browser fixtures. Build with stable Rust (x64 MSVC), Visual Studio C++ Build Tools with the Windows SDK, non-elevated PowerShell, Python 3.12 with `py`, Node 24+ with npm, Edge, and an interactive desktop. Use a trusted checkout.

```powershell
Set-Location .\mouse
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
```

`setup.ps1 -DependenciesOnly` installs pinned Python and npm packages plus Playwright WebKit. `build.ps1` checks code, runs tests and audits, builds the frontends, creates the portable executable and folder zip, smoke-tests both, then installs and launches the verified folder build. `build.ps1 -PackageOnly` skips installation. `start.ps1` opens an installed copy. `uninstall.ps1` preserves DPAPI settings unless passed `-RemoveSettings`. For a portable install, disable startup, exit and delete the downloaded executable or extracted directory. If Atlas exclusively owns Serve on port 443, disable that mapping with `tailscale serve --https=443 off`. Do not reset other Serve mappings.

```powershell
npm.cmd run check
npm.cmd test
npm.cmd run build
npm.cmd run screens
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m pip_audit --local
npm.cmd audit
```

Tests use mocks for Windows input. The browser fixture creates a temporary TLS certificate and ephemeral loopback listener with synthetic identity headers, automatically approves a test node, and never imports the native input driver. Never proxy that fixture. Screenshots go to `build/screens`. See [manual acceptance](docs/ACCEPTANCE.md) and [security](SECURITY.md).

## Publish the optional launcher

From this repository in a PowerShell session where the scripts are allowed, use Git, GitHub CLI and Gitleaks. `tools.ps1` also recognizes the verified portable tools used for the original local build. Authenticate interactively; never paste credentials into files.

```powershell
. .\scripts\tools.ps1
gh auth login --hostname github.com --web --git-protocol https
gh auth setup-git
gh api user --jq .login
.\scripts\publish.ps1
```

For new repositories only: the initial publisher requires a clean `main`, no remote, reviewed Windows artifacts, workflow permission and an unused `mouse` repository name. It stops if a repository exists. This project's live Pages site uses the `gh-pages` branch, with only the contents of `apps/landing/dist`. The optional custom workflow files remain local until GitHub grants workflow access. Never force-push or put the controller bundle on Pages.

Only `apps/landing/dist` is uploaded to Pages at `https://<username>.github.io/mouse/`. Configure the private URL using the sliders button in your iPhone browser. It accepts only a bare HTTPS Tailscale DNS origin. The public site is not required for pairing, authentication, or use.

## References

[Tailscale Serve](https://tailscale.com/kb/1312/serve) · [HTTPS](https://tailscale.com/kb/1153/enabling-https) · [Grants](https://tailscale.com/kb/1324/grants) · [Apple Home Screen apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) · [Device Motion](https://www.w3.org/TR/orientation-event/) · [WebAuthn](https://www.w3.org/TR/webauthn-3/) · [SendInput/UIPI](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendinput) · [GitHub Pages workflows](https://docs.github.com/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
