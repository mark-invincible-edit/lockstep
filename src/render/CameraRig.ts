// Orbit camera that automatically frames every active fighter. The player can
// orbit (right-drag) and zoom (wheel); framing keeps adapting underneath.

import { MathUtils, PerspectiveCamera, Vector3 } from 'three';

export class CameraRig {
  readonly camera: PerspectiveCamera;
  private azimuth = 0.35;
  private elevation = 0.42;
  private zoom = 1;
  private readonly target = new Vector3(0, 1, 0);
  private readonly desiredTarget = new Vector3(0, 1, 0);
  private distance = 9;
  private desiredDistance = 9;
  private shakeAmt = 0;
  private autoSpin = 0;
  private readonly tmp = new Vector3();

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(42, aspect, 0.1, 400);
    this.update(1);
  }

  /** Frames a set of points (e.g. fighter pelvises). */
  focus(points: Vector3[], minDistance = 6.5) {
    if (points.length === 0) {
      this.desiredTarget.set(0, 0.9, 0);
      this.desiredDistance = 9;
      return;
    }
    const c = this.tmp.set(0, 0, 0);
    for (const p of points) c.add(p);
    c.multiplyScalar(1 / points.length);
    let spread = 0;
    for (const p of points) spread = Math.max(spread, Math.hypot(p.x - c.x, p.z - c.z));
    this.desiredTarget.set(c.x * 0.75, 0.95, c.z * 0.75);
    this.desiredDistance = Math.max(minDistance, spread * 2.1 + 4.2);
  }

  setView(azimuth: number, elevation: number) {
    this.azimuth = azimuth;
    this.elevation = elevation;
  }

  setAutoSpin(radPerSec: number) {
    this.autoSpin = radPerSec;
  }

  orbit(dx: number, dy: number) {
    this.azimuth -= dx * 0.006;
    this.elevation = MathUtils.clamp(this.elevation + dy * 0.004, 0.08, 1.35);
  }

  zoomBy(delta: number) {
    this.zoom = MathUtils.clamp(this.zoom * (1 + delta * 0.001), 0.45, 1.9);
  }

  shake(amount: number) {
    this.shakeAmt = Math.min(0.35, this.shakeAmt + amount);
  }

  get azimuthAngle() {
    return this.azimuth;
  }

  update(dt: number) {
    this.azimuth += this.autoSpin * dt;
    const k = 1 - Math.exp(-dt * 3.5);
    this.target.lerp(this.desiredTarget, k);
    this.distance += (this.desiredDistance * this.zoom - this.distance) * k;
    const d = this.distance;
    const ce = Math.cos(this.elevation);
    this.camera.position.set(
      this.target.x + Math.sin(this.azimuth) * ce * d,
      this.target.y + Math.sin(this.elevation) * d,
      this.target.z + Math.cos(this.azimuth) * ce * d,
    );
    if (this.shakeAmt > 0.001) {
      const s = this.shakeAmt;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shakeAmt *= Math.exp(-dt * 9);
    }
    this.camera.lookAt(this.target);
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
