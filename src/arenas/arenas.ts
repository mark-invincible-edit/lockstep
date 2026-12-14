// Arena definitions. Add a map by adding an entry: physics (floor collider), the
// ring-out test, spawn points and the renderer all derive from this data.

import type { GameMode } from '../shared/types';

export interface ArenaTheme {
  background: string;
  fog: string;
  floor: string;
  floorLine: string;
  edge: string;
  danger: string;
  side: string;
}

export interface ArenaDef {
  id: string;
  name: string;
  shape: 'circle' | 'square';
  /** Radius (circle) or half-extent (square) of the platform top, in meters. */
  size: number;
  /** Width of the red danger band painted inside the edge. */
  dangerWidth: number;
  /** Platform thickness (visual + collider). */
  thickness: number;
  spawnRadius: Record<GameMode, number>;
  modes: GameMode[];
  theme: ArenaTheme;
}

export const ARENAS: ArenaDef[] = [
  {
    id: 'neon-ring',
    name: 'Neon Ring',
    shape: 'circle',
    size: 4.4,
    dangerWidth: 0.8,
    thickness: 0.6,
    spawnRadius: { duel: 1.1, ffa: 1.6 },
    modes: ['duel', 'ffa'],
    theme: { background: '#060c24', fog: '#08112e', floor: '#16245a', floorLine: '#2a3f8f', edge: '#2ee6ff', danger: '#ff3b5c', side: '#0d1640' },
  },
  {
    id: 'dojo-block',
    name: 'Dojo Block',
    shape: 'square',
    size: 3.8,
    dangerWidth: 0.7,
    thickness: 0.9,
    spawnRadius: { duel: 1.1, ffa: 1.6 },
    modes: ['duel', 'ffa'],
    theme: { background: '#120a1e', fog: '#170c26', floor: '#3a2348', floorLine: '#5a3a6e', edge: '#ffb02e', danger: '#ff4d2e', side: '#21122e' },
  },
  {
    id: 'sky-disc',
    name: 'Sky Disc',
    shape: 'circle',
    size: 3.6,
    dangerWidth: 0.7,
    thickness: 0.4,
    spawnRadius: { duel: 1.05, ffa: 1.45 },
    modes: ['duel'],
    theme: { background: '#0a1a2a', fog: '#0d2236', floor: '#1d4a5e', floorLine: '#2f6e86', edge: '#7dffb0', danger: '#ff5a5a', side: '#0e2a38' },
  },
];

export function getArena(id: string): ArenaDef {
  return ARENAS.find((a) => a.id === id) ?? ARENAS[0]!;
}

export function arenasForMode(mode: GameMode): ArenaDef[] {
  return ARENAS.filter((a) => a.modes.includes(mode));
}

/** Distance from (x, z) to the platform edge; negative when outside. */
export function edgeDistance(arena: ArenaDef, x: number, z: number): number {
  if (arena.shape === 'circle') return arena.size - Math.hypot(x, z);
  return arena.size - Math.max(Math.abs(x), Math.abs(z));
}

/** Ring-out test on the pelvis: off the platform horizontally, or fallen below it. */
export function isOutOfBounds(arena: ArenaDef, x: number, y: number, z: number): boolean {
  return edgeDistance(arena, x, z) < -0.15 || y < -0.9;
}

/** Spawn positions on a circle, every fighter facing the center. */
export function spawnPoints(arena: ArenaDef, mode: GameMode, count: number): { x: number; z: number; yaw: number }[] {
  const r = arena.spawnRadius[mode];
  const out: { x: number; z: number; yaw: number }[] = [];
  for (let k = 0; k < count; k++) {
    const a = Math.PI + (k * 2 * Math.PI) / count;
    const x = r * Math.cos(a);
    const z = r * Math.sin(a);
    out.push({ x, z, yaw: Math.atan2(-x, -z) });
  }
  return out;
}
