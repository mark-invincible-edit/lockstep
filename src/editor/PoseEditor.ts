// The planning-phase pose editor. Everything here is LOCAL: the ghost, the handles
// and the plan never leave this browser until the host requests the lock-in.
//
// Controls (mouse first):
//  - drag the glowing hand/ankle handles: inverse kinematics moves the whole limb
//    (hold Shift to drag in the horizontal plane instead of facing the camera)
//  - drag the hip handle up/down: crouch (feet stay planted) or charge a jump
//  - drag the floor disc: lunge target;  drag the ring arrow: facing
//  - drag the head / chest / belly / upper arms / thighs: rotate that joint
//  - drag forearms / shins: bend elbows / knees
//  - drag empty space: orbit the camera
// Keys: 1-9 presets, Q/E turn, F face nearest, X reset, M mirror, P preview, Ctrl+Z undo.

import {
  BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Quaternion,
  Raycaster,
  RingGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
  type Material,
} from 'three';
import { PLAN_LIMITS } from '../shared/constants';
import type { PlannedAction } from '../shared/types';
import { computeFK, localQuatsFromTransforms, readPartPos, readPartQuat } from '../pose/fk';
import { effectorWorld, solveLimbIK, toLimbFrame } from '../pose/ik';
import {
  clampJoint,
  makeQuatArray,
  mirrorPose,
  poseToLocalQuats,
  presetPose,
  PRESETS,
  setJointFromQuat,
  yawOf,
  yawQuat,
} from '../pose/pose';
import { J, JOINTS, P, PLAYER_FLOATS, subtree, type LimbId } from '../pose/skeleton';
import type { Renderer } from '../render/Renderer';
import { RagdollView, type RagdollLook } from '../render/RagdollView';

type HandleId = 'handL' | 'handR' | 'footL' | 'footR' | 'hip' | 'move' | 'heading';

type DragState =
  | { kind: 'ik'; limb: LimbId; plane: Plane }
  | { kind: 'hip'; plane: Plane; startY: number; startHip: number; ankles: [Vector3, Vector3] }
  | { kind: 'move' }
  | { kind: 'heading' }
  | { kind: 'joint'; joint: number; x: number; y: number }
  | { kind: 'orbit'; x: number; y: number };

const HANDLE_LIMB: Partial<Record<HandleId, LimbId>> = { handL: 'armL', handR: 'armR', footL: 'legL', footR: 'legR' };

/** Which joint a click on a ghost part rotates (hands/feet/pelvis map to handles instead). */
const PART_JOINT: Record<number, number | HandleId> = {
  [P.pelvis]: 'hip',
  [P.abdomen]: J.waist,
  [P.chest]: J.spine,
  [P.head]: J.neck,
  [P.upperArmL]: J.shoulderL,
  [P.lowerArmL]: J.elbowL,
  [P.handL]: 'handL',
  [P.upperArmR]: J.shoulderR,
  [P.lowerArmR]: J.elbowR,
  [P.handR]: 'handR',
  [P.thighL]: J.hipL,
  [P.shinL]: J.kneeL,
  [P.footL]: 'footL',
  [P.thighR]: J.hipR,
  [P.shinR]: J.kneeR,
  [P.footR]: 'footR',
};

const UP = new Vector3(0, 1, 0);
const _v = new Vector3();
const _v2 = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _qa = new Quaternion();
const _qb = new Quaternion();

export interface PoseEditorHost {
  renderer: Renderer;
  /** Pelvis positions of living opponents (for "face nearest"). */
  opponents(): Vector3[];
  onChange?(): void;
}

export class PoseEditor {
  private readonly ghost: RagdollView;
  private readonly helpers = new Group();
  private readonly handles = new Map<HandleId, Mesh>();
  private readonly mats: Material[] = [];
  private readonly geos: BufferGeometry[] = [];
  private readonly moveLine: Line;
  private readonly jumpArrow: Group;
  private readonly headingArrow: Mesh;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly fk = new Float32Array(PLAYER_FLOATS);
  private readonly local = makeQuatArray();
  private readonly startLocal = makeQuatArray();
  private readonly previewLocal = makeQuatArray();
  private readonly basePos = new Vector3();
  private action: PlannedAction;
  private active = false;
  private drag: DragState | null = null;
  private hoverKey = '';
  private previewT = -1;
  private history: PlannedAction[] = [];
  private readonly unsubFrame: () => void;
  private readonly listeners: [string, EventListener, EventTarget][] = [];

