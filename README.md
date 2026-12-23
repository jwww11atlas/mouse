# Atlas Mouse

Use an iPhone as a relative air mouse, touchpad, keyboard or media remote for Windows 10/11. The iPhone talks to a per-user Windows tray application through private Tailscale HTTPS. GitHub Pages is optional.

## Windows setup

1. Install [Tailscale](https://tailscale.com/download) on Windows and iPhone. Sign in to both with the **same untagged personal account**, enable MFA and device approval, and connect both devices. Use a private tailnet you administer. See [access rules](SECURITY.md) before enabling Serve.
2. Install from a release by extracting **all** of `AtlasMouse-Windows.zip` into a permanent folder. Run `AtlasMouse\AtlasMouse.exe` without elevation. Keep `_internal` alongside the executable. Alternatively, build from source below. The local installed copy lives at `%LOCALAPPDATA%\Atlas Mouse\app\AtlasMouse.exe`. Run only one copy. Look for Atlas Mouse under hidden tray icons.
3. In Tailscale's admin console, enable MagicDNS and HTTPS certificates under DNS. Certificate issuance can publish your machine's **DNS name** in certificate transparency logs. Avoid sensitive machine names.
4. In Atlas Mouse → Setup choose **Confirm identity**. Check both the displayed login and PC hostname. Changing identity removes existing pairings.
5. In an ordinary PowerShell window check `tailscale serve status` and `tailscale funnel status`. Do not repurpose an existing HTTPS site. Use a dedicated PC hostname/port 443 for Atlas and leave Funnel disabled. If port 443 is unused:

   ```powershell
   tailscale serve --bg http://127.0.0.1:8765
   tailscale serve status
   ```

   Follow Tailscale's HTTPS authorization prompt if shown. The displayed HTTPS URL must point at that exact target. Do not share the proxy or expose this port on the LAN. Wait for **Private HTTPS ready** in the dashboard. No Windows firewall rule is needed.
6. Set a working emergency shortcut in Settings if Ctrl + Alt + F12 is reserved. Apply disconnects current sessions. The dashboard close button minimizes to the tray. **Exit** in the tray stops the receiver. Startup is opt-in.

## Pair and control

1. Unlock Windows. From the tray choose **Pair new device**. Scan the QR with iPhone Camera and open it in Safari. Complete pairing within **60 seconds**. An ordinary controller QR contains no pairing secret.
2. Check the requesting Tailscale device name and ID on Windows. Approve only the phone in your hand. On iPhone tap **Create passkey**. Follow Apple's verification prompts; Face ID requires an enrolled face and enabled passkey support. The OS can offer a device passcode instead. If the timer expires, request a new QR.
3. In Safari on the **private** HTTPS controller, tap Share → Add to Home Screen → Open as Web App if offered → Add. Open that icon, tap **Sign in**, and verify the passkey. Safari and Home Screen storage can be separate. Use the installed app for your preferred profiles.
4. Tap **Enable motion**, grant Motion & Orientation, then open Settings → **Calibrate air mouse**. Use the same screen orientation throughout. Hold the phone screen up, top toward the screen. Stay still, then rotate left and right and tilt up and down. Test speed over an empty desktop. Save. Recalibrate if you change posture. Recenter clears accumulated filter state; it doesn't warp the Windows cursor.
5. Hold the central pad and rotate your wrist. Release to reposition. Enable Continuous in Motion for hands-free tracking. Hold Precision to slow down. Use the vertical arrows beside the buttons to scroll. The expand icon hides the navigation until you tap collapse. Use standalone Home Screen mode to remove browser chrome.
6. Trackpad: one finger moves, taps click, two fingers scroll or tap for right-click, hold 440 ms then move to drag. Customize three-finger swipes separately. The optional scroll strip is the rightmost 36 CSS pixels. A custom multi-tap mapping waits 240 ms; default clicks send immediately.
7. Keyboard is off at launch. Enable it in the Windows tray only when needed. The native text field clears after input. Composition sends at commit, autocorrect is requested off, native repeat depends on iOS, and Backspace also has a dedicated button. Shift/Ctrl/Alt modify the next arrow; editing shortcuts use Windows Ctrl combinations. Paste operates on the Windows clipboard. Pasting into the iPhone field deliberately sends that text (up to 256 UTF-16 units and 20 tabs/newlines). No automatic clipboard access.
8. Media uses Windows media keys, browser keys, F11 and a Core Audio **set** slider. The slider does not read current volume. The target application must handle these keys. Desktop Settings controls the permitted media and editing shortcuts.
9. Settings stores the active profile first in local browser storage. Select a profile, adjust controls, or unlock Layout editor to reposition tools and groups. Tool widths and the central area are configurable per orientation; heights use the profile's button size. Essential mouse controls and navigation stay available. Export a profile before clearing website data. Import accepts only validated Atlas settings. The live settings controls and layout preview reflect changes immediately.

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

Use non-elevated Windows PowerShell, Python 3.12 with `py`, Node 24+ with npm, Edge, and an interactive desktop. Use a trusted checkout.

```powershell
Set-Location .\mouse
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
```

`setup.ps1 -DependenciesOnly` installs pinned Python and npm packages plus Playwright WebKit. `build.ps1` checks code, runs tests and audits, builds the frontends, creates the PyInstaller folder and zip, launches a private verification instance, then installs and launches the verified build. `build.ps1 -PackageOnly` skips installation. `start.ps1` opens an installed copy. `uninstall.ps1` preserves DPAPI settings unless passed `-RemoveSettings`. For a portable install, disable startup, exit and delete its extracted directory. If Atlas exclusively owns Serve on port 443, disable that mapping with `tailscale serve --https=443 off`. Do not reset other Serve mappings.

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

The initial publisher requires a clean `main`, no remote, the reviewed Windows zip and an unused `mouse` repository name. It checks owned repositories, scans Git history, creates a **public** repo, pushes without force, enables workflow Pages, dispatches `pages.yml`, and publishes the Windows zip as `v1.0.0`. It stops if a repository exists. If an existing repo or a partial publish is found, review `git remote -v`, `gh repo view`, Pages settings and release history first. Never force-push. For a verified matching repository, use a normal reviewed push and choose Settings → Pages → Source → GitHub Actions, then `gh workflow run pages.yml --ref main` and `gh run list --workflow pages.yml`. Publish a new reviewed zip with a fresh version tag.

Only `apps/landing/dist` is uploaded to Pages at `https://<username>.github.io/mouse/`. Configure the private URL using the sliders button in your iPhone browser. It accepts only a bare HTTPS Tailscale DNS origin. The public site is not required for pairing, authentication, or use.

## References

[Tailscale Serve](https://tailscale.com/kb/1312/serve) · [HTTPS](https://tailscale.com/kb/1153/enabling-https) · [Grants](https://tailscale.com/kb/1324/grants) · [Apple Home Screen apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) · [Device Motion](https://www.w3.org/TR/orientation-event/) · [WebAuthn](https://www.w3.org/TR/webauthn-3/) · [SendInput/UIPI](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendinput) · [GitHub Pages workflows](https://docs.github.com/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
