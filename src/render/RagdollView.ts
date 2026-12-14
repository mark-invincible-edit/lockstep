// Visual representation of one fighter: a box/sphere mesh per body part, black
// joint balls, a face and an optional hat. It mirrors physics transforms (or FK
// poses) and never simulates anything itself. Also used as the translucent
// "ghost" for planning and replays.

import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
  type Material,
} from 'three';
import { faceRecipe, getColorScheme, hatRecipe } from '../shared/catalog';
import type { Loadout } from '../shared/types';
import { ANCHOR_IN_CHILD, HEAD_RADIUS, JOINTS, PARTS, PART_COUNT, PART_FLOATS, P } from '../pose/skeleton';
import { faceTexture } from './faces';
import { animateHat, buildHat, disposeObject } from './hats';

// Shared geometry (never disposed; tiny and reused by every view).
const partGeo = PARTS.map((p) =>
  p.shape === 'sphere' ? new SphereGeometry(p.size[0] / 2, 32, 20) : new BoxGeometry(p.size[0], p.size[1], p.size[2]),
);
const ballGeo = new SphereGeometry(1, 20, 14);
const discGeo = new CylinderGeometry(1, 1, 0.07, 24);
const faceGeo = new SphereGeometry(HEAD_RADIUS * 1.006, 32, 20, Math.PI / 2 - 1.0, 2.0, Math.PI / 2 - 0.9, 1.8);
const markerGeo = new RingGeometry(0.34, 0.42, 40);

export interface RagdollLook {
  slotColor: string;
  loadout: Loadout;
}

export interface RagdollViewOptions {
  ghost?: boolean;
  ghostOpacity?: number;
  marker?: boolean;
}

const ACCENT_PARTS = new Set<number>([P.pelvis, P.handL, P.handR, P.footL, P.footR]);

export class RagdollView {
  readonly root = new Group();
  readonly parts: Group[] = [];
  /** Part meshes for raycasting (userData.part = index). */
  readonly pickables: Mesh[] = [];
  readonly marker: Mesh | null = null;
  private readonly materials: Material[] = [];
  private partMats: (MeshStandardMaterial | MeshBasicMaterial)[] = [];
  private jointMat!: MeshStandardMaterial | MeshBasicMaterial;
  private faceMesh: Mesh | null = null;
  private hat: Group | null = null;
  private readonly ghost: boolean;
  private readonly ghostOpacity: number;
  private baseColors: Color[] = [];
  private eliminated = false;
  private time = 0;
  look: RagdollLook;

  constructor(look: RagdollLook, opts: RagdollViewOptions = {}) {
    this.look = look;
    this.ghost = !!opts.ghost;
    this.ghostOpacity = opts.ghostOpacity ?? 0.32;
    for (let i = 0; i < PART_COUNT; i++) {
      const g = new Group();
      g.name = PARTS[i]!.name;
      this.parts.push(g);
      this.root.add(g);
    }
    if (opts.marker) {
      const m = new MeshBasicMaterial({ color: look.slotColor, transparent: true, opacity: 0.75, depthWrite: false });
      this.marker = new Mesh(markerGeo, m);
      this.marker.rotation.x = -Math.PI / 2;
      this.marker.renderOrder = 1;
      this.materials.push(m);
      this.root.add(this.marker);
    }
    this.build();
  }

