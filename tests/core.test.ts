import { test } from "node:test";
import assert from "node:assert/strict";
import { Motion, axes, detectOrder } from "../apps/controller/src/motion.ts";
import { defaults, preset, parseProfile, store, load, positions } from "../apps/controller/src/model.ts";
import { Pad, swipe, gesture } from "../apps/controller/src/gestures.ts";
const p = preset("Everyday");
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
