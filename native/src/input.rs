use serde_json::Value;
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
};
use windows::Win32::{
    Media::Audio::{Endpoints::IAudioEndpointVolume, *},
    System::Com::*,
};
use windows_sys::Win32::{System::StationsAndDesktops::*, UI::Input::KeyboardAndMouse::*};

pub const ACTIONS: [&str; 16] = [
    "play",
    "next",
    "previous",
    "louder",
    "quieter",
    "mute",
    "back",
    "forward",
    "fullscreen",
    "volume",
    "copy",
    "paste",
    "cut",
    "undo",
    "redo",
    "select",
];
const MEDIA: [u16; 9] = [179, 176, 177, 175, 174, 173, 166, 167, 122];
const BUTTONS: [u32; 3] = [2, 32, 8];
pub enum Input {
    Move(i32, i32),
    Scroll(i32, i32),
    Button(usize, bool, bool),
    Keys(Vec<u16>),
    Text(String),
    Volume(u8),
    Ping(u32),
    Disconnect,
}
pub fn parse(a: &Value, keyboard: bool, allowed: &[String]) -> Option<Input> {
    let args = a.as_array()?;
    let op = args.first()?.as_str()?;
    let v = args.get(1).and_then(Value::as_str).unwrap_or("");
    let action = || {
        ACTIONS
            .iter()
            .position(|&k| k == v)
            .filter(|_| allowed.iter().any(|k| k == v))
    };
    let arrow = |key: &str| {
        ["left", "up", "right", "down"]
            .iter()
            .position(|&k| k == key)
            .map(|n| 37 + n as u16)
    };
    let delta = |i: usize| {
        args[i]
            .as_i64()
            .filter(|n| (-500..=500).contains(n))
            .map(|n| n as i32)
    };
    Some(match (op, args.len()) {
        ("move", 3) => Input::Move(delta(1)?, delta(2)?),
        ("scroll", 3) => Input::Scroll(delta(1)?, delta(2)?),
        ("press" | "release" | "click", 2) => Input::Button(
            ["primary", "middle", "secondary"]
                .iter()
                .position(|&k| k == v)?,
            op != "release",
            op != "press",
        ),
        ("media", 2) => Input::Keys(vec![*MEDIA.get(action()?)?]),
        ("volume", 2) if allowed.iter().any(|k| k == "volume") => {
            Input::Volume(args[1].as_u64().filter(|n| *n <= 100)? as u8)
        }
        ("text", 2)
            if keyboard
                && (1..=64).contains(&v.chars().count())
                && v.chars().all(|c| c >= ' ' && c != '\x7f') =>
        {
            Input::Text(v.into())
        }
        ("key", 2) if keyboard => {
            let keys = match v {
                "backspace" => vec![8],
                "tab" => vec![9],
                "enter" => vec![13],
                "escape" => vec![27],
                _ if arrow(v).is_some() => vec![arrow(v)?],
                _ if v.starts_with('F') => vec![111 + (1u16..=12).find(|i| format!("F{i}") == v)?],
                _ => vec![17, *b"CVXZYA".get(action()?.checked_sub(10)?)? as u16],
            };
            Input::Keys(keys)
        }
        ("chord", 3) if keyboard => Input::Keys(vec![
            match v {
                "ctrl" => 17,
                "shift" => 16,
                "alt" => 18,
                _ => return None,
            },
            arrow(args[2].as_str()?)?,
        ]),
        ("ping", 2) => Input::Ping(args[1].as_u64().filter(|n| *n <= 60000)? as u32),
        ("disconnect", 1) => Input::Disconnect,
        _ => return None,
    })
}
pub fn unlocked() -> bool {
    unsafe {
        let h = OpenInputDesktop(0, 0, 1);
        if h.is_null() {
            return false;
        }
        let mut name = [0u16; 256];
        let mut needed = 0;
        let ok =
            GetUserObjectInformationW(h, UOI_NAME, name.as_mut_ptr().cast(), 512, &mut needed) != 0;
        CloseDesktop(h);
        ok && name[..8] == [68, 101, 102, 97, 117, 108, 116, 0]
    }
}
fn mouse(flags: u32, x: i32, y: i32, data: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: x,
                dy: y,
                mouseData: data as u32,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
fn inject(items: &[INPUT]) -> bool {
    items.is_empty()
        || unsafe {
            SendInput(
                items.len() as u32,
                items.as_ptr(),
                size_of::<INPUT>() as i32,
            ) as usize
                == items.len()
        }
}
fn button(i: usize, up: bool) -> INPUT {
    mouse(BUTTONS[i] << u32::from(up), 0, 0, 0)
}
fn volume(v: u8) -> windows::core::Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let result = (|| {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
            endpoint.SetMasterVolumeLevelScalar(v as f32 / 100., std::ptr::null())
        })();
        CoUninitialize();
        result
    }
}
// The child blocks on its inherited pipe, with no timers or polling.
pub fn guard() {
    let mut held = 0;
    let mut byte = [0];
    let mut stdin = std::io::stdin().lock();
    while stdin.read_exact(&mut byte).is_ok() {
        held = byte[0];
    }
    for i in 0..3 {
        if held & (1 << i) != 0 {
            inject(&[button(i, true)]);
        }
    }
}
pub struct Driver {
    child: Child,
    held: u8,
}
impl Driver {
    pub fn new() -> std::io::Result<Self> {
        let child = Command::new(std::env::current_exe()?)
            .arg("--guard")
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(Self { child, held: 0 })
    }
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    fn record(&mut self) -> bool {
        self.child
            .stdin
            .as_mut()
            .is_some_and(|p| p.write_all(&[self.held]).is_ok())
    }
    fn up(&mut self, i: usize) -> bool {
        if self.held & (1 << i) == 0 {
            return true;
        }
        if !inject(&[button(i, true)]) {
            return false;
        }
        self.held &= !(1 << i);
        self.record()
    }
    pub fn release(&mut self) {
        for i in 0..3 {
            self.up(i);
        }
    }
    pub fn send(&mut self, cmd: Input) -> bool {
        if !self.alive() || !unlocked() {
            return false;
        }
        match cmd {
            Input::Move(x, y) => inject(&[mouse(1, x, y, 0)]),
            Input::Scroll(x, y) => {
                (x == 0 || inject(&[mouse(4096, 0, 0, x)]))
                    && (y == 0 || inject(&[mouse(2048, 0, 0, y)]))
            }
            Input::Button(i, down, up) => {
                if down {
                    if self.held & (1 << i) != 0 {
                        return true;
                    }
                    self.held |= 1 << i;
                    if !self.record() || !inject(&[button(i, false)]) {
                        return false;
                    }
                }
                !up || self.up(i)
            }
            Input::Text(s) => inject(
                &s.encode_utf16()
                    .flat_map(|c| [key(0, c, 4), key(0, c, 6)])
                    .collect::<Vec<_>>(),
            ),
            Input::Keys(keys) => {
                let stroke =
                    |k: u16, flag| key(k, 0, flag | u32::from((37..=40).contains(&k) || k >= 166));
                let mut batch: Vec<_> = keys.iter().map(|&k| stroke(k, 0)).collect();
                batch.extend(keys.iter().rev().map(|&k| stroke(k, 2)));
                if inject(&batch) {
                    true
                } else {
                    inject(&batch[keys.len()..]);
                    false
                }
            }
            Input::Volume(v) => volume(v).is_ok(),
            _ => false,
        }
    }
}
impl Drop for Driver {
    fn drop(&mut self) {
        self.release();
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}
