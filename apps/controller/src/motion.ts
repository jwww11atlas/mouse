import type { Profile } from "./model.ts";
export function axes(
  alpha: number,
  beta: number,
  gamma: number,
  angle: number,
  order: Profile["sensorOrder"] = "zxy",
) {
  if (order === "xyz") [alpha, beta, gamma] = [gamma, alpha, beta];
  const a = (angle * Math.PI) / 180;
  return [-alpha, -(beta * Math.cos(a) + gamma * Math.sin(a))];
}
export function detectOrder(readings: number[][]): Profile["sensorOrder"] {
  const energy = (i: number) => readings.reduce((sum, v) => sum + v[i] ** 2, 0);
  return energy(2) > energy(0) ? "xyz" : "zxy";
}
export class Motion {
  bias = [0, 0];
  out = [0, 0];
  still = 0;
  fraction = [0, 0];
  reset(bias: number[]) {
    this.bias = [...bias];
    this.out = [0, 0];
    this.fraction = [0, 0];
    this.still = 0;
  }
  step(raw: number[], dt: number, p: Profile, fine: boolean, gravity = 9.81) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.12 || !raw.every(Number.isFinite)) {
      this.reset(this.bias);
      return [0, 0];
    }
    const rate = raw.map((v, i) => v - this.bias[i]);
    const speed = Math.hypot(...rate);
    this.still = speed < 1.1 && Math.abs(gravity - 9.81) < 0.65 ? this.still + dt : 0;
    if (this.still > 0.55) this.bias = this.bias.map((b, i) => b + rate[i] * dt * 0.35);
    const dead = p.deadZone + p.tremor * 0.005;
    if (this.still > 0.55 && speed < Math.max(dead, 0.6)) {
      this.out = [0, 0];
      return [0, 0];
    }
    // Speed-adaptive low pass: progressively open the cutoff during a flick.
    const cutoff = 2.5 + Math.min(40, speed * 0.65);
    const mix = p.smoothing === 0 ? 1 : 1 - Math.exp((-2 * Math.PI * dt * cutoff * 35) / p.smoothing);
    const gain = (1 + p.acceleration * 0.01 * Math.min(2, speed / 90)) * (fine ? p.precision * 0.01 : 1);
    this.out = rate.map((v, i) => {
      const target = Math.sign(v) * Math.max(0, Math.abs(v) - dead);
      return target === 0 ? 0 : this.out[i] + mix * (target - this.out[i]);
    });
    const vel = [this.out[0] * p.x * (p.invertX ? -1 : 1), this.out[1] * p.y * (p.invertY ? -1 : 1)];
    const scale = dt * Math.min(gain, p.maxSpeed / Math.max(1, Math.hypot(...vel)));
    return vel.map((v, i) => {
      const d = v * scale + this.fraction[i];
      this.fraction[i] = d - Math.trunc(d);
      return Math.trunc(d);
    });
  }
}
