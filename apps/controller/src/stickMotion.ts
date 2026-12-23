// Input is thumb displacement in radii. Keep the response circular so
// diagonal travel and straight travel have the same maximum speed.
export class StickMotion {
  private x = 0;
  private y = 0;
  private fx = 0;
  private fy = 0;

  step(x: number, y: number, dt: number, speed: number) {
    const distance = Math.hypot(x, y);
    if (distance <= 0.085 || dt > 0.1 || !Number.isFinite(distance + dt + speed)) {
      this.x = this.y = this.fx = this.fy = 0;
      return [0, 0];
    }
    if (dt <= 0) return [0, 0];
    const amount = Math.min(1, (distance - 0.085) / 0.915);
    const gain = (0.04 * amount + 0.96 * amount ** 2.6) / distance;
    const vx = x * gain,
      vy = y * gain;
    // Dampen small changes while following hard pushes, braking and reversals immediately.
    const change = Math.hypot(vx - this.x, vy - this.y);
    const follow = change > 0.08 ? 1 : 1 - Math.exp(-dt / 0.019);
    if (vx * this.x <= 0) this.fx = 0;
    if (vy * this.y <= 0) this.fy = 0;
    const filter = (v: number, prev: number) =>
      v * prev <= 0 || Math.abs(v) < Math.abs(prev) * 0.6 ? v : prev + (v - prev) * follow;
    this.x = filter(vx, this.x);
    this.y = filter(vy, this.y);
    const travel = Math.min(0.05, dt) * speed;
    this.fx += this.x * travel;
    this.fy += this.y * travel;
    const dx = Math.trunc(this.fx),
      dy = Math.trunc(this.fy);
    this.fx -= dx;
    this.fy -= dy;
    return [dx, dy];
  }
}
