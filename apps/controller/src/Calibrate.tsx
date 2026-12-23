import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Crosshair, RotateCcw } from "lucide-react";
import { Calibration, angleKey, currentAngle, phases, project } from "./calibration";
import { Motion } from "./motion";
import type { Profile } from "./model";
import type { Command } from "./link";

const guide = {
  still: [
    "Aim at the center",
    "Hold the phone like a remote. Rest your elbow and hold still for two seconds.",
    Crosshair,
  ],
  right: [
    "Turn right",
    "Turn your wrist toward the right edge of your display. Pause there.",
    ArrowRight,
  ],
  returnX: ["Back to center", "Turn left to your starting position and pause.", ArrowLeft],
  up: ["Tilt up", "Raise the tip toward the top edge of the display. Pause there.", ArrowUp],
  returnY: ["Back to center", "Lower the tip to your starting position and pause.", ArrowDown],
  preview: [
    "Test your aim",
    "Move the blue dot with your wrist. Hold Test on PC to also move the Windows pointer.",
    Crosshair,
  ],
} as const;
type Props = { profile: Profile; send: (...args: Command) => void; finish: (next?: Profile) => void };
export function Calibrate({ profile, send, finish }: Props) {
  const [cal] = useState(() => new Calibration());
  const [filter] = useState(() => new Motion());
  const draft = useRef<Profile | null>(null);
  const testing = useRef(false);
  const point = useRef([50, 50]);
  const [, rerender] = useState(0);
  const refresh = () => rerender((n) => n + 1);
  const recenter = () => {
    filter.reset([0, 0]);
    point.current = [50, 50];
  };
  function restart(reason = "") {
    cal.restart(reason);
    testing.current = false;
    draft.current = null;
    recenter();
    refresh();
  }
  useEffect(() => {
    let angle = currentAngle(),
      last = 0,
      drawn = 0,
      received = performance.now();
    function read(e: DeviceMotionEvent) {
      if (document.hidden) return;
      const r = e.rotationRate;
      if (r?.alpha == null || r.beta == null || r.gamma == null) return;
      const time = e.timeStamp,
        dt = (time - last) / 1000;
      received = performance.now();
      if (last<=0) {
        last = time;
        return;
      }
      last = time;
      if (angleKey(angle) !== angleKey(currentAngle())) {
        angle = currentAngle();
        restart("Orientation changed. Aim at center to restart.");
        return;
      }
      const raw: [number, number, number] = [r.alpha, r.beta, r.gamma];
      const g = e.accelerationIncludingGravity;
      const gravity = g?.z != null ? Math.hypot(g.x ?? 0, g.y ?? 0, g.z) : 9.81;
      const before = cal.phase;
      if (!draft.current) {
        cal.feed(raw, dt, gravity);
        if (cal.result) {
          draft.current = cal.apply(profile, angle);
          recenter();
        }
      } else {
        const delta = filter.step(project(raw, angle, draft.current), dt, draft.current, false, gravity);
        point.current = point.current.map((v, i) =>
          Math.max(3, Math.min(97, v + delta[i] / (i ? 10 : 16))),
        );
        if (testing.current) send("move", ...delta);
      }
      if (before !== cal.phase || received - drawn > 33) {
        drawn = received;
        refresh();
      }
    }
    const timer = window.setInterval(() => {
      if (performance.now() - received > 1300 && last !== -1) {
        last = -1;
        restart("No motion readings. Check Safari motion permission or use Trackpad.");
      }
    }, 500);
    window.addEventListener("devicemotion", read);
    return () => {
      window.removeEventListener("devicemotion", read);
      clearInterval(timer);
      testing.current = false;
    };
  }, [cal, filter, profile, send]);
  const [title, help, Icon] = guide[cal.phase],
    next = draft.current;
  return (
    <section className="calibration">
      <div className="phase">
        {phases.map((s, i) => (
          <i key={s} className={i <= phases.indexOf(cal.phase) ? "lit" : ""} />
        ))}
      </div>
      <div aria-live="polite">
        <small>Calibration · {phases.indexOf(cal.phase) + 1} of 6</small>
        <h2>{title}</h2>
        <p>{help}</p>
      </div>
      {next ? (
        <>
          <div className="aimTest">
            <i style={{ left: `${point.current[0]}%`, top: `${point.current[1]}%` }} />
          </div>
          <div className="trial">
            <button type="button" onClick={recenter}>
              <Crosshair />
              Center dot
            </button>
            <button
              type="button"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                testing.current = true;
              }}
              onLostPointerCapture={() => {
                testing.current = false;
              }}
              onPointerCancel={() => {
                testing.current = false;
              }}
            >
              Test on PC
            </button>
          </div>
          {(["x", "y"] as const).map((k) => (
            <label key={k}>
              {k === "x" ? "Horizontal" : "Vertical"} · {next[k]}
              <input
                aria-label={k === "x" ? "Horizontal sensitivity" : "Vertical sensitivity"}
                type="range"
                min={1}
                max={60}
                value={next[k]}
                onChange={(e) => {
                  next[k] = +e.target.value;
                  refresh();
                }}
              />
            </label>
          ))}
          <small>
            Stillness threshold: {next.deadZone}°/s · {profile.name}
          </small>
          <button type="button" className="blue" onClick={() => finish(next)}>
            Save calibration
          </button>
        </>
      ) : (
        <div className="measure">
          <div className="gauge">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="46" />
              <circle pathLength="1" cx="50" cy="50" r="46" strokeDasharray={`${cal.progress} 1`} />
            </svg>
            <Icon />
          </div>
          <strong>
            {cal.phase === "still"
              ? `${(2 * (1 - cal.progress)).toFixed(1)} s`
              : cal.progress >= 1
                ? "Hold still"
                : `${Math.round(cal.progress * 100)}%`}
          </strong>
          <p>{cal.hint || "The next step starts automatically."}</p>
        </div>
      )}
      <div className="trial">
        <button type="button" onClick={() => finish()}>
          Cancel
        </button>
        <button type="button" onClick={() => restart()}>
          <RotateCcw />
          Restart
        </button>
      </div>
    </section>
  );
}