  constructor(private readonly host: PoseEditorHost, look: RagdollLook) {
    this.ghost = new RagdollView(look, { ghost: true, ghostOpacity: 0.34 });
    this.ghost.setVisible(false);
    host.renderer.scene.add(this.ghost.root);
    host.renderer.scene.add(this.helpers);
    this.helpers.visible = false;
    this.action = { pose: presetPose('stance'), heading: 0, hip: 0, move: [0, 0] };

    const sphere = new SphereGeometry(0.075, 18, 12);
    this.geos.push(sphere);
    const mk = (id: HandleId, color: string) => {
      const m = new MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false });
      this.mats.push(m);
      const mesh = new Mesh(sphere, m);
      mesh.renderOrder = 20;
      mesh.userData.handle = id;
      this.handles.set(id, mesh);
      this.helpers.add(mesh);
      return mesh;
    };
    mk('handL', '#3df2ff');
    mk('handR', '#3df2ff');
    mk('footL', '#ffb02e');
    mk('footR', '#ffb02e');
    mk('hip', '#ffffff').scale.setScalar(1.25);

    // Lunge target disc + line.
    const disc = new CircleGeometry(0.2, 32);
    this.geos.push(disc);
    const dm = new MeshBasicMaterial({ color: look.slotColor, transparent: true, opacity: 0.8, depthTest: false });
    this.mats.push(dm);
    const moveDisc = new Mesh(disc, dm);
    moveDisc.rotation.x = -Math.PI / 2;
    moveDisc.renderOrder = 19;
    moveDisc.userData.handle = 'move';
    this.handles.set('move', moveDisc);
    this.helpers.add(moveDisc);

    const lg = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
    this.geos.push(lg);
    const lm = new LineBasicMaterial({ color: look.slotColor, transparent: true, opacity: 0.9, depthTest: false });
    this.mats.push(lm);
    this.moveLine = new Line(lg, lm);
    this.moveLine.renderOrder = 18;
    this.helpers.add(this.moveLine);

    // Heading ring + arrow.
    const ring = new RingGeometry(0.62, 0.66, 48);
    this.geos.push(ring);
    const rm = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.25, depthTest: false });
    this.mats.push(rm);
    const ringMesh = new Mesh(ring, rm);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.renderOrder = 17;
    ringMesh.name = 'headingRing';
    this.helpers.add(ringMesh);
    const cone = new ConeGeometry(0.09, 0.22, 16);
    cone.rotateX(Math.PI / 2);
    this.geos.push(cone);
    const am = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthTest: false });
    this.mats.push(am);
    this.headingArrow = new Mesh(cone, am);
    this.headingArrow.renderOrder = 20;
    this.headingArrow.userData.handle = 'heading';
    this.handles.set('heading', this.headingArrow);
    this.helpers.add(this.headingArrow);

    // Jump arrow.
    this.jumpArrow = new Group();
    const shaft = new CylinderGeometry(0.025, 0.025, 1, 10);
    shaft.translate(0, 0.5, 0);
    const tip = new ConeGeometry(0.08, 0.18, 14);
    this.geos.push(shaft, tip);
    const jm = new MeshBasicMaterial({ color: '#7dffb0', transparent: true, opacity: 0.85, depthTest: false });
    this.mats.push(jm);
    const shaftMesh = new Mesh(shaft, jm);
    shaftMesh.name = 'shaft';
    const tipMesh = new Mesh(tip, jm);
    tipMesh.name = 'tip';
    shaftMesh.renderOrder = tipMesh.renderOrder = 20;
    this.jumpArrow.add(shaftMesh, tipMesh);
    this.helpers.add(this.jumpArrow);

    this.bind();
    this.unsubFrame = host.renderer.onFrame((dt) => this.frame(dt));
  }

  // ------------------------------------------------------------------ lifecycle

  /** Starts a planning phase from the fighter's current (frozen) physical state. */
  begin(current: Float32Array, offset: number, previous: PlannedAction | null) {
    readPartPos(current, offset, P.pelvis, this.basePos);
    readPartQuat(current, offset, P.pelvis, _q);
    const heading = yawOf(_q);
    localQuatsFromTransforms(current, offset, this.startLocal);
    this.action = {
      pose: previous ? previous.pose.slice() : presetPose('stance'),
      heading,
      hip: 0,
      move: [0, 0],
    };
    this.history = [];
    this.previewT = -1;
    this.active = true;
    this.ghost.setVisible(true);
    this.helpers.visible = true;
    this.host.renderer.leftDragOrbits = false;
    this.refresh();
  }

  end() {
    this.active = false;
    this.drag = null;
    this.ghost.setVisible(false);
    this.helpers.visible = false;
    this.host.renderer.leftDragOrbits = true;
    this.host.renderer.canvas.style.cursor = '';
  }

  get isActive() {
    return this.active;
  }

  getAction(): PlannedAction {
    return { pose: this.action.pose.slice(), heading: this.action.heading, hip: this.action.hip, move: [this.action.move[0], this.action.move[1]] };
  }

  dispose() {
    this.end();
    this.unsubFrame();
    for (const [type, fn, target] of this.listeners) target.removeEventListener(type, fn);
    this.ghost.dispose();
    this.helpers.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }

  // ------------------------------------------------------------------ commands

  private pushHistory() {
    this.history.push(this.getAction());
    if (this.history.length > 40) this.history.shift();
  }

  undo() {
    const prev = this.history.pop();
    if (prev) {
      this.action = prev;
      this.refresh();
    }
  }

  applyPreset(id: string) {
    this.pushHistory();
    this.action.pose = presetPose(id);
    this.action.hip = Math.max(0, this.action.hip);
    this.refresh();
  }

  reset() {
    this.pushHistory();
    this.action.pose = presetPose('stance');
    this.action.hip = 0;
    this.action.move = [0, 0];
    this.refresh();
  }

  mirror() {
    this.pushHistory();
    this.action.pose = mirrorPose(this.action.pose);
    this.refresh();
  }

  turn(delta: number) {
    this.pushHistory();
    this.action.heading += delta;
    this.refresh();
  }

  faceNearest() {
    const opp = this.host.opponents();
    if (opp.length === 0) return;
    const from = _v.set(this.basePos.x + this.action.move[0], 0, this.basePos.z + this.action.move[1]);
    let best = opp[0]!;
    for (const o of opp) if (o.distanceToSquared(from) < best.distanceToSquared(from)) best = o;
    this.pushHistory();
    this.action.heading = Math.atan2(best.x - from.x, best.z - from.z);
    this.refresh();
  }

  /** Plays the ghost from the current body pose into the planned pose (visual only). */
  preview() {
    this.previewT = 0;
  }

  // ------------------------------------------------------------------ evaluation

  private rootFor(hipForIk: boolean, out: Vector3): Vector3 {
    const hip = this.action.hip;
    const dy = hipForIk ? Math.min(0, hip) : hip > 0 ? hip * 0.8 : hip;
    return out.set(this.basePos.x, this.basePos.y + dy, this.basePos.z);
  }

  private computeGhost(target: Float32Array, hipForIk = false) {
    poseToLocalQuats(this.action.pose, this.local);
    computeFK(this.rootFor(hipForIk, _v2), yawQuat(this.action.heading, _q2), this.local, target, 0);
  }

  /** Recomputes FK and repositions ghost, handles and indicators. */
  private refresh() {
    this.computeGhost(this.fk);
    this.ghost.setTransforms(this.fk, 0);
    this.placeHelpers();
    this.host.onChange?.();
  }

  private placeHelpers() {
    const fk = this.fk;
    for (const [id, limb] of Object.entries(HANDLE_LIMB) as [HandleId, LimbId][]) {
      effectorWorld(fk, 0, limb, this.handles.get(id)!.position);
    }
    readPartPos(fk, 0, P.pelvis, this.handles.get('hip')!.position);

    const b = this.basePos;
    const mx = b.x + this.action.move[0];
    const mz = b.z + this.action.move[1];
    this.handles.get('move')!.position.set(mx, 0.02, mz);
    const pos = this.moveLine.geometry.getAttribute('position');
    pos.setXYZ(0, b.x, 0.02, b.z);
    pos.setXYZ(1, mx, 0.02, mz);
    pos.needsUpdate = true;

    const ring = this.helpers.getObjectByName('headingRing')!;
    ring.position.set(b.x, 0.015, b.z);
    const h = this.action.heading;
    this.headingArrow.position.set(b.x + Math.sin(h) * 0.78, 0.03, b.z + Math.cos(h) * 0.78);
    this.headingArrow.rotation.set(0, h, 0);

    const jump = Math.max(0, this.action.hip);
    this.jumpArrow.visible = jump > 0.01;
    if (this.jumpArrow.visible) {
      const len = 0.25 + jump * 2.2;
      this.jumpArrow.position.set(b.x, b.y + 0.35, b.z);
      this.jumpArrow.getObjectByName('shaft')!.scale.set(1, len, 1);
      this.jumpArrow.getObjectByName('tip')!.position.set(0, len + 0.08, 0);
    }
  }

  // ------------------------------------------------------------------ input

  private on(target: EventTarget, type: string, fn: (e: Event) => void) {
    target.addEventListener(type, fn);
    this.listeners.push([type, fn, target]);
  }

  private bind() {
    const canvas = this.host.renderer.canvas;
    this.on(canvas, 'pointerdown', (e) => this.onDown(e as PointerEvent));
    this.on(window, 'pointermove', (e) => this.onMove(e as PointerEvent));
    this.on(window, 'pointerup', () => this.onUp());
    this.on(window, 'keydown', (e) => this.onKey(e as KeyboardEvent));
  }

  private setRay(e: PointerEvent) {
    const r = this.host.renderer.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.host.renderer.rig.camera);
  }

  private pick(e: PointerEvent): { handle?: HandleId; part?: number } | null {
    this.setRay(e);
    const handleMeshes = [...this.handles.values()];
    const hh = this.raycaster.intersectObjects(handleMeshes, false);
    if (hh.length) return { handle: hh[0]!.object.userData.handle as HandleId };
    const ph = this.raycaster.intersectObjects(this.ghost.pickables, false);
    if (ph.length) return { part: ph[0]!.object.userData.part as number };
    return null;
  }

  private cameraPlane(through: Vector3, horizontal: boolean): Plane {
    if (horizontal) return new Plane().setFromNormalAndCoplanarPoint(UP, through);
    const n = this.host.renderer.rig.camera.getWorldDirection(new Vector3()).negate();
    return new Plane().setFromNormalAndCoplanarPoint(n, through);
  }

  private onDown(e: PointerEvent) {
    if (!this.active || e.button !== 0) return;
    this.previewT = -1;
    const hit = this.pick(e);
    if (!hit) {
      this.drag = { kind: 'orbit', x: e.clientX, y: e.clientY };
      return;
    }
    let target: number | HandleId | undefined = hit.handle;
    if (target === undefined && hit.part !== undefined) target = PART_JOINT[hit.part];
    if (target === undefined) return;
    this.pushHistory();

    if (typeof target === 'number') {
      this.drag = { kind: 'joint', joint: target, x: e.clientX, y: e.clientY };
    } else if (target === 'move') {
      this.drag = { kind: 'move' };
    } else if (target === 'heading') {
      this.drag = { kind: 'heading' };
    } else if (target === 'hip') {
      const hipPos = this.handles.get('hip')!.position.clone();
      const n = this.host.renderer.rig.camera.getWorldDirection(new Vector3()).setY(0);
      if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
      const plane = new Plane().setFromNormalAndCoplanarPoint(n.normalize(), hipPos);
      // Ankles to keep planted while crouching (from the un-jumped, IK root height).
      const buf = new Float32Array(PLAYER_FLOATS);
      this.computeGhost(buf, true);
      const ankles: [Vector3, Vector3] = [effectorWorld(buf, 0, 'legL', new Vector3()), effectorWorld(buf, 0, 'legR', new Vector3())];
      const start = this.raycaster.ray.intersectPlane(plane, new Vector3());
      this.drag = { kind: 'hip', plane, startY: start ? start.y : hipPos.y, startHip: this.action.hip, ankles };
    } else {
      const limb = HANDLE_LIMB[target]!;
      const at = this.handles.get(target)!.position.clone();
      this.drag = { kind: 'ik', limb, plane: this.cameraPlane(at, e.shiftKey) };
    }
    this.highlightFor(target);
    this.host.renderer.canvas.setPointerCapture?.(e.pointerId);
  }

  private onMove(e: PointerEvent) {
    if (!this.active) return;
    const d = this.drag;
    if (!d) {
      this.updateHover(e);
      return;
    }
    switch (d.kind) {
      case 'orbit': {
        this.host.renderer.rig.orbit(e.clientX - d.x, e.clientY - d.y);
        d.x = e.clientX;
        d.y = e.clientY;
        return;
      }
      case 'ik': {
        this.setRay(e);
        if (e.shiftKey !== (d.plane.normal.y > 0.99)) {
          d.plane = this.cameraPlane(this.handles.get(this.limbHandle(d.limb))!.position.clone(), e.shiftKey);
        }
        const p = this.raycaster.ray.intersectPlane(d.plane, _v);
        if (!p) return;
        toLimbFrame(this.fk, 0, d.limb, p, _v2);
        solveLimbIK(this.action.pose, d.limb, _v2);
        break;
      }
      case 'hip': {
        this.setRay(e);
        const p = this.raycaster.ray.intersectPlane(d.plane, _v);
        if (!p) return;
        const hip = Math.min(PLAN_LIMITS.hipMax, Math.max(PLAN_LIMITS.hipMin, d.startHip + (p.y - d.startY)));
        this.action.hip = hip;
        // Keep feet planted: re-solve both legs from the (possibly lowered) root.
        const buf = new Float32Array(PLAYER_FLOATS);
        this.computeGhost(buf, true);
        toLimbFrame(buf, 0, 'legL', d.ankles[0], _v2);
        solveLimbIK(this.action.pose, 'legL', _v2);
        toLimbFrame(buf, 0, 'legR', d.ankles[1], _v2);
        solveLimbIK(this.action.pose, 'legR', _v2);
        break;
      }
      case 'move': {
        this.setRay(e);
        const p = this.raycaster.ray.intersectPlane(new Plane(UP, 0), _v);
        if (!p) return;
        let mx = p.x - this.basePos.x;
        let mz = p.z - this.basePos.z;
        const len = Math.hypot(mx, mz);
        if (len > PLAN_LIMITS.maxMove) {
          mx *= PLAN_LIMITS.maxMove / len;
          mz *= PLAN_LIMITS.maxMove / len;
        }
        this.action.move = [mx, mz];
        break;
      }
      case 'heading': {
        this.setRay(e);
        const p = this.raycaster.ray.intersectPlane(new Plane(UP, 0), _v);
        if (!p) return;
        this.action.heading = Math.atan2(p.x - this.basePos.x, p.z - this.basePos.z);
        break;
      }
      case 'joint': {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
        this.rotateJoint(d.joint, dx, dy);
        break;
      }
    }
    this.refresh();
  }

  private limbHandle(limb: LimbId): HandleId {
    return limb === 'armL' ? 'handL' : limb === 'armR' ? 'handR' : limb === 'legL' ? 'footL' : 'footR';
  }

  private rotateJoint(j: number, dx: number, dy: number) {
    const def = JOINTS[j]!;
    const pose = this.action.pose;
    if (def.type === 'hinge') {
      pose[j * 3] = pose[j * 3]! - dy * 0.012;
      clampJoint(pose, j);
      return;
    }
    // Rotate the child's world orientation around camera-aligned axes, then convert
    // back to a joint-local rotation (and clamp to the joint limits).
    const cam = this.host.renderer.rig.camera;
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    readPartQuat(this.fk, 0, def.parent, _qa);
    readPartQuat(this.fk, 0, def.child, _qb);
    _q.setFromAxisAngle(UP, dx * 0.01);
    _q2.setFromAxisAngle(right, dy * 0.01);
    _q.multiply(_q2).multiply(_qb);
    _qa.invert().multiply(_q);
    setJointFromQuat(pose, j, _qa);
  }

  private onUp() {
    if (!this.drag) return;
    this.drag = null;
    this.hoverKey = '';
    this.ghost.setHighlight(null);
    this.refresh();
  }

  private updateHover(e: PointerEvent) {
    const hit = this.pick(e);
    let target: number | HandleId | undefined = hit?.handle;
    if (target === undefined && hit?.part !== undefined) target = PART_JOINT[hit.part];
    this.highlightFor(target ?? null);
    this.host.renderer.canvas.style.cursor = target !== undefined ? 'grab' : '';
  }

  private highlightFor(target: number | HandleId | null) {
    for (const [id, m] of this.handles) {
      if (id === 'move' || id === 'heading') continue;
      m.scale.setScalar((id === 'hip' ? 1.25 : 1) * (id === target ? 1.45 : 1));
    }
    let parts: number[] | null = null;
    if (typeof target === 'number') parts = subtree(JOINTS[target]!.child);
    else if (target && HANDLE_LIMB[target]) {
      const limb = HANDLE_LIMB[target]!;
      parts = limb.startsWith('arm')
        ? subtree(limb === 'armL' ? P.upperArmL : P.upperArmR)
        : subtree(limb === 'legL' ? P.thighL : P.thighR);
    } else if (target === 'hip') parts = [P.pelvis];
    const key = parts ? parts.join(',') : '';
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      this.ghost.setHighlight(parts, '#bff8ff');
    }
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active) return;
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      this.undo();
      return;
    }
    const preset = PRESETS.find((p) => p.key === e.key);
    if (preset) return this.applyPreset(preset.id);
    switch (k) {
      case 'q': this.turn(Math.PI / 12); break;
      case 'e': this.turn(-Math.PI / 12); break;
      case 'f': this.faceNearest(); break;
      case 'x': this.reset(); break;
      case 'm': this.mirror(); break;
      case 'p': this.preview(); break;
    }
  }

  // ------------------------------------------------------------------ per frame

  private frame(dt: number) {
    if (!this.active) return;
    this.ghost.update(dt);
    if (this.previewT < 0) return;
    // Preview: interpolate from the body's actual pose into the planned pose,
    // sliding along the lunge and arcing for jumps. Purely visual.
    this.previewT += dt;
    const D = 0.7;
    const HOLD = 0.5;
    if (this.previewT > D + HOLD) {
      this.previewT = -1;
      this.refresh();
      return;
    }
    const k = Math.min(1, this.previewT / D);
    const ease = 1 - (1 - k) ** 3;
    poseToLocalQuats(this.action.pose, this.local);
    for (let j = 0; j < this.local.length; j++) {
      this.previewLocal[j]!.copy(this.startLocal[j]!).slerp(this.local[j]!, ease);
    }
    const jump = Math.max(0, this.action.hip);
    const root = _v.set(
      this.basePos.x + this.action.move[0] * ease,
      this.basePos.y + Math.min(0, this.action.hip) * ease + jump * 2.4 * Math.sin(Math.PI * k) * 0.5,
      this.basePos.z + this.action.move[1] * ease,
    );
    computeFK(root, yawQuat(this.action.heading, _q), this.previewLocal, this.fk, 0);
    this.ghost.setTransforms(this.fk, 0);
  }
}
