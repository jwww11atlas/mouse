# Atlas Mouse trust boundaries

Treat a paired phone with an open session like a physical keyboard and mouse. Even mouse access alone can activate privileged UI in ordinary applications. Never approve an unexpected request. Keep both devices patched, protected by screen locks, and under your control.

## Restrict the network before pairing

- Use a private tailnet, MFA, device approval, untagged devices and one personal login. Disable sharing for the PC. Keep Funnel disabled; remove any grant of the Funnel node attribute for the PC. Do not forward router ports, grant inbound Windows firewall exceptions, use an alternate proxy or share this origin with any other web app.
- In the Tailscale access policy, remove overlapping allow-all rules for this PC. Grants are additive. Use the policy editor to restrict TCP 443 to the approved phone's Tailscale addresses. Example fragment **after replacing** `PHONE_TS_IP` and `PC_TS_IP` with the corresponding Tailscale IPs in the private policy only:

  ```json
  {"grants":[{"src":["PHONE_TS_IP"],"dst":["PC_TS_IP"],"ip":["tcp:443"]}]}
  ```

  Account for IPv6 if enabled. Check effective access with the policy tester: only that phone should reach this PC on TCP 443. ACLs alone are insufficient for device authorization. Never paste a personal policy into this repo. Avoid changing unrelated rules.
- Confirm the PC login and hostname locally. The receiver polls Tailscale for the matching self account, visible untagged peer addresses and stable node IDs, HTTPS mapping and Funnel state. A stale or failed check disables access. Node identity depends on Tailscale, not hardware attestation. Changes are detected on polling, not instantaneously.
- The Windows Connect screen can request private Serve setup. If HTTPS certificates are missing, the button opens Tailscale DNS settings and waits up to ten minutes for approval. Cancel to withdraw the pending request. Before changing anything it rechecks the approved account, certificate domain, Funnel and port 443. The only configuration command is `tailscale serve --bg http://127.0.0.1:8765`. A failed setup remains closed; the controller cannot request network changes.
- The only listener is IPv4 loopback. Serve must overwrite the identity and forwarding headers. Uvicorn proxy header processing is disabled. Host, forwarded host, scheme, login and source address must match exactly. Browser POST and WebSocket origins must match the private HTTPS origin. Pages has no network API permissions; the saved URL in public-origin local storage is visible to other same-origin scripts. Verify the destination before authenticating.
- **Trusted local boundary:** local processes can reach loopback and could imitate proxy headers. They still need a valid WebAuthn ceremony or session, but malicious software running as the Windows user can access DPAPI, replace the application or inject input directly. This design does not defend a compromised Windows account, browser, tailnet administrator, proxy or phone. Never run as administrator.

## Credentials and input

- Pairing uses a single-use 256-bit fragment and 60-second deadline. The page strips the fragment on startup. The local dashboard approves a specific node before registration. The browser or Camera app may see a scanned link before JavaScript runs; don't copy, share, photograph or retain it. No QR credential is permanent. Do not enable HTTP payload or debug logging.
- WebAuthn verification uses the exact hostname as RP ID, HTTPS origin, random per-ceremony challenges, credential ID, signature, counter checks and required user verification. Synced Apple passkeys can be present on other devices. A different Tailscale node must be independently approved. DPAPI protects configuration and public credentials for the current Windows user. Resets/revocation operate locally. A change of hostname requires new passkeys.
- A single random Secure/HttpOnly/SameSite=Strict `__Host-` cookie indexes an in-memory, node-bound session. Only one active socket is permitted. Idle expiry defaults to five minutes; absolute expiry is 30 minutes. A valid cookie on the authorized node allows reconnect until expiry or revocation. Treat cookie theft on the authorized device as compromise. Stop input locally if a phone is missing.
- Socket frames carry a connection-specific starting sequence and estimated server monotonic time. Limit: 1 KiB/frame, burst of 100 and 150 messages/s thereafter. Old movement over 180 ms is discarded. Heartbeat loss releases held buttons within about three seconds. An independent guard tracks held buttons via an anonymous pipe and releases on parent exit. Keystrokes are emitted as complete press/release batches. Killing both processes, OS failure, UIPI or a secure desktop can prevent a release. If a button seems held, pause, unlock, then click and release the physical button.
- No shell, file API, clipboard read, key logging, arbitrary executable command or macro endpoint. Unicode and approved keyboard operations require desktop authorization each run. Browser Back/Forward and fullscreen are media actions. Input goes to the active Windows desktop and **can affect any ordinary foreground application**, including a terminal if you have one focused. Disable keyboard whenever possible.
- Recent events are held only in memory (up to 200, configurable 0–30 days, cleared at exit). Settings and profiles use separate stores; only validated, non-secret controller settings are exported. No analytics, remote fonts, runtime CDN or offline authenticated cache.

## Dependency review

The initial unfiltered Python audit reported **CVE-2026-137940 / GHSA-rr9w-vmjp-9cg9** in Pillow 13.0.0 (no fixed version reported). It concerns integer division/modulo in ImageMath on specially crafted pixel data. Atlas generates local icons and QR images only. Packaging excludes `PIL.ImageMath` and `PIL._imagingmath` and rejects a matching native library. The release audit excludes only that advisory. Recheck with `python -m pip_audit --local`, upgrade and remove the exception when a fix is available. The portable executable is unsigned. Verify the source/build or release hash before running it.

Report security concerns privately to the repository owner. Include versions and redacted observations only. Never share QR codes, cookies, personal addresses, passkey responses or DPAPI files.
