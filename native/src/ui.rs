//! Win32 owns the controls. No webview or continuously rendered frame loop.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::{input::ACTIONS, network::tailscale, state::*};
use std::{
    cell::RefCell,
    ptr::{null, null_mut},
    sync::OnceLock,
    time::Instant,
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    System::{LibraryLoader::GetModuleHandleW, Registry::*, Threading::*},
    UI::{Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*},
};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn fill(buf: &mut [u16], s: &str) {
    let n = buf.len();
    buf.fill(0);
    for (c, u) in buf.iter_mut().take(n - 1).zip(s.encode_utf16()) {
        *c = u;
    }
}
const TITLE: &str = "Atlas Mouse";
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const DOWNLOAD: &str = "https://tailscale.com/download/windows";
const DNS: &str = "https://login.tailscale.com/admin/dns";
const TRAY: u32 = WM_APP + 1;
const EM_SETSEL: u32 = 0x00b1;
static APP: OnceLock<Shared> = OnceLock::new();
thread_local! {static COMMANDS:RefCell<Vec<i32>>=const{RefCell::new(Vec::new())};}
pub fn error(msg: &str) {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(msg).as_ptr(),
            wide(TITLE).as_ptr(),
            MB_ICONERROR,
        );
    }
}
pub struct Instance {
    mutex: HANDLE,
    events: [HANDLE; 2],
}
impl Instance {
    pub fn create(verify: bool) -> Result<Option<Self>, String> {
        unsafe {
            let mutex = CreateMutexW(
                null(),
                0,
                wide(if verify {
                    r"Local\AtlasMouseVerify"
                } else {
                    r"Local\AtlasMouseReceiver"
                })
                .as_ptr(),
            );
            if mutex.is_null() {
                return Err("Unable to start Atlas Mouse".into());
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                CloseHandle(mutex);
                if verify {
                    return Err("Verification already running".into());
                }
                let h = OpenEventW(
                    EVENT_MODIFY_STATE,
                    0,
                    wide(r"Local\AtlasMouseShow").as_ptr(),
                );
                if !h.is_null() {
                    SetEvent(h);
                    CloseHandle(h);
                }
                return Ok(None);
            }
            let event = |name: &str| {
                let w = wide(name);
                CreateEventW(null(), 0, 0, if verify { null() } else { w.as_ptr() })
            };
            let events = [
                event(r"Local\AtlasMouseStop"),
                event(r"Local\AtlasMouseShow"),
            ];
            if events.iter().any(|h| h.is_null()) {
                return Err("Cannot create local control events".into());
            }
            Ok(Some(Self { mutex, events }))
        }
    }
}
impl Drop for Instance {
    fn drop(&mut self) {
        unsafe {
            for h in self.events {
                CloseHandle(h);
            }
            CloseHandle(self.mutex);
        }
    }
}
unsafe fn startup(set: Option<bool>) -> bool {
    let path = wide(RUN);
    let key = wide(TITLE);
    match set {
        Some(true) => {
            let Ok(exe) = std::env::current_exe() else {
                return false;
            };
            let cmd = wide(&format!("\"{}\" --tray", exe.display()));
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                key.as_ptr(),
                REG_SZ,
                cmd.as_ptr().cast(),
                (cmd.len() * 2) as u32,
            ) == 0
        }
        Some(false) => RegDeleteKeyValueW(HKEY_CURRENT_USER, path.as_ptr(), key.as_ptr()) == 0,
        None => {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                key.as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                null_mut(),
                null_mut(),
            ) == 0
        }
    }
}
unsafe fn menu(hwnd: HWND) -> i32 {
    let m = CreatePopupMenu();
    for (id, label) in [
        (20, "Open dashboard"),
        (15, "Pair new device"),
        (21, "Paired devices"),
        (13, "Pause / resume input"),
        (14, "Disconnect"),
        (22, "Settings"),
        (23, "Diagnostics"),
        (91, "Exit"),
    ] {
        AppendMenuW(m, MF_STRING, id, wide(label).as_ptr());
    }
    let mut pt = POINT::default();
    GetCursorPos(&mut pt);
    SetForegroundWindow(hwnd);
    let id = TrackPopupMenu(
        m,
        TPM_RETURNCMD | TPM_RIGHTBUTTON,
        pt.x,
        pt.y,
        0,
        hwnd,
        null(),
    );
    DestroyMenu(m);
    id
}
unsafe extern "system" fn dialog(hwnd: HWND, msg: u32, w: usize, l: isize) -> isize {
    let id = match msg {
        WM_INITDIALOG => return 1,
        WM_COMMAND if w >> 16 == 0 => (w & 65535) as i32,
        WM_CLOSE => 2,
        WM_HOTKEY => {
            if let Some(s) = APP.get() {
                if let Ok(mut g) = s.lock() {
                    g.paused = true;
                    g.setup = None;
                    g.disconnect();
                    g.wake();
                }
            }
            99
        }
        TRAY if l as u32 == WM_LBUTTONUP => 20,
        TRAY if l as u32 == WM_RBUTTONUP => menu(hwnd),
        WM_ENDSESSION if w != 0 => 91,
        _ => return 0,
    };
    COMMANDS.with(|q| q.borrow_mut().push(id));
    1
}
unsafe fn text(h: HWND, id: i32, v: &str) {
    let mut old = [0; 512];
    let size = GetDlgItemTextW(h, id, old.as_mut_ptr(), 512) as usize;
    if !v.encode_utf16().eq(old[..size].iter().copied()) {
        SetDlgItemTextW(h, id, wide(v).as_ptr());
    }
}
unsafe fn visible(h: HWND, id: i32, show: bool) {
    let c = GetDlgItem(h, id);
    if !c.is_null() && ((GetWindowLongW(c, GWL_STYLE) as u32 & WS_VISIBLE != 0) != show) {
        ShowWindow(c, if show { SW_SHOWNA } else { SW_HIDE });
    }
}
unsafe fn checked(h: HWND, id: i32) -> bool {
    SendDlgItemMessageW(h, id, BM_GETCHECK, 0, 0) == 1
}
unsafe fn check(h: HWND, id: i32, on: bool) {
    if checked(h, id) != on {
        SendDlgItemMessageW(h, id, BM_SETCHECK, on as usize, 0);
    }
}
unsafe fn list(h: HWND, id: i32, values: impl IntoIterator<Item = String>) {
    SendDlgItemMessageW(h, id, LB_RESETCONTENT, 0, 0);
    for v in values {
        SendDlgItemMessageW(h, id, LB_ADDSTRING, 0, wide(&v).as_ptr() as isize);
    }
}
unsafe fn qr(h: HWND, s: &str) {
    let ctrl = GetDlgItem(h, 32);
    let mut rect = RECT::default();
    GetClientRect(ctrl, &mut rect);
    let mut image = null_mut();
    if !s.is_empty() {
        if let Ok(q) = qrcode::QrCode::new(s) {
            let w = q.width();
            let scale = rect.bottom.min(rect.right) as usize / (w + 8);
            let side = (w + 8) * scale;
            let mut pixels = vec![0xffffffu32; side * side];
            for y in 4 * scale..side - 4 * scale {
                for x in 4 * scale..side - 4 * scale {
                    if q[(x / scale - 4, y / scale - 4)] == qrcode::Color::Dark {
                        pixels[y * side + x] = 0
                    }
                }
            }
            image = CreateBitmap(side as i32, side as i32, 1, 32, pixels.as_ptr().cast());
        }
    }
    let prior = SendMessageW(ctrl, STM_SETIMAGE, IMAGE_BITMAP as usize, image as isize);
    if prior != 0 {
        DeleteObject(prior as _);
    }
}
#[derive(Default)]
struct View {
    tab: i32,
    code: String,
    devices: Vec<String>,
    action: &'static str,
    account: (String, String),
    approval: Option<(String, String)>,
    pair_pending: bool,
    expired: bool,
    tray: NOTIFYICONDATAW,
    has_tray: bool,
    status: String,
}
impl View {
    unsafe fn select(&mut self, h: HWND, tab: i32) {
        self.tab = tab;
        for i in 20..24 {
            check(h, i, i == tab)
        }
        for (id, range) in [(20, 30..37), (21, 40..44), (22, 50..77), (23, 80..82)] {
            for i in range {
                visible(h, i, id == tab)
            }
        }
        self.devices.clear();
    }
    unsafe fn render(&mut self, h: HWND, g: &mut Gate) {
        let active = g.socket.is_some();
        let valid = g.safe();
        let step = if g.paused {
            "paused"
        } else if !g.hot {
            "hotkey"
        } else if !valid {
            "blocked"
        } else {
            g.net.step
        };
        let status = if active {
            "Connected"
        } else if g.paused {
            "Paused"
        } else if step == "ready" {
            "Private HTTPS ready"
        } else {
            "Setup"
        };
        if self.status != status || g.notice {
            self.status = status.into();
            self.tray.uFlags = NIF_TIP | NIF_MESSAGE | NIF_ICON;
            fill(&mut self.tray.szTip, &format!("Atlas Mouse - {status}"));
            if g.notice {
                self.tray.uFlags |= NIF_INFO;
                fill(&mut self.tray.szInfo, "Your phone is connected.");
                fill(&mut self.tray.szInfoTitle, TITLE);
                g.notice = false;
            }
            if self.has_tray {
                Shell_NotifyIconW(NIM_MODIFY, &self.tray);
            }
        }
        if IsWindowVisible(h) == 0 || IsIconic(h) != 0 {
            return;
        }
        text(
            h,
            12,
            &format!("{status}     |     Pause: Ctrl + Alt + F{}", g.cfg.hotkey),
        );
        text(
            h,
            13,
            if g.paused {
                "Resume input"
            } else {
                "Pause input"
            },
        );
        text(
            h,
            90,
            if g.failed {
                "Could not save settings."
            } else if g.keyboard {
                "Keyboard enabled for this run"
            } else {
                "Keyboard off"
            },
        );
        EnableWindow(
            GetDlgItem(h, 14),
            (g.session.is_some() || g.pair.is_some()) as i32,
        );
        EnableWindow(
            GetDlgItem(h, 15),
            (step == "ready" && g.pair.is_none() && !self.pair_pending) as i32,
        );
        check(h, 50, g.keyboard);
        if self.tab == 21 {
            let ids: Vec<_> = g.cfg.devices.keys().cloned().collect();
            if self.devices != ids
                || ids.is_empty() && SendDlgItemMessageW(h, 41, LB_GETCOUNT, 0, 0) > 0
            {
                self.devices = ids;
                list(
                    h,
                    41,
                    self.devices.iter().map(|node| {
                        format!(
                            "{}   ({node})",
                            g.net
                                .names
                                .get(node)
                                .map(String::as_str)
                                .unwrap_or("Paired device")
                        )
                    }),
                );
            }
            text(h, 40, &format!("Paired devices: {}", self.devices.len()));
        }
        if self.tab == 23 {
            text(
                h,
                80,
                &format!(
                    "{status}   |   Last round trip: {} ms   |   Recent events",
                    g.latency
                ),
            );
            list(
                h,
                81,
                g.events
                    .iter()
                    .rev()
                    .map(|(t, v)| format!("{} s ago    {v}", t.elapsed().as_secs())),
            );
        }
        if self.tab != 20 {
            return;
        }
        let mut code = String::new();
        let mut action = step;
        let mut approval = None;
        let mut link = false;
        let (title,mut help,button)=match step{
            "install"=>("1   Install Tailscale","Install Tailscale on your PC and iPhone, then sign in with the same account.".into(),"Download Tailscale"),
            "signin"|"error"=>("1   Connect this PC","Sign in to Tailscale on this computer and your phone.".into(),"Open Tailscale"),
            "identity"=>{
                self.account=(g.net.host.clone(),g.net.login.clone());
                ("1   Confirm your Tailscale account",format!("{}\r\n{}",g.net.login,g.net.host),"Use this account")
            },
            "dns"=>("1   Check MagicDNS","Use an untagged personal account with MagicDNS turned on.".into(),"Open DNS settings"),
            "certificates"|"waiting"=>("2   Enable private HTTPS","Enable HTTPS Certificates in Tailscale DNS settings. The DNS name may appear in public certificate logs. Leave Atlas open to finish setup.".into(),"Open DNS settings"),
            "free"|"failed"=>("2   Connect privately","Set up Tailscale Serve for your phone. Atlas only listens on this PC.".into(),"Set up private connection"),
            "working"=>("2   Connecting securely","Checking Tailscale Serve...".into(),""),
            "conflict"|"funnel"=>("2   Review Tailscale Serve","Turn off Funnel and resolve any port 443 conflicts. Existing routes were left unchanged.".into(),"Check again"),
            "paused"=>("Input paused","Resume when you want to reconnect.".into(),"Resume input"),
            "hotkey"=>("Emergency shortcut unavailable","Choose another function key in Settings. Input stays disabled until then.".into(),"Open settings"),
            "blocked"=>("Input unavailable","Unlock this PC. If the problem continues, restart Atlas Mouse.".into(),"Check again"),
            "ready" if self.pair_pending=>("3   Checking your connection","Preparing a fresh pairing code...".into(),""),
            "ready" if g.pair.is_some()=>{
                let p=g.pair.as_ref().unwrap();
                if p.approved{
                    ("3   Create a passkey","Tap Create passkey on the phone, then verify with Face ID.".into(),"")
                }else if let Some(node)=&p.node{
                    approval=Some((p.secret.clone(),node.clone()));action="approve";
                    ("3   Is this your iPhone?",format!("{}   ({node})\r\nApprove only if you just scanned the code.",g.net.names.get(node).map(String::as_str).unwrap_or("Unknown device")),"Approve this phone")
                }else{
                    code=format!("https://{}/#pair={}",g.cfg.host,p.secret);
                    ("3   Scan with iPhone Camera","Open the link, then approve this phone here.".into(),"")
                }
            },
            "ready" if self.expired||g.cfg.devices.is_empty()=>("3   Pair your iPhone","Have your iPhone ready. The code expires in 60 seconds.".into(),if self.expired{"Show a new code"}else{"Show pairing code"}),
            "ready"=>{
                link=true;
                code=format!("https://{}/",g.cfg.host);
                text(h,35,&code);
                if active{("Your phone is connected",format!("{} ms round trip. Hold the pad to aim or use the joystick.",g.latency),"")}
                else{("Your phone is paired","Scan to open the controller in Safari and tap Sign in. Use Share > Add to Home Screen for quick access.".into(),"")}
            },
            _=>("Checking Tailscale","Waiting for a private connection...".into(),"")
        };
        if let Some(p) = &g.pair {
            help.push_str(&format!(
                "\r\n{} seconds left",
                p.expires
                    .saturating_duration_since(Instant::now())
                    .as_secs()
                    + 1
            ));
        }
        self.approval = approval;
        self.action = action;
        text(h, 30, title);
        text(h, 31, &help);
        text(h, 33, button);
        if self.code != code {
            qr(h, &code);
            self.code = code
        }
        visible(h, 32, !self.code.is_empty());
        visible(h, 33, !button.is_empty());
        visible(
            h,
            34,
            g.pair.is_some() || g.setup.is_some() || self.pair_pending,
        );
        visible(h, 35, link);
        visible(h, 36, link);
    }
}

