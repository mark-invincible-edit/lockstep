// The visible arena: platform with a painted floor (grid, center emblem and a red
// danger band inside the edge), a glowing edge line, an under-glow ring and a
// gradient sky dome. Built entirely from an ArenaDef.

import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RingGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  type Material,
  type BufferGeometry,
  type Texture,
} from 'three';
import type { ArenaDef } from '../arenas/arenas';

function floorTexture(a: ArenaDef): CanvasTexture {
  const N = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const c = canvas.getContext('2d')!;
  const t = a.theme;
  const px = N / (2 * a.size); // pixels per meter
  const cx = N / 2;

  c.fillStyle = t.floor;
  c.fillRect(0, 0, N, N);

  // Subtle 0.5m grid.
  c.strokeStyle = t.floorLine;
  c.globalAlpha = 0.35;
  c.lineWidth = 2;
  for (let m = -a.size; m <= a.size; m += 0.5) {
    const p = cx + m * px;
    c.beginPath(); c.moveTo(p, 0); c.lineTo(p, N); c.stroke();
    c.beginPath(); c.moveTo(0, p); c.lineTo(N, p); c.stroke();
  }
  c.globalAlpha = 1;

  // Danger band: transparent -> red toward the edge.
  const inner = (a.size - a.dangerWidth) * px;
  const outer = a.size * px;
  if (a.shape === 'circle') {
    const g = c.createRadialGradient(cx, cx, inner, cx, cx, outer);
    g.addColorStop(0, 'rgba(255,59,92,0)');
    g.addColorStop(0.55, hexA(t.danger, 0.35));
    g.addColorStop(1, hexA(t.danger, 0.75));
    c.fillStyle = g;
    c.beginPath(); c.arc(cx, cx, outer, 0, Math.PI * 2); c.fill();
    // hazard ticks
    c.strokeStyle = hexA(t.danger, 0.9);
    c.lineWidth = 6;
    for (let i = 0; i < 72; i++) {
      const ang = (i / 72) * Math.PI * 2;
      c.beginPath();
      c.moveTo(cx + Math.cos(ang) * (outer - 26), cx + Math.sin(ang) * (outer - 26));
      c.lineTo(cx + Math.cos(ang) * (outer - 6), cx + Math.sin(ang) * (outer - 6));
      c.stroke();
    }
    c.strokeStyle = hexA(t.edge, 0.5);
    c.lineWidth = 3;
    c.beginPath(); c.arc(cx, cx, inner, 0, Math.PI * 2); c.stroke();
  } else {
    const band = outer - inner;
    const sides: [number, number, number, number, number, number, number, number][] = [
      [0, 0, N, band, 0, 0, 0, band],
      [0, N - band, N, band, 0, N, 0, N - band],
      [0, 0, band, N, 0, 0, band, 0],
      [N - band, 0, band, N, N, 0, N - band, 0],
    ];
    for (const [x, y, w, h, x0, y0, x1, y1] of sides) {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, hexA(t.danger, 0.75));
      g.addColorStop(1, 'rgba(255,59,92,0)');
      c.fillStyle = g;
      c.fillRect(x, y, w, h);
    }
    c.strokeStyle = hexA(t.edge, 0.5);
    c.lineWidth = 3;
    c.strokeRect(band, band, N - 2 * band, N - 2 * band);
  }

  // Center emblem: two interlocking brackets ("lock step").
  c.strokeStyle = hexA(t.edge, 0.55);
  c.lineWidth = 8;
  const r = 0.55 * px;
  c.beginPath(); c.arc(cx, cx, r, Math.PI * 0.6, Math.PI * 1.4); c.stroke();
  c.beginPath(); c.arc(cx, cx, r, -Math.PI * 0.4, Math.PI * 0.4); c.stroke();
  c.lineWidth = 3;
  c.beginPath(); c.arc(cx, cx, r * 1.9, 0, Math.PI * 2); c.stroke();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function hexA(hex: string, a: number): string {
  const col = new Color(hex);
  return `rgba(${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)},${a})`;
}

