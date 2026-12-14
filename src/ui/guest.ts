// Offline fallback profile, used when the backend cannot be reached. It can only
// equip free items and never earns coins: progression always needs the server.

import { CATALOG, getItem } from '../shared/catalog';
import { DEFAULT_LOADOUT, type ItemKind, type Loadout, type PlayerProfile } from '../shared/types';

const KEY = 'lockstep.guest';

export function loadGuestProfile(): PlayerProfile {
  let name = 'Guest';
  let loadout: Loadout = { ...DEFAULT_LOADOUT };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as { name?: string; loadout?: Loadout };
      if (typeof v.name === 'string' && v.name.trim()) name = v.name.slice(0, 16);
      if (v.loadout) loadout = sanitize(v.loadout);
    }
  } catch {
    /* ignore corrupt storage */
  }
  return {
    id: 'guest',
    name,
    coins: 0,
    owned: CATALOG.filter((i) => i.price === 0).map((i) => i.id),
    loadout,
    stats: { matches: 0, wins: 0 },
  };
}

function sanitize(l: Loadout): Loadout {
  const free = (id: string | null, kind: ItemKind) => {
    const it = getItem(id);
    return !!it && it.kind === kind && it.price === 0;
  };
  return {
    style: free(l.style, 'style') ? l.style : DEFAULT_LOADOUT.style,
    face: free(l.face, 'face') ? l.face : DEFAULT_LOADOUT.face,
    hat: null,
    colors: null,
  };
}

export function saveGuestProfile(p: PlayerProfile) {
  localStorage.setItem(KEY, JSON.stringify({ name: p.name, loadout: p.loadout }));
}
