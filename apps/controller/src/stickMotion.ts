export const stickLimit = 1000;
const rampSeconds = 0.2;

// Input is thumb displacement in radii. Keep the response circular so
// diagonal travel and straight travel have the same maximum speed.
export class StickMotion {
  private velocity = 0;
  private angleX = 0;
  private angleY = 0;
  private fx = 0;
  private fy = 0;

  step(x: number, y: number, dt: number, speed: number) {
    const distance = Math.hypot(x, y);
    if (distance <= 0.085 || dt > 0.1 || !Number.isFinite(distance + dt + speed)) {
      this.velocity = this.angleX = this.angleY = this.fx = this.fy = 0;
      return [0, 0];
    }
    if (dt <= 0) return [0, 0];
    const amount = Math.min(1, (distance - 0.085) / 0.915);
    const target = amount * amount * (1.2 - 0.2 * amount) * Math.min(speed, stickLimit);
    const ux = x / distance,
      uy = y / distance;
    if (ux * this.angleX <= 0) this.fx = 0;
    if (uy * this.angleY <= 0) this.fy = 0;
    // Only carry forward speed in the requested direction. Braking is immediate.
    const initial = Math.min(target, this.velocity * Math.max(0, ux * this.angleX + uy * this.angleY));
    this.angleX = ux;
    this.angleY = uy;
    const seconds = Math.min(dt, 0.05);
    const acceleration = stickLimit / rampSeconds;
    const ramp = Math.min(seconds, (target - initial) / acceleration);
    this.velocity = Math.min(target, initial + acceleration * ramp);
    // Integrate the ramp and the remaining constant-speed part of this frame.
    const travel = (initial + this.velocity) * 0.5 * ramp + target * (seconds - ramp);
    this.fx += ux * travel;
    this.fy += uy * travel;
    const dx = Math.trunc(this.fx),
      dy = Math.trunc(this.fy);
    this.fx -= dx;
    this.fy -= dy;
    return [dx, dy];
  }
}
