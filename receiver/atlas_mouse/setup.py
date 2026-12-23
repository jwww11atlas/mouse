"""Local setup decisions. No web endpoint can start provisioning or pairing."""

import re

TARGET = "http://127.0.0.1:8765"
DNS_SETTINGS = "https://login.tailscale.com/admin/dns"
DOWNLOAD = "https://tailscale.com/download/windows"


def identity(status):
    if status.get("BackendState") != "Running":
        return None
    node = status["Self"]
    host = node["DNSName"].lower().rstrip(".")
    login = status["User"][str(node["UserID"])]["LoginName"]
    if node.get("Tags") or not login or not re.fullmatch(r"[a-z0-9-]+\.[a-z0-9-]+\.ts\.net", host):
        raise ValueError("Use a personal Tailscale account with MagicDNS")
    return host, login


def route(config, host):
    """Classify port 443 conservatively, including foreground Serve listeners."""
    if not isinstance(config, dict):
        return "conflict"
    if any((config.get("AllowFunnel") or {}).values()):
        return "funnel"
    for child in (config.get("Foreground") or {}).values():
        if route(child, host) != "free":
            return "conflict"
    sites = {k: v for k, v in (config.get("Web") or {}).items() if k.endswith(":443")}
    listener = (config.get("TCP") or {}).get("443")
    if not sites and listener is None:
        return "free"
    if (
        listener == {"HTTPS": True}
        and set(sites) == {host + ":443"}
        and sites[host + ":443"].get("Handlers") == {"/": {"Proxy": TARGET}}
    ):
        return "ready"
    return "conflict"


def inspect_network(query, expected):
    status = query("status")
    account = identity(status)
    if not account:
        return "signin", None, status
    if account != expected:
        return "identity", account, status
    host = account[0]
    result = route(query("serve", "status"), host)
    if result in ("ready", "free"):
        domains = {d.lower().rstrip(".") for d in (status.get("CertDomains") or [])}
        if host not in domains:
            result = "certificates"
    return result, account, status


def configure(query, execute, expected):
    """Recheck the live account and route immediately before the only write."""
    step, _, _ = inspect_network(query, expected)
    if step != "free":
        return step
    execute("serve", "--bg", TARGET)
    return inspect_network(query, expected)[0]


MESSAGES = {
    "install": (
        "Install Tailscale",
        "Get Tailscale for Windows, then sign in on this PC and your iPhone.",
        "Get Tailscale",
    ),
    "signin": (
        "Connect this PC",
        "Sign in to Tailscale on both devices with the same account. Atlas will notice when you’re connected.",
        "Open Tailscale",
    ),
    "identity": (
        "Confirm your account",
        "Use the account below for Atlas Mouse. Only devices on this account can request pairing.",
        "Use this account",
    ),
    "certificates": (
        "Enable private HTTPS",
        "In Tailscale DNS settings, turn on HTTPS Certificates. This lets your iPhone use Face ID and motion sensors. The PC’s DNS name may appear in public certificate logs.",
        "Open Tailscale DNS settings",
    ),
    "waiting": (
        "Finish in your browser",
        "In the HTTPS Certificates section, select Enable HTTPS. Leave Atlas open. It will connect automatically when Tailscale confirms the change.",
        "Reopen DNS settings",
    ),
    "free": (
        "Connect your iPhone privately",
        "Atlas can set up Tailscale Serve for this PC. The controller will only be available inside your private network.",
        "Set up private connection",
    ),
    "working": ("Connecting securely…", "Checking your account and private HTTPS address.", ""),
    "failed": (
        "Couldn’t start Tailscale Serve",
        "Check Tailscale is connected and HTTPS Certificates are enabled. Atlas won’t change an existing site.",
        "Try again",
    ),
    "conflict": (
        "Port 443 is already in use",
        "Another Tailscale site or listener needs attention. Atlas left it unchanged. Review this PC’s Serve configuration before continuing.",
        "Check again",
    ),
    "funnel": (
        "Turn off public sharing",
        "Tailscale Funnel is active. Disable Funnel on this PC before using Atlas Mouse.",
        "Check again",
    ),
    "dns": (
        "Check your Tailscale network",
        "Enable MagicDNS in Tailscale DNS settings and use an untagged personal device.",
        "Open DNS settings",
    ),
    "check": ("Checking this PC…", "Looking for Tailscale and your private network.", ""),
    "error": (
        "Tailscale isn’t responding",
        "Open Tailscale and check your connection. Atlas will retry automatically.",
        "Open Tailscale",
    ),
    "ready": (
        "Pair your iPhone",
        "Connect Tailscale on your iPhone with the same account. Have Camera ready, then scan the code and approve your phone here.",
        "Show pairing QR",
    ),
    "expired": (
        "That code expired",
        "Pairing codes last 60 seconds. Open Camera on your iPhone before requesting another.",
        "Show new pairing QR",
    ),
    "done": (
        "Your iPhone is paired",
        "On iPhone, tap Sign in. In Safari, choose Share → Add to Home Screen for one-tap access next time. Tap the large pad to enable motion.",
        "Show controller QR",
    ),
    "paused": ("Input is paused", "Resume input to connect your phone.", "Resume input"),
    "hotkey": (
        "Choose an emergency shortcut",
        "The current shortcut is in use. Choose another F-key in Settings, then select Apply.",
        "Open settings",
    ),
    "blocked": (
        "Receiver unavailable",
        "Check port 8765 and restart Atlas Mouse. Input stays disabled until the safety checks pass.",
        "",
    ),
}
