import { useState, useRef, useLayoutEffect, type PointerEvent } from "react";
import {
  GripVertical,
  Trash2,
  Plus,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  MousePointer2,
  Touchpad,
  Palette,
  PanelsTopLeft,
  Users,
  Activity,
} from "lucide-react";
import "./settings.css";
import {
  actions,
  gestures,
  icons,
  parseProfile,
  preset,
  ranges,
  rowHeight,
  positions,
  type Profile,
} from "./model";
type Props = {
  items: Profile[];
  save: (items: Profile[]) => void;
  calibrate: () => void;
  diagnostics: string;
};
const pages = [
  ["Motion", MousePointer2],
  ["Trackpad & gestures", Touchpad],
  ["Appearance", Palette],
  ["Layout editor", PanelsTopLeft],
  ["Manage profiles", Users],
  ["Power & diagnostics", Activity],
] as const;
type Page = (typeof pages)[number][0];
const names: Record<string, string> = {
  x: "Horizontal sensitivity",
  y: "Vertical sensitivity",
  continuous: "Move without holding",
  leftHand: "Swap left and right buttons",
  invertX: "Reverse horizontal movement",
  invertY: "Reverse vertical movement",
  tremor: "Hand shake reduction",
  deadZone: "Ignore tiny movements",
  maxSpeed: "Speed limit",
  precision: "Precision mode speed",
  trackSpeed: "Trackpad speed",
  airRowHeight: "L / Scroll / R height",
  trackAcceleration: "Trackpad acceleration",
  natural: "Natural scrolling",
  strip: "Scroll along right edge",
  momentum: "Keep scrolling after release",
  awake: "Keep screen awake",
  locked: "Lock layout",
  snap: "Snap to grid",
  connection: "Show connection status",
  labels: "Show button labels",
  minimal: "Hide labels and status",
  glass: "Translucent buttons",
  size: "Button size",
  radius: "Corner radius",
  button: "Button color",
  accent: "Accent color",
  animation: "Animation duration",
  twoFinger: "Two-finger tap",
  threeFinger: "Three-finger tap",
  primary: "Left click",
  secondary: "Right click",
  middle: "Middle click",
  double: "Double click",
  quieter: "Volume down",
  louder: "Volume up",
  select: "Select all",
};
function label(s: string) {
  if (names[s]) return names[s];
  return s.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());
}
export function Settings({ items, save, calibrate, diagnostics }: Props) {
  const p = items[0];
  const [page, open] = useState<Page | null>(null);
  const panel = useRef<HTMLElement>(null);
  const homeScroll = useRef(0);
  useLayoutEffect(() => {
    if (!page && panel.current) panel.current.scrollTop = homeScroll.current;
  }, [page]);
  const [side, orient] = useState<"portrait" | "landscape">("portrait");
  const layout = p[side];
  const coords = positions(layout.buttons, p.size, p.spacing);
  const canvas = Math.max(2 * (p.size + p.spacing), ...coords.map((r) => r.top + p.size)) + p.size;
  const edit = (patch: Partial<Profile>) => save([{ ...p, ...patch }, ...items.slice(1)]);
  const set = (v: Partial<typeof layout>) => edit({ [side]: { ...layout, ...v } });
  function drop(e: PointerEvent<HTMLButtonElement>, i: number) {
    e.stopPropagation();
    if (p.locked) return;
    const rect = e.currentTarget.parentElement!.getBoundingClientRect();
    const snap = (v: number, step: number, max: number) =>
      Math.max(0, Math.min(max, Math.round(v / step) * step));
    const left = snap(
      (100 * (e.clientX - rect.left)) / rect.width - coords[i].width / 2,
      p.snap ? 25 : 1,
      100 - coords[i].width,
    );
    const top = snap(e.clientY - rect.top - p.size / 2, p.snap ? p.size + p.spacing : 1, 600);
    const buttons = [...layout.buttons];
    const [b] = buttons.splice(i, 1);
    set({ buttons: [{ ...b, left, top }, ...buttons] });
  }
  const reposition = (event: PointerEvent, kind: "groups" | "buttons", i: number) => {
    if (p.locked) return;
    const j = Number(
      document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest(`[data-${kind}]`)
        ?.getAttribute(`data-${kind}`) ?? -1,
    );
    if (j < 0 || i === j) return;
    const list = [...layout[kind]];
    list.splice(j, 0, ...list.splice(i, 1));
    set({ [kind]: list });
  };
  function fields(...keys: (keyof Profile)[]) {
    return keys.map((k) => {
      const value = p[k];
      if (typeof value === "boolean")
        return (
          <label key={k}>
            {label(k)}
            <input type="checkbox" checked={value} onChange={(e) => edit({ [k]: e.target.checked })} />
          </label>
        );
      if (typeof value === "number") {
        const [min, max] =
          k === "airRowHeight"
            ? [rowHeight.min, rowHeight.max]
            : k === "joystickSpeed"
              ? [20, 100]
              : ranges[k as keyof typeof ranges];
        const unit = ["airRowHeight", "joystickSpeed", "precision", "opacity"].includes(k)
          ? "%"
          : k === "animation"
            ? " ms"
            : k === "deadZone"
              ? "°/s"
              : ["size", "radius", "iconSize", "fontSize", "spacing"].includes(k)
                ? " px"
                : "";
        return (
          <label key={k} className="adjust">
            <span>{label(k)}</span>
            <span>
              {value}
              {unit}
            </span>
            <input
              aria-label={label(k)}
              type="range"
              min={min}
              max={max}
              step={max <= 8 ? 0.05 : 1}
              value={value}
              onChange={(e) => edit({ [k]: +e.target.value })}
            />
          </label>
        );
      }
      return (
        <label key={k}>
          {label(k)}
          <input type="color" value={String(value)} onChange={(e) => edit({ [k]: e.target.value })} />
        </label>
      );
    });
  }
  function name(mode: string) {
    const n = prompt(`${mode} profile`, mode === "Rename" ? p.name : "")?.trim();
    if (!n || n.length > 36) return;
    if (mode === "Rename") edit({ name: n });
    else save([mode === "New" ? preset(n) : { ...p, name: n }, ...items]);
  }
  return (
    <section className="settings preferences" ref={panel} key={page ?? "home"}>
      {!page ? (
        <>
          <div className="prefTitle">
            <h2>Settings</h2>
            <select
              aria-label="Profile"
              value="0"
              onChange={(e) => {
                const a = [...items];
                save([...a.splice(+e.target.value, 1), ...a]);
              }}
            >
              {items.map((v, i) => (
                <option key={`${v.name}-${i}`} value={i}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="blue" onClick={calibrate}>
            <Crosshair />
            Calibrate air mouse
          </button>
          <div className="prefGroup quick">
            {fields("joystickSpeed", "trackSpeed", "scrollSpeed", "airRowHeight")}
          </div>
          <div className="prefGroup prefLinks">
            {pages.map(([title, Icon]) => (
              <button
                type="button"
                key={title}
                onClick={() => {
                  homeScroll.current = panel.current?.scrollTop ?? 0;
                  open(title);
                }}
              >
                <Icon />
                {title}
                <ChevronRight />
              </button>
            ))}
          </div>
          <small>Changes save automatically.</small>
        </>
      ) : (
        <div className="prefTitle subTitle">
          <button type="button" aria-label="Back to settings" onClick={() => open(null)}>
            <ChevronLeft />
          </button>
          <h2>{page}</h2>
        </div>
      )}
      {page === "Manage profiles" && (
        <div className="prefGroup">
          <h3>{p.name}</h3>
          <label>
            Start in
            <select value={p.mode} onChange={(e) => edit({ mode: e.target.value as Profile["mode"] })}>
              {["Air Mouse", "Trackpad", "Keyboard", "Media"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <div className="grid">
            {["New", "Duplicate", "Rename"].map((k) => (
              <button key={k} onClick={() => name(k)}>
                {k}
              </button>
            ))}
            <button
              disabled={items.length === 1}
              onClick={() => {
                if (confirm("Delete this profile?")) save(items.slice(1));
              }}
            >
              Delete
            </button>
            <button
              onClick={() => {
                if (confirm("Restore profile defaults?")) edit(preset(p.name));
              }}
            >
              Reset
            </button>
            <a
              download="atlas-profile.json"
              href={`data:application/json,${encodeURIComponent(JSON.stringify(p))}`}
            >
              Export
            </a>
          </div>
          <label>
            Import
            <input
              type="file"
              accept=".json"
              onChange={async (e) => {
                try {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 20000) throw Error();
                  save([parseProfile(await f.text()), ...items]);
                } catch {
                  alert("Invalid Atlas profile");
                }
              }}
            />
          </label>
        </div>
      )}
      {page === "Motion" && (
        <>
          <p>
            Hold the pad to aim. If you turn on “Move without holding,” tap the pad to pause. Joystick
            disables motion.
          </p>
          <div className="prefGroup">{fields("continuous", "leftHand", "x", "y", "precision")}</div>
          <details>
            <summary>Advanced motion</summary>
            {fields("smoothing", "deadZone", "tremor", "acceleration", "maxSpeed", "invertX", "invertY")}
          </details>
        </>
      )}
      {page === "Trackpad & gestures" && (
        <div className="prefGroup">{fields("natural", "strip", "momentum", "trackAcceleration")}</div>
      )}
      {page === "Appearance" && (
        <>
          <div className="prefGroup">
            <label>
              Theme
              <select
                value={p.theme}
                onChange={(e) => edit({ theme: e.target.value as Profile["theme"] })}
              >
                {["Dark", "Light", "OLED", "System"].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {fields("accent", "minimal")}
            {!p.minimal && fields("labels", "connection")}
            {fields("glass", "customColors")}
            {p.customColors && fields("background", "button")}
          </div>
          <details>
            <summary>Size & spacing</summary>
            {fields("size", "radius", "iconSize", "fontSize", "spacing")}
          </details>
          <details>
            <summary>Visual effects</summary>
            {fields("opacity", "animation")}
          </details>
        </>
      )}
      {page === "Layout editor" && (
        <div className="prefGroup">
          <label>
            Orientation
            <select value={side} onChange={(e) => orient(e.target.value as typeof side)}>
              <option>portrait</option>
              <option>landscape</option>
            </select>
          </label>
          {fields("locked", "snap")}
          <fieldset disabled={p.locked}>
            <p>
              Drag a grip to reorder groups. Drag tools to place them. Turn snapping off for free
              placement. Overlapping tools move down.
            </p>
            {(["air", "pad"] as const).map((k) => (
              <label key={k}>
                {k === "air" ? "Air" : "Pad"} · {layout[k]} px
                <input
                  type="range"
                  min="120"
                  max="520"
                  value={layout[k]}
                  onChange={(e) => set({ [k]: +e.target.value })}
                />
              </label>
            ))}
            <div className="preview">
              {layout.groups.map((k, i) => (
                <div
                  key={k}
                  data-groups={i}
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerUp={(e) => reposition(e, "groups", i)}
                >
                  <GripVertical />
                  {k === "tools" ? (
                    <div className="tools" style={{ height: canvas }}>
                      {layout.buttons.map((b, j) => (
                        <button
                          key={`${j}-${b.action}`}
                          data-buttons={j}
                          style={{
                            width: `calc(${coords[j].width}% - 4px)`,
                            left: `${coords[j].left}%`,
                            top: coords[j].top,
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                          }}
                          onPointerUp={(e) => drop(e, j)}
                        >
                          {b.label}
                        </button>
                      ))}
                    </div>
                  ) : k === "surface" ? (
                    `Air ${layout.air} / Pad ${layout.pad}`
                  ) : (
                    "Left · Middle · Right"
                  )}
                </div>
              ))}
            </div>
            {layout.buttons.map((b, i) => {
              const change = (v: object) =>
                set({ buttons: layout.buttons.map((c, j) => (i === j ? { ...c, ...v } : c)) });
              return (
                <div className="toolEdit" key={`tool-${i}`}>
                  <input
                    aria-label="Label"
                    maxLength={22}
                    value={b.label}
                    onChange={(e) => change({ label: e.target.value || " " })}
                  />
                  <select
                    aria-label="Icon"
                    value={b.icon}
                    onChange={(e) => change({ icon: e.target.value })}
                  >
                    {icons.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Action"
                    value={b.action}
                    onChange={(e) => change({ action: e.target.value })}
                  >
                    {actions.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <input
                    aria-label="Width"
                    type="range"
                    min={p.snap ? 25 : 15}
                    max="100"
                    step={p.snap ? 25 : 1}
                    value={b.width}
                    onChange={(e) => change({ width: +e.target.value })}
                  />
                  <button
                    aria-label="Remove"
                    onClick={() => set({ buttons: layout.buttons.filter((_, j) => j !== i) })}
                  >
                    <Trash2 />
                  </button>
                </div>
              );
            })}
            <button
              disabled={layout.buttons.length >= 12}
              onClick={() =>
                set({
                  buttons: [
                    ...layout.buttons,
                    { label: "Play", action: "play", icon: "Play", width: 50 },
                  ],
                })
              }
            >
              <Plus />
              Add tool
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm(`Restore the ${side} layout?`)) set(preset("Everyday")[side]);
              }}
            >
              Restore layout
            </button>
          </fieldset>
        </div>
      )}
      {page === "Trackpad & gestures" && (
        <details>
          <summary>Customize gestures</summary>
          <p>
            Use three fingers to swipe. Long press holds a drag or precision. Shake requires motion
            access.
          </p>
          {gestures.map((k) => (
            <label key={k}>
              {label(k)}
              <select
                value={p.gestures[k]}
                onChange={(e) => edit({ gestures: { ...p.gestures, [k]: e.target.value } })}
              >
                {actions.map((a) => (
                  <option key={a} value={a}>
                    {label(a)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </details>
      )}
      {page === "Power & diagnostics" && (
        <>
          <div className="prefGroup">{fields("awake")}</div>
          <h3>Connection details</h3>
          <p>{diagnostics}</p>
        </>
      )}
    </section>
  );
}
