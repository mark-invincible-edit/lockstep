// Owns the WebGL renderer, scene, lights, camera rig, arena and effects, and runs
// the render loop. Game systems register per-frame callbacks; rendering never
// reaches into physics or networking.

import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFSoftShadowMap,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { getArena, type ArenaDef } from '../arenas/arenas';
import { ArenaView } from './ArenaView';
import { CameraRig } from './CameraRig';
import { Effects } from './Effects';

export type FrameCallback = (dt: number, now: number) => void;

export class Renderer {
  readonly gl: WebGLRenderer;
  readonly scene = new Scene();
  readonly rig: CameraRig;
  readonly effects: Effects;
  arena: ArenaView | null = null;
  /** When true, left-drag also orbits (menus). In matches left-drag belongs to the pose editor. */
  leftDragOrbits = true;
  private readonly callbacks = new Set<FrameCallback>();
  private last = performance.now();
  private dragging: { button: number; x: number; y: number } | null = null;
  private readonly sun: DirectionalLight;

  constructor(readonly canvas: HTMLCanvasElement, labelLayer: HTMLElement) {
    this.gl = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.05;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFSoftShadowMap;

    this.rig = new CameraRig(1);
    this.effects = new Effects(this.scene, this.rig.camera, labelLayer);

    const hemi = new HemisphereLight('#9fb8ff', '#1b1030', 1.1);
    this.scene.add(hemi);
    this.sun = new DirectionalLight('#ffffff', 2.4);
    this.sun.position.set(4, 10, 6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -7; sc.right = 7; sc.top = 7; sc.bottom = -7; sc.near = 1; sc.far = 30;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun);
    const rim = new DirectionalLight('#43e7ff', 1.1);
    rim.position.set(-6, 4, -8);
    this.scene.add(rim);

    this.setArena(getArena('neon-ring'));
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.loop();
  }

  setArena(def: ArenaDef) {
    if (this.arena?.def.id === def.id) return;
    this.arena?.dispose();
    this.arena = new ArenaView(def);
    this.scene.add(this.arena.root);
    this.scene.background = new Color(def.theme.background);
    this.scene.fog = new Fog(def.theme.fog, 18, 70);
  }

  onFrame(cb: FrameCallback): () => void {
    this.callbacks.add(cb);
    return () => this.callbacks.delete(cb);
  }

  private bindInput() {
    const el = this.canvas;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.button === 1 || (e.button === 0 && this.leftDragOrbits)) {
        this.dragging = { button: e.button, x: e.clientX, y: e.clientY };
        el.setPointerCapture(e.pointerId);
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.rig.orbit(e.clientX - this.dragging.x, e.clientY - this.dragging.y);
      this.dragging.x = e.clientX;
      this.dragging.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (this.dragging && e.button === this.dragging.button) this.dragging = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => (this.dragging = null));
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.rig.zoomBy(e.deltaY);
    }, { passive: false });
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.gl.setSize(w, h, false);
    this.rig.resize(w / h);
  }

  get width() {
    return this.canvas.clientWidth || window.innerWidth;
  }

  get height() {
    return this.canvas.clientHeight || window.innerHeight;
  }

  private loop = () => {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    for (const cb of this.callbacks) cb(dt, now);
    this.rig.update(dt);
    this.arena?.update(dt);
    this.effects.update(dt, this.width, this.height);
    this.gl.render(this.scene, this.rig.camera);
  };
}