unsafe fn show(h: HWND) {
    ShowWindow(h, SW_RESTORE);
    SetForegroundWindow(h);
}
unsafe fn open(h: HWND, url: &str) {
    ShellExecuteW(h, null(), wide(url).as_ptr(), null(), null(), SW_SHOWNORMAL);
}
unsafe fn confirm(h: HWND, msg: &str) -> bool {
    MessageBoxW(
        h,
        wide(msg).as_ptr(),
        wide(TITLE).as_ptr(),
        MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
    ) == IDYES
}
unsafe fn register(h: HWND, g: &mut Gate) {
    UnregisterHotKey(h, 1);
    g.hot = RegisterHotKey(
        h,
        1,
        MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
        111 + g.cfg.hotkey,
    ) != 0;
}
impl View {
    unsafe fn command(&mut self, h: HWND, id: i32, s: &Shared) {
        if id == 2 {
            if self.has_tray {
                ShowWindow(h, SW_HIDE);
            } else {
                ShowWindow(h, SW_MINIMIZE);
            }
            return;
        }
        if id == 51 {
            if !startup(Some(checked(h, 51))) {
                check(h, 51, startup(None));
                error("Cannot update Windows startup.");
            }
            return;
        }
        if id == 36 {
            let edit = GetDlgItem(h, 35);
            SendMessageW(edit, EM_SETSEL, 0, -1);
            SendMessageW(edit, WM_COPY, 0, 0);
            return;
        }
        if matches!(id, 42 | 43)
            && !confirm(
                h,
                "Remove device authorization and disconnect all sessions?",
            )
        {
            return;
        }
        if id == 33 && self.action == "identity" {
            let paired = !s.lock().unwrap().cfg.devices.is_empty();
            if paired
                && !confirm(
                    h,
                    "Changing Tailscale accounts removes all existing pairings. Continue?",
                )
            {
                return;
            }
        }
        let mut g = s.lock().unwrap();
        match id {
            13 | 14 => {
                if id == 13 {
                    g.paused = !g.paused
                }
                self.pair_pending = false;
                g.setup = None;
                g.disconnect();
                g.wake()
            }
            15 => {
                self.select(h, 20);
                if !g.paused && g.net.step == "ready" && g.pair.is_none() {
                    self.pair_pending = true;
                    g.wake()
                }
                drop(g);
                show(h);
            }
            20..=23 => {
                self.select(h, id);
                if id == 20 {
                    g.wake()
                }
                drop(g);
                show(h)
            }
            33 => {
                if self.action == "approve" {
                    if g.ready() {
                        if let (Some(p), Some((secret, node))) = (&mut g.pair, &self.approval) {
                            if p.secret == *secret
                                && p.node.as_ref() == Some(node)
                                && Instant::now() < p.expires
                            {
                                p.approved = true
                            }
                        }
                    }
                    return;
                }
                if self.action == "paused" && g.paused {
                    g.paused = false;
                    g.wake();
                    return;
                }
                if self.action == "hotkey" {
                    self.select(h, 22);
                    return;
                }
                if self.action != g.net.step || g.paused {
                    return;
                }
                let mut url = None;
                match self.action {
                    "identity" if self.account == (g.net.host.clone(), g.net.login.clone()) => {
                        let mut cfg = g.cfg.clone();
                        (cfg.host, cfg.login) = self.account.clone();
                        cfg.devices.clear();
                        g.disconnect();
                        if g.update(cfg) {
                            g.net = Network::default();
                            g.checked = None;
                        }
                    }
                    "install" => url = Some(DOWNLOAD.to_owned()),
                    "signin" | "error" => {
                        let ipn = tailscale().with_file_name("tailscale-ipn.exe");
                        url = Some(if ipn.is_file() {
                            ipn.to_string_lossy().into_owned()
                        } else {
                            DOWNLOAD.to_owned()
                        })
                    }
                    "free" | "failed" | "certificates" | "waiting" => {
                        g.setup = Some(Instant::now() + seconds(600));
                        if matches!(self.action, "certificates" | "waiting") {
                            url = Some(DNS.to_owned())
                        }
                    }
                    "dns" => url = Some(DNS.to_owned()),
                    "ready" if g.pair.is_none() => self.pair_pending = true,
                    _ => (),
                }
                g.wake();
                drop(g);
                if let Some(u) = url {
                    open(h, &u)
                }
            }
            34 => {
                self.pair_pending = false;
                self.expired = false;
                g.pair = None;
                g.setup = None;
                g.wake();
            }
            42 | 43 => {
                let mut cfg = g.cfg.clone();
                if id == 43 {
                    cfg.devices.clear()
                } else {
                    let index = SendDlgItemMessageW(h, 41, LB_GETCURSEL, 0, 0) as usize;
                    let Some(node) = self.devices.get(index) else {
                        return;
                    };
                    cfg.devices.remove(node);
                }
                g.disconnect();
                g.update(cfg);
            }
            50 => g.keyboard = checked(h, 50),
            76 => {
                let mut cfg = g.cfg.clone();
                cfg.hotkey = GetDlgItemInt(h, 53, null_mut(), 0);
                cfg.idle = GetDlgItemInt(h, 55, null_mut(), 0) as u64;
                cfg.days = GetDlgItemInt(h, 57, null_mut(), 0) as u64;
                if !(1..=12).contains(&cfg.hotkey)
                    || !(30..=900).contains(&cfg.idle)
                    || cfg.days > 30
                {
                    drop(g);
                    error("Enter numbers within the ranges shown.");
                    return;
                }
                cfg.allowed = ACTIONS
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| checked(h, 60 + *i as i32))
                    .map(|(_, k)| k.to_string())
                    .collect();
                g.disconnect();
                if g.update(cfg) {
                    register(h, &mut g);
                    g.log("Settings applied");
                    g.wake();
                }
            }
            _ => (),
        }
    }
}
pub fn run(instance: &Instance, s: Shared, verify: bool, tray: bool) -> Result<(), String> {
    unsafe {
        let module = GetModuleHandleW(null());
        let h = CreateDialogParamW(module, 100 as _, null_mut(), Some(dialog), 0);
        if h.is_null() {
            return Err(format!("Cannot create dashboard: {}", GetLastError()));
        }
        let icon = LoadIconW(module, 1 as _);
        SendMessageW(h, WM_SETICON, ICON_BIG as usize, icon as isize);
        let mut view = View::default();
        view.tray.cbSize = size_of::<NOTIFYICONDATAW>() as u32;
        view.tray.uID = 1;
        view.tray.hWnd = h;
        view.tray.hIcon = icon;
        view.tray.uCallbackMessage = TRAY;
        view.tray.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
        fill(&mut view.tray.szTip, TITLE);
        view.select(h, 20);
        if verify {
            qr(h, "https://example.invalid/");
            qr(h, "");
            let valid = s
                .lock()
                .unwrap()
                .driver
                .as_mut()
                .is_some_and(crate::input::Driver::alive)
                && !GetDlgItem(h, 33).is_null()
                && !icon.is_null();
            DestroyWindow(h);
            return if valid {
                Ok(())
            } else {
                Err("Dashboard smoke check failed".into())
            };
        }
        let _ = APP.set(s.clone());
        let taskbar = RegisterWindowMessageW(wide("TaskbarCreated").as_ptr());
        view.has_tray = Shell_NotifyIconW(NIM_ADD, &view.tray) != 0;
        {
            let mut g = s.lock().unwrap();
            register(h, &mut g);
            check(h, 51, startup(None));
            for (id, n) in [
                (53, g.cfg.hotkey),
                (55, g.cfg.idle as u32),
                (57, g.cfg.days as u32),
            ] {
                SetDlgItemInt(h, id, n, 0);
            }
            for (i, k) in ACTIONS.iter().enumerate() {
                check(h, 60 + i as i32, g.cfg.allowed.iter().any(|v| v == k))
            }
            g.log("Receiver started");
        }
        if !tray || !view.has_tray {
            ShowWindow(h, SW_SHOW);
        }
        let mut previous = None;
        let mut dirty = true;
        let mut next = Instant::now();
        'main: loop {
            if dirty || Instant::now() >= next {
                let delay = {
                    let mut g = s.lock().unwrap();
                    if g.stop {
                        break;
                    }
                    if view.pair_pending {
                        if g.net.step != "ready" || g.paused || !g.hot {
                            view.pair_pending = false
                        } else if g.ready() {
                            g.begin();
                            view.pair_pending = false;
                            view.expired = false
                        }
                    }
                    if let Some(count) = previous {
                        if g.pair.is_none() {
                            view.expired = count == g.cfg.devices.len();
                        }
                    }
                    previous = g.pair.as_ref().map(|_| g.cfg.devices.len());
                    let keep = seconds(g.cfg.days * 86400);
                    g.events.retain(|(t, _)| t.elapsed() < keep);
                    view.render(h, &mut g);
                    if g.pair.is_some() || view.pair_pending || g.net.step != "ready" {
                        350
                    } else if g.session.is_some() {
                        1000
                    } else {
                        2500
                    }
                };
                next = Instant::now() + std::time::Duration::from_millis(delay);
                dirty = false;
            }
            let wait = next.saturating_duration_since(Instant::now()).as_millis() as u32 + 1;
            let result = MsgWaitForMultipleObjectsEx(
                2,
                instance.events.as_ptr(),
                wait,
                QS_ALLINPUT,
                MWMO_INPUTAVAILABLE,
            );
            if result == WAIT_OBJECT_0 || result == WAIT_FAILED {
                break;
            }
            if result == WAIT_OBJECT_0 + 1 {
                show(h);
                s.lock().unwrap().wake();
                dirty = true;
            }
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.message == WM_QUIT {
                    break 'main;
                }
                if msg.message == taskbar {
                    view.has_tray = Shell_NotifyIconW(NIM_ADD, &view.tray) != 0;
                }
                if IsDialogMessageW(h, &msg) == 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            let batch = COMMANDS.with(|q| std::mem::take(&mut *q.borrow_mut()));
            for cmd in batch {
                if cmd == 91 {
                    break 'main;
                }
                view.command(h, cmd, &s);
                dirty = true;
            }
        }
        UnregisterHotKey(h, 1);
        Shell_NotifyIconW(NIM_DELETE, &view.tray);
        qr(h, "");
        DestroyWindow(h);
        Ok(())
    }
}
