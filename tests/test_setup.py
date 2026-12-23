from unittest.mock import Mock

import pytest
from atlas_mouse.setup import TARGET, configure, inspect_network, route

HOST = "pc.example.ts.net"
ACCOUNT = HOST, "account"
STATUS = {
    "BackendState": "Running",
    "Self": {"UserID": 1, "DNSName": HOST + "."},
    "User": {"1": {"LoginName": ACCOUNT[1]}},
    "CertDomains": [HOST],
}
READY = {
    "TCP": {"443": {"HTTPS": True}},
    "Web": {HOST + ":443": {"Handlers": {"/": {"Proxy": TARGET}}}},
}


def test_enable_and_verify():
    query = Mock(side_effect=[STATUS, {}, STATUS, READY])
    execute = Mock()
    assert configure(query, execute, ACCOUNT) == "ready"
    execute.assert_called_once_with("serve", "--bg", "http://127.0.0.1:8765")


@pytest.mark.parametrize(
    "config,result",
    [
        (None, "conflict"),
        (READY, "ready"),
        ({"TCP": {"443": {"TCPForward": "local"}}}, "conflict"),
        ({"Foreground": {"another": READY}}, "conflict"),
        ({"AllowFunnel": {HOST + ":443": True}}, "funnel"),
        ({"Web": {HOST + ":443": {"Handlers": {"/": {"Text": "another app"}}}}}, "conflict"),
    ],
)
def test_preserve_existing_routes(config, result):
    execute = Mock()
    assert configure(Mock(side_effect=[STATUS, config]), execute, ACCOUNT) == result
    execute.assert_not_called()


def test_allow_nonconflicting_port():
    assert route({"TCP": {"8443": {"HTTPS": True}}}, HOST) == "free"


@pytest.mark.parametrize(
    "status,step",
    [
        ({"BackendState": "NoState"}, "signin"),
        ({**STATUS, "CertDomains": None}, "certificates"),
        ({**STATUS, "CertDomains": ["different.example.ts.net"]}, "certificates"),
        ({**STATUS, "User": {"1": {"LoginName": "different"}}}, "identity"),
    ],
)
def test_no_configuration_before_approval(status, step):
    execute = Mock()
    assert configure(Mock(side_effect=[status, {}]), execute, ACCOUNT) == step
    execute.assert_not_called()


def test_changed_account_or_listener_after_prompt():
    query = Mock(side_effect=[STATUS, {}, STATUS, {"TCP": {"443": {"HTTP": True}}}])
    assert inspect_network(query, ACCOUNT)[0] == "free"
    execute = Mock()
    assert configure(query, execute, ACCOUNT) == "conflict"
    execute.assert_not_called()


@pytest.mark.parametrize("consent", ["pending", "expired", "cancelled"])
def test_setup_waits_for_certificate_and_respects_cancel(monkeypatch, consent):
    import threading

    from atlas_mouse import desktop
    from atlas_mouse.server import Gate

    stop = threading.Event()
    cfg = {"host": HOST, "login": ACCOUNT[1]}
    gate = Gate(cfg, Mock(), Mock(), lambda: 100)
    gate.io.guard.poll.return_value = None
    state = {
        "refresh": Mock(),
        "server": Mock(started=True),
        "monitor": Mock(),
        "hot": True,
        "unlocked": True,
        "request": ACCOUNT if consent != "cancelled" else None,
        "deadline": 99 if consent == "expired" else 200,
    }
    observed = []

    def advance(_seconds):
        observed.append(state["step"])
        if len(observed) == 2:
            stop.set()

    state["refresh"].wait.side_effect = advance
    query = Mock(side_effect=[{**STATUS, "CertDomains": []}, {}, STATUS, {}, STATUS, {}, STATUS, READY])
    execute = Mock()
    monkeypatch.setattr(desktop, "ts", query)
    monkeypatch.setattr(desktop, "enable_serve", execute)
    desktop.network(gate, state, stop)
    if consent == "pending":
        assert observed == ["waiting", "ready"]
        assert gate.ready()
        execute.assert_called_once_with("serve", "--bg", TARGET)
    else:
        assert observed == ["certificates", "free"]
        assert not gate.ready()
        execute.assert_not_called()
    assert gate.pair is None
