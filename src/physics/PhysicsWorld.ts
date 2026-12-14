// Rapier world wrapper: fixed timestep, arena floor colliders, collider tagging and
// collision-event routing. Only the peer host runs this.

import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, EventQueue, World } from '@dimforge/rapier3d-compat';
import { PHYSICS } from '../shared/constants';
import type { ArenaDef } from '../arenas/arenas';
import { FRICTION } from './tuning';

let initPromise: Promise<void> | null = null;

/** Loads the Rapier WASM module once. */
export function initPhysics(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

export type ColliderTag =
  | { kind: 'part'; slot: number; part: number }
  | { kind: 'floor' }
  | { kind: 'void' };

export const FLOOR_GROUP_BIT = 4;

/** Rapier collision groups: upper 16 bits membership, lower 16 bits filter. */
export function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

/** A character collides with everything except itself (no self-collision). */
export function playerGroups(slot: number): number {
  return groups(1 << slot, 0xffff & ~(1 << slot));
}

export interface ContactEvent {
  a: ColliderTag;
  b: ColliderTag;
  ha: number;
  hb: number;
  started: boolean;
}

export class PhysicsWorld {
  readonly world: World;
  readonly events: EventQueue;
  readonly tags = new Map<number, ColliderTag>();
  /** Number of floor/void colliders each collider currently touches. */
  readonly floorContacts = new Map<number, number>();
  private disposed = false;

  constructor(readonly arena: ArenaDef) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS.dt;
    const w = this.world as unknown as { numSolverIterations?: number };
    if (typeof w.numSolverIterations === 'number') w.numSolverIterations = 8;
    this.events = new RAPIER.EventQueue(true);
    this.buildArena();
  }

  private buildArena() {
    const a = this.arena;
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const top = a.shape === 'circle'
      ? RAPIER.ColliderDesc.cylinder(a.thickness / 2, a.size)
      : RAPIER.ColliderDesc.cuboid(a.size, a.thickness / 2, a.size);
    top.setTranslation(0, -a.thickness / 2, 0)
      .setFriction(FRICTION.floor)
      .setCollisionGroups(groups(1 << FLOOR_GROUP_BIT, 0xffff));
    const c = this.world.createCollider(top, ground);
    this.tags.set(c.handle, { kind: 'floor' });

    // A wide catch floor far below so fallen fighters come to rest.
    const v = RAPIER.ColliderDesc.cuboid(60, 0.5, 60)
      .setTranslation(0, -8.5, 0)
      .setFriction(1)
      .setCollisionGroups(groups(1 << FLOOR_GROUP_BIT, 0xffff));
    const vc = this.world.createCollider(v, ground);
    this.tags.set(vc.handle, { kind: 'void' });
  }

  tagCollider(c: Collider, tag: ColliderTag) {
    this.tags.set(c.handle, tag);
  }

  untagCollider(handle: number) {
    this.tags.delete(handle);
    this.floorContacts.delete(handle);
  }

  touchingFloor(handle: number): boolean {
    return (this.floorContacts.get(handle) ?? 0) > 0;
  }

  /** Steps the world once and reports collision start/stop events between tagged colliders. */
  step(onContact: (e: ContactEvent) => void): void {
    if (this.disposed) return;
    this.world.step(this.events);
    this.events.drainCollisionEvents((h1: number, h2: number, started: boolean) => {
      const a = this.tags.get(h1);
      const b = this.tags.get(h2);
      if (!a || !b) return;
      const aFloor = a.kind !== 'part';
      const bFloor = b.kind !== 'part';
      if (aFloor !== bFloor) {
        const partHandle = aFloor ? h2 : h1;
        const n = (this.floorContacts.get(partHandle) ?? 0) + (started ? 1 : -1);
        this.floorContacts.set(partHandle, Math.max(0, n));
      }
      onContact({ a, b, ha: h1, hb: h2, started });
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.events.free();
    this.world.free();
  }
}
