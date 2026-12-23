import type { Alignment, Profile } from "./model.ts";
import { axes } from "./motion.ts";

export type Vec = [number, number, number];
export function angleKey(angle: number) {
  return String((((Math.round(angle / 90) * 90) % 360) + 360) % 360) as keyof Profile["alignment"];
}
export function currentAngle() {
  return screen.orientation?.angle ?? Number(Reflect.get(window, "orientation") || 0);
}
const dot = (v: Vec, w: Vec) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
const add = (v: Vec, w: Vec, k = 1): Vec => [v[0] + k * w[0], v[1] + k * w[1], v[2] + k * w[2]];
const scale = (v: Vec, k: number): Vec => [v[0] * k || 0, v[1] * k || 0, v[2] * k || 0];
const norm = (v: Vec) => Math.hypot(...v);
const unit = (v: Vec) => scale(v, 1 / norm(v));
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
function percentile(values: number[], q: number) {
  return values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)];
}

// A relaxed grip often couples yaw and pitch. Solve for each contribution
// in the measured plane instead of assuming the two sweeps are perpendicular.
export function fit(zero: Vec, right: Vec, up: Vec): Alignment | null {
  if (norm(right) < 8 || norm(up) < 8) return null;
  const x = unit(right),
    y = unit(up),
    c = dot(x, y);
  if (Math.abs(c) > 0.62) return null;
  return {
    zero,
    right: scale(add(x, y, -c), 1 / (1 - c * c)),
    down: scale(add(y, x, -c), -1 / (1 - c * c)),
  };
}
export function project(raw: Vec, angle: number, p: Profile) {
  const basis = p.alignment[angleKey(angle)];
  if (!basis) return axes(...raw, angle, p.sensorOrder);
  const v = add(raw, basis.zero, -1);
  return [dot(v, basis.right), dot(v, basis.down)];
}
export function biasFor(p: Profile, angle: number) {
  return p.alignment[angleKey(angle)] ? [0, 0] : p.bias;
}

// A quick re-zero changes only the session drift offset, never the saved axes.
export class QuickZero {
  private readings: number[][] = [];
  private duration = 0;
  feed(rate: number[], dt: number, gravity: number) {
    if (
      !Number.isFinite(dt) ||
      dt <= 0 ||
      dt > 0.12 ||
      !rate.every(Number.isFinite) ||
      Math.hypot(...rate) > 2.5 ||
      Math.abs(gravity - 9.81) > 1
    ) {
      this.duration = 0;
      this.readings = [];
      return;
    }
    this.duration += dt;
    this.readings.push(rate);
    if (this.duration < 0.7 || this.readings.length < 10) return;
    return [0, 1].map((i) =>
      percentile(
        this.readings.map((v) => v[i]),
        0.5,
      ),
    );
  }
}

