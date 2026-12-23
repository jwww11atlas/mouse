use crate::{
    input::{Input, parse},
    state::*,
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        DefaultBodyLimit, Path, Request, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use passkey_auth::{CosePublicKey, CredentialId, PasskeyCredential, Webauthn};
use serde_json::{Value, json};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;
use tokio::time::timeout;

static STATIC: include_dir::Dir<'_> =
    include_dir::include_dir!("$CARGO_MANIFEST_DIR/../apps/controller/dist");
const DENY: StatusCode = StatusCode::FORBIDDEN;
fn one<'a>(h: &'a HeaderMap, key: &str) -> Option<&'a str> {
    let mut it = h.get_all(key).iter();
    let first = it.next()?.to_str().ok()?;
    it.next().is_none().then_some(first)
}
fn identify(g: &mut Gate, h: &HeaderMap, origin: bool) -> Option<String> {
    if !g.ready() {
        return None;
    }
    let host = g.cfg.host.as_str();
    if one(h, "host") != Some(host)
        || one(h, "x-forwarded-host") != Some(host)
        || one(h, "x-forwarded-proto") != Some("https")
        || one(h, "tailscale-user-login") != Some(&g.cfg.login)
        || ((origin || h.contains_key("origin"))
            && one(h, "origin") != Some(&format!("https://{host}")))
    {
        return None;
    }
    g.net.peers.get(one(h, "x-forwarded-for")?).cloned()
}
async fn secure(
    State(s): State<Shared>,
    mut req: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let wait = {
        let g = s.lock().unwrap();
        if g.paused || g.cfg.host.is_empty() || one(req.headers(), "host") != Some(&g.cfg.host) {
            return Err(DENY);
        }
        let stale = g.checked.is_none_or(|t| t.elapsed() >= seconds(6)) || g.net.step != "ready";
        if stale {
            g.wake()
        }
        stale.then_some(g.checked)
    };
    if let Some(old) = wait {
        timeout(seconds(8), async {
            while s.lock().unwrap().checked == old {
                tokio::time::sleep(Duration::from_millis(30)).await
            }
        })
        .await
        .map_err(|_| DENY)?;
    }
    let (host, node) = {
        let mut g = s.lock().unwrap();
        let node = identify(
            &mut g,
            req.headers(),
            req.method() != "GET" || req.uri().path() == "/control",
        )
        .ok_or(DENY)?;
        (g.cfg.host.clone(), node)
    };
    req.extensions_mut().insert(node);
    let mut r = next.run(req).await;
    let h = r.headers_mut();
    for (k, v) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "no-referrer"),
        ("x-content-type-options", "nosniff"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=()",
        ),
    ] {
        h.insert(k, v.parse().unwrap());
    }
    h.insert("content-security-policy",format!("default-src 'self'; connect-src 'self' wss://{host}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'").parse().map_err(|_|DENY)?);
    Ok(r)
}
async fn asset(uri: axum::http::Uri) -> Result<Response, StatusCode> {
    let name = match uri.path() {
        "/" => "index.html",
        s => s.trim_start_matches('/'),
    };
    let file = STATIC.get_file(name).ok_or(StatusCode::NOT_FOUND)?;
    let mime = match name.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("png") => "image/png",
        Some("webmanifest") => "application/manifest+json",
        _ => return Err(StatusCode::NOT_FOUND),
    };
    Ok(([("content-type", mime)], file.contents()).into_response())
}
fn equal(a: &str, b: &str) -> bool {
    bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}
