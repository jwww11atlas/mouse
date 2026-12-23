import { z } from "zod";
export const media = [
  "previous",
  "play",
  "next",
  "quieter",
  "mute",
  "louder",
  "back",
  "fullscreen",
  "forward",
] as const;
export const shortcuts = ["copy", "paste", "cut", "undo", "redo", "select"] as const;
export const actions = [
  "none",
  "primary",
  "middle",
  "secondary",
  "double",
  "drag",
  "precision",
  "recenter",
  ...media,
  ...shortcuts,
] as const;
export type Action = (typeof actions)[number];
export const gestures = [
  "tap",
  "doubleTap",
  "tripleTap",
  "longPress",
  "twoFinger",
  "threeFinger",
  "swipeUp",
  "swipeDown",
  "swipeLeft",
  "swipeRight",
  "shake",
] as const;
export const icons = ["Pointer", "Target", "Hand", "Star", "Music", "Play", "Mouse", "Focus"] as const;
const control = z.strictObject({
  label: z.string().min(1).max(22),
  action: z.enum(actions),
  icon: z.enum(icons),
  width: z.number().int().min(15).max(100),
  left: z.number().int().min(0).max(85).optional(),
  top: z.number().int().min(0).max(600).optional(),
});
const group = z.enum(["surface", "tools", "buttons"]);
const layout = z.strictObject({
  air: z.number().min(120).max(520),
  pad: z.number().min(120).max(520),
  groups: z
    .array(group)
    .length(3)
    .refine((g) => new Set(g).size === 3),
  buttons: z.array(control).max(12),
});
export const rowHeight = { min: 15, max: 45, default: 35 };
export const ranges = {
  x: [1, 60, 15],
  y: [1, 60, 15],
  smoothing: [0, 100, 35],
  acceleration: [0, 100, 25],
  deadZone: [0, 5, 0.65],
  tremor: [0, 100, 25],
  precision: [5, 90, 30],
  maxSpeed: [200, 6000, 3000],
  trackSpeed: [0.2, 5, 1.6],
  trackAcceleration: [0, 100, 28],
  scrollSpeed: [0.1, 8, 2],
  opacity: [20, 100, 100],
  size: [44, 88, 56],
  radius: [0, 36, 18],
  iconSize: [14, 36, 22],
  fontSize: [13, 24, 16],
  spacing: [4, 18, 10],
  animation: [0, 300, 100],
} as const;
export const toggles = {
  continuous: false,
  leftHand: false,
  invertX: false,
  invertY: false,
  natural: true,
  strip: false,
  momentum: false,
  minimal: false,
  labels: true,
  connection: true,
  glass: false,
  customColors: false,
  awake: true,
  locked: true,
  snap: true,
};
const vector = (limit: number) =>
  z.tuple([
    z.number().min(-limit).max(limit),
    z.number().min(-limit).max(limit),
    z.number().min(-limit).max(limit),
  ]);
