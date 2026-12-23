import json
import os
import subprocess
import sys
import threading
import time
import tkinter as tk
import winreg
from pathlib import Path
from tkinter import messagebox, ttk

import pystray
import qrcode
import uvicorn
import win32api
import win32crypt
import win32event
from PIL import Image, ImageDraw, ImageTk

from .server import MEDIA, SHORT, Gate, create
from .setup import DNS_SETTINGS, DOWNLOAD, MESSAGES, configure, inspect_network
from .windows import Windows, safety

BASE = Path(os.environ["LOCALAPPDATA"]) / "Atlas Mouse"
FILE = BASE / "settings.dpapi"
TS = Path(os.environ["ProgramFiles"]) / "Tailscale" / "tailscale.exe"
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
NAME = "Atlas Mouse"


def ts(*args):
    return json.loads(
        subprocess.check_output(
            [str(TS), *args, "--json"],
            timeout=4,
            creationflags=subprocess.CREATE_NO_WINDOW,
            stderr=subprocess.DEVNULL,
        )
    )


def enable_serve(*args):
    subprocess.run(
        [str(TS), *args],
        check=True,
        timeout=20,
        creationflags=subprocess.CREATE_NO_WINDOW,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def network(g, state, stop):
    while not stop.is_set():
        state["refresh"].clear()
        account = None
        peers, names = {}, {}
        with g.lock:
            expected = (g.cfg["host"], g.cfg["login"])
        try:
            step, account, s = inspect_network(ts, expected)
            with g.lock:
                requested = state.get("request")
                if requested and (
                    account != requested
                    or step not in ("free", "certificates")
                    or g.paused
                    or g.now() > state["deadline"]
                ):
                    state["request"] = requested = None
                if (
                    requested
                    and step == "free"
                    and state["server"].started
                    and state["unlocked"]
                    and state["hot"]
                    and state["monitor"].is_alive()
                    and g.io.guard.poll() is None
                ):
                    state.update(step="working", request=None)
                elif requested and step == "certificates":
                    step = "waiting"
                elif step == "free" and state.get("failed"):
                    step = "failed"
                else:
                    requested = None
            if requested and step == "free" and not stop.is_set():
                try:
                    step = configure(ts, enable_serve, expected)
                    if step == "free":
                        step = "failed"
                except (OSError, subprocess.SubprocessError):
                    step = "failed"
                state["failed"] = step == "failed"
            if step == "ready":
                state["failed"] = False
            for p in (s.get("Peer") or {}).values() if step == "ready" else ():
                if p["UserID"] == s["Self"]["UserID"] and not p.get("Tags") and p.get("ID"):
                    names[p["ID"]] = p["HostName"]
                    for ip in p["TailscaleIPs"]:
                        peers[ip] = p["ID"]
        except (
            OSError,
            subprocess.SubprocessError,
            KeyError,
            TypeError,
            ValueError,
            AttributeError,
        ) as e:
            step = "install" if not TS.is_file() else "dns" if type(e) is ValueError else "error"
        with g.lock:
            if expected != (g.cfg["host"], g.cfg["login"]):
                continue
            g.peers = peers
            state.update(
                names=names,
                step=step,
                suggest=account,
                network="Private HTTPS ready" if step == "ready" else MESSAGES[step][0],
            )
            if (
                step == "ready"
                and state["hot"]
                and state["unlocked"]
                and state["server"].started
                and state["monitor"].is_alive()
                and g.io.guard.poll() is None
            ):
                g.online_until = g.now() + 10
            else:
                g.online_until = 0
        state["refresh"].wait(3)


def icon(color):
    im = Image.new("RGBA", (64, 64))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((1, 1, 63, 63), 16, fill=color)
    d.polygon([(12, 10), (55, 32), (36, 36), (27, 55)], fill="white")
    return im


def main():
    verify = "--verify" in sys.argv
    if win32api.GetVersionEx()[0] < 10:
        raise SystemExit("Windows 10 or newer required")
    mutex = win32event.CreateMutex(
        None, False, "Local\\AtlasMouseVerify" if verify else "Local\\AtlasMouseReceiver"
    )
    if win32api.GetLastError() == 183:
        if verify:
            raise SystemExit(3)
        try:
            event = win32event.OpenEvent(2, False, "Local\\AtlasMouseShow")
            win32event.SetEvent(event)
        except win32api.error:
            messagebox.showinfo(NAME, "Already running. Open Atlas Mouse from the system tray.")
        return
    show_event = win32event.CreateEvent(None, False, False, None if verify else "Local\\AtlasMouseShow")
    stop_event = win32event.CreateEvent(None, False, False, None if verify else "Local\\AtlasMouseStop")
    BASE.mkdir(exist_ok=True)
    cfg = {
        "host": "",
        "login": "",
        "devices": {},
        "idle": 300,
        "hotkey": 12,
        "days": 1,
        "allowed": [*MEDIA, *SHORT, "volume"],
    }
    if FILE.exists() and not verify:
        try:
            cfg.update(
                json.loads(win32crypt.CryptUnprotectData(FILE.read_bytes(), None, None, None, 1)[1])
            )
        except (OSError, ValueError, win32api.error):
            messagebox.showerror(
                NAME,
                "Cannot unlock settings. Restore your Windows profile or remove settings.dpapi to reset.",
            )
            return

    def save():
        tmp = FILE.with_suffix(".new")
        tmp.write_bytes(win32crypt.CryptProtectData(json.dumps(cfg).encode(), NAME, None, None, None, 1))
        tmp.replace(FILE)

    root = tk.Tk()
    root.title(NAME)
    root.option_add("*Font", "{Segoe UI} 10")
    ttk.Style().theme_use("vista")
    g = Gate(cfg, Windows(), save)
    stop = threading.Event()
    static = (
        Path(sys._MEIPASS) / "controller"
        if hasattr(sys, "_MEIPASS")
        else Path(__file__).resolve().parents[2] / "apps/controller/dist"
    )
    server = uvicorn.Server(
        uvicorn.Config(
            create(g, static),
            host="127.0.0.1",
            port=0 if verify else 8765,
            proxy_headers=False,
            access_log=False,
            log_config=None,
            ws="websockets-sansio",
            ws_max_size=1024,
            ws_max_queue=4,
            ws_per_message_deflate=False,
            loop="asyncio",
            http="h11",
        )
    )
    state = {
        "refresh": threading.Event(),
        "step": "check",
        "server": server,
        "network": "Checking Tailscale…",
        "names": {},
        "hot": False,
        "unlocked": False,
        "status": "Starting",
    }

    def run(fn, *args):
        t = threading.Thread(target=fn, args=args, daemon=True)
        t.start()
        return t

    worker = run(server.run)
    monitor = run(safety, g, stop, state)
    state["monitor"] = monitor
    if not verify:
        run(network, g, state, stop)
    frame = ttk.Frame(root, padding=16)
    frame.pack(fill="both", expand=True)
    logo = ImageTk.PhotoImage(icon("#267bff").resize((36, 36), Image.Resampling.LANCZOS))
    root.iconphoto(True, logo)
    ttk.Label(frame, text="  " + NAME, image=logo, compound="left", font=("Segoe UI", 19, "bold")).pack(
        anchor="w"
    )
    status = ttk.Label(frame, wraplength=520)
    status.pack(anchor="w", pady=6)

    def row(parent):
        r = ttk.Frame(parent)
        r.pack(fill="x", pady=4)
        return r

    def btn(parent, text, fn):
        b = ttk.Button(parent, text=text, command=fn)
        b.pack(side="left", padx=3, ipady=4)
        return b

    def pause():
        with g.lock:
            g.paused = not g.paused
            state["request"] = None
            g.disconnect()
            state["refresh"].set()

    def keyboard():
        with g.lock:
            g.keyboard = not g.keyboard

    def show(page=0):
        root.deiconify()
        root.lift()
        tabs.select(page)

    def pair():
        show()
        if not g.ready():
            state["refresh"].set()
            return
        try:
            g.begin()
            state.update(pairing=True, expired=False, before_pair=len(cfg["devices"]))
        except ValueError:
            state["refresh"].set()

    bar = row(frame)
    pausebtn = btn(bar, "Pause input", pause)
    disconnectbtn = btn(bar, "Disconnect all devices", g.disconnect)
    pairbtn = btn(bar, "Pair new device", pair)
    tabs = ttk.Notebook(frame)
    tabs.pack(fill="both", expand=True, pady=8)
    home, devices, prefs, logs = [ttk.Frame(tabs, padding=14) for _ in range(4)]
    for tab, label in zip(
        (home, devices, prefs, logs),
        ("Connect", "Devices", "Settings", "Diagnostics"),
    ):
        tabs.add(tab, text=label)
    address = tk.StringVar()
    progress = ttk.Label(home, foreground="#215cae", font=("Segoe UI", 10, "bold"))
    progress.pack(anchor="w", pady=(4, 6))
    heading = ttk.Label(home, wraplength=460, font=("Segoe UI", 16, "bold"))
    heading.pack(anchor="w")
    caption = ttk.Label(home, wraplength=450, justify="left")
    caption.pack(anchor="w", pady=(6, 14))
    qr = ttk.Label(home)
    linkbar = ttk.Frame(home)
    ttk.Entry(linkbar, textvariable=address, state="readonly", width=40).pack(
        side="left", fill="x", expand=True
    )

    def copy_url():
        if address.get() and g.ready():
            root.clipboard_clear()
            root.clipboard_append(address.get())
            copybtn.config(text="Copied")
            root.after(1800, lambda: copybtn.config(text="Copy link"))

    copybtn = btn(linkbar, "Copy link", copy_url)

    def approve():
        with g.lock:
            p = g.pair
            if p and p["node"] and p is state.get("displayed") and g.now() < p["until"]:
                p["approved"] = True

    listing = tk.Listbox(devices, width=58)
    listing.pack(fill="x")

    def revoke(all_devices=False):
        if not messagebox.askyesno(NAME, "Remove authorization and end all sessions?"):
            return
        for n in (
            list(cfg["devices"]) if all_devices else [state["ids"][i] for i in listing.curselection()]
        ):
            g.revoke(n)

    r = row(devices)
    btn(r, "Revoke selected", revoke)
    btn(r, "Reset all credentials", lambda: revoke(True))
    kb = btn(row(prefs), "Enable keyboard", keyboard)
    key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN)
    try:
        winreg.QueryValueEx(key, NAME)
        startup = tk.BooleanVar(value=True)
    except FileNotFoundError:
        startup = tk.BooleanVar()

    def toggle():
        if startup.get():
            args = [sys.executable]
            if not hasattr(sys, "_MEIPASS"):
                args.append(os.path.abspath(sys.argv[0]))
            winreg.SetValueEx(key, NAME, 0, winreg.REG_SZ, subprocess.list2cmdline(args + ["--tray"]))
        else:
            winreg.DeleteValue(key, NAME)

    ttk.Checkbutton(prefs, text="Start with Windows", variable=startup, command=toggle).pack(anchor="w")
    fields = {}
    for k, label, lo, hi in [
        ("hotkey", "Emergency: Ctrl + Alt + F", 1, 12),
        ("idle", "Idle timeout (seconds)", 30, 900),
        ("days", "In-memory log retention (days)", 0, 30),
    ]:
        r = row(prefs)
        ttk.Label(r, text=label).pack(side="left")
        v = tk.IntVar(value=cfg[k])
        fields[k] = (v, lo, hi)
        ttk.Spinbox(r, from_=lo, to=hi, textvariable=v, width=6).pack(side="right")
    ttk.Label(prefs, text="Approved media and editing shortcuts").pack(anchor="w")
    grid = row(prefs)
    checks = {}
    for i, k in enumerate([*MEDIA, "volume", *SHORT]):
        checks[k] = tk.BooleanVar(value=k in cfg["allowed"])
        ttk.Checkbutton(grid, text=k, variable=checks[k]).grid(row=i // 4, column=i % 4, sticky="w")

    def apply():
        try:
            vals = {k: max(lo, min(hi, v.get())) for k, (v, lo, hi) in fields.items()}
        except tk.TclError:
            return messagebox.showerror(NAME, "Enter whole numbers.")
        with g.lock:
            g.disconnect()
            cfg.update(vals, allowed=[k for k, v in checks.items() if v.get()])
            save()

    btn(row(prefs), "Apply and disconnect", apply)
    events = tk.Listbox(logs, width=55, height=16)
    events.pack(fill="both", expand=True)

    def next_action():
        action = state.get("action")
        if action == "install":
            os.startfile(DOWNLOAD)
        elif action in ("signin", "error"):
            client = TS.with_name("tailscale-ipn.exe")
            os.startfile(str(client) if client.is_file() else DOWNLOAD)
        elif action == "identity":
            account = state.get("display_account")
            if not account:
                return
            if cfg["devices"] and not messagebox.askyesno(
                NAME, "Changing accounts removes existing pairings. Continue?"
            ):
                return
            with g.lock:
                if account != state.get("suggest") or state["step"] != "identity":
                    return
                g.disconnect()
                previous = cfg.copy()
                cfg.update(host=account[0], login=account[1], devices={})
                try:
                    save()
                except (OSError, win32api.error):
                    cfg.update(previous)
                    messagebox.showerror(
                        NAME, "Could not save this account. Check your Windows profile."
                    )
                    return
                state.update(step="check", request=None, failed=False)
        elif action in ("certificates", "waiting", "free", "failed"):
            with g.lock:
                if state["step"] != action or g.paused:
                    return
                state.update(request=(cfg["host"], cfg["login"]), deadline=g.now() + 600, failed=False)
            if action in ("certificates", "waiting"):
                os.startfile(DNS_SETTINGS)
        elif action == "dns":
            os.startfile(DNS_SETTINGS)
        elif action == "hotkey":
            show(2)
        elif action == "paused" and g.paused:
            pause()
        elif action in ("ready", "expired"):
            pair()
        elif action == "approve":
            approve()
        state["refresh"].set()

    def cancel_setup():
        with g.lock:
            state.update(pairing=False, expired=False, request=None)
            g.pair = None
            state["refresh"].set()

    primary = tk.Button(
        home,
        command=next_action,
        bg="#1262cc",
        fg="white",
        activebackground="#104fa2",
        activeforeground="white",
        relief="flat",
        cursor="hand2",
        font=("Segoe UI", 11, "bold"),
        padx=16,
        pady=9,
    )
    cancel = ttk.Button(home, text="Cancel", command=cancel_setup)

    def render_setup(p, node):
        step = state["step"]
        if g.paused:
            step = "paused"
        elif not state["hot"]:
            step = "hotkey"
        elif not worker.is_alive() or not monitor.is_alive() or g.io.guard.poll() is not None:
            step = "blocked"
        elif step == "ready" and not g.ready():
            step = "check"
        if state.get("pairing") and not p:
            state.update(pairing=False, expired=len(cfg["devices"]) == state.get("before_pair"))
        if step == "ready" and not p:
            if state.get("expired"):
                step = "expired"
            elif cfg["devices"]:
                step = "done"
        title, body, label = MESSAGES[step]
        phase = 1 if step in ("check", "install", "error", "signin", "identity", "dns") else 2
        action = step
        code = ""
        if step == "identity" and state.get("suggest"):
            host, login = state["suggest"]
            body += f"\n\n{login}\n{host}"
        if step == "certificates":
            body += " Atlas will set up private Serve after you enable HTTPS."
        if step in ("ready", "done", "expired"):
            phase = 3
        if step == "done":
            code = address.get()
            label = ""
            if node:
                title = "You’re connected"
                body = "Tap Calibrate on your iPhone. Follow the arrows, then save. A clicks, B right-clicks and the directional pad scrolls."
                if not state.get("show_link"):
                    code = ""
        if p and step == "ready":
            remaining = max(0, int(p["until"] - g.now() + 0.99))
            if p["approved"]:
                title, body, label = (
                    "Create your passkey",
                    "Tap Create passkey on your iPhone, then follow the Face ID prompt.",
                    "",
                )
            elif p["node"]:
                phone = state["names"].get(p["node"], "Unknown device")
                title, body, label = (
                    "Is this your iPhone?",
                    f"{phone} · {p['node']}\nOnly approve the phone you just scanned with.",
                    "Approve this phone",
                )
                action = "approve"
            else:
                title, body, label = (
                    "Scan with iPhone Camera",
                    "Tap the link that appears. Keep this window open to approve your phone.",
                    "",
                )
                code = address.get() + "#pair=" + p["secret"]
            body += f"\nCode expires in {remaining} seconds."
        progress.config(
            text="Connected"
            if node
            else f"Step {phase} of 3   ·   " + ["Tailscale", "Private connection", "iPhone"][phase - 1]
        )
        heading.config(text=title)
        caption.config(text=body)
        state.update(displayed=p, action=action, display_account=state.get("suggest"))
        if code != state.get("qr"):
            state["qr"] = code
            if code:
                qr.image = ImageTk.PhotoImage(
                    qrcode.make(code).get_image().resize((228, 228), Image.Resampling.NEAREST)
                )
                qr.config(image=qr.image)
            else:
                qr.config(image="")
                qr.image = None
        visibility = (bool(code), label, step == "waiting" or bool(p), step == "done")
        if visibility != state.get("visibility"):
            state["visibility"] = visibility
            for widget in (qr, primary, cancel, linkbar):
                widget.pack_forget()
            if code:
                qr.pack(pady=(0, 8))
            if label:
                primary.config(text=label)
                primary.pack(fill="x")
            if step == "waiting" or p:
                cancel.pack(pady=6)
            if step == "done":
                linkbar.pack(fill="x", pady=6)
        pairbtn.config(state="normal" if g.ready() and not p else "disabled")
        disconnectbtn.config(state="normal" if g.session or p else "disabled")

    def show_controller():
        state["show_link"] = True
        show()

    def exit_app():
        g.paused = True
        g.disconnect()
        stop.set()
        state["refresh"].set()
        server.should_exit = True
        root.quit()

    def start_toggle():
        startup.set(not startup.get())
        toggle()

    def item(label, fn, **kw):
        return pystray.MenuItem(label, lambda: root.after(0, fn), **kw)

    tray = pystray.Icon(
        NAME,
        icon("#67758a"),
        NAME,
        pystray.Menu(
            item("Atlas Mouse · Open dashboard", show, default=True),
            item(lambda _: state["status"], show),
            item("Pair new device", pair),
            item("Show controller QR code", show_controller),
            item("Manage paired devices", lambda: show(1)),
            item("Pause remote input", pause, checked=lambda _: g.paused),
            item("Enable keyboard", keyboard, checked=lambda _: g.keyboard),
            item("Disconnect all devices", g.disconnect),
            item("Settings", lambda: show(2)),
            item("Start with Windows", start_toggle, checked=lambda _: startup.get()),
            item("Diagnostics", lambda: show(3)),
            item("Exit", exit_app),
        ),
    )
    tray.run_detached()

    def update():
        if win32event.WaitForSingleObject(show_event, 0) == 0:
            show()
        if win32event.WaitForSingleObject(stop_event, 0) == 0:
            exit_app()
            return
        with g.lock:
            names = state["names"]
            node = g.session["node"] if g.session and g.socket else ""
            err = (
                "Receiver stopped — check port 8765"
                if not worker.is_alive()
                else "Safety monitor stopped"
                if not monitor.is_alive() or g.io.guard.poll() is not None
                else "Hotkey unavailable — change in Settings"
                if not state["hot"]
                else state["network"]
                if g.now() >= g.online_until
                else ""
            )
            text = (
                "Paused"
                if g.paused
                else err or (f"Connected · {names.get(node, node)}" if node else "Disconnected")
            )
            color = "#e39021" if g.paused else "#d83646" if err else "#16b877" if node else "#3b82f6"
            if text != state["status"]:
                state["status"] = text
                tray.icon = icon(color)
                tray.title = NAME + " · " + text[:70]
                tray.update_menu()
            if g.notice:
                g.notice = False
                tray.notify(text, NAME)
            status.config(
                text=(
                    f"{text}   ·   {g.latency} ms"
                    if node
                    else "Paused"
                    if g.paused
                    else "Private HTTPS ready"
                    if g.ready()
                    else "Setup"
                )
                + f"    ·    Pause: Ctrl + Alt + F{cfg['hotkey']}"
            )
            kb.config(text="Disable keyboard" if g.keyboard else "Enable keyboard")
            pausebtn.config(text="Resume input" if g.paused else "Pause input")
            p = g.pair
            url = "https://" + cfg["host"] + "/" if cfg["host"] else ""
            if address.get() != url:
                address.set(url)
            render_setup(p, node)
            ids = list(cfg["devices"])
            rows = [f"{names.get(n, 'Offline')}  ·  {n}" for n in ids]
            if rows != state.get("rows"):
                state.update(rows=rows, ids=ids)
                listing.delete(0, "end")
                for line in rows:
                    listing.insert("end", line)
            while g.events and time.time() - g.events[0][0] >= cfg["days"] * 86400:
                g.events.popleft()
            if list(g.events) != state.get("events"):
                state["events"] = list(g.events)
                events.delete(0, "end")
                for t, m in reversed(g.events):
                    events.insert("end", time.strftime("%H:%M:%S", time.localtime(t)) + "   " + m)
        state["drawn"] = True
        root.after(400, update)

    root.protocol("WM_DELETE_WINDOW", root.withdraw)
    if verify:
        root.withdraw()
        root.after(2400, exit_app)
    elif not cfg["devices"]:
        show()
    elif "--tray" in sys.argv:
        root.withdraw()
    root.after(400, update)
    root.mainloop()
    passed = (
        server.started
        and state.get("drawn")
        and tray.visible
        and g.io.guard.poll() is None
        and (static / "index.html").is_file()
    )
    tray.stop()
    worker.join(4)
    monitor.join(1)
    g.io.guard.stdin.close()
    g.io.guard.wait(timeout=5)
    if verify and (not passed or g.io.guard.returncode):
        raise SystemExit(4)
    mutex.Close()
