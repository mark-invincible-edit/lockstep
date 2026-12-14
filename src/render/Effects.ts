// Restrained hit and elimination effects: a short expanding ring, a few sparks and
// a floating score label. Everything fades in well under a second and is drawn
// additively and small so it never hides the fighters.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  RingGeometry,
  type PerspectiveCamera,
  type Scene,
  Vector3,
} from 'three';

const ringGeo = new RingGeometry(0.84, 1, 40);

interface Fx {
  life: number;
  age: number;
  update(t: number, dt: number): void;
  dispose(): void;
}

interface Label {
  el: HTMLElement;
  pos: Vector3;
  age: number;
  life: number;
}

const _v = new Vector3();

export class Effects {
  private readonly fx: Fx[] = [];
  private readonly labels: Label[] = [];

  constructor(private readonly scene: Scene, private readonly camera: PerspectiveCamera, private readonly layer: HTMLElement) {}

  hit(pos: [number, number, number], kind: 'punch' | 'kick', power: number, head: boolean) {
    const color = new Color(kind === 'punch' ? '#fff3b0' : '#ff9a3d');
    const scale = 0.22 + 0.12 * power + (head ? 0.06 : 0);
    this.ring(pos, color, scale, 0.32);
    this.sparks(pos, color, 8 + Math.round(power * 5), 2.2 + power);
  }

  bump(pos: [number, number, number], power: number) {
    this.ring(pos, new Color('#9fb6ff'), 0.12 + 0.1 * power, 0.22);
  }

  elimination(pos: [number, number, number], color: string) {
    const c = new Color(color);
    // Kept small and on the floor: the fallen fighter must stay readable.
    this.ring(pos, c, 0.32, 0.45);
    this.ring([pos[0], 0.03, pos[2]], new Color('#ffffff'), 0.7, 0.6, true);
    this.sparks(pos, c, 16, 2.6);
  }

  label(pos: [number, number, number], text: string, cls: string) {
    const el = document.createElement('div');
    el.className = `fx-label ${cls}`;
    el.textContent = text;
    this.layer.appendChild(el);
    this.labels.push({ el, pos: new Vector3(pos[0], pos[1] + 0.35, pos[2]), age: 0, life: 1.0 });
  }

  private ring(pos: [number, number, number], color: Color, scale: number, life: number, flat = false) {
    const mat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: AdditiveBlending, depthWrite: false, depthTest: false });
    const m = new Mesh(ringGeo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.renderOrder = 10;
    if (flat) m.rotation.x = -Math.PI / 2;
    this.scene.add(m);
    const cam = this.camera;
    this.fx.push({
      life,
      age: 0,
      update(t) {
        const k = t / life;
        m.scale.setScalar(scale * (0.3 + 1.2 * Math.sqrt(k)));
        mat.opacity = 0.8 * (1 - k) * (1 - k);
        if (!flat) m.quaternion.copy(cam.quaternion);
      },
      dispose: () => {
        this.scene.remove(m);
        mat.dispose();
      },
    });
  }

  private sparks(pos: [number, number, number], color: Color, count: number, speed: number) {
    const geo = new BufferGeometry();
    const p = new Float32Array(count * 3);
    const v = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p[i * 3] = pos[0]; p[i * 3 + 1] = pos[1]; p[i * 3 + 2] = pos[2];
      _v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.4 + Math.random() * 0.6));
      v[i * 3] = _v.x; v[i * 3 + 1] = _v.y; v[i * 3 + 2] = _v.z;
    }
    const attr = new BufferAttribute(p, 3);
    geo.setAttribute('position', attr);
    const mat = new PointsMaterial({ color, size: 0.06, transparent: true, blending: AdditiveBlending, depthWrite: false });
    const pts = new Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    const life = 0.45;
    this.fx.push({
      life,
      age: 0,
      update(t, dt) {
        for (let i = 0; i < count; i++) {
          v[i * 3 + 1] -= 9.8 * dt;
          p[i * 3] += v[i * 3]! * dt;
          p[i * 3 + 1] += v[i * 3 + 1]! * dt;
          p[i * 3 + 2] += v[i * 3 + 2]! * dt;
        }
        attr.needsUpdate = true;
        mat.opacity = 1 - t / life;
      },
      dispose: () => {
        this.scene.remove(pts);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  update(dt: number, width: number, height: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]!;
      f.age += dt;
      if (f.age >= f.life) {
        f.dispose();
        this.fx.splice(i, 1);
      } else f.update(f.age, dt);
    }
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i]!;
      l.age += dt;
      if (l.age >= l.life) {
        l.el.remove();
        this.labels.splice(i, 1);
        continue;
      }
      _v.copy(l.pos);
      _v.y += l.age * 0.6;
      _v.project(this.camera);
      const visible = _v.z < 1;
      l.el.style.display = visible ? '' : 'none';
      l.el.style.transform = `translate(${((_v.x + 1) / 2) * width}px, ${((1 - _v.y) / 2) * height}px) translate(-50%, -50%)`;
      l.el.style.opacity = String(Math.min(1, (l.life - l.age) * 3));
    }
  }

  clear() {
    for (const f of this.fx) f.dispose();
    this.fx.length = 0;
    for (const l of this.labels) l.el.remove();
    this.labels.length = 0;
  }
}
