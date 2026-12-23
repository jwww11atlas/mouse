import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
const secret = new URLSearchParams(location.hash.slice(1)).get("pair");
if (location.hash) history.replaceState(null, "", "/");
export const pairing = !!secret;
async function post(op: string, body: object = {}) {
  const r = await fetch(`/auth/${op}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw Error("Authorization failed. Check pairing and desktop status.");
  return r.json();
}
export async function claim() {
  await post("claim", { secret });
  for (let n = 0; n < 60; n++) {
    await new Promise((r) => setTimeout(r, 1000));
    const opts = await post("register", { secret });
    if (!opts.waiting) return opts;
  }
  throw Error("Pairing expired");
}
export async function register(optionsJSON: Parameters<typeof startRegistration>[0]["optionsJSON"]) {
  const credential = await startRegistration({ optionsJSON });
  await post("finish", { secret, credential });
}
export async function login() {
  const optionsJSON = await post("options");
  const credential = await startAuthentication({ optionsJSON });
  await post("login", { credential });
}
export type Command = (string | number)[];
export class Link {
  allowed: string[] = [];
  ws?: WebSocket;
  seq = 0;
  offset = 0;
  latency = 0;
  keyboard = false;
  dropped = 0;
  online = false;
  retry = false;
  last = 0;
  pending: Command | null = null;
  frame = 0;
  ping = new Map<number, number>();
  timer = 0;
  attempt = 0;
  changed = () => {};
  open() {
    if (document.hidden || this.ws) return;
    const w = new WebSocket(`wss://${location.host}/control`);
    this.ws = w;
    this.seq = 0;
    this.ping.clear();
    this.last = performance.now();
    w.onmessage = (e) => {
      if (this.ws !== w) return;
      const [id, stamp, kb, initial, allowed] = JSON.parse(e.data),
        now = performance.now();
      this.allowed = allowed;
      const sent = this.ping.get(id);
      if (sent !== undefined) {
        this.latency = Math.round(now - sent);
        this.ping.delete(id);
      }
      this.offset = stamp + this.latency / 2 - now;
      this.last = now;
      this.keyboard = kb;
      if (!id) {
        this.seq = initial;
        this.online = true;
        this.retry = true;
        this.attempt = 0;
        this.send("ping", 0);
      }
      this.changed();
    };
    this.timer = window.setInterval(() => {
      if (performance.now() - this.last > 3200) w.close();
      else this.send("ping", this.latency);
    }, 850);
    w.onclose = () => {
      if (this.ws !== w) return;
      this.ws = undefined;
      this.online = false;
      this.pending = null;
      clearInterval(this.timer);
      if (this.retry && !document.hidden && this.attempt++ < 4)
        setTimeout(() => {
          if (this.retry) this.open();
        }, 350 * this.attempt);
      else if (!document.hidden) this.retry = false;
      this.changed();
    };
  }
  close(end = false) {
    if (end) {
      this.send("disconnect");
      this.retry = false;
    }
    this.pending = null;
    this.online = false;
    this.ws?.close();
    this.changed();
  }
  flush() {
    const p = this.pending;
    this.pending = null;
    if (p && performance.now() - this.pendingSince < 100) this.write(p);
    else if (p) this.dropped++;
  }
  pendingSince = 0;
  send = (...a: Command) => {
    if (!this.online) return;
    if (
      (a[0] === "media" ||
        (a[0] === "key" && ["copy", "paste", "cut", "undo", "redo", "select"].includes(String(a[1])))) &&
      !this.allowed.includes(String(a[1]))
    )
      return;
    if (a[0] === "move" || a[0] === "scroll") {
      if (this.pending && this.pending[0] !== a[0]) this.flush();
      if (!this.pending) this.pendingSince = performance.now();
      const p = this.pending;
      this.pending = [
        a[0],
        ...[1, 2].map((i) => Math.max(-500, Math.min(500, Number(a[i]) + Number(p?.[i] ?? 0)))),
      ];
      if (!this.frame)
        this.frame = requestAnimationFrame(() => {
          const finish = () => {
            this.frame = 0;
            this.flush();
          };
          if (this.latency > 80 || (this.ws?.bufferedAmount ?? 0) > 256)
            requestAnimationFrame(finish);
          else finish();
        });
    } else {
      this.flush();
      this.write(a);
    }
  };
  write(a: Command) {
    const w = this.ws;
    if (!w || !this.online || w.readyState !== 1) return;
    if (w.bufferedAmount > 4096) {
      this.close();
      return;
    }
    if (a[0] === "move" || a[0] === "scroll") {
      if (w.bufferedAmount > 512) {
        this.dropped++;
        return;
      }
      a[1] = Math.round(+a[1]);
      a[2] = Math.round(+a[2]);
      if (!a[1] && !a[2]) return;
    }
    const t = performance.now();
    if (a[0] === "ping") this.ping.set(this.seq + 1, t);
    w.send(JSON.stringify([++this.seq, Math.round(t + this.offset), a]));
  }
}