export const phases = ["still", "right", "returnX", "up", "returnY", "preview"] as const;
type Phase = (typeof phases)[number];
export class Calibration {
  phase: Phase = "still";
  progress = 0;
  hint = "";
  zero: Vec = [0, 0, 0];
  noise = 0;
  right: Vec = [0, 0, 0];
  up: Vec = [0, 0, 0];
  result: Alignment | null = null;
  private rest: Vec[] = [];
  private duration = 0;
  private pause = 0;
  private sweep: Vec = [0, 0, 0];
  private travel = 0;
  private clear() {
    this.sweep = [0, 0, 0];
    this.travel = 0;
    this.duration = 0;
    this.pause = 0;
    this.progress = 0;
    this.rest = [];
  }
  restart(reason = "") {
    this.clear();
    this.phase = "still";
    this.hint = reason;
    this.result = null;
  }
  private advance(phase: Phase) {
    this.clear();
    this.phase = phase;
    this.hint = "";
  }
  feed(raw: Vec, dt: number, gravity = 9.81) {
    if (this.phase === "preview") return;
    if (!raw.every(Number.isFinite) || !Number.isFinite(dt) || dt <= 0) return;
    if (dt > 0.12 || norm(raw) > 500) {
      this.restart("Sensor interruption. Hold still to start again.");
      return;
    }
    if (this.phase === "still") {
      if (norm(raw) > 4 || Math.abs(gravity - 9.81) > 1.1) {
        this.clear();
        this.hint = "Let your wrist settle. The timer will restart automatically.";
        return;
      }
      this.duration += dt;
      this.rest.push(raw);
      this.progress = Math.min(1, this.duration / 2);
      if (this.duration > 0.4) this.hint = "";
      if (this.duration < 2 || this.rest.length < 20) return;
      this.zero = [0, 1, 2].map((i) =>
        percentile(
          this.rest.map((v) => v[i]),
          0.5,
        ),
      ) as Vec;
      this.noise = percentile(
        this.rest.map((v) => norm(add(v, this.zero, -1))),
        0.95,
      );
      if (this.noise > 1.6 || norm(this.zero) > 2.5) {
        this.restart("Too much movement. Rest your elbow and try again.");
        return;
      }
      this.advance("right");
      return;
    }
    const rate = add(raw, this.zero, -1),
      speed = norm(rate);
    const returning = this.phase === "returnX" || this.phase === "returnY";
    const outward = this.phase === "returnX" ? this.right : this.up;
    if (speed > Math.max(2, this.noise * 1.8)) {
      this.sweep = add(this.sweep, rate, dt);
      this.travel += speed * dt;
      this.pause = 0;
    } else this.pause += dt;
    if (this.travel > 0) this.duration += dt;
    const distance = norm(this.sweep);
    this.progress = clamp(
      returning ? -dot(this.sweep, unit(outward)) / norm(outward) : distance / 14,
      0,
      1,
    );
    if (this.travel > 140 || this.duration > 12) {
      this.restart("Let’s retry with a smaller, steady movement.");
      return;
    }
    if (this.pause < 0.32 || this.travel < 1) return;
    if (returning) {
      const error = norm(add(this.sweep, outward)) / norm(outward);
      if (error > 0.38) {
        this.hint =
          dot(this.sweep, outward) < -dot(outward, outward)
            ? "You passed center. Ease back slightly."
            : "Return a little closer to your starting position.";
        return;
      }
      const average = scale(add(outward, this.sweep, -1), 0.5);
      if (this.phase === "returnX") {
        this.right = average;
        this.advance("up");
        return;
      }
      this.up = average;
      this.result = fit(this.zero, this.right, this.up);
      if (!this.result) {
        this.advance("up");
        this.hint = "Try tilting the tip up without turning sideways.";
        return;
      }
      this.advance("preview");
      return;
    }
    if (distance < 10) {
      this.hint = "Move a little farther, then pause.";
      return;
    }
    if (distance > 65 || distance / this.travel < 0.75) {
      this.restart("Point at center again. Use one smooth sweep and pause at the edge.");
      return;
    }
    if (this.phase === "right") {
      this.right = this.sweep;
      this.advance("returnX");
    } else {
      this.up = this.sweep;
      this.advance("returnY");
    }
  }
  apply(p: Profile, angle: number): Profile {
    if (!this.result) throw Error("Calibration incomplete");
    // Nominal comfortable travel in Windows relative input units. The user
    // can fine-tune for display size and Windows pointer acceleration.
    return {
      ...p,
      alignment: { ...p.alignment, [angleKey(angle)]: this.result },
      sensorOrder: Math.abs(this.right[2]) > Math.abs(this.right[0]) ? "xyz" : "zxy",
      deadZone: Math.round(clamp(this.noise * 1.25, 0.25, 2) * 100) / 100,
      x: clamp(Math.round(720 / norm(this.right)), 6, 55),
      y: clamp(Math.round(440 / norm(this.up)), 6, 55),
    };
  }
}
