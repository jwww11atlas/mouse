import { chromium, webkit } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const sizes = [
  [320, 568],
  [375, 667],
  [390, 844],
  [430, 932],
  [844, 390],
];
await mkdir("build/screens", { recursive: true });
async function check(page, app, w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForFunction(() => document.body.offsetHeight > 0);
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    `${app} overflow ${w}`,
  );
  await page.screenshot({ path: `build/screens/${app}-${w}.png` });
}
const safari = await webkit.launch();
try {
  const page = await safari.newPage({ hasTouch: true, isMobile: true });
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = path.startsWith("/mouse/")
      ? `apps/landing/dist/${path.slice(7) || "index.html"}`
      : `apps/controller/dist${path === "/" ? "/index.html" : path}`;
    await route.fulfill({ path: file });
  });
  await page.goto("https://example.test/mouse/");
  await page.getByText("Launch Controller").waitFor();
  for (const [w, h] of [...sizes, [1440, 900]]) await check(page, "landing", w, h);
  await page.getByText("Launch Controller").click();
  await page.locator("input").fill("https://example.org");
  await page.getByText("Save & launch").click();
  assert.match(await page.getByRole("alert").innerText(), /ts.net/);
  await page.goto("https://pc.atlas.test/");
  await page.getByText("Private controller").waitFor();
  for (const [w, h] of sizes) await check(page, "access", w, h);
  console.log("WebKit landing and private access layouts passed");
} finally {
  await safari.close();
}
const fixture = spawn(".venv/Scripts/python.exe", ["tests/browser_fixture.py"], {
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const [port, secret] = String((await once(fixture.stdout, "data"))[0])
    .trim()
    .split(" ");
  browser = await chromium.launch({
    channel: "msedge",
    args: ["--no-proxy-server", `--host-resolver-rules=MAP pc.atlas.test 127.0.0.1:${port}`],
  });
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => console.error(e.name));
  const cdp = await page.context().newCDPSession(page);
  const inputs = [];
  page.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => {
      const command = JSON.parse(String(payload))[2];
      if (command[0] !== "ping") inputs.push(command);
    }),
  );
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(`https://pc.atlas.test/#pair=${secret}`);
  await page.getByRole("button", { name: "Create passkey" }).click();
  assert.equal(page.url(), "https://pc.atlas.test/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Enable motion", exact: true }).waitFor();
  await page.getByRole("button", { name: "Left" }).tap();
  await page.getByRole("button", { name: "Right" }).tap();
  const wheel = page.getByRole("button", { name: "Scroll wheel" });
  const box = await wheel.boundingBox();
  await page.mouse.move(box.x + 30, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 52);
  await page.mouse.up();
  await page.locator("nav").getByRole("button", { name: "Settings" }).tap();
  const prefs = page.locator(".preferences");
  const speed = prefs.getByRole("slider", { name: "Joystick speed" });
  await speed.press("ArrowLeft");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.profiles)[0].joystickSpeed), 99);
  await speed.press("ArrowRight");
  const height = prefs.getByRole("slider", { name: "L / Scroll / R height" });
  for (const [key, percent] of [["Home", 15], ["End", 45]]) {
    await height.press(key);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.profiles)[0].airRowHeight), percent);
    await page.locator("nav").getByRole("button", { name: "Air Mouse" }).tap();
    const panel = await page.locator(".airPanel").boundingBox();
    const toggle = page.getByRole("switch", { name: "Joystick" });
    for (const mode of ["motion", "joystick"]) {
      const row = await page.locator(".zones").boundingBox();
      assert.ok(Math.abs(row.height - Math.max(44, panel.height * percent / 100)) < 2);
      const content = await page.locator(mode === "motion" ? ".aimPad strong" : ".stick").boundingBox();
      assert.ok(content.y + content.height <= row.y);
      await toggle.tap();
    }
    await page.locator("nav").getByRole("button", { name: "Settings" }).tap();
    assert.equal(await height.inputValue(), String(percent));
  }
  for (let i = 0; i < 10; i++) await height.press("ArrowLeft");
  for (const title of [
    "Motion",
    "Appearance",
    "Trackpad & gestures",
    "Layout editor",
    "Manage profiles",
    "Power & diagnostics",
  ]) {
    await prefs.getByRole("button", { name: title, exact: true }).tap();
    await prefs.getByRole("heading", { name: title, exact: true }).waitFor();
    if (title === "Motion") {
      await check(page, "Motion settings", 390, 844);
      await prefs.getByLabel("Move without holding").check();
      await prefs.getByLabel("Move without holding").uncheck();
      await prefs.getByText("Advanced motion").tap();
      await prefs.getByLabel("Smoothing").waitFor();
    }
    await prefs.getByRole("button", { name: "Back to settings" }).tap();
  }
  await page.getByRole("button", { name: "Calibrate air mouse" }).tap();
  await page.getByText("Aim at the center").waitFor();
  await check(page, "calibration", 390, 844);
  await page.evaluate(() => {
    let time = 10;
    function emit(alpha, beta, count) {
      for (let i = 0; i < count; i++) {
        const event = new Event("devicemotion");
        time += 1000 / 60;
        Object.defineProperties(event, {
          timeStamp: { value: time },
          rotationRate: { value: { alpha, beta, gamma: 0 } },
        });
        window.dispatchEvent(event);
      }
    }
    emit(0, 0, 125);
    for (const [a, b] of [
      [-40, 0],
      [40, 0],
      [0, 30],
      [0, -30],
    ]) {
      emit(a, b, 30);
      emit(0, 0, 25);
    }
  });
  await page.getByText("Test your aim").waitFor();
  await check(page, "preview", 390, 844);
  const clicks = () => inputs.filter(([op]) => op === "click" || op === "press");
  assert.deepEqual(clicks(), [
    ["click", "primary"],
    ["click", "secondary"],
  ]);
  assert.ok(inputs.some(([op]) => op === "scroll"));
  assert.ok(!inputs.some(([op]) => op === "move"));
  await page.getByText("Save calibration").tap();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.profiles)[0].x), 36);
  const aim = page.getByRole("button", { name: "Hold to move" });
  await aim.waitFor();
  const turn = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 8; i++) {
        await new Promise(requestAnimationFrame);
        window.dispatchEvent(
          new DeviceMotionEvent("devicemotion", { rotationRate: { alpha: -40, beta: 0, gamma: 0 } }),
        );
      }
      await new Promise(requestAnimationFrame);
    });
  await turn();
  assert.ok(!inputs.some(([op]) => op === "move"));
  await aim.hover();
  await page.mouse.down();
  await turn();
  await page.locator(".zones button:not(.wheel)").first().tap({ force: true });
  await wheel.tap();
  await page.mouse.up();
  const moves = () => inputs.filter(([op]) => op === "move").length;
  const count = moves();
  assert.ok(count > 0);
  await turn();
  assert.equal(moves(), count);
  for (const zone of await page.locator(".zones button:not(.wheel)").all()) {
    await zone.hover();
    await page.mouse.down();
    await page.getByText("Moving", { exact: true }).waitFor();
    const before = moves();
    await turn();
    await page.mouse.up();
    assert.ok(moves() > before);
  }
  assert.equal(clicks().length, 2);
  await page.locator(".zones button:not(.wheel)").first().tap();
  assert.deepEqual(clicks().at(-1), ["click", "primary"]);
  const toggle = page.getByRole("switch", { name: "Joystick" });
  await aim.hover();
  await page.mouse.down();
  await toggle.tap();
  await page.mouse.up();
  const stick = page.getByRole("button", { name: "Cursor joystick" });
  await stick.waitFor();
  const start = moves();
  await turn();
  assert.equal(moves(), start);
  const pad = await stick.boundingBox();
  await page.mouse.move(pad.x + pad.width * 0.6, pad.y + pad.height / 2);
  await page.mouse.down();
  await turn();
  assert.equal(moves(), start);
  await page.mouse.move(pad.x + pad.width * 0.95, pad.y + pad.height / 2);
  await turn();
  await page.mouse.up();
  const end = moves();
  assert.ok(end > start);
  assert.ok(
    inputs
      .filter(([op]) => op === "move")
      .slice(start)
      .every(([, x, y]) => x > 0 && Math.abs(y) <= 1),
  );
  await turn();
  assert.equal(moves(), end);
  await page.locator(".zones button:not(.wheel)").last().tap();
  await page.getByRole("button", { name: "Left" }).tap();
  assert.deepEqual(clicks().slice(-2), [
    ["click", "secondary"],
    ["click", "primary"],
  ]);
  await toggle.tap();
  await aim.waitFor();
  await aim.hover();
  await page.mouse.down();
  await turn();
  await page.mouse.up();
  assert.ok(moves() > end);
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    for (const name of ["Air Mouse", "Trackpad", "Keyboard", "Media", "Settings"]) {
      await page.locator("nav").getByRole("button", { name }).click();
      await check(page, name, w, h);
      if (name === "Air Mouse") {
        const pad = await page.locator(".airPanel").boundingBox();
        const row = await page.locator(".zones").boundingBox();
        const rowHeight = Math.max(44, pad.height * 0.35);
        assert.ok(Math.abs(row.height - rowHeight) < 2);
        const label = await page.locator(".aimPad strong").boundingBox();
        assert.ok(Math.abs(row.y + row.height - pad.y - pad.height) < 2);
        if (label) assert.ok(label.y + label.height <= row.y);
        assert.ok((await toggle.boundingBox()).y < row.y);
        await toggle.tap();
        await check(page, "Joystick", w, h);
        const [r, l, strip, base, thumb, panel] = await Promise.all(
          [
            ".zones [aria-label=Right]",
            ".zones [aria-label=Left]",
            ".wheel",
            ".stick",
            ".stick span",
            ".airPanel",
          ].map((s) => page.locator(s).boundingBox()),
        );
        const center = (b) => b.x + b.width / 2;
        assert.ok(Math.abs(center(strip) - center(panel)) < 1);
        assert.ok(center(l) < center(strip) && center(strip) < center(r));
        for (const control of [l, strip, r]) {
          assert.ok(Math.abs(control.height - rowHeight) < 2);
        }
        assert.ok(base.y + base.height <= l.y);
        assert.ok(Math.abs(l.y + l.height - panel.y - panel.height) < 2);
        assert.ok(Math.abs(strip.y - l.y) < 1 && Math.abs(r.y - l.y) < 1);
        assert.ok(
          Math.abs(r.width - l.width) < 1 && Math.abs(center(r) + center(l) - 2 * center(strip)) < 1,
        );
        assert.ok(thumb.width > base.width * 0.35 && thumb.height > base.height * 0.35);
        assert.ok(Math.abs(center(thumb) - center(base)) < 1);
        await toggle.tap();
      }
    }
  }
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByText("Private controller").waitFor();
  console.log("Virtual UV passkey, authenticated WSS, controller layouts and disconnect passed");
} finally {
  await browser?.close();
  fixture.kill();
}
