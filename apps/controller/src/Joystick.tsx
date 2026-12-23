import { useLayoutEffect, useRef, type PointerEvent } from "react";
import type { Command } from "./link";

type Props = {
  speed: number;
  start: (id: number) => void;
  stop: () => void;
  owner: { current: number | null };
  send: (...args: Command) => void;
};

export function Joystick({ speed, start, stop, owner, send }: Props) {
  const knob = useRef<HTMLSpanElement>(null);
  const active = useRef<{
    id: number;
    x: number;
    y: number;
    radius: number;
    vx: number;
    vy: number;
    frame: number;
  } | null>(null);
  const rate = useRef(speed);
  useLayoutEffect(() => {
    rate.current = speed;
  }, [speed]);
  function reset() {
    if (active.current) cancelAnimationFrame(active.current.frame);
    active.current = null;
    knob.current?.style.removeProperty("transform");
  }
  useLayoutEffect(() => reset, []);
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = active.current;
    if (!d || e.pointerId !== d.id) return;
    const x = e.clientX - d.x,
      y = e.clientY - d.y;
    const distance = Math.hypot(x, y);
    const scale = Math.min(1, d.radius / (distance || 1));
    if (knob.current) knob.current.style.transform = `translate(${x * scale}px,${y * scale}px)`;
    const amount = Math.max(0, Math.min(1, (distance / d.radius - 0.1) / 0.9));
    const gain = amount ** 1.7 / (distance || 1);
    d.vx = x * gain;
    d.vy = y * gain;
  }
  function down(e: PointerEvent<HTMLButtonElement>) {
    if (active.current || owner.current !== null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const id = e.pointerId;
    e.currentTarget.setPointerCapture(id);
    start(id);
    const d = {
      id,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      radius: rect.width * 0.3,
      vx: 0,
      vy: 0,
      frame: 0,
    };
    active.current = d;
    move(e);
    let last = performance.now(),
      fx = 0,
      fy = 0;
    function tick(now: number) {
      if (active.current !== d || owner.current !== id || document.hidden) {
        reset();
        return;
      }
      const step = Math.min(0.05, Math.max(0, (now - last) / 1000)) * rate.current;
      last = now;
      fx += step * d.vx;
      fy += step * d.vy;
      const x = Math.trunc(fx),
        y = Math.trunc(fy);
      if (x || y) send("move", x, y);
      fx -= x;
      fy -= y;
      d.frame = requestAnimationFrame(tick);
    }
    d.frame = requestAnimationFrame(tick);
  }
  function up(e: PointerEvent<HTMLButtonElement>) {
    if (active.current?.id !== e.pointerId) return;
    reset();
    stop();
  }
  return (
    <button
      type="button"
      className="stick"
      aria-label="Cursor joystick"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      <span ref={knob} />
    </button>
  );
}