const alignment = z.strictObject({ zero: vector(5), right: vector(1.5), down: vector(1.5) });
export type Alignment = z.infer<typeof alignment>;
const schema = z
  .strictObject({
    name: z.string().trim().min(1).max(36),
    mode: z.enum(["Air Mouse", "Trackpad", "Keyboard", "Media"]),
    theme: z.enum(["Dark", "Light", "OLED", "System"]),
    accent: z.string().regex(/^#[\da-f]{6}$/i),
    background: z.string().regex(/^#[\da-f]{6}$/i),
    button: z.string().regex(/^#[\da-f]{6}$/i),
    portrait: layout,
    landscape: layout,
    bias: z.tuple([z.number().min(-5).max(5), z.number().min(-5).max(5)]),
    sensorOrder: z.enum(["zxy", "xyz"]).default("zxy"),
    joystickSpeed: z.number().min(20).max(100).default(100),
    airRowHeight: z.number().int().min(rowHeight.min).max(rowHeight.max).default(rowHeight.default),
    remoteMode: z.boolean().optional(),
    alignment: z.partialRecord(z.enum(["0", "90", "180", "270"]), alignment).default({}),
    gestures: z.record(z.enum(gestures), z.enum(actions)),
    ...(Object.fromEntries(Object.entries(toggles).map(([k]) => [k, z.boolean()])) as Record<
      keyof typeof toggles,
      z.ZodBoolean
    >),
    ...(Object.fromEntries(
      Object.entries(ranges).map(([k, [min, max]]) => [k, z.number().min(min).max(max)]),
    ) as Record<keyof typeof ranges, z.ZodNumber>),
  })
  .transform(({ remoteMode, ...profile }) => {
    // Migrate the handset's continuous default without discarding saved calibration.
    if (remoteMode !== undefined) profile.continuous = false;
    return profile;
  });
export type Profile = z.infer<typeof schema>;
type Tool = Profile["portrait"]["buttons"][number];
export function positions(buttons: Tool[], height: number, gap: number) {
  const placed: { left: number; top: number; width: number }[] = [];
  for (const b of buttons) {
    const width = Math.max(25, b.width);
    let left = Math.min(100 - width, b.left ?? 0),
      top = b.top ?? 0;
    const overlaps = () =>
      placed.find(
        (r) => left < r.left + r.width && left + width > r.left && Math.abs(top - r.top) < height + gap,
      );
    for (let other = overlaps(); other; other = overlaps()) {
      if (b.left === undefined && other.left + other.width + width <= 100)
        left = other.left + other.width;
      else {
        top = other.top + height + gap;
        if (b.left === undefined) left = 0;
      }
    }
    placed.push({ left, top, width });
  }
  return placed;
}
export function preset(name: string): Profile {
  const base = {
    groups: ["surface", "tools", "buttons"],
    air: 245,
    pad: 300,
    buttons: [
      { label: "Recenter", action: "recenter", width: 50, icon: "Target" },
      { label: "Precision", action: "precision", width: 50, icon: "Focus" },
    ],
  };
  return schema.parse({
    name,
    mode: "Air Mouse",
    theme: "Dark",
    accent: "#3185ff",
    background: "#080a0f",
    button: "#1b202a",
    bias: [0, 0],
    portrait: base,
    landscape: { ...base, air: 165, pad: 180 },
    gestures: {
      ...Object.fromEntries(gestures.map((g) => [g, "none"])),
      tap: "primary",
      doubleTap: "double",
      longPress: "drag",
      twoFinger: "secondary",
    },
    ...toggles,
    ...Object.fromEntries(Object.entries(ranges).map(([k, v]) => [k, v[2]])),
    ...(
      {
        Precision: { x: 7, y: 7, smoothing: 55 },
        "Couch and TV": { x: 21, y: 21, size: 65 },
        Presentations: {
          gestures: {
            ...Object.fromEntries(gestures.map((g) => [g, "none"])),
            tap: "primary",
            twoFinger: "secondary",
            swipeLeft: "back",
            swipeRight: "forward",
          },
        },
        Trackpad: { mode: "Trackpad" },
        "Media remote": { mode: "Media" },
      } as Record<string, object>
    )[name],
  });
}
export const defaults = () =>
  ["Everyday", "Couch and TV", "Precision", "Presentations", "Trackpad", "Media remote", "Custom"].map(
    preset,
  );
export function parseProfile(text: string) {
  if (text.length > 20000) throw Error();
  return schema.parse(JSON.parse(text));
}
export function store(items: Profile[], s: Pick<Storage, "setItem">) {
  s.setItem("profiles", JSON.stringify(z.array(schema).min(1).max(50).parse(items)));
}
export function load(s: Pick<Storage, "getItem">) {
  try {
    return z
      .array(schema)
      .min(1)
      .max(50)
      .parse(JSON.parse(s.getItem("profiles") || ""));
  } catch {
    return defaults();
  }
}
