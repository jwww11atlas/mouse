import { test } from "node:test";
import assert from "node:assert/strict";
import { Motion, axes, detectOrder } from "../apps/controller/src/motion.ts";
import { StickMotion, stickLimit } from "../apps/controller/src/stickMotion.ts";
import { defaults, preset, parseProfile, store, load, positions } from "../apps/controller/src/model.ts";
import { Pad, swipe, gesture } from "../apps/controller/src/gestures.ts";
import { Calibration, fit, project, QuickZero, type Vec } from "../apps/controller/src/calibration.ts";
const p = preset("Everyday");
test("joystick provides fine control near center and fast full travel at different frame rates", () => {
  for (const hz of [30, 60, 120]) {
    function travel(x: number, y = 0) {
      const stick = new StickMotion();
      let dx = 0,
        dy = 0;
      for (let i = 0; i < hz; i++) {
        const [a, b] = stick.step(x, y, 1 / hz, 2000);
        dx += a;
        dy += b;
      }
      return Math.hypot(dx, dy);
    }
    assert.equal(travel(0.05, 0.05), 0);
    assert.ok(travel(0.2) > 10 && travel(0.2) < 30);
    assert.ok(travel(0.6) > 300 && travel(0.6) < 360);
    assert.ok(Math.abs(travel(1) - 900) <= 1);
    assert.ok(Math.abs(travel(1, 1) - 900) <= 2);
  }
});
test("joystick stops at neutral, reverses without coast and ignores stale frames", () => {
  const s = new StickMotion();
  assert.ok(s.step(1, 0, 0.025, 2000)[0] > 0);
  assert.ok(s.step(-0.5, 0, 0.025, 2000)[0] < 0);
  assert.deepEqual(s.step(0, 0, 0.016, 2000), [0, 0]);
  assert.deepEqual(s.step(1, 0, 0.4, 2000), [0, 0]);
});
test("a hard throw ramps up over 200 ms, caps speed and brakes immediately", () => {
  const stick = new StickMotion();
  const frames = Array.from({ length: 6 }, () => stick.step(1, 0, 0.05, stickLimit)[0]);
  assert.deepEqual(frames, [6, 19, 31, 44, 50, 50]);
  assert.ok(stick.step(0.2, 0, 0.05, stickLimit)[0] <= 1);
  assert.deepEqual(stick.step(0, 0, 0.05, stickLimit), [0, 0]);
});
test("handset profiles return to hold-to-move and retain calibration", () => {
  const alignment = { "0": fit([0, 0, 0], [20, 0, 0], [0, 15, 0]) };
  const restored = parseProfile(JSON.stringify({ ...p, alignment, remoteMode: true, continuous: true }));
  assert.equal(restored.continuous, false);
  assert.deepEqual(restored.alignment, alignment);
  assert.equal("remoteMode" in restored, false);
});
test("quick recenter ignores wrist turns and measures the remaining bias", () => {
  const zero = new QuickZero();
  for (let i = 0; i < 30; i++) assert.equal(zero.feed([0.2, 0.1], 1 / 60, 9.81), undefined);
  zero.feed([25, 0], 1 / 60, 9.81);
  for (let i = 0; i < 40; i++) assert.equal(zero.feed([-0.2, 0.3], 1 / 60, 9.81), undefined);
  assert.deepEqual(zero.feed([-0.2, 0.3], 0.05, 9.81), [-0.2, 0.3]);
});
function sweep(cal: Calibration, rate: Vec, hz = 60) {
  for (let i = 0; i < hz / 2; i++) cal.feed(rate, 1 / hz);
  for (let i = 0; i < hz * 0.4; i++) cal.feed([0, 0, 0], 1 / hz);
}
test("stillness requires a full uninterrupted hold and ignores isolated small spikes", () => {
  const cal = new Calibration();
  for (let i = 0; i < 110; i++) cal.feed([0, 0, 0], 1 / 60);
  cal.feed([35, 0, 0], 1 / 60);
  assert.equal(cal.progress, 0);
  for (let i = 0; i < 122; i++) cal.feed([0.25, -0.2, i === 11 ? 2.9 : 0], 1 / 60);
  assert.deepEqual(cal.zero, [0.25, -0.2, 0]);
  assert.equal(cal.phase, "right");
  cal.feed([0, 0, 0], 0.4);
  assert.equal(cal.phase, "still");
});
test("learned grip resolves coupled axes and rejects parallel gestures", () => {
  const basis = fit([0.2, 0.1, 0], [12, 16, 0], [-9, 12, 0]);
  assert.ok(basis);
  assert.equal(fit([0, 0, 0], [0, 15, 0], [1, 18, 1]), null);
  const calibrated = { ...p, alignment: { "270": basis } };
  const [x, y] = project([12.2, 16.1, 0], -90, calibrated);
  assert.ok(Math.abs(y) < 0.001 && Math.abs(x - 20) < 0.001);
  assert.deepEqual(project([0.2, 0.1, 0], 270, calibrated), [0, 0]);
  assert.ok(Math.abs(project([-8.8, 12.1, 0], 270, calibrated)[1] + 15) < 0.001);
});
test("calibration uses actual angular travel at different rates and saves per orientation", () => {
  for (const hz of [30, 60, 120]) {
    const c = new Calibration();
    for (let i = 0; i < hz * 2 + 1; i++) c.feed([0, 0, 0], 1 / hz);
    sweep(c, [-40, 0, 0], hz);
    assert.equal(c.phase, "returnX");
    sweep(c, [40, 0, 0], hz);
    sweep(c, [0, 22, 0], hz);
    sweep(c, [0, -22, 0], hz);
    assert.equal(c.phase, "preview");
    const tuned = c.apply(p, 0);
    assert.equal(tuned.x, 36);
    assert.equal(tuned.y, 40);
    const turned = c.apply(tuned, 90);
    assert.deepEqual(parseProfile(JSON.stringify(turned)).alignment, turned.alignment);
    assert.deepEqual(Object.keys(turned.alignment), ["0", "90"]);
  }
});
test("a short flick or missing return cannot pass calibration", () => {
  const c = new Calibration();
  for (let i = 0; i < 125; i++) c.feed([0, 0, 0], 1 / 60);
  c.feed([120, 0, 0], 1 / 60);
  sweep(c, [0, 0, 0]);
  assert.equal(c.phase, "right");
  sweep(c, [32, 0, 0]);
  sweep(c, [0, 30, 0]);
  assert.equal(c.phase, "returnX");
  assert.throws(() => c.apply(p, 0));
});
test("layout clamps and separates conflicting tools", () => {
  const b = { ...p.portrait.buttons[0], left: 85, top: 12 };
  const result = positions([b, b, b], 50, 10);
  assert.deepEqual(
    result.map((v) => v.top),
    [12, 72, 132],
  );
  assert.ok(result.every((v) => v.left + v.width <= 100));
});
test("angular rate mapping rotates pitch with the screen", () => {
  assert.deepEqual(axes(3, 5, 7, 0), [-3, -5]);
  assert.equal(Math.round(axes(3, 5, 7, 90)[1]), -7);
  assert.equal(Math.round(axes(3, 5, 7, -90)[1]), 7);
  assert.deepEqual(
    axes(
      5,
      7,
      3,
      0,
      detectOrder([
        [1, 0, 20],
        [-2, 0, -20],
      ]),
    ),
    [-3, -5],
  );
});
test("dead zone and stationary correction", () => {
  const m = new Motion();
  for (let i = 0; i < 100; i++) assert.deepEqual(m.step([0.5, 0.1], 1 / 60, p, false), [0, 0]);
  assert.ok(m.bias[0] > 0);
});
test("velocity cap, filtering, precision and sensitivity", () => {
  const run = (patch: Partial<typeof p>, fine = false) =>
    new Motion().step([60, 0], 1 / 60, { ...p, ...patch }, fine)[0];
  assert.ok(run({ x: 30 }) > run({}));
  assert.ok(run({ smoothing: 100 }) < run({ smoothing: 0 }));
  assert.ok(run({}, true) < run({}));
  assert.ok(run({ maxSpeed: 200 }) <= 3);
  assert.equal(run({ invertX: true }), -run({}));
});
test("integrates time consistently", () => {
  function distance(hz: number) {
    const m = new Motion();
    return Array.from(
      { length: hz },
      () => m.step([10, 0], 1 / hz, { ...p, smoothing: 0 }, false)[0],
    ).reduce((a, b) => a + b);
  }
  assert.ok(Math.abs(distance(60) - distance(120)) < 2);
});
test("profiles persist and imports are strict", () => {
  const legacy = JSON.stringify({ ...p, joystickSpeed: undefined, airRowHeight: undefined });
  assert.equal(parseProfile(legacy).airRowHeight, 35);
  for (const airRowHeight of [14, 46, 25.5]) {
    assert.throws(() => parseProfile(JSON.stringify({ ...p, airRowHeight })));
  }
  assert.equal(parseProfile(legacy).joystickSpeed, 100);
  assert.throws(() => parseProfile(JSON.stringify({ ...p, joystickSpeed: 101 })));
  let data = "";
  const s = {
    setItem: (_: string, v: string) => {
      data = v;
    },
    getItem: () => data,
  };
  store(defaults(), s);
  assert.deepEqual(load(s), defaults());
  for (const extra of [
    { x: 0 },
    { token: "unexpected" },
    { gestures: { tap: "shell" } },
    { landscape: {} },
  ])
    assert.throws(() => parseProfile(JSON.stringify({ ...p, ...extra })));
});
test("tap counts and three finger swipe", () => {
  assert.equal(gesture(1, 2), "doubleTap");
  assert.equal(gesture(2, 1), "twoFinger");
  assert.equal(swipe(20, 10), null);
  assert.equal(swipe(-80, 30), "swipeLeft");
});
test("two finger scroll never clicks or moves", () => {
  Object.assign(globalThis, { window: globalThis, cancelAnimationFrame: () => {} });
  const calls: unknown[] = [];
  const pad = new Pad(
    p,
    (...a) => calls.push(a[0]),
    (a) => calls.push(a),
  );
  pad.down(1, 0, 0, false);
  pad.down(2, 2, 0, false);
  pad.move(1, 5, 60);
  pad.up(1);
  pad.up(2);
  assert.deepEqual(calls, ["scroll"]);
});
