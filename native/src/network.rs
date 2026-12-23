use crate::state::*;
use serde_json::{Value, json};
use std::{
    io::Read,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::PathBuf,
    process::{Command, Stdio},
    sync::mpsc::Receiver,
    time::Instant,
};

pub fn tailscale() -> PathBuf {
    PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_default())
        .join("Tailscale/tailscale.exe")
}
fn query(args: &[&str], write: bool) -> Option<Value> {
    let mut cmd = Command::new(tailscale());
    cmd.creation_flags(0x08000000)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    if !write {
        cmd.arg("--json");
    }
    let mut child = cmd.spawn().ok()?;
    let mut pipe = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut data = Vec::new();
        pipe.read_to_end(&mut data).ok()?;
        Some(data)
    });
    if unsafe {
        windows_sys::Win32::System::Threading::WaitForSingleObject(
            child.as_raw_handle(),
            if write { 20000 } else { 4000 },
        )
    } != 0
    {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    if !child.wait().ok()?.success() {
        return None;
    }
    let data = reader.join().ok()??;
    if write {
        Some(Value::Null)
    } else {
        serde_json::from_slice(&data).ok()
    }
}
fn entries(v: &Value) -> Option<impl Iterator<Item = (&String, &Value)>> {
    if !v.is_null() && !v.is_object() {
        return None;
    }
    Some(v.as_object().into_iter().flat_map(|o| o.iter()))
}
fn route(v: &Value, host: &str) -> Option<&'static str> {
    v.as_object()?;
    if entries(&v["AllowFunnel"])?.any(|(_, v)| v != false) {
        return Some("funnel");
    }
    for (_, child) in entries(&v["Foreground"])? {
        if route(child, host) != Some("free") {
            return Some("conflict");
        }
    }
    let mut sites = entries(&v["Web"])?.filter(|(k, _)| k.ends_with(":443"));
    let site = sites.next();
    let tcp = &v["TCP"];
    if !tcp.is_null() && !tcp.is_object() {
        return None;
    }
    if site.is_none() && tcp["443"].is_null() {
        return Some("free");
    }
    if tcp["443"] == json!({"HTTPS":true})
        && sites.next().is_none()
        && site.is_some_and(|(k, s)| {
            *k == format!("{host}:443")
                && s["Handlers"] == json!({"/":{"Proxy":"http://127.0.0.1:8765"}})
        })
    {
        return Some("ready");
    }
    Some("conflict")
}
fn inspect(expected: &(String, String)) -> Option<Network> {
    let mut n = Network::default();
    let s = query(&["status"], false)?;
    if s["BackendState"] != "Running" {
        n.step = "signin";
        return Some(n);
    }
    let me = &s["Self"];
    n.host = me["DNSName"]
        .as_str()?
        .trim_end_matches('.')
        .to_ascii_lowercase();
    n.login = s["User"][me["UserID"].as_u64()?.to_string()]["LoginName"]
        .as_str()?
        .into();
    let parts: Vec<_> = n.host.split('.').collect();
    let personal = |v: &Value| v.is_null() || v.as_array().is_some_and(Vec::is_empty);
    if !personal(&me["Tags"])
        || n.login.is_empty()
        || parts.len() != 4
        || parts[2..] != ["ts", "net"]
        || !parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
    {
        n.step = "dns";
        return Some(n);
    }
    if expected.0 != n.host || expected.1 != n.login {
        n.step = "identity";
        return Some(n);
    }
    n.step = route(&query(&["serve", "status"], false)?, &n.host)?;
    if matches!(n.step, "ready" | "free")
        && !s["CertDomains"].as_array().is_some_and(|a| {
            a.iter().any(|d| {
                d.as_str()
                    .is_some_and(|v| v.trim_end_matches('.').eq_ignore_ascii_case(&n.host))
            })
        })
    {
        n.step = "certificates"
    }
    if n.step == "ready" {
        for (_, p) in entries(&s["Peer"])? {
            if p["UserID"] != me["UserID"] || !personal(&p["Tags"]) {
                continue;
            }
            let Some(node) = p["ID"].as_str().filter(|s| !s.is_empty()) else {
                continue;
            };
            n.names.insert(node.into(), p["HostName"].as_str()?.into());
            for ip in p["TailscaleIPs"].as_array()? {
                n.peers.insert(ip.as_str()?.to_owned(), node.into());
            }
        }
    }
    Some(n)
}
pub fn run(shared: Shared, rx: Receiver<()>) {
    let mut failed = false;
    loop {
        let expected = {
            let g = shared.lock().unwrap();
            if g.stop {
                return;
            }
            (g.cfg.host.clone(), g.cfg.login.clone())
        };
        let mut n = inspect(&expected).unwrap_or_else(|| Network {
            step: if tailscale().exists() {
                "error"
            } else {
                "install"
            },
            ..Default::default()
        });
        let mut g = shared.lock().unwrap();
        if expected.0 != g.cfg.host || expected.1 != g.cfg.login {
            continue;
        }
        if !matches!(n.step, "free" | "certificates")
            || g.setup.is_some_and(|t| t <= Instant::now())
            || g.paused
        {
            g.setup = None
        }
        if n.step == "free" && g.setup.is_some() && g.safe() {
            g.setup = None;
            g.net.step = "working";
            drop(g);
            failed = query(&["serve", "--bg", "http://127.0.0.1:8765"], true).is_none();
            continue;
        }
        if n.step == "free" && failed {
            n.step = "failed"
        }
        if n.step == "ready" {
            failed = false
        }
        if n.step == "certificates" && g.setup.is_some() {
            n.step = "waiting"
        }
        g.net = n;
        g.checked = Some(Instant::now());
        g.watch();
        // Idle receivers never grant access from this cached UI snapshot. A
        // request wakes a new check; live sessions retain the 3 s cadence.
        let active =
            g.pair.is_some() || g.session.is_some() || g.setup.is_some() || !g.auth.is_empty();
        let delay = if active {
            3
        } else if g.net.step == "ready" || g.paused {
            300
        } else {
            12
        };
        drop(g);
        if let Err(std::sync::mpsc::RecvTimeoutError::Disconnected) =
            rx.recv_timeout(seconds(delay))
        {
            break;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_private_route() {
        let mut cfg = json!({"TCP":{"443":{"HTTPS":true}},"Web":{"pc:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8765"}}}}});
        assert_eq!(route(&cfg, "pc"), Some("ready"));
        assert_eq!(route(&cfg, "other"), Some("conflict"));
        cfg["Foreground"] = json!({"test":cfg.clone()});
        assert_eq!(route(&cfg, "pc"), Some("conflict"));
        cfg["AllowFunnel"] = json!({"pc:443":true});
        assert_eq!(route(&cfg, "pc"), Some("funnel"));
        assert_eq!(route(&json!({}), "pc"), Some("free"));
    }
}
