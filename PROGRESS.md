# Atlas Mouse
- [x] Inspect host, isolate repository, check CLI and official references
- [x] Trust model: local Windows account and Serve proxy trusted; verify identity, node ID, HTTPS host and WebAuthn independently. Keep administration native.
- [x] FastAPI loopback receiver, identity and node checks, WebAuthn, DPAPI, expiring sessions, validation and input interlocks
- [x] Motion calibration, adaptive filtering, precision, hold/continuous operation and trackpad gestures
- [x] Native phone keyboard input, media controls, configurable profiles, gesture and layout editors
- [x] Tray, dashboard, safety guard, setup wizard, diagnostics and optional startup
- [x] Public launcher, isolated private PWA and pinned deployment workflows
- [x] Installation, upgrade, uninstall, troubleshooting, security guide and hardware checklist
- [x] Type check, frontend lint, Python lint, 17 frontend tests and 40 backend tests
- [x] Bottom L/R zones with centered scroll strip, variable-speed thumb joystick, automatic wrist calibration, local aiming preview and quick drift correction
- [x] Rust desktop, receiver, Win32 input, button guard and encrypted pairing compatibility
- [x] WebKit landing/access and Edge virtual WebAuthn registration, login, WSS, layout and disconnect tests
- [x] Dependency review, secret scan, Windows packaging and isolated executable smoke verification
- [x] Installed desktop launched, guard running, loopback listener and unauthenticated HTTP 403 verified
- [x] GitHub repository, Windows release and public launcher on the gh-pages branch
- [x] Guided setup, account detection, private Serve checks, QR retry and single-file Windows distribution
- [ ] Owner approval of HTTPS certificates and live private Serve verification
- [ ] Custom workflow publication (additional GitHub workflow permission required)
- [ ] Physical pairing and motion acceptance

## Local release notes

The browser test uses CSS viewports 320×568, 375×667, 390×844, 430×932 and 844×390. WebKit was used for the public site and unauthenticated controller; Edge with an emulated authenticator covered the signed-in controls. The automated test never controls Windows. Sensor accuracy, Face ID, lock transitions, audio routing, actual cursor movement, battery use and latency targets require the [manual checklist](docs/ACCEPTANCE.md).

The release checks passed with 62 non-blocking Biome warnings (including hook dependencies and styling), a Starlette test-client deprecation, lucide-react bundler directives, a test socket reset during browser shutdown and a PyInstaller optional `tzdata` warning. npm audit and the staged secret scan found no issues. See [SECURITY.md](SECURITY.md) for the Pillow advisory and packaging exclusion. The release is unsigned. The GitHub workflows have not run remotely.
