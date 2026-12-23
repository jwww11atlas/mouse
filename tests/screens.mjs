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
  await page.locator(".zones button").first().tap({ force: true });
  await wheel.tap();
  await page.mouse.up();
  const moves = () => inputs.filter(([op]) => op === "move").length;
  const count = moves();
  assert.ok(count > 0);
  await turn();
  assert.equal(moves(), count);
  for (const zone of await page.locator(".zones button").all()) {
    await zone.hover();
    await page.mouse.down();
    await page.getByText("Moving", { exact: true }).waitFor();
    const before = moves();
    await turn();
    await page.mouse.up();
    assert.ok(moves() > before);
  }
  assert.equal(clicks().length, 2);
  await page.locator(".zones button").first().tap();
  assert.deepEqual(clicks().at(-1), ["click", "secondary"]);
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    for (const name of ["Air Mouse", "Trackpad", "Keyboard", "Media", "Settings"]) {
      await page.locator("nav").getByRole("button", { name }).click();
      await check(page, name, w, h);
    }
  }
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByText("Private controller").waitFor();
  console.log("Virtual UV passkey, authenticated WSS, controller layouts and disconnect passed");
} finally {
  await browser?.close();
  fixture.kill();
}