function skyTexture(top: string, bottom: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top);
  g.addColorStop(0.55, bottom);
  g.addColorStop(1, '#020309');
  c.fillStyle = g;
  c.fillRect(0, 0, 4, 256);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function glowTexture(color: string): CanvasTexture {
  const N = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const c = canvas.getContext('2d')!;
  const g = c.createRadialGradient(N / 2, N / 2, N * 0.33, N / 2, N / 2, N / 2);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.35, hexA(color, 0.9));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, N, N);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export class ArenaView {
  readonly root = new Group();
  private readonly geos: BufferGeometry[] = [];
  private readonly mats: Material[] = [];
  private readonly texs: Texture[] = [];
  private readonly dangerMat: MeshBasicMaterial;
  private readonly edgeMat: MeshBasicMaterial;
  private dangerLevel = 0;
  private t = 0;

  constructor(readonly def: ArenaDef) {
    const th = def.theme;
    const floorTex = floorTexture(def);
    this.texs.push(floorTex);
    const top = new MeshStandardMaterial({ map: floorTex, roughness: 0.85, metalness: 0.05 });
    const side = new MeshStandardMaterial({ color: th.side, roughness: 0.6, emissive: new Color(th.edge).multiplyScalar(0.06) });
    const bottom = new MeshStandardMaterial({ color: '#05070f' });
    this.mats.push(top, side, bottom);

    let platform: Mesh;
    if (def.shape === 'circle') {
      const g = new CylinderGeometry(def.size, def.size * 0.94, def.thickness, 96, 1);
      this.geos.push(g);
      platform = new Mesh(g, [side, top, bottom]);
    } else {
      const s = def.size * 2;
      const g = new BoxGeometry(s, def.thickness, s);
      this.geos.push(g);
      platform = new Mesh(g, [side, side, top, bottom, side, side]);
    }
    platform.position.y = -def.thickness / 2;
    platform.receiveShadow = true;
    this.root.add(platform);

    // Glowing edge line.
    this.edgeMat = new MeshBasicMaterial({ color: th.edge });
    this.mats.push(this.edgeMat);
    if (def.shape === 'circle') {
      const g = new TorusGeometry(def.size, 0.028, 8, 160);
      this.geos.push(g);
      const ring = new Mesh(g, this.edgeMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.005;
      this.root.add(ring);
    } else {
      const len = def.size * 2;
      const g = new BoxGeometry(len + 0.05, 0.04, 0.05);
      this.geos.push(g);
      for (let k = 0; k < 4; k++) {
        const bar = new Mesh(g, this.edgeMat);
        const a = (k * Math.PI) / 2;
        bar.position.set(Math.sin(a) * def.size, 0.0, Math.cos(a) * def.size);
        bar.rotation.y = a;
        this.root.add(bar);
      }
    }

    // Pulsing danger overlay (brightens when someone stands near the edge).
    const inner = def.size - def.dangerWidth;
    // A 4-segment ring rotated 45 degrees is a square frame (corner radius = half extent * sqrt 2).
    const dg = def.shape === 'circle'
      ? new RingGeometry(inner, def.size, 96, 1)
      : new RingGeometry(inner * Math.SQRT2, def.size * Math.SQRT2, 4, 1, Math.PI / 4);
    this.geos.push(dg);
    this.dangerMat = new MeshBasicMaterial({ color: th.danger, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending });
    this.mats.push(this.dangerMat);
    const danger = new Mesh(dg, this.dangerMat);
    danger.rotation.x = -Math.PI / 2;
    danger.position.y = 0.008;
    this.root.add(danger);

    // Under-glow ring (the neon halo around the platform).
    const glowTex = glowTexture(th.edge);
    this.texs.push(glowTex);
    const gg = new PlaneGeometry(def.size * 3.0, def.size * 3.0);
    this.geos.push(gg);
    const gm = new MeshBasicMaterial({ map: glowTex, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.55 });
    this.mats.push(gm);
    const glow = new Mesh(gg, gm);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -def.thickness - 0.02;
    this.root.add(glow);

    // Sky dome.
    const skyTex = skyTexture(th.background, th.fog);
    this.texs.push(skyTex);
    const sg = new SphereGeometry(80, 32, 16);
    this.geos.push(sg);
    const sm = new MeshBasicMaterial({ map: skyTex, side: BackSide, depthWrite: false, fog: false });
    this.mats.push(sm);
    this.root.add(new Mesh(sg, sm));

    // Distant floor far below the platform.
    const fg = new PlaneGeometry(200, 200);
    this.geos.push(fg);
    const fm = new MeshStandardMaterial({ color: th.background, roughness: 1 });
    this.mats.push(fm);
    const far = new Mesh(fg, fm);
    far.rotation.x = -Math.PI / 2;
    far.position.y = -9;
    far.receiveShadow = true;
    this.root.add(far);
  }

  /** 0..1: how close the most endangered fighter is to the edge. */
  setDanger(level: number) {
    this.dangerLevel = level;
  }

  update(dt: number) {
    this.t += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 6);
    this.dangerMat.opacity = this.dangerLevel * (0.25 + 0.3 * pulse);
    this.edgeMat.color.set(this.def.theme.edge).multiplyScalar(0.85 + 0.15 * Math.sin(this.t * 1.7));
  }

  dispose() {
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
  }
}
