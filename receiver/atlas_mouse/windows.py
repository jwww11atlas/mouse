import ctypes as c
import os
import subprocess
import sys
from ctypes import wintypes as w

from .server import BUTTONS, KEYS, MEDIA, SHORT

user = c.WinDLL("user32", use_last_error=True)
user.OpenInputDesktop.restype = w.HANDLE
user.GetUserObjectInformationW.argtypes = [w.HANDLE, c.c_int, w.LPVOID, w.DWORD, c.POINTER(w.DWORD)]
user.CloseDesktop.argtypes = [w.HANDLE]


def unlocked():
    handle = user.OpenInputDesktop(0, False, 1)
    if not handle:
        return False
    try:
        name = c.create_unicode_buffer(256)
        return (
            bool(user.GetUserObjectInformationW(handle, 2, name, c.sizeof(name), c.byref(w.DWORD())))
            and name.value == "Default"
        )
    finally:
        user.CloseDesktop(handle)


class Mouse(c.Structure):
    _fields_ = [
        ("dx", w.LONG),
        ("dy", w.LONG),
        ("data", w.DWORD),
        ("flags", w.DWORD),
        ("time", w.DWORD),
        ("extra", c.c_size_t),
    ]


class Key(c.Structure):
    _fields_ = [
        ("vk", w.WORD),
        ("scan", w.WORD),
        ("flags", w.DWORD),
        ("time", w.DWORD),
        ("extra", c.c_size_t),
    ]


class Payload(c.Union):
    _fields_ = [("mouse", Mouse), ("key", Key)]


class Input(c.Structure):
    _fields_ = [("kind", w.DWORD), ("value", Payload)]


def mouse(flags, x=0, y=0, data=0):
    return Input(0, Payload(mouse=Mouse(x, y, data, flags)))


def inject(items):
    if items and user.SendInput(len(items), (Input * len(items))(*items), c.sizeof(Input)) != len(items):
        raise OSError("Windows blocked input")


def button(name, up=False):
    return mouse([2, 32, 8][BUTTONS.index(name)] << int(up))


def guard():
    held = set()
    try:
        for line in sys.stdin.buffer:
            action, name = line.decode().split()
            if action == "hold":
                held.add(name)
            else:
                held.discard(name)
    finally:
        inject([button(n, True) for n in held])


class Windows:
    def __init__(self):
        self.held = set()
        cmd = [sys.executable]
        if not getattr(sys, "frozen", False):
            cmd.append(os.path.abspath(sys.argv[0]))
        self.guard = subprocess.Popen(
            cmd + ["--guard"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )

    def record(self, op, name):
        self.guard.stdin.write(f"{op} {name}\n".encode())
        self.guard.stdin.flush()

    def release(self):
        for name in self.held.copy():
            try:
                inject([button(name, True)])
            except OSError:
                continue
            self.held.remove(name)
            if self.guard.poll() is None:
                self.record("free", name)

    def send(self, op, *args):
        if not unlocked() or self.guard.poll() is not None:
            raise ValueError("Desktop unavailable")
        a = args[0]
        if op == "move":
            inject([mouse(1, *args)])
        elif op == "scroll":
            inject([mouse(flag, data=v) for flag, v in zip((4096, 2048), args) if v])
        elif op == "press":
            if a not in self.held:
                self.record("hold", a)
                self.held.add(a)
                inject([button(a)])
        elif op == "release":
            if a in self.held:
                inject([button(a, True)])
                self.held.remove(a)
                self.record("free", a)
        elif op == "click":
            if a not in self.held:
                inject([button(a), button(a, True)])
        elif op == "volume":
            import comtypes
            from pycaw.pycaw import AudioUtilities

            comtypes.CoInitialize()
            try:
                AudioUtilities.GetSpeakers().EndpointVolume.SetMasterVolumeLevelScalar(a / 100, None)
            finally:
                comtypes.CoUninitialize()
        elif op == "text":
            raw = a.encode("utf-16-le")
            inject(
                [Input(1, Payload(key=Key(0, n, f))) for n in memoryview(raw).cast("H") for f in (4, 6)]
            )
        else:
            if op == "media":
                keys = [MEDIA[a]]
            elif op == "chord":
                keys = [{"ctrl": 17, "shift": 16, "alt": 18}[a], KEYS[args[1]]]
            elif a in SHORT:
                keys = [17, ord(SHORT[a])]
            else:
                keys = [KEYS[a]]

            def stroke(k, up):
                return Input(1, Payload(key=Key(k, 0, (1 if 37 <= k <= 40 or k >= 166 else 0) | up)))

            try:
                inject([stroke(k, 0) for k in keys] + [stroke(k, 2) for k in reversed(keys)])
            except OSError:
                inject([stroke(k, 2) for k in reversed(keys)])
                raise


def safety(g, stop, state):
    msg = w.MSG()
    current = None
    while not stop.wait(0.04):
        if current != g.cfg["hotkey"]:
            user.UnregisterHotKey(None, 1)
            current = g.cfg["hotkey"]
            state["hot"] = bool(user.RegisterHotKey(None, 1, 0x4003, 111 + current))
        emergency = False
        while user.PeekMessageW(c.byref(msg), None, 0x312, 0x312, 1):
            emergency = True
        state["unlocked"] = unlocked()
        with g.lock:
            if emergency or not state["hot"] or not state["unlocked"] or g.io.guard.poll() is not None:
                if emergency:
                    g.paused = True
                g.online_until = 0
                if g.session or g.pair:
                    g.disconnect()
            if not g.socket and g.io.held:
                g.release()
            g.watchdog()
    user.UnregisterHotKey(None, 1)
