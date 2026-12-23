import type { Action, Profile } from "./model.ts";
import type { Command } from "./link.ts";
export function swipe(x: number, y: number) {
  if (Math.max(Math.abs(x), Math.abs(y)) < 48) return null;
  return Math.abs(x) > Math.abs(y)
    ? x > 0
      ? "swipeRight"
      : "swipeLeft"
    : y > 0
      ? "swipeDown"
      : "swipeUp";
}
export function gesture(count: number, taps: number) {
  return count === 3
    ? "threeFinger"
    : count === 2
      ? "twoFinger"
      : taps === 3
        ? "tripleTap"
        : taps === 2
          ? "doubleTap"
          : "tap";
}
type Point = { x: number; y: number };
export class Pad {
  fingers = new Map<number, Point>();
  n = 0;
  taps = 0;
  tapTimer = 0;
  holdTimer = 0;
  coast = 0;
  last = 0;
  dx = 0;
  dy = 0;
  vx = 0;
  vy = 0;
  moved = false;
  long = false;
  strip = false;
  constructor(p: Profile, send: (...args: Command) => void, act: (a: Action, down?: boolean) => void) {
    this.p = p;
    this.send = send;
    this.act = act;
  }
  p: Profile;
  send: (...args: Command) => void;
  act: (a: Action, down?: boolean) => void;
  stop() {
    clearTimeout(this.holdTimer);
    clearTimeout(this.tapTimer);
    cancelAnimationFrame(this.coast);
    if (this.long) this.act(this.p.gestures.longPress, false);
    this.long = false;
    this.fingers.clear();
    this.taps = 0;
  }
  down(id: number, x: number, y: number, edge: boolean) {
    cancelAnimationFrame(this.coast);
    if (!this.fingers.size) {
      this.n = this.dx = this.dy = this.vx = this.vy = 0;
      this.moved = this.long = false;
      this.strip = edge && this.p.strip;
      this.holdTimer = window.setTimeout(() => {
        if (!this.moved && this.n === 1 && !this.strip) {
          this.long = true;
          this.act(this.p.gestures.longPress, true);
        }
      }, 440);
    } else clearTimeout(this.holdTimer);
    this.fingers.set(id, { x, y });
    this.n = Math.max(this.n, this.fingers.size);
  }
  move(id: number, x: number, y: number) {
    const point = this.fingers.get(id);
    if (!point || this.fingers.size !== this.n) return;
    const dx = x - point.x,
      dy = y - point.y;
    point.x = x;
    point.y = y;
    this.dx += dx;
    this.dy += dy;
    if (!this.moved && Math.hypot(this.dx, this.dy) < 5) return;
    const first = !this.moved;
    this.moved = true;
    clearTimeout(this.holdTimer);
    if (this.n === 2 || this.strip) {
      const gain = (this.p.scrollSpeed * (this.p.natural ? 1 : -1)) / this.n;
      this.vx = this.strip ? 0 : -dx * gain;
      this.vy = dy * gain;
      this.last = performance.now();
      this.send("scroll", this.vx, this.vy);
    } else if (this.n === 1) {
      const gain =
        this.p.trackSpeed * (1 + this.p.trackAcceleration * 0.001 * Math.min(35, Math.hypot(dx, dy)));
      this.send("move", (first ? this.dx : dx) * gain, (first ? this.dy : dy) * gain);
    }
  }
  up(id: number) {
    if (!this.fingers.delete(id) || this.fingers.size) return;
    clearTimeout(this.holdTimer);
    if (this.long) {
      this.act(this.p.gestures.longPress, false);
      this.long = false;
      return;
    }
    if (this.moved) {
      if (this.n === 3) {
        const key = swipe(this.dx / 3, this.dy / 3);
        if (key) this.act(this.p.gestures[key]);
      } else if ((this.n === 2 || this.strip) && this.p.momentum && performance.now() - this.last < 70) {
        const next = () => {
          this.vx *= 0.87;
          this.vy *= 0.87;
          if (Math.hypot(this.vx, this.vy) > 1) {
            this.send("scroll", this.vx, this.vy);
            this.coast = requestAnimationFrame(next);
          }
        };
        this.coast = requestAnimationFrame(next);
      }
      return;
    }
    if (this.strip || this.n > 3) return;
    if (this.n > 1) {
      this.act(this.p.gestures[gesture(this.n, 1)]);
      return;
    }
    const g = this.p.gestures;
    if (g.tap === "primary" && g.doubleTap === "double" && g.tripleTap === "none") {
      this.act("primary");
      return;
    }
    clearTimeout(this.tapTimer);
    this.taps++;
    const finish = () => {
      this.act(g[gesture(1, this.taps)]);
      this.taps = 0;
    };
    if (this.taps === 3) finish();
    else this.tapTimer = window.setTimeout(finish, 240);
  }
}
