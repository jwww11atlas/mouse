import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import {
  MousePointer2,
  Touchpad,
  Keyboard,
  Music,
  Settings,
  Maximize,
  Minimize,
  LogOut,
  ArrowUpDown,
  Target as Crosshair,
  Hand,
  Star,
  Play,
  Mouse,
  Focus,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  ChevronLeft,
  ChevronRight,
  Scan,
  PlaySquare,
  ShieldCheck,
  Pointer,
} from "lucide-react";
import { Brand, Target } from "../../../packages/shared/Brand";
import { claim, register, pairing, login, Link } from "./link";
import { Motion } from "./motion";
import { biasFor, currentAngle, project, QuickZero } from "./calibration";
import { Calibrate } from "./Calibrate";
import { Wheel } from "./Wheel";
import { Joystick } from "./Joystick";
import { stickLimit } from "./stickMotion";
import { load, store, media, shortcuts, positions, type Action, type Profile } from "./model";
import { Pad } from "./gestures";
import { Settings as Preferences } from "./settings";
import "./style.css";
import "./calibration.css";
const link = new Link(),
  motion = new Motion();
const { send } = link;
const tabs = { "Air Mouse": MousePointer2, Trackpad: Touchpad, Keyboard, Media: Music, Settings };
type Tab = keyof typeof tabs;
const icon = { Pointer, Target: Crosshair, Hand, Star, Music, Play, Mouse, Focus };
const landscape = matchMedia("(orientation: landscape)");
async function permission() {
  if (typeof DeviceMotionEvent === "undefined") throw Error();
  const api = DeviceMotionEvent as typeof DeviceMotionEvent & {
    requestPermission?: () => Promise<string>;
  };
  if (api.requestPermission && (await api.requestPermission()) !== "granted") throw Error();
}
function Access() {
  const [options, offer] = useState<Awaited<ReturnType<typeof claim>>>();
  const [message, say] = useState(
    pairing
      ? "Approve your iPhone on the Windows dashboard."
      : "Sign in with your passkey to control this PC.",
  );
  const [busy, wait] = useState(pairing);
  const [paired, setPaired] = useState(false);
  useEffect(() => {
    if (pairing)
      claim()
        .then((o) => {
          offer(o);
          say("Approved. Create a passkey on this iPhone.");
          wait(false);
        })
        .catch(() => {
          say("Pairing failed. Scan a new code or sign in if already paired.");
          wait(false);
        });
  }, []);
  async function sign() {
    wait(true);
    try {
      if (options) {
        await register(options);
        offer(undefined);
        setPaired(true);
        say("Your iPhone is paired. Sign in to start controlling Windows.");
      } else {
        await login();
        link.retry = true;
        link.open();
        say("Connecting…");
      }
    } catch {
      say("Could not verify your passkey. Check the receiver, then try again or scan a new pairing QR.");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="access">
      <Target />
      <h2>{options ? "Create a passkey" : "Private controller"}</h2>
      <p role="status">{message}</p>
      <button disabled={busy} className="blue" onClick={sign}>
        <ShieldCheck />
        {busy ? "Waiting…" : options ? "Create passkey" : "Sign in"}
      </button>
      <small>
        {paired
          ? "For one-tap access next time, tap Share → Add to Home Screen in Safari."
          : pairing
            ? "Keep the Connect window open on your PC."
            : "First time? Choose Show pairing QR in Atlas Mouse on Windows."}
      </small>
    </section>
  );
}
function TextKeys() {
  const [mod, choose] = useState("");
  const compose = useRef(false);
  const type = (s: string) => {
    let buffer = "";
    function flush() {
      if (buffer) send("text", buffer);
      buffer = "";
    }
    if (s.length > 256 || (s.match(/[\n\t]/g)?.length ?? 0) > 20) {
      alert("Send up to 256 characters and 20 line breaks or tabs at a time.");
      return;
    }
    for (const c of s) {
      if (c === "\n" || c === "\t") {
        flush();
        send("key", c === "\n" ? "enter" : "tab");
      } else if ((c.codePointAt(0) ?? 0) >= 32 && c !== "\x7f") buffer += c;
      if (buffer.length >= 48) flush();
    }
    flush();
  };
  if (!link.keyboard) return <p>Enable keyboard from the Windows tray for this receiver run.</p>;
  return (
    <section className="settings">
      <h2>Keyboard</h2>
      <textarea
        placeholder="Tap to type on Windows"
        aria-label="Type on PC"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        onCompositionStart={() => {
          compose.current = true;
        }}
        onCompositionEnd={(e) => {
          compose.current = false;
          type(e.data);
          e.currentTarget.value = "";
        }}
        onBeforeInput={(e) => {
          if ((e.nativeEvent as InputEvent).inputType === "deleteContentBackward" && !compose.current) {
            e.preventDefault();
            send("key", "backspace");
          }
        }}
        onKeyDown={(e) => {
          if (!compose.current && e.key === "Backspace") {
            e.preventDefault();
            send("key", "backspace");
          }
        }}
        onInput={(e) => {
          if (!compose.current) {
            type(e.currentTarget.value);
            e.currentTarget.value = "";
          }
        }}
      />
      <p>
        Autocorrect off. Composed text sends on commit. Hold a native key to repeat where supported.
        Modifiers apply to the next arrow.
      </p>
      <div className="grid">
        {["shift", "ctrl", "alt"].map((m) => (
          <button
            className={m === mod ? "active" : ""}
            key={m}
            onClick={() => choose(m === mod ? "" : m)}
          >
            {m}
          </button>
        ))}
        {[
          "backspace",
          "enter",
          "tab",
          "escape",
          "left",
          "up",
          "right",
          "down",
          ...shortcuts,
          ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
        ].map((k) => (
          <button
            key={k}
            disabled={(shortcuts as readonly string[]).includes(k) && !link.allowed.includes(k)}
            onClick={() => {
              if (mod && ["left", "right", "up", "down"].includes(k)) {
                send("chord", mod, k);
                choose("");
              } else send("key", k);
            }}
          >
            {k}
          </button>
        ))}
      </div>
    </section>
  );
}
function Remote() {
  return (
    <section className="remote">
      <h2>Media</h2>
      <div className="grid">
        {media.map((key, i) => {
          const I = [
            SkipBack,
            PlaySquare,
            SkipForward,
            Volume1,
            VolumeX,
            Volume2,
            ChevronLeft,
            Scan,
            ChevronRight,
          ][i];
          return (
            <button
              key={key}
              disabled={!link.allowed.includes(key)}
              className={i === 1 ? "blue" : ""}
              onClick={() => send("media", key)}
            >
              <I />
              {key === "play" ? "Play / pause" : key}
            </button>
          );
        })}
      </div>
      <label>
        Set volume
        <input
          disabled={!link.allowed.includes("volume")}
          type="range"
          aria-label="Volume"
          onChange={(e) => send("volume", +e.target.value)}
        />
      </label>
    </section>
  );
}
function App() {
  const [items, update] = useState(() => load(localStorage)),
    p = items[0];
  const [tab, go] = useState<Tab>(p.mode),
    [full, expand] = useState(false),
    [sensor, enable] = useState(false);
  const [holding, hold] = useState(false),
    [precise, fine] = useState(false),
    [calibrating, calibrate] = useState(false);
  const [, refresh] = useState(0),
    [wide, rotate] = useState(landscape.matches);
  const layout = wide ? p.landscape : p.portrait;
  const air = tab === "Air Mouse",
    live = link.online,
    control = air || tab === "Trackpad";
  const stats = useRef({ hz: 0, last: 0, shake: 0, seen: 0, angle: 0 });
  const scroll = useRef(0);
  const aimPointer = useRef<number | null>(null);
  const quick = useRef<QuickZero | null>(null);
  const [zeroMessage, setZeroMessage] = useState("");
  const zeroTimer = useRef(0);
  function endZero(message = "") {
    quick.current = null;
    clearTimeout(zeroTimer.current);
    setZeroMessage(message);
    if (message) zeroTimer.current = window.setTimeout(() => setZeroMessage(""), 1100);
  }
  function zero() {
    if (!sensor || !air) return;
    clearTimeout(zeroTimer.current);
    quick.current = new QuickZero();
    setZeroMessage("Hold still…");
    zeroTimer.current = window.setTimeout(() => endZero("Moved · try again"), 4000);
  }
  const pendingTap = useRef<{ id: number; time: number; x: number; y: number; timer: number } | null>(
    null,
  );
  const [paused, pause] = useState(false);
  const [stick, setStick] = useState(false);
  const permissionTimer = useRef(0);
  const continuous = !stick && sensor && p.continuous && !paused;
  const aiming = continuous || holding;
  function clearTap() {
    clearTimeout(pendingTap.current?.timer);
    pendingTap.current = null;
  }
  function setAim(pointer: number | null) {
    clearTap();
    aimPointer.current = pointer;
    hold(pointer !== null);
    if (link.pending?.[0] === "move") link.pending = null;
    endZero();
    motion.reset(motion.bias);
    stats.current.last = 0;
  }
  function stopAim(e: PointerEvent<HTMLButtonElement>) {
    if (pendingTap.current?.id === e.pointerId) clearTap();
    if (aimPointer.current === e.pointerId) setAim(null);
  }
  function zoneDown(e: PointerEvent<HTMLButtonElement>) {
    if (continuous || aimPointer.current !== null || pendingTap.current) return;
    const id = e.pointerId;
    e.currentTarget.setPointerCapture(id);
    const timer = window.setTimeout(() => {
      if (pendingTap.current?.id !== id) return;
      if (sensor && !stick) setAim(id);
      else clearTap();
    }, 220);
    pendingTap.current = { id, time: e.timeStamp, x: e.clientX, y: e.clientY, timer };
  }
  function zoneMove(e: PointerEvent<HTMLButtonElement>) {
    const tap = pendingTap.current;
    if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 12) {
      if (sensor && !stick) setAim(e.pointerId);
      else clearTap();
    }
  }
  function save(next: Profile[]) {
    try {
      store(next, localStorage);
      update(next);
      return true;
    } catch {
      alert("Could not save. Check storage, profile fields and the 50-profile limit.");
      return false;
    }
  }
  function reset() {
    endZero();
    motion.reset(biasFor(p, currentAngle()));
    stats.current.last = 0;
  }
  function action(a: Action, down?: boolean) {
    if (a === "precision") {
      fine(down ?? ((v) => !v));
      return;
    }
    if (a === "drag" && down !== undefined) {
      send(down ? "press" : "release", "primary");
      return;
    }
    if (down === false) return;
    if (a === "recenter") {
      if (air && stick) setAim(null);
      else if (air && sensor) zero();
      else reset();
    } else if (a === "double") {
      send("click", "primary");
      send("click", "primary");
    } else if (["primary", "secondary", "middle"].includes(a)) send("click", a);
    else if ((media as readonly string[]).includes(a)) send("media", a);
    else if (link.keyboard && (shortcuts as readonly string[]).includes(a)) send("key", a);
  }
  const [pad] = useState(() => new Pad(p, send, action));
  pad.p = p;
  pad.act = action;
  function release() {
    clearTap();
    pause(false);
    pad.stop();
    aimPointer.current = null;
    if (link.pending?.[0] === "move") link.pending = null;
    hold(false);
    fine(false);
    for (const k of ["primary", "middle", "secondary"]) send("release", k);
  }
  useEffect(() => {
    link.changed = () => refresh((v) => v + 1);
    const visibility = () => {
      if (document.hidden) {
        release();
        link.close();
      } else if (link.retry) link.open();
    };
    const change = () => {
      release();
      rotate(landscape.matches);
      reset();
    };
    landscape.addEventListener("change", change);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", () => link.close());
    document.addEventListener("contextmenu", (e) => {
      if ((e.target as Element).closest(".controls")) e.preventDefault();
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  useEffect(() => {
    reset();
    release();
    if (!live) calibrate(false);
  }, [tab, live, p.name, wide, calibrating]);
  useEffect(() => {
    if (!p.awake || !live || !("wakeLock" in navigator)) return;
    let disposed = false,
      lock: WakeLockSentinel | undefined;
    navigator.wakeLock
      .request("screen")
      .then((l) => {
        if (disposed) l.release();
        else lock = l;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      lock?.release();
    };
  }, [p.awake, live]);
  async function allow(startCalibration = false) {
    try {
      await permission();
      enable(true);
      if (startCalibration) {
        setStick(false);
        calibrate(true);
        go("Air Mouse");
      }
      const last = stats.current.seen;
      clearTimeout(permissionTimer.current);
      permissionTimer.current = window.setTimeout(() => {
        if (stats.current.seen === last) {
          enable(false);
          calibrate(false);
          alert("No rotation readings. Check Safari permissions or use Trackpad.");
        }
      }, 3000);
    } catch {
      alert("Motion access unavailable. Allow Motion & Orientation in Safari, or use Trackpad.");
    }
  }
  useLayoutEffect(() => {
    if (stick || !sensor || !live || (!air && p.gestures.shake === "none")) return;
    function onMotion(e: DeviceMotionEvent) {
      if (document.hidden) return;
      const r = e.rotationRate,
        s = stats.current;
      if (r?.alpha == null || r.beta == null || r.gamma == null) return;
      const now = e.timeStamp || performance.now(),
        dt = (now - s.last) / 1000;
      s.last = now;
      s.seen++;
      if (calibrating) return;
      if (dt > 0 && dt < 0.1) s.hz = 0.9 * s.hz + 0.1 / dt;
      const a = e.acceleration,
        g = e.accelerationIncludingGravity;
      const gravity = g?.z != null ? Math.hypot(g.x ?? 0, g.y ?? 0, g.z) : 9.81;
      if (
        control &&
        !quick.current &&
        a &&
        Math.hypot(a.x || 0, a.y || 0, a.z || 0) > 21 &&
        now - s.shake > 1000
      ) {
        action(p.gestures.shake);
        s.shake = now;
      }
      if (!air) return;
      const angle = currentAngle();
      if (s.angle !== angle) {
        s.angle = angle;
        reset();
        return;
      }
      const raw = project([r.alpha, r.beta, r.gamma], angle, p);
      if (quick.current) {
        const offset = quick.current.feed(raw, dt, gravity);
        if (offset) {
          motion.reset(offset);
          endZero("Centered");
        }
        return;
      }
      const delta = motion.step(raw, dt, p, precise, gravity);
      if (aimPointer.current !== null || continuous) send("move", ...delta);
    }
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [sensor, live, tab, p, calibrating, precise, continuous, stick]);
  const style = {
    "--accent": p.accent,
    "--bg": p.customColors ? p.background : undefined,
    "--btn": p.customColors ? p.button : undefined,
    "--size": `${p.size}px`,
    "--air-row": `${p.airRowHeight}cqh`,
    "--radius": `${p.radius}px`,
    "--gap": `${p.spacing}px`,
    "--font": `${p.fontSize}px`,
    "--icons": `${p.iconSize}px`,
    "--opacity": `${p.opacity}%`,
    "--speed": `${p.animation}ms`,
  } as CSSProperties;
  const capture = (e: PointerEvent<HTMLElement>) => e.currentTarget.setPointerCapture(e.pointerId);
  const surface = air ? (
    <div className="airPanel" style={{ minHeight: layout.air }}>
      {stick ? (
        <div className="surface aimPad stickPad">
          <Joystick
            owner={aimPointer}
            start={setAim}
            stop={() => setAim(null)}
            send={send}
            speed={
              Math.min(p.maxSpeed, stickLimit) *
              (p.joystickSpeed / 100) *
              (precise ? p.precision / 100 : 1)
            }
          />
        </div>
      ) : (
        <button
          type="button"
          className={`surface aimPad ${aiming ? "moving" : ""}`}
          aria-label={
            !sensor
              ? "Enable motion"
              : p.continuous
                ? paused
                  ? "Resume motion"
                  : "Pause motion"
                : "Hold to move"
          }
          aria-pressed={aiming}
          onClick={() => {
            if (!sensor) allow();
            else if (p.continuous) {
              setAim(null);
              pause(!paused);
            }
          }}
          onPointerDown={(e) => {
            if (!sensor || aimPointer.current !== null || p.continuous) return;
            capture(e);
            setAim(e.pointerId);
          }}
          onPointerUp={stopAim}
          onPointerCancel={stopAim}
          onLostPointerCapture={stopAim}
        >
          <Target />
          <strong>
            {zeroMessage ||
              (!sensor
                ? "Tap to enable motion"
                : holding
                  ? "Moving"
                  : p.continuous
                    ? paused
                      ? "Tap to resume"
                      : "Tap to pause"
                    : "Hold to move")}
          </strong>
        </button>
      )}
      <button
        type="button"
        className="stickSwitch"
        role="switch"
        aria-checked={stick}
        onClick={() => {
          clearTimeout(permissionTimer.current);
          setAim(null);
          setStick(!stick);
        }}
      >
        Joystick
        <span aria-hidden="true" />
      </button>
      <div className="zones">
        <Wheel speed={p.scrollSpeed} natural={p.natural} send={send} aiming={aiming} />
        {(p.leftHand ? ["secondary", "primary"] : ["primary", "secondary"]).map((key) => (
          <button
            type="button"
            key={key}
            aria-label={key === "secondary" ? "Right" : "Left"}
            aria-disabled={aiming}
            onPointerDown={zoneDown}
            onPointerMove={zoneMove}
            onPointerCancel={stopAim}
            onLostPointerCapture={stopAim}
            onPointerUp={(e) => {
              const tap = pendingTap.current;
              if (
                tap?.id === e.pointerId &&
                !continuous &&
                aimPointer.current === null &&
                e.timeStamp - tap.time < 220 &&
                Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= 12
              )
                send("click", key);
              stopAim(e);
            }}
            onClick={(e) => {
              if (e.detail === 0 && !aiming && !pendingTap.current) send("click", key);
            }}
          >
            {key === "secondary" ? "R" : "L"}
          </button>
        ))}
      </div>
    </div>
  ) : (
    <div
      role="application"
      aria-label={tab}
      className={`surface ${holding ? "moving" : ""} ${p.strip ? "strip" : ""}`}
      style={{ minHeight: layout.pad }}
      onPointerDown={(e) => {
        capture(e);
        hold(true);
        pad.down(
          e.pointerId,
          e.clientX,
          e.clientY,
          e.clientX > e.currentTarget.getBoundingClientRect().right - 36,
        );
      }}
      onPointerMove={(e) => {
        pad.move(e.pointerId, e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        hold(false);
        pad.up(e.pointerId);
      }}
      onPointerCancel={release}
    >
      <Touchpad />
      <strong>Trackpad</strong>
    </div>
  );
  const coords = positions(layout.buttons, p.size, p.spacing);
  const groups = {
    surface,
    tools: (
      <div className="tools" style={{ height: Math.max(0, ...coords.map((r) => r.top + p.size)) }}>
        {layout.buttons.map((b, i) => {
          const I = icon[b.icon];
          return (
            <button
              key={`${i}-${b.action}`}
              aria-label={b.label}
              className={b.action === "precision" && precise ? "active" : ""}
              style={{
                width: `calc(${coords[i].width}% - var(--gap))`,
                left: `calc(${coords[i].left}% + var(--gap)/2)`,
                top: coords[i].top,
              }}
              onPointerDown={(e) => {
                capture(e);
                action(b.action, true);
              }}
              onLostPointerCapture={() => action(b.action, false)}
            >
              <I />
              {p.labels && !p.minimal && b.label}
            </button>
          );
        })}
      </div>
    ),
    buttons: (
      <div className={`clicks ${p.leftHand ? "reverse" : ""}`}>
        {["primary", "middle", "secondary"].map((k) => (
          <button
            type="button"
            key={k}
            aria-label={k === "primary" ? "Left" : k === "secondary" ? "Right" : "Middle"}
            onPointerDown={(e) => {
              if (e.currentTarget.dataset.pointer) return;
              capture(e);
              e.currentTarget.dataset.pointer = String(e.pointerId);
              send("press", k);
            }}
            onLostPointerCapture={(e) => {
              if (e.currentTarget.dataset.pointer !== String(e.pointerId)) return;
              delete e.currentTarget.dataset.pointer;
              send("release", k);
            }}
          >
            {k === "middle" ? <Mouse /> : k === "primary" ? "Left" : "Right"}
          </button>
        ))}
        {!air && (
          <button
            type="button"
            aria-label="Slide to scroll"
            onPointerDown={(e) => {
              capture(e);
              scroll.current = e.clientY;
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                send("scroll", 0, (e.clientY - scroll.current) * p.scrollSpeed * (p.natural ? 1 : -1));
                scroll.current = e.clientY;
              }
            }}
          >
            <ArrowUpDown />
          </button>
        )}
      </div>
    ),
  };
  const diagnostics = `${live ? "Connected" : "Offline"} · ${link.latency} ms RTT (${link.latency < 45 ? "good" : "delayed"}) · ${stats.current.hz.toFixed(0)} Hz · filter ${motion.out.map((n) => n.toFixed(1)).join(", ")} °/s · ${link.dropped} dropped`;
  return (
    <main
      style={style}
      className={`${p.theme} ${p.glass ? "glass" : ""} ${wide ? "wide" : ""} ${full ? "full" : ""}`}
    >
      <header>
        {!full && <Brand />}
        <div className="spacer" />
        {live && (
          <>
            <button aria-label="Disconnect" onClick={() => link.close(true)}>
              <LogOut />
            </button>
            {control && !calibrating && (
              <button aria-label="Focus mode" onClick={() => expand(!full)}>
                {full ? <Minimize /> : <Maximize />}
              </button>
            )}
            {!full && !calibrating && tab !== "Settings" && (
              <button aria-label="Settings" onClick={() => go("Settings")}>
                <Settings />
              </button>
            )}
          </>
        )}
      </header>
      {live && p.connection && !p.minimal && !full && (
        <div className="status">
          <i />
          {location.hostname.split(".")[0]}
          <span>{link.latency} ms</span>
        </div>
      )}
      {!live ? (
        link.retry ? (
          <p>Reconnecting…</p>
        ) : (
          <Access />
        )
      ) : calibrating ? (
        <Calibrate
          profile={p}
          send={send}
          finish={(next) => {
            if (next && !save([next, ...items.slice(1)])) return;
            calibrate(false);
          }}
        />
      ) : control ? (
        <section className="controls">
          {layout.groups
            .filter((k) => !air || k !== "buttons")
            .map((k) => (
              <div className={`group g-${k}`} key={k}>
                {groups[k]}
              </div>
            ))}
        </section>
      ) : tab === "Settings" ? (
        <Preferences items={items} save={save} calibrate={() => allow(true)} diagnostics={diagnostics} />
      ) : tab === "Keyboard" ? (
        <TextKeys />
      ) : (
        <Remote />
      )}
      {live && !full && !calibrating && (
        <nav>
          {Object.entries(tabs).map(([k, I]) => (
            <button
              key={k}
              aria-label={k}
              className={tab === k ? "active" : ""}
              onClick={() => go(k as Tab)}
            >
              <I />
              {p.labels && !p.minimal && k}
            </button>
          ))}
        </nav>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
