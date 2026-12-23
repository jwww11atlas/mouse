import { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  Download,
  ScanLine,
  Monitor,
  Smartphone,
  SlidersHorizontal,
  ShieldCheck,
  Plus,
  MousePointer2,
  Settings2,
  Crosshair,
  Focus,
  GripVertical,
  Keyboard,
  Touchpad,
  Music,
  Wifi,
  Check,
} from "lucide-react";
import { Brand, Target } from "../../../packages/shared/Brand";
import "./style.css";
function valid(s: string) {
  return /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\/?$/.test(s) ? s : "";
}
function Phone() {
  return (
    <div className="scene" aria-hidden="true">
      <div className="orbit" />
      <div className="phone">
        <div className="screen">
          <div className="clock">
            9:41 <i />
            <Wifi size={15} />
          </div>
          <div className="top">
            <Brand />
            <Settings2 size={19} />
          </div>
          <div className="sub">
            <b /> Windows PC <span>12 ms</span>
          </div>
          <div className="glass">
            <Target />
            <strong>Hold to move</strong>
          </div>
          <div className="tools">
            <span>
              <Crosshair />
              Recenter
            </span>
            <span>
              <Focus />
              Precision
            </span>
          </div>
          <div className="clicks">
            <span>Left</span>
            <GripVertical />
            <span>Right</span>
          </div>
          <div className="dock">
            <MousePointer2 />
            <Touchpad />
            <Keyboard />
            <Music />
            <Settings2 />
          </div>
        </div>
      </div>
      <MousePointer2 className="pointer" strokeWidth={1.25} />
    </div>
  );
}
const faq = [
  [
    "How do I install the receiver?",
    "Download the Windows release, extract the entire zip and run AtlasMouse.exe on Windows 10 or 11. Keep its _internal folder next to it. For a source install, run setup.ps1 from the repository. Open the tray icon to return to setup.",
  ],
  [
    "Who can control my computer?",
    "Only a paired device on your approved Tailscale account can sign in with a verified passkey. Your PC must approve pairing within 60 seconds. Keyboard access starts off. Ctrl + Alt + F12 pauses input. This public page stores only the address you choose in this browser.",
  ],
  [
    "How do I add Atlas Mouse to my Home Screen?",
    "Open your private controller in Safari, then tap Share → Add to Home Screen → Add. Open the new icon and sign in again. Allow motion when prompted. Keep Tailscale connected.",
  ],
  [
    "Why won’t my iPhone connect?",
    "Check that both devices are online in Tailscale, MagicDNS and HTTPS are enabled, and the receiver says Private HTTPS ready. Use the address in the dashboard. If pairing expired, generate another QR code. Check that the PC is unlocked and input is resumed.",
  ],
  [
    "Why isn’t the cursor moving?",
    "Choose Enable motion in Safari, then hold the blue area and turn your wrist. Run calibration in Settings. If sensor access was denied, review Safari’s site permissions or switch to Trackpad. Windows may block input to elevated apps.",
  ],
];
function App() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, set] = useState(() => {
    try {
      return valid(localStorage.getItem("controller") || "");
    } catch {
      return "";
    }
  });
  const [error, warn] = useState("");
  const repo = `https://github.com/${location.hostname.endsWith(".github.io") ? location.hostname.split(".")[0] : "atlasdev"}/mouse`;
  function edit() {
    warn("");
    dialog.current?.showModal();
  }
  function launch() {
    if (url) location.assign(url);
    else edit();
  }
  return (
    <main>
      <header>
        <Brand />
        <nav>
          <a href="#setup">Setup</a>
          <a href="#help">Help</a>
          <a className="download" href={`${repo}/releases/latest`}>
            <Download size={17} /> Windows receiver
          </a>
        </nav>
      </header>
      <section className="hero">
        <div className="copy">
          <h1>
            Your iPhone,
            <br />
            an air mouse.
          </h1>
          <p>
            Point, click, and scroll on your Windows PC with a turn of your wrist. Switch to a trackpad,
            keyboard, or media remote anytime.
          </p>
          <div className="actions">
            <button type="button" onClick={launch}>
              Launch Controller <ArrowUpRight />
            </button>
            <button
              type="button"
              onClick={edit}
              aria-label="Configure private controller URL"
              title="Configure controller address"
            >
              <SlidersHorizontal size={21} />
            </button>
          </div>
          <small>
            <ShieldCheck size={17} /> Private connection via Tailscale
          </small>
        </div>
        <Phone />
      </section>
      <section id="setup">
        <h2>Get connected</h2>
        <div className="steps">
          {[
            [
              Monitor,
              "Install the receiver",
              "Run Atlas Mouse on Windows. Follow Setup in the tray dashboard.",
            ],
            [
              Smartphone,
              "Connect with Tailscale",
              "Sign in on both devices. Enable private HTTPS with Tailscale Serve.",
            ],
            [
              ScanLine,
              "Pair your iPhone",
              "Select Pair new device, scan the QR code and approve the phone on your PC.",
            ],
          ].map(([Icon, title, text]) => (
            <article key={String(title)}>
              <Icon />
              <h3>{String(title)}</h3>
              <p>{String(text)}</p>
            </article>
          ))}
        </div>
      </section>
      <section id="help">
        <h2>Help & security</h2>
        {faq.map(([q, a]) => (
          <details key={q}>
            <summary>
              {q}
              <Plus size={20} />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
      <footer>
        <Brand />
        <a href={repo}>
          GitHub <ArrowUpRight size={16} />
        </a>
      </footer>
      <dialog ref={dialog}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const next = valid(
              String(new FormData(e.currentTarget).get("address")).trim().toLowerCase(),
            );
            if (!next)
              return warn("Use the HTTPS .ts.net address without a path, query or pairing code.");
            try {
              localStorage.setItem("controller", next);
            } catch {
              return warn("Allow local storage in this browser.");
            }
            set(next);
            dialog.current?.close();
            location.assign(next);
          }}
        >
          <h2>Private controller</h2>
          <p>Copy the address from your Windows dashboard. It stays in this browser.</p>
          <label>
            Controller URL
            <input
              name="address"
              required
              type="url"
              defaultValue={url}
              placeholder="https://… .ts.net"
              autoCapitalize="none"
            />
          </label>
          <p role="alert">{error}</p>
          <div className="actions">
            <button type="submit">
              <Check />
              Save & launch
            </button>
            <button type="button" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
