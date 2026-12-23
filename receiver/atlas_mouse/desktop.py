import json
import os
import re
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
from .windows import Windows, safety

BASE = Path(os.environ["LOCALAPPDATA"]) / "Atlas Mouse"
FILE = BASE / "settings.dpapi"
TS = Path(os.environ["ProgramFiles"]) / "Tailscale" / "tailscale.exe"
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
TARGET = "http://127.0.0.1:8765"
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


def network(g, state, stop):
    while not stop.is_set():
        try:
            s = ts("status")
            if s["BackendState"] != "Running":
                raise ValueError("Sign in to Tailscale")
            host = s["Self"]["DNSName"].lower().rstrip(".")
            login = s["User"][str(s["Self"]["UserID"])]["LoginName"]
            if not re.fullmatch(r"[a-z0-9-]+\.[a-z0-9-]+\.ts\.net", host) or not login:
                raise ValueError("Enable MagicDNS and use an untagged account")
            state["suggest"] = (host, login)
            if (host, login) != (g.cfg["host"], g.cfg["login"]):
                raise ValueError("Confirm the Tailscale identity below")
            serve = ts("serve", "status")
            if any((serve.get("AllowFunnel") or {}).values()):
                raise ValueError("Disable Funnel before continuing")
            handlers = (serve.get("Web") or {}).get(host + ":443", {}).get("Handlers", {})
            if handlers != {"/": {"Proxy": TARGET}}:
                raise ValueError("Configure a dedicated HTTPS Serve listener")
            peers = {}
            names = {}
            for p in (s.get("Peer") or {}).values():
                if p["UserID"] == s["Self"]["UserID"] and not p.get("Tags") and p.get("ID"):
                    names[p["ID"]] = p["HostName"]
                    for ip in p["TailscaleIPs"]:
                        peers[ip] = p["ID"]
            with g.lock:
                g.peers = peers
                state.update(names=names, network="Private HTTPS ready")
                if (
                    state["hot"]
                    and state["unlocked"]
                    and state["server"].started
                    and state["monitor"].is_alive()
                    and g.io.guard.poll() is None
                ):
                    g.online_until = g.now() + 10
        except (
            OSError,
            subprocess.SubprocessError,
            KeyError,
            TypeError,
            ValueError,
            AttributeError,
        ) as e:
            state["network"] = (
                str(e) if type(e) is ValueError else "Check Tailscale installation and login"
            )
            with g.lock:
                g.online_until = 0
        stop.wait(3)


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
        messagebox.showinfo(NAME, "Already running. Open Atlas Mouse from the system tray.")
        return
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
    ttk.Label(frame, text=NAME, font=("Segoe UI", 20, "bold")).pack(anchor="w")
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
            g.disconnect()

    def keyboard():
        with g.lock:
            g.keyboard = not g.keyboard

    def show(page=0):
        root.deiconify()
        root.lift()
        tabs.select(page)

    def pair():
        show()
        try:
            g.begin()
        except ValueError:
            messagebox.showwarning(
                NAME, "Complete setup, check the emergency hotkey and resume input first."
            )

    bar = row(frame)
    pausebtn = btn(bar, "Pause input", pause)
    btn(bar, "Disconnect all devices", g.disconnect)
    btn(bar, "Pair new device", pair)
    tabs = ttk.Notebook(frame)
    tabs.pack(fill="both", expand=True, pady=8)
    home, devices, prefs, logs, wizard = [ttk.Frame(tabs, padding=10) for _ in range(5)]
    for tab, label in zip(
        (home, devices, prefs, logs, wizard),
        ("Controller", "Devices", "Settings", "Diagnostics", "Setup"),
    ):
        tabs.add(tab, text=label)
    address = tk.StringVar()
    ttk.Entry(home, textvariable=address, state="readonly", width=55).pack(fill="x")
    qr = ttk.Label(home)
    qr.pack(pady=6)
    caption = ttk.Label(home, wraplength=490)
    caption.pack()

    def approve():
        with g.lock:
            p = g.pair
            if p and p["node"] and p is state.get("displayed") and g.now() < p["until"]:
                p["approved"] = True

    approvebtn = ttk.Button(home, text="Approve this phone", command=approve)
    approvebtn.pack(pady=6)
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
    steps = [
        "Install Tailscale for Windows and iPhone. Sign in to the same personal account on both devices. Connect both. Enable MagicDNS and HTTPS in Tailscale DNS settings.",
        "Confirm your account below. Reserve HTTPS port 443 on this PC for Atlas Mouse. Check tailscale serve status first. If unused, run the command below in PowerShell. Never enable Funnel.",
        "Wait for Private HTTPS ready. Select Pair new device, scan the QR with Camera and check the device name before approving here. Create a passkey with Face ID within 60 seconds.",
        "Open the private page in Safari. Share → Add to Home Screen. Launch it and sign in with your passkey. Tap Enable motion and allow sensor access.",
        "Choose Settings → Calibrate. Test movement on an empty desktop. Press Ctrl + Alt + F12 (or your chosen key) to pause immediately.",
    ]
    step = tk.IntVar()
    guide = ttk.Label(wizard, wraplength=460, justify="left")
    guide.pack(anchor="w", pady=14)

    def advance(n):
        step.set(max(0, min(len(steps) - 1, step.get() + n)))
        guide.config(text=f"{step.get() + 1} / {len(steps)}\n\n{steps[step.get()]}")

    advance(0)
    r = row(wizard)
    btn(r, "Back", lambda: advance(-1))
    btn(r, "Next", lambda: advance(1))

    def confirm():
        if "suggest" not in state:
            return messagebox.showinfo(NAME, "Sign in to Tailscale first.")
        host, login = state["suggest"]
        if messagebox.askyesno(
            NAME, f"Trust only {login} on {host}?\nChanging identity resets pairings."
        ):
            with g.lock:
                g.disconnect()
                if (cfg["host"], cfg["login"]) != (host, login):
                    cfg.update(host=host, login=login, devices={})
                save()

    btn(r, "Confirm identity", confirm)
    serve_command = tk.StringVar(value="tailscale serve --bg " + TARGET)
    ttk.Entry(wizard, textvariable=serve_command, state="readonly", width=56).pack(fill="x", pady=12)

    def exit_app():
        g.paused = True
        g.disconnect()
        stop.set()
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
            item("Show controller QR code", show),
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
                text=f"{text}   ·   Ctrl + Alt + F{cfg['hotkey']}   ·   {g.latency if node else '—'} ms\nTailscale: {state['network']}"
            )
            kb.config(text="Disable keyboard" if g.keyboard else "Enable keyboard")
            pausebtn.config(text="Resume input" if g.paused else "Pause input")
            p = g.pair
            url = "https://" + cfg["host"] + "/" if cfg["host"] else ""
            data = url + ("#pair=" + p["secret"] if p and not p["node"] else "")
            if data != state.get("qr"):
                state["qr"] = data
                address.set(url)
                if data:
                    qr.image = ImageTk.PhotoImage(
                        qrcode.make(data).get_image().resize((250, 250), Image.Resampling.NEAREST)
                    )
                    qr.config(image=qr.image)
            state["displayed"] = p
            approvebtn.config(state="normal" if p and p["node"] and not p["approved"] else "disabled")
            caption.config(
                text=(
                    "Approve only your phone: "
                    + names.get(p["node"], str(p["node"]))
                    + " · "
                    + p["node"]
                    if p and p["node"] and not p["approved"]
                    else "Create your passkey on iPhone"
                    if p and p["approved"]
                    else "Scan to pair"
                    if p
                    else "Open on a paired phone"
                )
                + (f" · {max(0, int(p['until'] - g.now()))} s" if p else "")
            )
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
    elif not cfg["host"]:
        show(4)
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
