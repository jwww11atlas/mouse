import { useLayoutEffect, useRef, type PointerEvent } from "react";
import { sendWheel } from "./wheelGesture";

export function Wheel({
  speed,
  natural,
  send,
  aiming,
}: {
  speed: number;
  aiming: boolean;
  natural: boolean;
  send: (...args: (string | number)[]) => void;
}) {
  const drag = useRef<{
    id: number;
    start: number;
    last: number;
    x: number;
    time: number;
    canClick: boolean;
    moved: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    if (aiming && drag.current) drag.current.canClick = false;
  }, [aiming]);
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.start;
    if (!d.moved && Math.hypot(dy, e.clientX - d.x) < 5) return;
    d.moved = true;
    e.currentTarget.style.setProperty("--roll", `${Math.max(-100, Math.min(100, dy * 2))}%`);
    sendWheel(e.clientY - d.last, speed, natural, send);
    d.last = e.clientY;
  }
  function cancel(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    e.currentTarget.style.removeProperty("--roll");
  }
  return (
    <button
      type="button"
      className="wheel"
      aria-label="Scroll wheel"
      title="Slide to scroll · Tap for middle click"
      onPointerDown={(e) => {
        if (drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          id: e.pointerId,
          start: e.clientY,
          last: e.clientY,
          x: e.clientX,
          time: e.timeStamp,
          canClick: !aiming,
          moved: false,
        };
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        move(e);
        if (d.canClick && !d.moved && e.timeStamp - d.time < 350) send("click", "middle");
        cancel(e);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <span aria-hidden="true" />
    </button>
  );
}
