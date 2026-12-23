import secrets
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from atlas_mouse.server import COOKIE, MEDIA, Gate, create, valid_command, wa
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

HOST = "pc.test.ts.net"
HEAD = {
    "host": HOST,
    "origin": "https://" + HOST,
    "x-forwarded-host": HOST,
    "x-forwarded-proto": "https",
    "x-forwarded-for": "phone",
    "tailscale-user-login": "test",
}


@pytest.fixture
def g():
    gate = Gate(
        {"host": HOST, "login": "test", "devices": {}, "idle": 30, "allowed": list(MEDIA)},
        Mock(),
        Mock(),
        lambda: gate.time,
    )
    gate.time = 100
    gate.online_until = 500
    gate.peers = {"phone": "node", "second": "other"}
    return gate


def active(g):
    g.cfg["devices"]["node"] = {}
    token = secrets.token_urlsafe(32)
    g.session = {"token": token, "node": "node", "until": 200, "active": 100}
    return {**HEAD, "cookie": f"{COOKIE}={token}"}


def test_pair_expiration(g):
    d = {"secret": g.begin()}
    g.time += 60
    with pytest.raises(ValueError):
        g.ceremony("node", "claim", d)


def test_pair_approval_replay_and_auth(g, monkeypatch):
    d = {"secret": g.begin(), "credential": {}}
    g.ceremony("node", "claim", d)
    assert g.ceremony("node", "register", d)["waiting"]
    with pytest.raises(ValueError):
        g.ceremony("other", "register", d)
    g.pair["approved"] = True
    assert g.ceremony("node", "register", d)["authenticatorSelection"]["userVerification"] == "required"
    reg = Mock(
        return_value=SimpleNamespace(credential_id=b"a", credential_public_key=b"public", sign_count=0)
    )
    monkeypatch.setattr(wa, "verify_registration_response", reg)
    g.ceremony("node", "finish", d)
    assert reg.call_args.kwargs["require_user_verification"]
    with pytest.raises(ValueError):
        g.ceremony("node", "finish", d)
    assert g.ceremony("node", "options", {})["rpId"] == HOST
    auth = Mock(return_value=SimpleNamespace(credential_id=b"a", new_sign_count=1))
    monkeypatch.setattr(wa, "verify_authentication_response", auth)
    g.ceremony("node", "login", d)
    assert auth.call_args.kwargs["expected_origin"] == "https://" + HOST
    assert auth.call_args.kwargs["require_user_verification"]
    with pytest.raises(KeyError):
        g.ceremony("node", "login", d)
    g.revoke("node")
    assert not g.session and not g.cfg["devices"]


@pytest.mark.parametrize(
    "bad",
    [
        {"origin": "https://atlasdev.github.io"},
        {"host": "outside.test"},
        {"tailscale-user-login": "other"},
        {"x-forwarded-for": "second"},
        {"x-forwarded-proto": "http"},
        {"cookie": ""},
        {"origin": None},
    ],
)
def test_denied(g, bad, tmp_path):
    h = {k: v for k, v in {**active(g), **bad}.items() if v is not None}
    with TestClient(create(g, tmp_path)) as c:
        with pytest.raises(WebSocketDisconnect), c.websocket_connect("/control", headers=h):
            pytest.fail("accepted")
        if "cookie" not in bad and bad.get("x-forwarded-for") != "second":
            assert c.post("/auth/options", headers=h, json={}).status_code == 403
    g.io.send.assert_not_called()


def test_disconnect(g, tmp_path):
    with TestClient(create(g, tmp_path)) as c, c.websocket_connect("/control", headers=active(g)) as w:
        initial = w.receive_json()[3]
        w.send_json([initial + 1, 100000, ["press", "primary"]])
        w.send_json([initial + 2, 100000, ["ping", 1]])
        assert w.receive_json()[0] == initial + 2
    g.io.release.assert_called()
    g.io.send.assert_called_once_with("press", "primary")


@pytest.mark.parametrize(
    "command",
    [
        [],
        ["move", True, 0],
        ["move", 501, 0],
        ["scroll", 0, float("nan")],
        ["launch", "cmd"],
        ["key", "enter"],
        ["media", "unknown"],
        ["text", "x"],
        ["click", "wrong"],
        ["ping", -1],
    ],
)
def test_bad_commands(command):
    with pytest.raises(ValueError):
        valid_command(command, False, list(MEDIA))


def attach(g):
    active(g)
    g.attach("node", g.session["token"], "socket")


def test_rate(g):
    attach(g)
    for i in range(100):
        g.input("socket", [i + 1, 100000, ["ping", 0]])
    with pytest.raises(ValueError):
        g.input("socket", [101, 100000, ["ping", 0]])


def test_stale_and_replay(g):
    attach(g)
    g.input("socket", [1, 99000, ["move", 1, 1]])
    g.io.send.assert_not_called()
    with pytest.raises(ValueError):
        g.input("socket", [1, 100000, ["move", 1, 1]])


def test_idle_watchdog(g):
    attach(g)
    g.time += 4
    g.watchdog()
    assert not g.socket and g.session
    g.io.release.assert_called_once()
    g.time += 30
    g.watchdog()
    assert not g.session


def test_emergency(g):
    attach(g)
    g.paused = True
    g.disconnect()
    assert not g.ready() and not g.session
    g.io.release.assert_called_once()
