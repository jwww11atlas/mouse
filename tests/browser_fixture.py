"""Loopback TLS test with fake Serve metadata. Never import the native input driver."""

import asyncio
import datetime as dt
import os
import socket
import ssl
import sys
import tempfile
from pathlib import Path
from unittest.mock import Mock

import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives import serialization as ser
from cryptography.hazmat.primitives.asymmetric import ec

sys.path.insert(0, "receiver")
from atlas_mouse.server import MEDIA, Gate, create

host = "pc.atlas.test"
g = Gate(
    {"host": host, "login": "test", "devices": {}, "idle": 300, "allowed": list(MEDIA)}, Mock(), Mock()
)
g.online_until = g.now() + 180
g.peers = {"phone": "iphone"}
app = create(g, "apps/controller/dist")


async def proxy(scope, receive, send):
    if scope["type"] != "lifespan":
        scope["headers"].extend(
            [
                (b"x-forwarded-proto", b"https"),
                (b"x-forwarded-host", host.encode()),
                (b"x-forwarded-for", b"phone"),
                (b"tailscale-user-login", b"test"),
            ]
        )
        if scope["path"] == "/auth/register" and g.pair and g.pair["node"]:
            g.pair["approved"] = True
    await app(scope, receive, send)


async def relay(client, writer):
    reader, upstream = await asyncio.open_connection("127.0.0.1", int(os.environ["ATLAS_TEST_PORT"]))

    async def copy(src, dest):
        try:
            while data := await src.read(65536):
                dest.write(data)
                await dest.drain()
        except ConnectionError:
            pass
        finally:
            dest.close()

    await asyncio.gather(copy(client, upstream), copy(reader, writer))


async def native(pem):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(pem)
    async with await asyncio.start_server(relay, "127.0.0.1", 0, ssl=context) as server:
        print(server.sockets[0].getsockname()[1], os.environ["ATLAS_TEST_PAIR"], flush=True)
        await server.serve_forever()


with tempfile.TemporaryDirectory() as folder:
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, host)])
    now = dt.datetime.now(dt.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + dt.timedelta(hours=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName(host)]), critical=False)
        .sign(key, hashes.SHA256())
    )
    pem = Path(folder) / "test.pem"
    pem.write_bytes(
        key.private_bytes(ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.NoEncryption())
        + cert.public_bytes(ser.Encoding.PEM)
    )
    if "ATLAS_TEST_PORT" in os.environ:
        asyncio.run(native(pem))
        sys.exit()
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    config = uvicorn.Config(
        proxy,
        host="127.0.0.1",
        ssl_certfile=str(pem),
        access_log=False,
        proxy_headers=False,
        ws="websockets-sansio",
        ws_max_size=1024,
        log_level="error",
    )
    print(sock.getsockname()[1], g.begin(), flush=True)
    uvicorn.Server(config).run(sockets=[sock])
