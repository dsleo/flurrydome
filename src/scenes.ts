// Painted landscapes for the back wall of the globe. Each scene is one stylised panorama, painted
// on a canvas and wrapped on an inner sphere. The horizon sits at the snow line, so the photo
// stands in front of the land rather than on top of it.
import * as THREE from 'three';

export const SCENES = ['forest', 'village', 'mountains'] as const;
export type SceneId = (typeof SCENES)[number];

const SKY_R = 0.97; // just inside the glass
const W = 2048; // equirectangular panorama: full turn around the globe
const H = 1024;
// Canvas row of the snow line (about -30 degrees latitude, where the back wall meets the floor).
const HORIZON = 700;

interface Palette {
  skyTop: string;
  skyMid: string;
  skyLow: string;
  stars: boolean;
  sun: { x: number; y: number; r: number; color: string; glow: string } | null;
  far: string;
  mid: string;
  near: string;
  farAmp: number;
  nearAmp: number;
  peaks: number;
  pines: string | null;
  cabins: boolean;
  peakSnow: boolean;
}

const PALETTES: Record<SceneId, Palette> = {
  forest: {
    skyTop: '#1b2a4a',
    skyMid: '#4f6794',
    skyLow: '#f0c3a6',
    stars: true,
    sun: { x: 1250, y: 210, r: 46, color: '#fff4d8', glow: 'rgba(255,240,200,0.35)' },
    far: '#8ea6c8',
    mid: '#587aa1',
    near: '#2f5566',
    farAmp: 230,
    nearAmp: 80,
    peaks: 11,
    pines: '#173a33',
    cabins: false,
    peakSnow: false,
  },
  village: {
    skyTop: '#0d1530',
    skyMid: '#3c3d7a',
    skyLow: '#e0907a',
    stars: true,
    sun: { x: 1480, y: 180, r: 34, color: '#fff1cf', glow: 'rgba(255,230,180,0.3)' },
    far: '#5f5f96',
    mid: '#3d4174',
    near: '#262a52',
    farAmp: 120,
    nearAmp: 40,
    peaks: 10,
    pines: '#1c3a3e',
    cabins: true,
    peakSnow: false,
  },
  mountains: {
    skyTop: '#6fa8d8',
    skyMid: '#b5d6ee',
    skyLow: '#f2f7fc',
    stars: false,
    sun: { x: 620, y: 230, r: 52, color: '#fff6dc', glow: 'rgba(255,247,220,0.45)' },
    far: '#a7bdd4',
    mid: '#7190b4',
    near: '#4a6a8f',
    farAmp: 430,
    nearAmp: 150,
    peaks: 8,
    pines: '#2e5a52',
    cabins: false,
    peakSnow: true,
  },
};

// Small seeded random, so each painting is the same every time.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A jagged ridge: peaks at even spacing, valleys between them, wrapping across the full width.
function ridgePoints(rand: () => number, peaks: number, base: number, amp: number): [number, number][] {
  const step = W / peaks;
  const pts: [number, number][] = [];
  for (let i = 0; i <= peaks; i++) {
    const px = i * step;
    const h = amp * (0.45 + rand() * 0.55);
    pts.push([px, base - h]);
    // A valley a little below the base line, between peaks.
    pts.push([px + step / 2, base - amp * 0.08 * rand()]);
  }
  return pts;
}

// Lightens (amt > 0) or darkens (amt < 0) a #rrggbb colour.
function shift(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + (amt > 0 ? (255 - v) * amt : v * amt))));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

function fillRidge(
  g: CanvasRenderingContext2D,
  pts: [number, number][],
  color: string,
  snowCaps: boolean,
  rand: () => number,
) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, H);
  pts.forEach(([x, y]) => g.lineTo(x, y));
  g.lineTo(W, H);
  g.closePath();
  g.fill();

  // Two-tone facets: the left face of each peak is shaded, the right face is lit.
  for (let i = 0; i < pts.length; i += 2) {
    const [px, py] = pts[i];
    const [lx, ly] = pts[(i - 1 + pts.length) % pts.length];
    const [rx, ry] = pts[(i + 1) % pts.length];
    g.fillStyle = shift(color, -0.14);
    g.beginPath();
    g.moveTo(lx, ly);
    g.lineTo(px, py);
    g.lineTo(px, HORIZON + 120);
    g.lineTo(lx, HORIZON + 120);
    g.closePath();
    g.fill();
    g.fillStyle = shift(color, 0.1);
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(rx, ry);
    g.lineTo(rx, HORIZON + 120);
    g.lineTo(px, HORIZON + 120);
    g.closePath();
    g.fill();
  }

  if (!snowCaps) return;
  // Snow caps: a white cap on each high peak, with a ragged lower edge.
  g.fillStyle = '#f4f8ff';
  for (let i = 0; i < pts.length; i += 2) {
    const [px, py] = pts[i];
    const left = pts[(i - 1 + pts.length) % pts.length];
    const right = pts[(i + 1) % pts.length];
    if (HORIZON - py < 150) continue;
    const t = 0.32;
    const lx = px + (left[0] - px) * t;
    const ly = py + (left[1] - py) * t;
    const rx = px + (right[0] - px) * t;
    const ry = py + (right[1] - py) * t;
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(lx, ly);
    g.lineTo(px - 6 + rand() * 12, ly + 10 + rand() * 8); // ragged edge
    g.lineTo(rx, ry);
    g.closePath();
    g.fill();
  }
}

