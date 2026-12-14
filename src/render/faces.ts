// Procedural faces drawn onto a canvas and wrapped around the front of the head.
// Each catalog face references one of these recipes by name.

import { CanvasTexture, SRGBColorSpace } from 'three';

type Ctx = CanvasRenderingContext2D;
const S = 256;
const INK = '#16121c';

function eye(c: Ctx, x: number, y: number, r: number, color = INK) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, r * 0.8, r, 0, 0, Math.PI * 2);
  c.fill();
}

function line(c: Ctx, pts: [number, number][], w = 9, color = INK) {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i]![0], pts[i]![1]);
  c.stroke();
}

function arc(c: Ctx, x: number, y: number, r: number, a0: number, a1: number, w = 9, color = INK) {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.lineCap = 'round';
  c.beginPath();
  c.arc(x, y, r, a0, a1);
  c.stroke();
}

function star(c: Ctx, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

const L = 96, R = 160, EY = 112, MY = 168;

export const FACE_RECIPES: Record<string, (c: Ctx) => void> = {
  determined(c) {
    eye(c, L, EY, 11);
    eye(c, R, EY, 11);
    line(c, [[L - 24, EY - 30], [L + 18, EY - 18]], 10);
    line(c, [[R + 24, EY - 30], [R - 18, EY - 18]], 10);
    line(c, [[112, MY], [146, MY - 3]], 8);
  },
  grin(c) {
    eye(c, L, EY, 11);
    eye(c, R, EY, 11);
    arc(c, 128, MY - 22, 34, 0.2 * Math.PI, 0.8 * Math.PI, 8);
  },
  shocked(c) {
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(L, EY, 20, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(R, EY, 20, 0, Math.PI * 2); c.fill();
    eye(c, L, EY, 8);
    eye(c, R, EY, 8);
    c.fillStyle = INK;
    c.beginPath(); c.ellipse(128, MY + 2, 13, 18, 0, 0, Math.PI * 2); c.fill();
    line(c, [[L - 20, EY - 38], [L + 16, EY - 42]], 8);
    line(c, [[R + 20, EY - 38], [R - 16, EY - 42]], 8);
  },
  sleepy(c) {
    arc(c, L, EY - 6, 16, 0.15 * Math.PI, 0.85 * Math.PI, 8);
    arc(c, R, EY - 6, 16, 0.15 * Math.PI, 0.85 * Math.PI, 8);
    c.fillStyle = INK;
    c.beginPath(); c.ellipse(128, MY, 10, 7, 0, 0, Math.PI * 2); c.fill();
    c.font = 'bold 34px sans-serif';
    c.fillText('z', 186, 70);
    c.font = 'bold 24px sans-serif';
    c.fillText('z', 210, 46);
  },
  smug(c) {
    line(c, [[L - 18, EY], [L + 18, EY]], 9);
    line(c, [[R - 18, EY], [R + 18, EY]], 9);
    line(c, [[L - 20, EY - 22], [L + 16, EY - 26]], 8);
    line(c, [[R - 16, EY - 34], [R + 20, EY - 24]], 8);
    line(c, [[104, MY], [130, MY + 2], [154, MY - 12]], 8);
  },
  derp(c) {
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(L, EY, 22, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(R, EY + 6, 15, 0, Math.PI * 2); c.fill();
    eye(c, L - 8, EY - 8, 9);
    eye(c, R + 6, EY + 12, 7);
    arc(c, 128, MY - 16, 26, 0.1 * Math.PI, 0.9 * Math.PI, 8);
    c.fillStyle = '#ff7aa8';
    c.beginPath(); c.ellipse(140, MY + 12, 10, 12, 0, 0, Math.PI * 2); c.fill();
  },
  stoic(c) {
    c.fillStyle = INK;
    c.fillRect(L - 18, EY - 5, 36, 10);
    c.fillRect(R - 18, EY - 5, 36, 10);
    c.fillRect(L - 22, EY - 26, 44, 9);
    c.fillRect(R - 22, EY - 26, 44, 9);
    c.fillRect(106, MY - 4, 44, 8);
  },
  cat(c) {
    arc(c, L, EY + 6, 13, 1.1 * Math.PI, 1.9 * Math.PI, 8);
    arc(c, R, EY + 6, 13, 1.1 * Math.PI, 1.9 * Math.PI, 8);
    arc(c, 116, MY - 6, 12, 0, Math.PI, 7);
    arc(c, 140, MY - 6, 12, 0, Math.PI, 7);
    line(c, [[40, MY - 20], [86, MY - 12]], 5);
    line(c, [[40, MY - 2], [86, MY - 4]], 5);
    line(c, [[216, MY - 20], [170, MY - 12]], 5);
    line(c, [[216, MY - 2], [170, MY - 4]], 5);
    c.fillStyle = '#ff8fb5';
    c.beginPath(); c.moveTo(120, MY - 22); c.lineTo(136, MY - 22); c.lineTo(128, MY - 12); c.fill();
  },
  cyclops(c) {
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(128, EY, 34, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#2b83ff';
    c.beginPath(); c.arc(128, EY + 2, 18, 0, Math.PI * 2); c.fill();
    eye(c, 128, EY + 2, 9);
    line(c, [[90, EY - 46], [166, EY - 40]], 10);
    line(c, [[110, MY + 6], [146, MY + 6]], 8);
  },
  visor(c) {
    const g = c.createLinearGradient(40, 0, 216, 0);
    g.addColorStop(0, 'rgba(61,242,255,0.2)');
    g.addColorStop(0.5, 'rgba(61,242,255,1)');
    g.addColorStop(1, 'rgba(61,242,255,0.2)');
    c.fillStyle = '#0b0f1c';
    c.fillRect(36, EY - 24, 184, 46);
    c.fillStyle = g;
    c.fillRect(46, EY - 8, 164, 14);
    line(c, [[116, MY + 4], [140, MY + 4]], 7);
  },
  stars(c) {
    star(c, L, EY, 24, '#ffd23f');
    star(c, R, EY, 24, '#ffd23f');
    arc(c, 128, MY - 22, 30, 0.15 * Math.PI, 0.85 * Math.PI, 8);
  },
  skull(c) {
    c.fillStyle = 'rgba(245,245,240,0.95)';
    c.beginPath(); c.ellipse(128, 128, 96, 100, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = INK;
    c.beginPath(); c.ellipse(L, EY, 26, 22, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(R, EY, 26, 22, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.moveTo(128, 136); c.lineTo(118, 154); c.lineTo(138, 154); c.fill();
    for (let i = 0; i < 6; i++) c.fillRect(92 + i * 13, 176, 8, 18);
  },
};

const cache = new Map<string, CanvasTexture>();

export function drawFace(c: Ctx, recipe: string) {
  c.clearRect(0, 0, S, S);
  (FACE_RECIPES[recipe] ?? FACE_RECIPES.determined!)(c);
}

/** Shared (cached) texture for a face recipe. Do not dispose. */
export function faceTexture(recipe: string): CanvasTexture {
  const hit = cache.get(recipe);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d')!;
  drawFace(c, recipe);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  cache.set(recipe, tex);
  return tex;
}

/** Small preview image for shop cards. */
export function faceDataUrl(recipe: string, bg: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d')!;
  c.fillStyle = bg;
  c.beginPath();
  c.arc(128, 128, 124, 0, Math.PI * 2);
  c.fill();
  (FACE_RECIPES[recipe] ?? FACE_RECIPES.determined!)(c);
  return canvas.toDataURL();
}
