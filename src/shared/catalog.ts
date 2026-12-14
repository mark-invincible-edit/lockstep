// Data-driven item catalog. The backend validates every purchase/equip against this
// list, and the client renders the shop from it. Add new styles or cosmetics by adding
// entries here: no shop, physics or rendering code needs to change (faces and hats
// reference a renderer recipe id; see src/render/faces.ts and src/render/hats.ts).

import type { ItemKind, Loadout } from './types';

/** Fighting-style stats. 1.0 is the "Balanced" baseline for every multiplier. */
export interface StyleStats {
  /** Joint stiffness / max torque multipliers per muscle group. */
  armStrength: number;
  legStrength: number;
  coreStrength: number;
  /** Knockback dealt by hand/forearm (punch) and foot/shin (kick) hits. */
  punchPower: number;
  kickPower: number;
  /** Minimum closing speed (m/s) for a contact to count as a scoring hit. Lower = more accurate. */
  punchThreshold: number;
  kickThreshold: number;
  /** Upright balance assist multiplier. */
  stability: number;
  /** Multiplier on knockback received. Lower = tougher. */
  knockbackTaken: number;
  /** Seconds of reduced balance after being hit. Lower = faster recovery. */
  recovery: number;
  jumpPower: number;
  movePower: number;
  /** Body mass multiplier. */
  massScale: number;
}

export interface StyleData {
  stats: StyleStats;
  pros: string[];
  cons: string[];
}

export interface FaceData {
  recipe: string;
}

export interface HatData {
  recipe: string;
}

export interface ColorSchemeData {
  body: string;
  joint: string;
  /** Optional second body color used on pelvis, hands and feet. */
  accent?: string;
  metalness?: number;
  roughness?: number;
  /** 0..1 self-illumination of the joint color (neon looks). */
  jointGlow?: number;
  opacity?: number;
}

interface BaseItem {
  id: string;
  name: string;
  description: string;
  price: number;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
}

export type CatalogItem =
  | (BaseItem & { kind: 'style'; data: StyleData })
  | (BaseItem & { kind: 'face'; data: FaceData })
  | (BaseItem & { kind: 'hat'; data: HatData })
  | (BaseItem & { kind: 'colors'; data: ColorSchemeData });

const BASE_STATS: StyleStats = {
  armStrength: 1,
  legStrength: 1,
  coreStrength: 1,
  punchPower: 1,
  kickPower: 1,
  punchThreshold: 3.0,
  kickThreshold: 3.4,
  stability: 1,
  knockbackTaken: 1,
  recovery: 0.6,
  jumpPower: 1,
  movePower: 1,
  massScale: 1,
};

const stats = (over: Partial<StyleStats>): StyleStats => ({ ...BASE_STATS, ...over });

