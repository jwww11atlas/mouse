use crate::input::{self, ACTIONS, Driver};
use passkey_auth::{AuthenticationState, RegistrationState};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, VecDeque},
    fs, io,
    path::PathBuf,
    ptr::{null, null_mut},
    sync::{Arc, Mutex, mpsc::SyncSender},
    time::{Duration, Instant},
};
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

pub type Shared = Arc<Mutex<Gate>>;
pub type Map<T> = BTreeMap<String, T>;
pub fn seconds(n: u64) -> Duration {
    Duration::from_secs(n)
}
pub fn random() -> String {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("OS randomness unavailable");
    hex::encode(bytes)
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub key: String,
    pub count: u32,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub host: String,
    pub login: String,
    pub devices: Map<Device>,
    pub idle: u64,
    pub hotkey: u32,
    pub days: u64,
    pub allowed: Vec<String>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            host: String::new(),
            login: String::new(),
            devices: Map::new(),
            idle: 300,
            hotkey: 12,
            days: 1,
            allowed: ACTIONS.iter().map(|s| s.to_string()).collect(),
        }
    }
}
fn path() -> io::Result<PathBuf> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or(io::ErrorKind::NotFound)?)
            .join("Atlas Mouse")
            .join("settings.dpapi"),
    )
}
fn protect(mut data: Vec<u8>, seal: bool) -> io::Result<Vec<u8>> {
    let b = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_mut_ptr(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let ok = if seal {
            CryptProtectData(&b, null(), null(), null(), null(), 1, &mut out)
        } else {
            CryptUnprotectData(&b, null_mut(), null(), null(), null(), 1, &mut out)
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}
impl Config {
    pub fn load() -> io::Result<Self> {
        let file = path()?;
        if !file.try_exists()? {
            return Ok(Self::default());
        }
        let cfg: Self = serde_json::from_slice(&protect(fs::read(file)?, false)?)?;
        if !(1..=12).contains(&cfg.hotkey) || !(30..=900).contains(&cfg.idle) || cfg.days > 30 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(cfg)
    }
    fn persist(&self) -> io::Result<()> {
        let file = path()?;
        fs::create_dir_all(file.parent().unwrap())?;
        let temp = file.with_extension("new");
        fs::write(&temp, protect(serde_json::to_vec(self)?, true)?)?;
        fs::rename(temp, file)
    }
}
pub struct Pair {
    pub secret: String,
    pub expires: Instant,
    pub node: Option<String>,
    pub approved: bool,
    pub challenge: Option<RegistrationState>,
}
pub struct Session {
    pub node: String,
    pub token: String,
    pub expires: Instant,
    pub active: Instant,
}
pub struct Socket {
    pub id: u64,
    pub seq: u64,
    pub last: Instant,
    pub tokens: f64,
}
#[derive(Default, Clone, PartialEq)]
pub struct Network {
    pub host: String,
    pub login: String,
    pub step: &'static str,
    pub peers: Map<String>,
    pub names: Map<String>,
}
pub struct Gate {
    pub cfg: Config,
    pub driver: Option<Driver>,
    pub net: Network,
    pub refresh: SyncSender<()>,
    pub checked: Option<Instant>,
    pub setup: Option<Instant>,
    pub stop: bool,
    pub paused: bool,
    pub keyboard: bool,
    pub hot: bool,
    pub pair: Option<Pair>,
    pub session: Option<Session>,
    pub socket: Option<Socket>,
    pub auth: Map<(Instant, AuthenticationState)>,
    pub attempts: VecDeque<Instant>,
    pub start: Instant,
    pub latency: u32,
    pub events: VecDeque<(Instant, String)>,
    pub notice: bool,
    pub failed: bool,
}
impl Gate {
    pub fn new(cfg: Config, driver: Option<Driver>, refresh: SyncSender<()>) -> Self {
        Self {
            cfg,
            driver,
            refresh,
            net: Network::default(),
            checked: None,
            setup: None,
            stop: false,
            paused: false,
            keyboard: false,
            hot: false,
            pair: None,
            session: None,
            socket: None,
            auth: Map::new(),
            attempts: VecDeque::new(),
            start: Instant::now(),
            latency: 0,
            events: VecDeque::new(),
            notice: false,
            failed: false,
        }
    }
    pub fn update(&mut self, cfg: Config) -> bool {
        if self.driver.is_some() && cfg.persist().is_err() {
            self.failed = true;
            return false;
        }
        self.cfg = cfg;
        self.failed = false;
        true
    }
    pub fn log(&mut self, msg: &str) {
        if self.cfg.days == 0 {
            return;
        }
        if self.events.len() >= 200 {
            self.events.pop_front();
        }
        self.events.push_back((Instant::now(), msg.into()));
    }
    pub fn safe(&mut self) -> bool {
        if !self.hot || self.paused || self.stop {
            return false;
        }
        #[cfg(test)]
        if self.driver.is_none() {
            return true;
        }
        self.driver.as_mut().is_some_and(Driver::alive) && input::unlocked()
    }
    pub fn ready(&mut self) -> bool {
        self.net.step == "ready"
            && self.checked.is_some_and(|t| t.elapsed() < seconds(10))
            && self.safe()
    }
    pub fn authorized(&mut self) -> bool {
        self.ready()
            && self.session.as_ref().is_some_and(|s| {
                Instant::now() < s.expires
                    && s.active.elapsed() < seconds(self.cfg.idle)
                    && self.cfg.devices.contains_key(&s.node)
                    && self.net.peers.values().any(|v| v == &s.node)
            })
    }
    pub fn release(&mut self) {
        self.socket = None;
        if let Some(io) = &mut self.driver {
            io.release()
        }
    }
    pub fn disconnect(&mut self) {
        self.pair = None;
        self.auth.clear();
        self.session = None;
        self.release();
        self.log("Disconnected");
    }
    pub fn begin(&mut self) {
        self.pair = Some(Pair {
            secret: random(),
            expires: Instant::now() + seconds(60),
            node: None,
            approved: false,
            challenge: None,
        });
        self.wake();
    }
    pub fn wake(&self) {
        let _ = self.refresh.try_send(());
    }
    pub fn watch(&mut self) {
        self.auth.retain(|_, (expiry, _)| Instant::now() < *expiry);
        if self.pair.is_some()
            && (!self.ready()
                || self
                    .pair
                    .as_ref()
                    .is_some_and(|p| Instant::now() >= p.expires))
        {
            self.pair = None;
        }
        if self.session.is_some() && !self.authorized() {
            self.disconnect()
        }
        if self
            .socket
            .as_ref()
            .is_some_and(|s| s.last.elapsed() >= seconds(3))
        {
            self.release()
        }
        if self.socket.is_none() {
            if let Some(io) = &mut self.driver {
                io.release()
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dpapi_round_trip() {
        let data = b"Atlas disposable test".to_vec();
        let protected = protect(data.clone(), true).unwrap();
        assert_ne!(protected, data);
        assert_eq!(protect(protected, false).unwrap(), data);
    }
}
