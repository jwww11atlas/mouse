import asyncio
import json
import math
import secrets
import threading
import time
from collections import deque

import webauthn as wa
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.websockets import WebSocketDisconnect
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    UserVerificationRequirement,
)

UV = UserVerificationRequirement.REQUIRED
COOKIE = "__Host-atlas"
MEDIA = {
    "play": 179,
    "next": 176,
    "previous": 177,
    "louder": 175,
    "quieter": 174,
    "mute": 173,
    "back": 166,
    "forward": 167,
    "fullscreen": 122,
}
KEYS = dict(
    backspace=8,
    tab=9,
    enter=13,
    escape=27,
    left=37,
    up=38,
    right=39,
    down=40,
    **{f"F{i}": 111 + i for i in range(1, 13)},
)
SHORT = {"copy": "C", "paste": "V", "cut": "X", "undo": "Z", "redo": "Y", "select": "A"}
BUTTONS = ["primary", "middle", "secondary"]


def require(ok):
    if not ok:
        raise ValueError("denied")


def valid_command(a, keyboard, allowed):
    require(type(a) is list and 1 <= len(a) <= 3 and type(a[0]) is str)
    op, *args = a
    if op in ("move", "scroll"):
        require(len(args) == 2 and all(type(n) is int and abs(n) <= 500 for n in args))
    elif op in ("press", "release", "click"):
        require(len(args) == 1 and args[0] in BUTTONS)
    elif op == "media":
        require(len(args) == 1 and args[0] in MEDIA and args[0] in allowed)
    elif op == "volume":
        require(len(args) == 1 and type(args[0]) is int and 0 <= args[0] <= 100 and op in allowed)
    elif op == "text":
        require(
            keyboard
            and len(args) == 1
            and type(args[0]) is str
            and 1 <= len(args[0]) <= 64
            and all(ord(c) >= 32 and ord(c) != 127 for c in args[0])
        )
        args[0].encode("utf-16-le")
    elif op == "key":
        require(
            keyboard
            and len(args) == 1
            and (args[0] in KEYS or (args[0] in SHORT and args[0] in allowed))
        )
    elif op == "chord":
        require(
            keyboard
            and len(args) == 2
            and args[0] in ("shift", "ctrl", "alt")
            and args[1] in ("left", "right", "up", "down")
        )
    elif op == "ping":
        require(len(args) == 1 and type(args[0]) is int and 0 <= args[0] <= 60000)
    else:
        require(op == "disconnect" and not args)