function pine(g: CanvasRenderingContext2D, x: number, base: number, h: number, color: string, rand: () => number) {
  g.fillStyle = color;
  for (let t = 0; t < 3; t++) {
    const tierY = base - h * (0.22 + t * 0.26);
    const tierW = h * (0.34 - t * 0.08);
    g.beginPath();
    g.moveTo(x, tierY - h * 0.42);
    g.lineTo(x - tierW, tierY);
    g.lineTo(x + tierW, tierY);
    g.closePath();
    g.fill();
  }
  g.fillRect(x - h * 0.03, base - h * 0.08, h * 0.06, h * 0.1);
  // A little snow on the top tier, most of the time.
  if (rand() > 0.3) {
    g.fillStyle = 'rgba(244,248,255,0.9)';
    g.beginPath();
    g.moveTo(x, base - h * 0.84);
    g.lineTo(x - h * 0.1, base - h * 0.7);
    g.lineTo(x + h * 0.1, base - h * 0.7);
    g.closePath();
    g.fill();
  }
}

function cabin(g: CanvasRenderingContext2D, x: number, base: number, s: number) {
  g.fillStyle = '#4e3426';
  g.fillRect(x - s / 2, base - s * 0.6, s, s * 0.6);
  g.fillStyle = '#8a3b3b';
  g.beginPath();
  g.moveTo(x - s * 0.6, base - s * 0.6);
  g.lineTo(x, base - s * 1.0);
  g.lineTo(x + s * 0.6, base - s * 0.6);
  g.closePath();
  g.fill();
  g.fillStyle = '#ffcf6b';
  g.fillRect(x - s * 0.1, base - s * 0.42, s * 0.2, s * 0.2);
  // A warm glow on the snow.
  const glow = g.createRadialGradient(x, base, 0, x, base, s * 1.2);
  glow.addColorStop(0, 'rgba(255,205,110,0.35)');
  glow.addColorStop(1, 'rgba(255,205,110,0)');
  g.fillStyle = glow;
  g.fillRect(x - s * 1.2, base - s * 1.2, s * 2.4, s * 2.4);
}

function paint(id: SceneId): HTMLCanvasElement {
  const P = PALETTES[id];
  const rand = rng(id === 'forest' ? 11 : id === 'village' ? 23 : 37);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;

  // Sky
  const sky = g.createLinearGradient(0, 0, 0, HORIZON + 40);
  sky.addColorStop(0, P.skyTop);
  sky.addColorStop(0.6, P.skyMid);
  sky.addColorStop(1, P.skyLow);
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  if (P.stars) {
    for (let i = 0; i < 260; i++) {
      const y = rand() * HORIZON * 0.6;
      g.fillStyle = `rgba(255,255,255,${0.3 + rand() * 0.6})`;
      g.fillRect(rand() * W, y, 2, 2);
    }
  }
  if (P.sun) {
    const s = P.sun;
    const glow = g.createRadialGradient(s.x, s.y, s.r, s.x, s.y, s.r * 4);
    glow.addColorStop(0, s.glow);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow;
    g.fillRect(s.x - s.r * 4, s.y - s.r * 4, s.r * 8, s.r * 8);
    g.fillStyle = s.color;
    g.beginPath();
    g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    g.fill();
  }

  // Layers, far to near. Each layer is a jagged ridge.
  const farPts = ridgePoints(rand, P.peaks, HORIZON - 40, P.farAmp);
  fillRidge(g, farPts, P.far, P.peakSnow, rand);
  const midPts = ridgePoints(rand, Math.round(P.peaks * 1.6), HORIZON - 10, P.farAmp * 0.55);
  fillRidge(g, midPts, P.mid, false, rand);
  const nearPts = ridgePoints(rand, Math.round(P.peaks * 2.4), HORIZON + 10, P.nearAmp);
  fillRidge(g, nearPts, P.near, false, rand);

  // Trees along the near ridge.
  if (P.pines) {
    for (let x = 30; x < W; x += 58 + rand() * 40) {
      pine(g, x, HORIZON + 22, 70 + rand() * 60, P.pines, rand);
    }
  }
  if (P.cabins) {
    cabin(g, 900, HORIZON + 20, 120);
    cabin(g, 1040, HORIZON + 26, 92);
    cabin(g, 780, HORIZON + 30, 84);
  }

  // Snow field under the horizon, so the back wall meets the floor without a seam.
  const field = g.createLinearGradient(0, HORIZON + 10, 0, H);
  field.addColorStop(0, '#eef4fc');
  field.addColorStop(1, '#f7fbff');
  g.fillStyle = field;
  g.fillRect(0, HORIZON + 10, W, H - HORIZON);
  return c;
}

function panorama(id: SceneId): THREE.Mesh {
  const tex = new THREE.CanvasTexture(paint(id));
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_R, 96, 64), mat);
  mesh.renderOrder = -1;
  return mesh;
}

export function buildScene(id: SceneId): THREE.Group {
  const group = new THREE.Group();
  group.add(panorama(id));
  return group;
}

// Frees GPU memory for a scene that is being replaced.
export function disposeScene(group: THREE.Group): void {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      const m = o.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
  });
}