export const CATALOG: CatalogItem[] = [
  // ---------------------------------------------------------------- styles
  {
    id: 'style.balanced', kind: 'style', name: 'Balanced', price: 0, rarity: 'common',
    description: 'No extreme strengths or weaknesses. Reliable everywhere.',
    data: { stats: stats({}), pros: ['Reliable all-round'], cons: ['No specialty'] },
  },
  {
    id: 'style.boxer', kind: 'style', name: 'Boxer', price: 300, rarity: 'rare',
    description: 'Snappy hands that land from awkward angles. Legs are an afterthought.',
    data: {
      stats: stats({ armStrength: 1.35, punchPower: 1.2, punchThreshold: 2.4, legStrength: 0.92, kickPower: 0.6, movePower: 1.1, recovery: 0.55 }),
      pros: ['Fast punches', 'Accurate punches'], cons: ['Weak kicks'],
    },
  },
  {
    id: 'style.kickboxer', kind: 'style', name: 'Kickboxer', price: 350, rarity: 'rare',
    description: 'Long, heavy kicks that clear space. Slow to recover when tagged.',
    data: {
      stats: stats({ legStrength: 1.3, kickPower: 1.45, kickThreshold: 3.0, armStrength: 0.95, punchPower: 0.9, recovery: 0.85, stability: 0.92 }),
      pros: ['Powerful kicks', 'Good range'], cons: ['Slower recovery'],
    },
  },
  {
    id: 'style.wrestler', kind: 'style', name: 'Wrestler', price: 350, rarity: 'rare',
    description: 'Planted, heavy and hard to move. Gets places slowly.',
    data: {
      stats: stats({ coreStrength: 1.3, stability: 1.45, knockbackTaken: 0.75, massScale: 1.15, movePower: 0.8, jumpPower: 0.8, kickPower: 0.85 }),
      pros: ['Better stability', 'Strong body control'], cons: ['Slower movement'],
    },
  },
  {
    id: 'style.acrobat', kind: 'style', name: 'Acrobat', price: 400, rarity: 'epic',
    description: 'Springs off the floor and covers ground fast. Flies far when hit.',
    data: {
      stats: stats({ jumpPower: 1.5, movePower: 1.3, legStrength: 1.1, knockbackTaken: 1.25, stability: 0.85, massScale: 0.9 }),
      pros: ['Big jumps', 'Fast movement'], cons: ['Low knockback resistance'],
    },
  },
  {
    id: 'style.brawler', kind: 'style', name: 'Brawler', price: 450, rarity: 'epic',
    description: 'Haymakers that send people flying, if they connect.',
    data: {
      stats: stats({ punchPower: 1.45, armStrength: 1.2, punchThreshold: 3.4, kickPower: 0.8, stability: 0.95 }),
      pros: ['Huge punch knockback'], cons: ['Punches need more speed to count', 'Weak kicks'],
    },
  },
  {
    id: 'style.juggernaut', kind: 'style', name: 'Juggernaut', price: 600, rarity: 'legendary',
    description: 'A walking wall. Shrugs off hits, struggles to leave the ground.',
    data: {
      stats: stats({ massScale: 1.3, knockbackTaken: 0.6, stability: 1.3, movePower: 0.65, jumpPower: 0.6, armStrength: 1.1, punchThreshold: 3.4, kickThreshold: 3.8, recovery: 0.9 }),
      pros: ['Very tough', 'Very stable'], cons: ['Slow', 'Poor jumps', 'Slow recovery'],
    },
  },

  // ---------------------------------------------------------------- faces
  { id: 'face.determined', kind: 'face', name: 'Determined', price: 0, rarity: 'common', description: 'The classic furrowed brow.', data: { recipe: 'determined' } },
  { id: 'face.grin', kind: 'face', name: 'Grin', price: 0, rarity: 'common', description: 'Happy to be here.', data: { recipe: 'grin' } },
  { id: 'face.shocked', kind: 'face', name: 'Shocked', price: 120, rarity: 'common', description: 'Did not see that coming.', data: { recipe: 'shocked' } },
  { id: 'face.sleepy', kind: 'face', name: 'Sleepy', price: 120, rarity: 'common', description: 'Five more minutes.', data: { recipe: 'sleepy' } },
  { id: 'face.smug', kind: 'face', name: 'Smug', price: 180, rarity: 'rare', description: 'Already knows how this ends.', data: { recipe: 'smug' } },
  { id: 'face.derp', kind: 'face', name: 'Derp', price: 180, rarity: 'rare', description: 'Eyes pointing in two directions.', data: { recipe: 'derp' } },
  { id: 'face.stoic', kind: 'face', name: 'Stoic', price: 200, rarity: 'rare', description: 'Serious. Very serious.', data: { recipe: 'stoic' } },
  { id: 'face.cat', kind: 'face', name: 'Cat', price: 250, rarity: 'rare', description: ':3', data: { recipe: 'cat' } },
  { id: 'face.cyclops', kind: 'face', name: 'Cyclops', price: 300, rarity: 'epic', description: 'One big eye, total focus.', data: { recipe: 'cyclops' } },
  { id: 'face.visor', kind: 'face', name: 'Visor', price: 350, rarity: 'epic', description: 'Glowing scanner strip.', data: { recipe: 'visor' } },
  { id: 'face.starstruck', kind: 'face', name: 'Starstruck', price: 300, rarity: 'epic', description: 'Seeing stars, on purpose.', data: { recipe: 'stars' } },
  { id: 'face.skull', kind: 'face', name: 'Skull', price: 450, rarity: 'legendary', description: 'Spooky all year round.', data: { recipe: 'skull' } },

  // ---------------------------------------------------------------- hats
  { id: 'hat.headband', kind: 'hat', name: 'Headband', price: 100, rarity: 'common', description: 'Training montage ready.', data: { recipe: 'headband' } },
  { id: 'hat.party', kind: 'hat', name: 'Party Cone', price: 120, rarity: 'common', description: 'Every match is a celebration.', data: { recipe: 'party' } },
  { id: 'hat.cap', kind: 'hat', name: 'Cap', price: 150, rarity: 'common', description: 'Brim forward, chin up.', data: { recipe: 'cap' } },
  { id: 'hat.antenna', kind: 'hat', name: 'Antenna', price: 180, rarity: 'rare', description: 'Receiving signals.', data: { recipe: 'antenna' } },
  { id: 'hat.chef', kind: 'hat', name: 'Chef Hat', price: 200, rarity: 'rare', description: 'Cooking up combos.', data: { recipe: 'chef' } },
  { id: 'hat.tophat', kind: 'hat', name: 'Top Hat', price: 250, rarity: 'rare', description: 'A gentleman of violence.', data: { recipe: 'tophat' } },
  { id: 'hat.horns', kind: 'hat', name: 'Horns', price: 300, rarity: 'epic', description: 'Charge!', data: { recipe: 'horns' } },
  { id: 'hat.propeller', kind: 'hat', name: 'Propeller', price: 350, rarity: 'epic', description: 'Does not actually help you jump.', data: { recipe: 'propeller' } },
  { id: 'hat.halo', kind: 'hat', name: 'Halo', price: 400, rarity: 'epic', description: 'Innocent until proven guilty.', data: { recipe: 'halo' } },
  { id: 'hat.crown', kind: 'hat', name: 'Crown', price: 500, rarity: 'legendary', description: 'Rule the ring.', data: { recipe: 'crown' } },

  // ---------------------------------------------------------------- color schemes
  { id: 'colors.mint', kind: 'colors', name: 'Mint', price: 150, rarity: 'common', description: 'Fresh.', data: { body: '#3fe0b0', joint: '#0d3b33' } },
  { id: 'colors.bubblegum', kind: 'colors', name: 'Bubblegum', price: 150, rarity: 'common', description: 'Pop!', data: { body: '#ff7ad9', joint: '#4a1340' } },
  { id: 'colors.lava', kind: 'colors', name: 'Lava', price: 200, rarity: 'rare', description: 'Hot under the collar.', data: { body: '#ff5a1f', joint: '#2b0a00', accent: '#ffb02e', jointGlow: 0.25 } },
  { id: 'colors.camo', kind: 'colors', name: 'Camo', price: 200, rarity: 'rare', description: 'You cannot see me (you can).', data: { body: '#5d7a3e', joint: '#26281a', accent: '#8a7a4a' } },
  { id: 'colors.ice', kind: 'colors', name: 'Ice', price: 250, rarity: 'rare', description: 'Cool, calm, slippery.', data: { body: '#a6ecff', joint: '#1e4a66', roughness: 0.25 } },
  { id: 'colors.midnight', kind: 'colors', name: 'Midnight', price: 250, rarity: 'rare', description: 'Deep navy with cyan joints.', data: { body: '#25305e', joint: '#3df2ff', jointGlow: 0.8 } },
  { id: 'colors.ghost', kind: 'colors', name: 'Ghost', price: 300, rarity: 'epic', description: 'Barely there.', data: { body: '#eef3ff', joint: '#9aa6c8', opacity: 0.72 } },
  { id: 'colors.neon', kind: 'colors', name: 'Neon Rig', price: 450, rarity: 'epic', description: 'Blacked-out shell, glowing joints.', data: { body: '#15151c', joint: '#ff2bd6', accent: '#1f1f2a', jointGlow: 1 } },
  { id: 'colors.gold', kind: 'colors', name: 'Gold', price: 600, rarity: 'legendary', description: 'Champion plating.', data: { body: '#ffc531', joint: '#3b2a00', metalness: 0.85, roughness: 0.3 } },
];

