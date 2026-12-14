// Hats and head accessories built from primitives. They are parented to the head
// mesh, so they follow the physical head exactly (visual only, no colliders).
// Coordinates are relative to the head center; the head radius is 0.17.

import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  BoxGeometry,
  type Object3D,
  type BufferGeometry,
  type Material,
} from 'three';

const R = 0.17;

function mesh(geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

const mat = (color: string, extra: Partial<{ metalness: number; roughness: number; emissive: string; emissiveIntensity: number }> = {}) =>
  new MeshStandardMaterial({ color, roughness: extra.roughness ?? 0.5, metalness: extra.metalness ?? 0, emissive: extra.emissive ?? '#000000', emissiveIntensity: extra.emissiveIntensity ?? 1 });

type Recipe = () => Group;

const RECIPES: Record<string, Recipe> = {
  headband() {
    const g = new Group();
    const band = mesh(new TorusGeometry(R * 1.01, 0.022, 8, 32), mat('#f2f2f2'), 0, 0.06, 0);
    band.rotation.x = Math.PI / 2;
    g.add(band);
    const knot = mesh(new BoxGeometry(0.05, 0.04, 0.03), mat('#e83a3a'), 0, 0.06, -R);
    g.add(knot);
    const tail = mesh(new BoxGeometry(0.03, 0.12, 0.01), mat('#e83a3a'), 0.03, -0.01, -R - 0.03);
    tail.rotation.z = 0.4;
    g.add(tail);
    return g;
  },
  party() {
    const g = new Group();
    const cone = mesh(new ConeGeometry(0.085, 0.24, 20), mat('#ff3fa4'), 0.03, R + 0.09, 0);
    cone.rotation.z = -0.25;
    g.add(cone);
    g.add(mesh(new SphereGeometry(0.03, 12, 8), mat('#ffe14a'), 0.06, R + 0.21, 0));
    return g;
  },
  cap() {
    const g = new Group();
    const dome = mesh(new SphereGeometry(R * 1.04, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#2a62ff'), 0, 0.02, 0);
    g.add(dome);
    const brim = mesh(new CylinderGeometry(0.12, 0.12, 0.018, 24, 1, false, -Math.PI / 2, Math.PI), mat('#1d46c2'), 0, 0.04, 0.1);
    g.add(brim);
    return g;
  },
  antenna() {
    const g = new Group();
    g.add(mesh(new CylinderGeometry(0.008, 0.008, 0.2, 6), mat('#202020'), 0, R + 0.1, 0));
    g.add(mesh(new SphereGeometry(0.035, 14, 10), mat('#ff3355', { emissive: '#ff3355', emissiveIntensity: 1.2 }), 0, R + 0.21, 0));
    return g;
  },
  chef() {
    const g = new Group();
    g.add(mesh(new CylinderGeometry(0.12, 0.13, 0.12, 20), mat('#ffffff'), 0, R + 0.03, 0));
    g.add(mesh(new SphereGeometry(0.15, 18, 12), mat('#ffffff'), 0, R + 0.15, 0));
    return g;
  },
  tophat() {
    const g = new Group();
    const black = mat('#141418', { roughness: 0.35 });
    g.add(mesh(new CylinderGeometry(0.2, 0.2, 0.02, 28), black, 0, R - 0.02, 0));
    g.add(mesh(new CylinderGeometry(0.12, 0.12, 0.22, 28), black, 0, R + 0.1, 0));
    g.add(mesh(new CylinderGeometry(0.122, 0.122, 0.035, 28), mat('#c8102e'), 0, R + 0.02, 0));
    return g;
  },
  horns() {
    const g = new Group();
    const horn = mat('#f3ead2', { roughness: 0.4 });
    for (const s of [-1, 1]) {
      const h = mesh(new ConeGeometry(0.04, 0.17, 14), horn, s * 0.12, R - 0.01, 0);
      h.rotation.z = -s * 0.7;
      g.add(h);
    }
    return g;
  },
  propeller() {
    const g = new Group();
    g.add(mesh(new SphereGeometry(R * 1.03, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#ffcf2e'), 0, 0.02, 0));
    g.add(mesh(new CylinderGeometry(0.01, 0.01, 0.06, 6), mat('#333333'), 0, R + 0.04, 0));
    const blades = new Group();
    blades.position.set(0, R + 0.075, 0);
    blades.userData.spin = 14;
    blades.add(mesh(new BoxGeometry(0.28, 0.008, 0.04), mat('#e8223a')));
    blades.add(mesh(new BoxGeometry(0.04, 0.008, 0.28), mat('#2a62ff')));
    g.add(blades);
    return g;
  },
  halo() {
    const g = new Group();
    const ring = mesh(new TorusGeometry(0.12, 0.016, 10, 40), mat('#ffe680', { emissive: '#ffd84a', emissiveIntensity: 1.5 }), 0, R + 0.13, 0);
    ring.rotation.x = Math.PI / 2;
    ring.castShadow = false;
    g.add(ring);
    g.userData.bob = true;
    return g;
  },
  crown() {
    const g = new Group();
    const gold = mat('#ffcc33', { metalness: 0.85, roughness: 0.25 });
    g.add(mesh(new CylinderGeometry(0.13, 0.12, 0.07, 24, 1, true), gold, 0, R + 0.01, 0));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      g.add(mesh(new ConeGeometry(0.025, 0.07, 8), gold, Math.cos(a) * 0.125, R + 0.075, Math.sin(a) * 0.125));
    }
    g.add(mesh(new SphereGeometry(0.022, 10, 8), mat('#e8223a', { emissive: '#a00010', emissiveIntensity: 0.6 }), 0, R + 0.02, 0.128));
    return g;
  },
};

export function buildHat(recipe: string | null): Group | null {
  if (!recipe) return null;
  const r = RECIPES[recipe];
  return r ? r() : null;
}

/** Spins propellers, bobs halos. */
export function animateHat(hat: Group, t: number, dt: number) {
  hat.traverse((o) => {
    if (o.userData.spin) o.rotation.y += (o.userData.spin as number) * dt;
  });
  if (hat.userData.bob) hat.position.y = Math.sin(t * 2.2) * 0.012;
}

export function disposeObject(root: Object3D) {
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mm of mats) mm.dispose();
    }
  });
}
