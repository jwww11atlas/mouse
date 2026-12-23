import { useEffect, useRef, type PointerEvent } from "react";
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Focus,
  Minus,
  Plus,
  Scan,
  Mouse,
} from "lucide-react";
import type { Profile } from "./model";
import type { Command } from "./link";
type Props = {
  profile: Profile;
  sensor: boolean;
  precise: boolean;
  holding: boolean;
  enable: () => void;
  calibrate: () => void;
  recenter: () => void;
  clutch: () => void;
  zeroMessage: string;
  hold: (on: boolean) => void;
  fine: (on: boolean) => void;
  toggle: () => void;
  send: (...a: Command) => void;
  allowed: string[];
};
function press(fn: (on: boolean) => void) {
  return {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.currentTarget.dataset.pointer) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.dataset.pointer = String(e.pointerId);
      fn(true);
    },
    onLostPointerCapture: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.currentTarget.dataset.pointer !== String(e.pointerId)) return;
      delete e.currentTarget.dataset.pointer;
      fn(false);
    },
  };
}
export function Handset({
  profile: p,
  sensor,
  precise,
  holding,
  enable,
  calibrate,
  recenter,
  clutch,
  zeroMessage,
  hold,
  fine,
  toggle,
  send,
  allowed,
}: Props) {
  const repeat = useRef(0);
  const stop = () => clearTimeout(repeat.current);
  useEffect(() => () => clearTimeout(repeat.current), []);
  function direction(i: number, down: boolean) {
    stop();
    if (!down) return;
    const [x, y] = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ][i];
    const scroll = () => send("scroll", 120 * x, 120 * y);
    const again = () => {
      scroll();
      repeat.current = window.setTimeout(again, 95);
    };
    scroll();
    repeat.current = window.setTimeout(again, 360);
  }
  const mouse = (key: string) => press((on) => send(on ? "press" : "release", key));
  const mode = p.continuous;
  const label = p.labels && !p.minimal;
  return (
    <section className={`handset controls ${p.leftHand ? "southpaw" : ""}`}>
      <div className="handTop">
        <button
          type="button"
          onClick={sensor ? toggle : enable}
          className={sensor ? "" : "blue"}
          aria-label={sensor ? "Change pointing mode" : "Enable motion"}
        >
          {sensor ? (
            <>
              <i className={(mode ? !holding : holding) ? "lit" : ""} />
              {mode ? "Continuous" : "Hold to move"}
            </>
          ) : (
            "Enable motion"
          )}
        </button>
        <button type="button" onClick={calibrate}>
          <Scan />
          Calibrate
        </button>
      </div>
      <fieldset className="rocker" aria-label="Scroll pad">
        {[ChevronUp, ChevronRight, ChevronDown, ChevronLeft].map((I, i) => (
          <button
            key={["up", "right", "down", "left"][i]}
            type="button"
            aria-label={`Scroll ${["up", "right", "down", "left"][i]}`}
            {...press((on) => direction(i, on))}
          >
            <I />
          </button>
        ))}
        <button type="button" aria-label="Middle click" {...mouse("middle")}>
          <Mouse />
        </button>
      </fieldset>
      <div className="handKeys">
        <button
          type="button"
          aria-label="Precision"
          className={precise ? "active" : ""}
          {...press(fine)}
        >
          <Focus />
          {label && <small>Precision</small>}
        </button>
        <button type="button" className="aKey" aria-label="A · Left click" {...mouse("primary")}>
          A
        </button>
        <button type="button" aria-label="B · Right click" {...mouse("secondary")}>
          <b>B</b>
          {label && <small>Right click</small>}
        </button>
      </div>
      <div className="handTools">
        <button
          type="button"
          disabled={!allowed.includes("quieter")}
          aria-label="Volume down"
          onClick={() => send("media", "quieter")}
        >
          <Minus />
        </button>
        <button type="button" onClick={recenter} disabled={!sensor} aria-label="Recenter">
          <Crosshair />
          {label && "Recenter"}
        </button>
        <button
          type="button"
          disabled={!allowed.includes("louder")}
          aria-label="Volume up"
          onClick={() => send("media", "louder")}
        >
          <Plus />
        </button>
      </div>
      <button
        type="button"
        className={`trigger ${holding ? "pressed" : ""}`}
        disabled={!sensor}
        {...press((on) => {
          clutch();
          hold(on);
        })}
      >
        <span />
        {zeroMessage ||
          (!sensor
            ? "Enable motion to aim"
            : mode
              ? holding
                ? "Paused · release to aim"
                : "Hold to reposition"
              : holding
                ? "Pointing · release to pause"
                : "Hold to aim")}
        <span />
      </button>
    </section>
  );
}