class Gate:
    def __init__(self, config, backend, save, clock=time.monotonic):
        self.cfg, self.io, self.save, self.now = config, backend, save, clock
        self.lock = threading.RLock()
        self.peers = {}
        self.online_until = 0
        self.paused = False
        self.keyboard = False
        self.events = deque(maxlen=200)
        self.attempts = deque()
        self.pair = None
        self.auth = {}
        self.session = None
        self.socket = None
        self.latency = 0
        self.notice = False

    def log(self, msg):
        with self.lock:
            self.events.append((time.time(), msg))

    def disconnect(self):
        with self.lock:
            self.pair = None
            self.auth.clear()
            self.session = None
            self.release()
            self.log("Disconnected")

    def release(self):
        self.socket = None
        self.io.release()

    def revoke(self, node):
        with self.lock:
            self.disconnect()
            self.cfg["devices"].pop(node, None)
            self.save()

    def ready(self):
        return (
            self.cfg["host"] and self.cfg["login"] and not self.paused and self.now() < self.online_until
        )

    def identify(self, h, origin=True):
        host = self.cfg["host"]
        require(self.ready())
        for k, v in {
            "host": host,
            "x-forwarded-host": host,
            "x-forwarded-proto": "https",
            "tailscale-user-login": self.cfg["login"],
        }.items():
            require(h.getlist(k) == [v])
        if origin or "origin" in h:
            require(h.getlist("origin") == ["https://" + host])
        addresses = h.getlist("x-forwarded-for")
        require(len(addresses) == 1 and addresses[0] in self.peers)
        return self.peers[addresses[0]]

    def begin(self):
        with self.lock:
            require(self.ready())
            self.pair = {
                "secret": secrets.token_urlsafe(32),
                "until": self.now() + 60,
                "node": None,
                "approved": False,
            }
            return self.pair["secret"]

    def ceremony(self, node, op, body):
        now = self.now()
        while self.attempts and self.attempts[0] < now - 60:
            self.attempts.popleft()
        require(len(self.attempts) < 90)
        self.attempts.append(now)
        devices = self.cfg["devices"]
        host = self.cfg["host"]
        p = self.pair
        if op in ("claim", "register", "finish"):
            require(p and now < p["until"] and secrets.compare_digest(p["secret"], body["secret"]))
            if op == "claim":
                require(not p["node"] and node not in devices)
                p["node"] = node
                return {}
            require(node == p["node"])
            if not p["approved"]:
                return {"waiting": True}
            if op == "register":
                opts = wa.generate_registration_options(
                    rp_id=host,
                    rp_name="Atlas Mouse",
                    user_name=node,
                    timeout=max(1, int((p["until"] - now) * 1000)),
                    authenticator_selection=AuthenticatorSelectionCriteria(user_verification=UV),
                )
                p["challenge"] = opts.challenge
                return json.loads(wa.options_to_json(opts))
            challenge = p["challenge"]
            self.pair = None
            result = wa.verify_registration_response(
                credential=body["credential"],
                expected_challenge=challenge,
                expected_origin="https://" + host,
                expected_rp_id=host,
                require_user_verification=True,
            )
            require(
                self.now() < p["until"]
                and all(d["id"] != result.credential_id.hex() for d in devices.values())
            )
            devices[node] = {
                "id": result.credential_id.hex(),
                "key": result.credential_public_key.hex(),
                "count": result.sign_count,
            }
            try:
                self.save()
            except (OSError, RuntimeError):
                devices.pop(node, None)
                raise
            self.log("Paired device")
            return {}
        d = devices[node]
        if op == "options":
            opts = wa.generate_authentication_options(
                rp_id=host,
                user_verification=UV,
                allow_credentials=[PublicKeyCredentialDescriptor(id=bytes.fromhex(d["id"]))],
            )
            self.auth[node] = (opts.challenge, now + 60)
            return json.loads(wa.options_to_json(opts))
        require(op == "login")
        challenge, until = self.auth.pop(node)
        require(now < until)
        result = wa.verify_authentication_response(
            credential=body["credential"],
            expected_challenge=challenge,
            expected_origin="https://" + host,
            expected_rp_id=host,
            credential_public_key=bytes.fromhex(d["key"]),
            credential_current_sign_count=d["count"],
            require_user_verification=True,
        )
        require(result.credential_id.hex() == d["id"])
        d["count"] = result.new_sign_count
        self.save()
        self.disconnect()
        self.session = {
            "node": node,
            "token": secrets.token_urlsafe(32),
            "until": now + 1800,
            "active": now,
        }
        return {}

    def authorized(self):
        s = self.session
        return (
            self.ready()
            and s
            and self.now() < s["until"]
            and self.now() - s["active"] < self.cfg["idle"]
            and s["node"] in self.cfg["devices"]
            and s["node"] in self.peers.values()
        )

    def attach(self, node, token, sock):
        require(
            self.authorized()
            and node == self.session["node"]
            and not self.socket
            and secrets.compare_digest(token, self.session["token"])
        )
        self.socket = sock
        self.sequence = 0
        self.last = self.now()
        self.tokens = 100
        self.notice = True
        self.log("Controller connected")

    def input(self, sock, data):
        require(sock is self.socket and self.authorized())
        now = self.now()
        self.tokens = min(100, self.tokens + 150 * (now - self.last)) - 1
        require(self.tokens >= 0 and now - self.last < 3)
        self.last = now
        require(type(data) is list and len(data) == 3)
        seq, stamp, a = data
        require(
            type(seq) is int
            and seq == self.sequence + 1
            and type(stamp) in (float, int)
            and math.isfinite(stamp)
            and -500 <= now * 1000 - stamp <= 2500
        )
        self.sequence = seq
        valid_command(a, self.keyboard, self.cfg["allowed"])
        if a[0] == "ping":
            self.latency = a[1]
            return [seq, now * 1000, self.keyboard, None, self.cfg["allowed"]]
        if a[0] == "disconnect":
            self.disconnect()
        elif a[0] not in ("move", "scroll") or now * 1000 - stamp < 180:
            if a[0] != "release":
                self.session["active"] = now
            self.io.send(*a)

    def watchdog(self):
        with self.lock:
            if self.pair and (not self.ready() or self.now() >= self.pair["until"]):
                self.pair = None
            if self.session and not self.authorized():
                self.disconnect()
            elif self.socket and self.now() - self.last >= 3:
                self.release()


def create(g, root):
    app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)

    @app.middleware("http")
    async def secure(req: Request, call_next):
        try:
            with g.lock:
                req.state.node = g.identify(req.headers, req.method != "GET")
        except ValueError:
            return Response(status_code=403)
        r = await call_next(req)
        r.headers.update(
            {
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
                "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
                "Content-Security-Policy": f"default-src 'self'; connect-src 'self' wss://{g.cfg['host']}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
            }
        )
        return r

    @app.post("/auth/{op}")
    async def auth(op: str, req: Request):
        try:
            require(req.headers.get("content-type") == "application/json")
            buf = bytearray()
            async for chunk in req.stream():
                require(len(buf) + len(chunk) <= 32768)
                buf.extend(chunk)
            with g.lock:
                node = g.identify(req.headers)
                require(node == req.state.node)
                r = JSONResponse(g.ceremony(node, op, json.loads(buf)))
                if op == "login":
                    r.set_cookie(
                        COOKIE,
                        g.session["token"],
                        secure=True,
                        httponly=True,
                        samesite="strict",
                        max_age=1800,
                    )
                return r
        except Exception:  # noqa: BLE001 - fail closed without logging WebAuthn payloads
            g.log("Authentication refused")
            raise HTTPException(403, "Authorization failed") from None

    @app.websocket("/control")
    async def control(ws: WebSocket):
        try:
            with g.lock:
                g.attach(g.identify(ws.headers), ws.cookies.get(COOKIE, ""), ws)
                g.sequence = secrets.randbits(46)
                initial = g.sequence
            await ws.accept()
            await ws.send_json([0, g.now() * 1000, g.keyboard, initial, g.cfg["allowed"]])
            while ws is g.socket:
                text = await asyncio.wait_for(ws.receive_text(), 3)
                require(len(text.encode()) <= 1024)
                with g.lock:
                    reply = g.input(ws, json.loads(text))
                if reply:
                    await ws.send_json(reply)
        except (
            WebSocketDisconnect,
            TimeoutError,
            ValueError,
            KeyError,
            TypeError,
            OverflowError,
            RecursionError,
        ):
            pass
        finally:
            with g.lock:
                if ws is g.socket:
                    g.release()
            try:
                await ws.close(1008)
            except RuntimeError:
                pass

    app.mount("/", StaticFiles(directory=root, html=True))
    return app
