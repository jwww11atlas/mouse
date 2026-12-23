import { useEffect, useState, useRef, type CSSProperties, type PointerEvent } from "react";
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
import { Motion, axes, detectOrder } from "./motion";
import { load, store, media, shortcuts, positions, type Action, type Profile } from "./model";
import { Pad } from "./gestures";
import { Settings as Preferences } from "./settings";
import "./style.css";
const link = new Link(),
  motion = new Motion();
const { send } = link;
const tabs = { "Air Mouse": MousePointer2, Trackpad: Touchpad, Keyboard, Media: Music, Settings };
type Tab = keyof typeof tabs;
const icon = { Pointer, Target: Crosshair, Hand, Star, Music, Play, Mouse, Focus };
const steps = [
  "Hold your phone like a remote, screen up, pointing toward the monitor.",
  "Stay still for two seconds.",
  "Turn left and right.",
  "Tilt up and down.",
  "Test the cursor and tune sensitivity.",
  "Save your calibration?",
];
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
    [step, stage] = useState(-1);
  const [, refresh] = useState(0),
    [wide, rotate] = useState(landscape.matches);
  const layout = wide ? p.landscape : p.portrait;
  const air = tab === "Air Mouse",
    live = link.online,
    control = air || tab === "Trackpad";
  const samples = useRef<number[][]>([]),
    stats = useRef({ hz: 0, last: 0, shake: 0, seen: 0 });
  const draft = useRef(p),
    scroll = useRef(0),
    baseline = useRef([0, 0, 0]);
  function save(next: Profile[]) {
    try {
      store(next, localStorage);
      update(next);
    } catch {
      alert("Could not save. Check storage, profile fields and the 50-profile limit.");
    }
  }
  function reset() {
    motion.reset(p.bias);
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
    if (a === "recenter") reset();
    else if (a === "double") {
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
    pad.stop();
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
  }, [tab, live, p.name, wide]);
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
  async function allow(calibrate = false) {
    try {
      await permission();
      enable(true);
      if (calibrate) {
        draft.current = { ...p };
        stage(0);
        go("Air Mouse");
      }
      const last = stats.current.seen;
      setTimeout(() => {
        if (stats.current.seen === last) {
          enable(false);
          stage(-1);
          alert("No rotation readings. Check Safari permissions or use Trackpad.");
        }
      }, 3000);
    } catch {
      alert("Motion access unavailable. Allow Motion & Orientation in Safari, or use Trackpad.");
    }
  }
  useEffect(() => {
    if (!sensor || !live || (!air && p.gestures.shake === "none")) return;
    function onMotion(e: DeviceMotionEvent) {
      if (document.hidden) return;
      const r = e.rotationRate,
        s = stats.current;
      if (r?.alpha == null || r.beta == null || r.gamma == null) return;
      const now = performance.now(),
        dt = (now - s.last) / 1000;
      s.last = now;
      s.seen++;
      if (dt > 0 && dt < 0.1) s.hz = 0.9 * s.hz + 0.1 / dt;
      const a = e.acceleration,
        g = e.accelerationIncludingGravity;
      if (
        control &&
        step < 0 &&
        a &&
        Math.hypot(a.x || 0, a.y || 0, a.z || 0) > 21 &&
        now - s.shake > 1000
      ) {
        action(p.gestures.shake);
        s.shake = now;
      }
      if (!air) return;
      const angle = screen.orientation?.angle ?? Number(Reflect.get(window, "orientation") || 0);
      const raw = axes(
        r.alpha,
        r.beta,
        r.gamma,
        angle,
        step >= 0 ? draft.current.sensorOrder : p.sensorOrder,
      );
      if (step >= 1 && step <= 3) {
        samples.current.push([r.alpha, r.beta, r.gamma, angle]);
        if (samples.current.length > 500) samples.current.shift();
      }
      const delta = motion.step(
        raw,
        dt,
        step === 4 ? draft.current : p,
        precise,
        g ? Math.hypot(g.x || 0, g.y || 0, g.z || 0) : 9.81,
      );
      if ((step < 0 && (holding || p.continuous)) || step === 4) send("move", ...delta);
    }
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [sensor, live, tab, p, step, precise, holding]);
  function next() {
    const values = samples.current;
    if (step === 1) {
      if (values.length < 20 || values.some((v) => Math.hypot(...v.slice(0, 3)) > 4)) {
        alert("Keep the phone still and try again.");
        samples.current = [];
        return;
      }
      baseline.current = [0, 1, 2].map((i) => values.reduce((a, b) => a + b[i], 0) / values.length);
    }
    if (step === 2 || step === 3) {
      const axis = step - 2;
      if (step === 2) draft.current.sensorOrder = detectOrder(values);
      const mapped = values.map(([a, b, c, angle]) => axes(a, b, c, angle, draft.current.sensorOrder));
      if (!mapped.some((v) => v[axis] > 6) || !mapped.some((v) => v[axis] < -6)) {
        alert("Move in both directions before continuing.");
        return;
      }
      const [a, b, c] = baseline.current;
      draft.current.bias = axes(a, b, c, values[0][3], draft.current.sensorOrder) as [number, number];
      motion.reset(draft.current.bias);
    }
    samples.current = [];
    if (step === 5) {
      save([draft.current, ...items.slice(1)]);
      motion.reset(draft.current.bias);
      stage(-1);
    } else stage(step + 1);
  }
  const [ready, canContinue] = useState(false);
  useEffect(() => {
    canContinue(false);
    if (step === 1) {
      const t = setTimeout(() => canContinue(true), 2000);
      return () => clearTimeout(t);
    }
  }, [step]);
  const style = {
    "--accent": p.accent,
    "--bg": p.customColors ? p.background : undefined,
    "--btn": p.customColors ? p.button : undefined,
    "--size": `${p.size}px`,
    "--radius": `${p.radius}px`,
    "--gap": `${p.spacing}px`,
    "--font": `${p.fontSize}px`,
    "--icons": `${p.iconSize}px`,
    "--opacity": `${p.opacity}%`,
    "--speed": `${p.animation}ms`,
  } as CSSProperties;
  const capture = (e: PointerEvent<HTMLElement>) => e.currentTarget.setPointerCapture(e.pointerId);
  const surface = (
    <div
      role="application"
      aria-label={tab}
      className={`surface ${holding || (air && p.continuous) ? "moving" : ""} ${!air && p.strip ? "strip" : ""}`}
      style={{ minHeight: air ? layout.air : layout.pad }}
      onPointerDown={(e) => {
        capture(e);
        hold(true);
        if (!air)
          pad.down(
            e.pointerId,
            e.clientX,
            e.clientY,
            e.clientX > e.currentTarget.getBoundingClientRect().right - 36,
          );
      }}
      onPointerMove={(e) => {
        if (!air) pad.move(e.pointerId, e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        hold(false);
        if (!air) pad.up(e.pointerId);
      }}
      onPointerCancel={release}
    >
      {air ? (
        <>
          <Target />
          <strong>{p.continuous ? "Continuous" : holding ? "Moving" : "Hold to move"}</strong>
        </>
      ) : (
        <>
          <Touchpad />
          <strong>Trackpad</strong>
        </>
      )}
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
        {["primary", "middle", "secondary"].map((k, i) => (
          <button
            key={k}
            aria-label={k}
            onPointerDown={(e) => {
              capture(e);
              send("press", k);
            }}
            onLostPointerCapture={() => send("release", k)}
          >
            {i === 1 ? <Mouse /> : i === 0 ? "Left" : "Right"}
          </button>
        ))}
        <button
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
            {control && (
              <button aria-label="Focus mode" onClick={() => expand(!full)}>
                {full ? <Minimize /> : <Maximize />}
              </button>
            )}
            {!full && (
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
      ) : step >= 0 ? (
        <section className="settings">
          <h2>Calibration · {step + 1}/6</h2>
          <p>{steps[step]}</p>
          {step === 4 &&
            (["x", "y"] as const).map((k) => (
              <label key={k}>
                {k.toUpperCase()}
                <input
                  type="range"
                  min="1"
                  max="60"
                  defaultValue={p[k]}
                  onChange={(e) => {
                    draft.current[k] = +e.target.value;
                  }}
                />
              </label>
            ))}
          <button className="blue" disabled={step === 1 && !ready} onClick={next}>
            {step === 5 ? "Save" : "Continue"}
          </button>
          <button
            onClick={() => {
              reset();
              stage(-1);
            }}
          >
            Cancel
          </button>
        </section>
      ) : control ? (
        <section className="controls">
          {air && !sensor && (
            <button className="blue" onClick={() => allow()}>
              Enable motion
            </button>
          )}
          {layout.groups.map((k) => (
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
      {live && !full && step < 0 && (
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