  private build() {
    const scheme = getColorScheme(this.look.loadout.colors);
    const body = new Color(scheme?.body ?? this.look.slotColor);
    const accent = new Color(scheme?.accent ?? scheme?.body ?? this.look.slotColor);
    const joint = new Color(scheme?.joint ?? '#121218');

    const makeBodyMat = (c: Color) => {
      if (this.ghost) {
        return new MeshBasicMaterial({ color: c, transparent: true, opacity: this.ghostOpacity, depthWrite: false });
      }
      const m = new MeshStandardMaterial({
        color: c,
        roughness: scheme?.roughness ?? 0.55,
        metalness: scheme?.metalness ?? 0.02,
        emissive: c.clone().multiplyScalar(0.12),
        transparent: (scheme?.opacity ?? 1) < 1,
        opacity: scheme?.opacity ?? 1,
      });
      return m;
    };

    const bodyMat = makeBodyMat(body);
    const accentMat = accent.equals(body) ? bodyMat : makeBodyMat(accent);
    this.jointMat = this.ghost
      ? new MeshBasicMaterial({ color: joint.clone().lerp(body, 0.4), transparent: true, opacity: this.ghostOpacity * 0.9, depthWrite: false })
      : new MeshStandardMaterial({
          color: joint,
          roughness: 0.4,
          emissive: joint.clone(),
          emissiveIntensity: scheme?.jointGlow ?? 0,
        });
    this.materials.push(bodyMat, this.jointMat);
    if (accentMat !== bodyMat) this.materials.push(accentMat);

    this.partMats = [];
    this.baseColors = [];
    for (let i = 0; i < PART_COUNT; i++) {
      // Ghosts get a material per part so individual parts can be highlighted.
      let m = ACCENT_PARTS.has(i) ? accentMat : bodyMat;
      if (this.ghost) {
        m = m.clone();
        this.materials.push(m);
      }
      this.partMats.push(m);
      this.baseColors.push((m as MeshBasicMaterial).color.clone());
      const mesh = new Mesh(partGeo[i]!, m);
      mesh.castShadow = !this.ghost;
      mesh.receiveShadow = !this.ghost;
      mesh.userData.part = i;
      this.parts[i]!.add(mesh);
      this.pickables.push(mesh);
    }

    for (let j = 0; j < JOINTS.length; j++) {
      const vis = JOINTS[j]!.visual;
      if (vis.kind === 'none') continue;
      const mesh = new Mesh(vis.kind === 'ball' ? ballGeo : discGeo, this.jointMat);
      mesh.scale.setScalar(vis.radius);
      if (vis.kind === 'disc') mesh.scale.set(vis.radius, 1, vis.radius);
      mesh.position.copy(ANCHOR_IN_CHILD[j]!);
      mesh.castShadow = !this.ghost;
      this.parts[JOINTS[j]!.child]!.add(mesh);
    }

    if (!this.ghost) {
      const faceMat = new MeshStandardMaterial({
        map: faceTexture(faceRecipe(this.look.loadout.face)),
        transparent: true,
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      this.materials.push(faceMat);
      this.faceMesh = new Mesh(faceGeo, faceMat);
      this.parts[P.head]!.add(this.faceMesh);
      this.hat = buildHat(hatRecipe(this.look.loadout.hat));
      if (this.hat) this.parts[P.head]!.add(this.hat);
    }
  }

  private clearBuilt() {
    for (const g of this.parts) {
      for (const child of [...g.children]) g.remove(child);
    }
    if (this.hat) disposeObject(this.hat);
    this.hat = null;
    this.faceMesh = null;
    for (const m of this.materials) if (m !== this.marker?.material) m.dispose();
    this.materials.length = 0;
    if (this.marker) this.materials.push(this.marker.material as Material);
    this.pickables.length = 0;
  }

  setLook(look: RagdollLook) {
    this.look = look;
    this.clearBuilt();
    this.build();
    if (this.marker) (this.marker.material as MeshBasicMaterial).color.set(look.slotColor);
    if (this.eliminated) this.setEliminated(true);
  }

  /** Copies 16 part transforms (snapshot / FK layout). */
  setTransforms(data: ArrayLike<number>, offset: number) {
    for (let i = 0; i < PART_COUNT; i++) {
      const o = offset + i * PART_FLOATS;
      const g = this.parts[i]!;
      g.position.set(data[o]!, data[o + 1]!, data[o + 2]!);
      g.quaternion.set(data[o + 3]!, data[o + 4]!, data[o + 5]!, data[o + 6]!);
    }
    if (this.marker) {
      const o = offset;
      this.marker.position.set(data[o]!, 0.012, data[o + 2]!);
      this.marker.visible = data[o + 1]! > -0.5;
    }
  }

  update(dt: number) {
    this.time += dt;
    if (this.hat) animateHat(this.hat, this.time, dt);
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  setOpacity(o: number) {
    for (const m of this.partMats) {
      m.opacity = o;
      m.transparent = o < 1;
    }
    this.jointMat.opacity = o * 0.9;
    this.jointMat.transparent = o < 1;
  }

  /** Ghost editing highlight (null clears). */
  setHighlight(parts: number[] | null, color = '#ffffff') {
    if (!this.ghost) return;
    const hi = new Set(parts ?? []);
    for (let i = 0; i < this.partMats.length; i++) {
      const m = this.partMats[i]!;
      if (hi.has(i)) {
        m.color.set(color);
        m.opacity = Math.min(1, this.ghostOpacity + 0.3);
      } else {
        m.color.copy(this.baseColors[i]!);
        m.opacity = this.ghostOpacity;
      }
    }
  }

  setEliminated(on: boolean) {
    this.eliminated = on;
    if (this.ghost) return;
    const grey = new Color('#6b6f80');
    for (let i = 0; i < this.partMats.length; i++) {
      const m = this.partMats[i] as MeshStandardMaterial;
      m.color.copy(on ? this.baseColors[i]!.clone().lerp(grey, 0.75) : this.baseColors[i]!);
      m.emissive.copy(m.color).multiplyScalar(on ? 0.02 : 0.12);
    }
    if (this.marker) this.marker.visible = !on;
  }

  dispose() {
    this.root.removeFromParent();
    this.clearBuilt();
    for (const m of this.materials) m.dispose();
    this.materials.length = 0;
  }
}
