import type { Command } from "./link";

// Windows uses 120 units per wheel notch. At the default speed one notch is 30 CSS pixels.
export function sendWheel(
  pixels: number,
  speed: number,
  natural: boolean,
  send: (...command: Command) => void,
) {
  if (!Number.isFinite(pixels) || !pixels) return;
  send("scroll", 0, Math.max(-480, Math.min(480, pixels * speed * (natural ? 2 : -2))));
}