fn credential(body: &Value) -> Option<Value> {
    let c = &body["credential"];
    if c["type"] != "public-key" || c["rawId"] != c["id"] {
        return None;
    }
    let mut v = c["response"].clone();
    v.as_object_mut()?.insert("id".into(), c["id"].clone());
    Some(v)
}
fn ceremony(g: &mut Gate, node: &str, op: &str, body: Value) -> Option<Value> {
    let now = Instant::now();
    g.attempts.retain(|t| t.elapsed() < seconds(60));
    if g.attempts.len() >= 90 {
        return None;
    }
    g.attempts.push_back(now);
    let host = &g.cfg.host;
    let wa = Webauthn::new(host, "Atlas Mouse", &format!("https://{host}"))
        .require_user_verification(true);
    if matches!(op, "claim" | "register" | "finish") {
        let p = g.pair.as_mut()?;
        if now >= p.expires || !equal(&p.secret, body["secret"].as_str()?) {
            return None;
        }
        if op == "claim" {
            if p.node.is_some() || g.cfg.devices.contains_key(node) {
                return None;
            }
            p.node = Some(node.into());
            return Some(json!({}));
        }
        if p.node.as_deref() != Some(node) {
            return None;
        }
        if !p.approved {
            return Some(json!({"waiting":true}));
        }
        if op == "register" {
            let (mut opts, state) = wa.start_registration(node.as_bytes(), node, node, &[]);
            opts.timeout = (p.expires - now).as_millis().max(1) as u32;
            p.challenge = Some(state);
            return Some(json!(opts));
        }
        let pair = g.pair.take()?;
        let result = wa
            .finish_registration(
                &pair.challenge?,
                &serde_json::from_value(credential(&body)?).ok()?,
            )
            .ok()?;
        let id = hex::encode(result.id.0);
        if Instant::now() >= pair.expires || g.cfg.devices.values().any(|d| d.id == id) {
            return None;
        }
        let mut cfg = g.cfg.clone();
        cfg.devices.insert(
            node.into(),
            Device {
                id,
                key: hex::encode(result.public_key_cose.0),
                count: result.counter,
            },
        );
        if !g.update(cfg) {
            return None;
        }
        g.log("Paired device");
        return Some(json!({}));
    }
    let d = g.cfg.devices.get(node)?;
    let id = CredentialId(hex::decode(&d.id).ok()?);
    if op == "options" {
        let (opts, state) = wa.start_authentication(&[id]);
        g.auth.insert(node.into(), (now + seconds(60), state));
        g.wake();
        return Some(json!(opts));
    }
    if op != "login" {
        return None;
    }
    let (until, state) = g.auth.remove(node)?;
    if now >= until {
        return None;
    }
    let stored = PasskeyCredential::new(id, CosePublicKey(hex::decode(&d.key).ok()?), d.count);
    let result = wa
        .finish_authentication(
            &state,
            &serde_json::from_value(credential(&body)?).ok()?,
            &stored,
        )
        .ok()?;
    if !result.user_verified
        || result.credential_id != stored.id
        || ((d.count != 0 || result.new_counter != 0) && result.new_counter <= d.count)
    {
        return None;
    }
    let mut cfg = g.cfg.clone();
    cfg.devices.get_mut(node)?.count = result.new_counter;
    if !g.update(cfg) {
        return None;
    }
    g.disconnect();
    g.session = Some(Session {
        node: node.into(),
        token: random(),
        expires: now + seconds(1800),
        active: now,
    });
    g.wake();
    Some(json!({}))
}
async fn auth(
    State(s): State<Shared>,
    Path(op): Path<String>,
    axum::Extension(node): axum::Extension<String>,
    h: HeaderMap,
    buf: Bytes,
) -> Result<Response, StatusCode> {
    let mut g = s.lock().unwrap();
    if one(&h, "content-type") != Some("application/json")
        || identify(&mut g, &h, true) != Some(node.clone())
    {
        return Err(DENY);
    }
    let body = serde_json::from_slice(&buf).map_err(|_| DENY)?;
    let mut r = Json(ceremony(&mut g, &node, &op, body).ok_or_else(|| {
        g.log("Authentication refused");
        DENY
    })?)
    .into_response();
    if op == "login" {
        r.headers_mut().insert(
            "set-cookie",
            format!(
                "__Host-atlas={}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800",
                g.session.as_ref().ok_or(DENY)?.token
            )
            .parse()
            .unwrap(),
        );
    }
    Ok(r)
}
fn permitted(g: &mut Gate, node: &str, token: &str) -> bool {
    g.authorized()
        && g.socket.is_none()
        && g.session
            .as_ref()
            .is_some_and(|v| v.node == node && equal(&v.token, token))
}
async fn control(
    State(s): State<Shared>,
    axum::Extension(node): axum::Extension<String>,
    h: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    let token = one(&h, "cookie")
        .and_then(|v| {
            v.split(';')
                .find_map(|c| c.trim().strip_prefix("__Host-atlas="))
        })
        .ok_or(DENY)?
        .to_owned();
    if !permitted(&mut s.lock().unwrap(), &node, &token) {
        return Err(DENY);
    }
    Ok(upgrade
        .max_message_size(1024)
        .max_frame_size(1024)
        .read_buffer_size(4096)
        .on_upgrade(move |ws| run_socket(ws, s, node, token)))
}
fn millis(g: &Gate) -> f64 {
    g.start.elapsed().as_secs_f64() * 1000.
}
fn frame(g: &mut Gate, id: u64, msg: &str) -> Option<Option<Value>> {
    if msg.len() > 1024 || !g.authorized() {
        return None;
    }
    let (seq, stamp, a): (u64, f64, Value) = serde_json::from_str(msg).ok()?;
    let now = millis(g);
    let socket = g.socket.as_mut()?;
    let elapsed = socket.last.elapsed().as_secs_f64();
    socket.tokens = (socket.tokens + 150. * elapsed).min(100.) - 1.;
    if socket.id != id
        || seq != socket.seq.checked_add(1)?
        || !(-500.0..=2500.0).contains(&(now - stamp))
        || elapsed >= 3.
        || socket.tokens < 0.
    {
        return None;
    }
    socket.last = Instant::now();
    socket.seq = seq;
    match parse(&a, g.keyboard, &g.cfg.allowed)? {
        Input::Ping(n) => {
            g.latency = n;
            Some(Some(json!([seq, now, g.keyboard, null, g.cfg.allowed])))
        }
        Input::Disconnect => {
            g.disconnect();
            None
        }
        Input::Move(..) | Input::Scroll(..) if now - stamp >= 180. => Some(None),
        cmd => {
            if !matches!(cmd, Input::Button(_, false, true)) {
                g.session.as_mut()?.active = Instant::now()
            }
            if let Some(io) = &mut g.driver {
                if !io.send(cmd) {
                    return None;
                }
            }
            Some(None)
        }
    }
}
async fn run_socket(mut ws: WebSocket, s: Shared, node: String, token: String) {
    let id = getrandom::u64().unwrap() >> 18;
    let hello = {
        let mut g = s.lock().unwrap();
        if !permitted(&mut g, &node, &token) {
            return;
        }
        g.socket = Some(Socket {
            id,
            seq: id,
            last: Instant::now(),
            tokens: 100.,
        });
        g.notice = true;
        g.log("Controller connected");
        json!([0, millis(&g), g.keyboard, id, g.cfg.allowed])
    };
    let mut reply = Some(hello);
    loop {
        if let Some(v) = reply.take() {
            if !matches!(
                timeout(seconds(2), ws.send(Message::Text(v.to_string().into()))).await,
                Ok(Ok(()))
            ) {
                break;
            }
        }
        let Ok(Some(Ok(msg))) = timeout(seconds(3), ws.recv()).await else {
            break;
        };
        let Message::Text(text) = msg else { break };
        let Some(r) = frame(&mut s.lock().unwrap(), id, &text) else {
            break;
        };
        reply = r;
    }
    let mut g = s.lock().unwrap();
    if g.socket.as_ref().is_some_and(|v| v.id == id) {
        g.release()
    }
}
pub fn app(s: Shared) -> Router {
    Router::new()
        .route("/auth/{op}", post(auth))
        .route("/control", get(control))
        .fallback(get(asset))
        .layer(DefaultBodyLimit::max(32768))
        .layer(middleware::from_fn_with_state(s.clone(), secure))
        .with_state(s)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex, mpsc};
    fn fake() -> Shared {
        let (tx, _) = mpsc::sync_channel(1);
        let mut cfg = Config::default();
        cfg.host = "pc.atlas.test".into();
        cfg.login = "test".into();
        let mut g = Gate::new(cfg, None, tx);
        g.hot = true;
        g.net.step = "ready";
        g.checked = Some(Instant::now());
        g.net.peers.insert("phone".into(), "iphone".into());
        Arc::new(Mutex::new(g))
    }
    fn proxy_headers(h: &mut HeaderMap) {
        for (k, v) in [
            ("x-forwarded-proto", "https"),
            ("x-forwarded-host", "pc.atlas.test"),
            ("x-forwarded-for", "phone"),
            ("tailscale-user-login", "test"),
        ] {
            h.insert(k, v.parse().unwrap());
        }
    }
    #[test]
    fn identity_must_match() {
        let s = fake();
        let mut g = s.lock().unwrap();
        let mut h = HeaderMap::new();
        proxy_headers(&mut h);
        h.insert("host", "pc.atlas.test".parse().unwrap());
        assert!(identify(&mut g, &h, true).is_none());
        h.insert("origin", "https://pc.atlas.test".parse().unwrap());
        assert_eq!(identify(&mut g, &h, true).as_deref(), Some("iphone"));
        for k in [
            "origin",
            "host",
            "x-forwarded-for",
            "x-forwarded-host",
            "x-forwarded-proto",
            "tailscale-user-login",
        ] {
            let mut bad = h.clone();
            bad.append(k, bad[k].clone());
            assert!(identify(&mut g, &bad, true).is_none());
            bad.insert(k, "other".parse().unwrap());
            assert!(identify(&mut g, &bad, true).is_none());
        }
        g.checked = Some(Instant::now() - seconds(11));
        assert!(identify(&mut g, &h, true).is_none());
    }
    #[test]
    fn approval_and_expiry() {
        let s = fake();
        let mut g = s.lock().unwrap();
        g.begin();
        let body = json!({"secret":g.pair.as_ref().unwrap().secret});
        assert!(ceremony(&mut g, "iphone", "claim", body.clone()).is_some());
        assert!(ceremony(&mut g, "other", "register", body.clone()).is_none());
        assert_eq!(
            ceremony(&mut g, "iphone", "register", body.clone()),
            Some(json!({"waiting":true}))
        );
        g.pair.as_mut().unwrap().approved = true;
        let opts = ceremony(&mut g, "iphone", "register", body.clone()).unwrap();
        assert_eq!(
            opts["authenticatorSelection"]["userVerification"],
            "required"
        );
        g.pair.as_mut().unwrap().expires = Instant::now();
        assert!(ceremony(&mut g, "iphone", "finish", body).is_none());
    }
    #[test]
    fn commands_are_restricted() {
        let allowed = Config::default().allowed;
        for bad in [
            json!(["move", 501, 0]),
            json!(["move", true, 0]),
            json!(["key", "F13"]),
            json!(["key", "ctrl"]),
            json!(["media", "copy"]),
            json!(["text", "\n"]),
            json!(["chord", "alt", "tab"]),
            json!(["volume", -1]),
            json!(["click", "left"]),
            json!(["ping", 2, 3]),
        ] {
            assert!(parse(&bad, true, &allowed).is_none(), "{bad}");
        }
        for key in [
            json!(["text", "Hi"]),
            json!(["key", "copy"]),
            json!(["chord", "ctrl", "up"]),
        ] {
            assert!(parse(&key, false, &allowed).is_none());
            assert!(parse(&key, true, &allowed).is_some());
        }
        assert!(parse(&json!(["media", "play"]), true, &[]).is_none());
        assert!(parse(&json!(["key", "copy"]), true, &[]).is_none());
    }
    #[test]
    fn sessions_and_sequence() {
        let s = fake();
        let mut g = s.lock().unwrap();
        g.cfg.devices.insert(
            "iphone".into(),
            Device {
                id: "id".into(),
                key: "key".into(),
                count: 0,
            },
        );
        g.session = Some(Session {
            node: "iphone".into(),
            token: "cookie".into(),
            active: Instant::now(),
            expires: Instant::now() + seconds(1800),
        });
        assert!(!permitted(&mut g, "other", "cookie"));
        assert!(!permitted(&mut g, "iphone", "invalid"));
        assert!(permitted(&mut g, "iphone", "cookie"));
        g.socket = Some(Socket {
            id: 7,
            seq: 10,
            last: Instant::now(),
            tokens: 100.,
        });
        assert!(!permitted(&mut g, "iphone", "cookie"));
        assert!(frame(&mut g, 7, "[11,0,[\"ping\",20]]").is_some());
        assert!(frame(&mut g, 7, "[11,0,[\"ping\",20]]").is_none());
        assert!(frame(&mut g, 7, "[12,-4000,[\"move\",1,2]]").is_none());
        g.socket.as_mut().unwrap().last = Instant::now() - seconds(4);
        g.watch();
        assert!(g.socket.is_none());
        g.paused = true;
        g.watch();
        assert!(g.session.is_none());
    }
    // Only the Rust test executable contains this proxy and fake input backend.
    #[tokio::test]
    #[ignore = "requires the Windows browser test dependencies"]
    async fn browser() {
        let s = fake();
        let secret = {
            let mut g = s.lock().unwrap();
            g.begin();
            g.pair.as_ref().unwrap().secret.clone()
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        async fn proxy(State(s): State<Shared>, mut req: Request, next: Next) -> Response {
            proxy_headers(req.headers_mut());
            {
                let mut g = s.lock().unwrap();
                g.checked = Some(Instant::now());
                if let Some(pair) = &mut g.pair {
                    if pair.node.is_some() {
                        pair.approved = true
                    }
                }
            }
            next.run(req).await
        }
        let router = app(s.clone()).layer(middleware::from_fn_with_state(s.clone(), proxy));
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let ok = tokio::task::spawn_blocking(move || {
            std::process::Command::new("node")
                .arg("tests/screens.mjs")
                .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
                .env("ATLAS_TEST_PORT", port.to_string())
                .env("ATLAS_TEST_PAIR", secret)
                .status()
                .unwrap()
                .success()
        })
        .await
        .unwrap();
        task.abort();
        assert!(ok);
        let g = s.lock().unwrap();
        assert!(g.cfg.devices.contains_key("iphone"));
        assert!(g.session.is_none());
    }
}