const BY_ID = new Map(CATALOG.map((it) => [it.id, it] as const));

export function getItem(id: string | null | undefined): CatalogItem | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export function itemsOfKind<K extends ItemKind>(kind: K): Extract<CatalogItem, { kind: K }>[] {
  return CATALOG.filter((it) => it.kind === kind) as Extract<CatalogItem, { kind: K }>[];
}

export function isFreeItem(id: string): boolean {
  const it = BY_ID.get(id);
  return !!it && it.price === 0;
}

export function getStyleStats(id: string | null | undefined): StyleStats {
  const it = getItem(id);
  if (it && it.kind === 'style') return it.data.stats;
  return BASE_STATS;
}

export function getColorScheme(id: string | null | undefined): ColorSchemeData | null {
  const it = getItem(id);
  return it && it.kind === 'colors' ? it.data : null;
}

export function faceRecipe(id: string | null | undefined): string {
  const it = getItem(id);
  return it && it.kind === 'face' ? it.data.recipe : 'determined';
}

export function hatRecipe(id: string | null | undefined): string | null {
  const it = getItem(id);
  return it && it.kind === 'hat' ? it.data.recipe : null;
}

/** Which loadout field an item kind is equipped into. */
export const KIND_TO_SLOT: Record<ItemKind, keyof Loadout> = {
  style: 'style',
  face: 'face',
  hat: 'hat',
  colors: 'colors',
};

/** Kinds that may be unequipped (set to null). Style and face always have a value. */
export const NULLABLE_KINDS: ItemKind[] = ['hat', 'colors'];

/** Display ratings 0..5 for the shop/locker style comparison bars. */
export function styleRatings(s: StyleStats): { label: string; value: number }[] {
  const r = (v: number) => Math.max(0.5, Math.min(5, v));
  return [
    { label: 'Punch', value: r(2.5 * s.punchPower * (3 / s.punchThreshold) * (0.6 + 0.4 * s.armStrength)) },
    { label: 'Kick', value: r(2.5 * s.kickPower * (3.4 / s.kickThreshold) * (0.6 + 0.4 * s.legStrength)) },
    { label: 'Stability', value: r(2.5 * s.stability * (0.7 + 0.3 * s.coreStrength)) },
    { label: 'Mobility', value: r(1.25 * (s.movePower + s.jumpPower)) },
    { label: 'Toughness', value: r(2.5 * (1 / s.knockbackTaken) * (0.6 / s.recovery) ** 0.5 * s.massScale ** 0.5) },
  ];
}

export const BOT_NAMES = [
  'Bolt', 'Clank', 'Rivet', 'Sprocket', 'Gizmo', 'Torque', 'Piston', 'Widget',
  'Ratchet', 'Servo', 'Dynamo', 'Axle', 'Gasket', 'Flywheel', 'Cog', 'Hinge',
];
