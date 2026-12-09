import * as THREE from 'three';
import { SNOW_LEVEL } from './snow';

export type Mode = 'figure' | 'diorama';

export interface Analysis {
  W: number;
  H: number;
  mask: Uint8Array; // 0..255, subject alpha
  depth: Uint8Array; // 0..255, larger = closer (Depth Anything convention)
  device: string;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
} // normalized 0..1

const N = 256; // grid segments per side

// Figure needs the brief's coverage range (5%–85%) AND one dominant subject: at least 60% of
// the mask must sit in its largest connected blob. Scattered cutouts (busy streets, crowds)
// fail the second test and fall back to Diorama.
export function chooseMode(a: Analysis): Mode {
  const G = 128;
  const cell = new Uint8Array(G * G);
  let on = 0;
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const x = Math.min(a.W - 1, Math.floor(((i + 0.5) / G) * a.W));
      const y = Math.min(a.H - 1, Math.floor(((j + 0.5) / G) * a.H));
      if (a.mask[y * a.W + x] > 127) {
        cell[j * G + i] = 1;
        on++;
      }
    }
  }
  const coverage = on / (G * G);
  if (coverage < 0.05 || coverage > 0.85 || on === 0) return 'diorama';

  // Bounding box of the subject must not cover most of the frame (spread-out crowds fail here).
  let bx0 = G;
  let bx1 = -1;
  let by0 = G;
  let by1 = -1;
  for (let k = 0; k < G * G; k++) {
    if (!cell[k]) continue;
    const i = k % G;
    const j = (k - i) / G;
    if (i < bx0) bx0 = i;
    if (i > bx1) bx1 = i;
    if (j < by0) by0 = j;
    if (j > by1) by1 = j;
  }
  const boxFrac = ((bx1 - bx0 + 1) * (by1 - by0 + 1)) / (G * G);
  if (boxFrac > 0.9) return 'diorama'; // subject spread across nearly the whole frame


  // Largest 4-connected blob (flood fill).
  const seen = new Uint8Array(G * G);
  let largest = 0;
  const stack: number[] = [];
  for (let s = 0; s < G * G; s++) {
    if (!cell[s] || seen[s]) continue;
    let size = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const i = p % G;
      const j = (p - i) / G;
      const nb = [i > 0 ? p - 1 : -1, i < G - 1 ? p + 1 : -1, j > 0 ? p - G : -1, j < G - 1 ? p + G : -1];
      for (const q of nb) {
        if (q >= 0 && cell[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (size > largest) largest = size;
  }
  return largest / on >= 0.6 ? 'figure' : 'diorama';
}

// Bounding box of the subject, padded by 4%. Full frame if no subject is found.
function subjectBox(a: Analysis): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < a.H; y += 2) {
    for (let x = 0; x < a.W; x += 2) {
      if (a.mask[y * a.W + x] > 127) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  const padX = (x1 - x0) * 0.04;
  const padY = (y1 - y0) * 0.04;
  return {
    x0: Math.max(0, (x0 - padX) / a.W),
    y0: Math.max(0, (y0 - padY) / a.H),
    x1: Math.min(1, (x1 + padX) / a.W),
    y1: Math.min(1, (y1 + padY) / a.H),
  };
}

// Read a W x H array at a grid point (nearest sampling) inside the crop box.
function sample(arr: Uint8Array, W: number, H: number, i: number, j: number, box: Box): number {
  const fx = box.x0 + (i / N) * (box.x1 - box.x0);
  const fy = box.y0 + (j / N) * (box.y1 - box.y0);
  const x = Math.min(W - 1, Math.round(fx * (W - 1)));
  const y = Math.min(H - 1, Math.round(fy * (H - 1)));
  return arr[y * W + x] / 255;
}

// One 3x3 box blur pass over an (N+1)^2 grid.
function blur(g: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const S = N + 1;
  const out = new Float32Array(g.length);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      let sum = 0;
      let cnt = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= S || jj >= S) continue;
          sum += g[jj * S + ii];
          cnt++;
        }
      }
      out[j * S + i] = sum / cnt;
    }
  }
  return out;
}

export interface ReliefResult {
  mesh: THREE.Mesh;
  texture: THREE.CanvasTexture;
}

// Builds a displaced grid from the photo. Figure: the cut-out subject stands on the snow.
// Diorama: the whole photo, shaped to the globe with soft edges.
export function buildRelief(photo: HTMLCanvasElement, a: Analysis, mode: Mode): ReliefResult {
  const { W, H } = a;
  const S = N + 1;
  const box: Box = mode === 'figure' ? subjectBox(a) : { x0: 0, y0: 0, x1: 1, y1: 1 };

  let h: Float32Array<ArrayBuffer> = new Float32Array(S * S);
  const m = new Float32Array(S * S);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      h[j * S + i] = sample(a.depth, W, H, i, j, box);
      m[j * S + i] = sample(a.mask, W, H, i, j, box);
    }
  }
  h = blur(blur(h)); // smooth noisy depth

  // Normalize to 0..1.
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of h) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let k = 0; k < h.length; k++) h[k] = (h[k] - lo) / Math.max(1e-6, hi - lo);

  // Direction check: "closer" must mean higher. Figure: subject should be closer than the
  // background. Diorama: no mask, so compare the centre with the border.
  let inSum = 0;
  let inN = 0;
  let outSum = 0;
  let outN = 0;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      const inside = mode === 'figure' ? m[k] > 0.5 : i > N * 0.25 && i < N * 0.75 && j > N * 0.25 && j < N * 0.75;
      if (inside) {
        inSum += h[k];
        inN++;
      } else {
        outSum += h[k];
        outN++;
      }
    }
  }
  if (inN && outN && inSum / inN < outSum / outN) {
    for (let k = 0; k < h.length; k++) h[k] = 1 - h[k];
  }

  // Plane size. Figure: subject about 0.95 tall, keep its aspect, at most 1.0 wide.
  const pxW = (box.x1 - box.x0) * W;
  const pxH = (box.y1 - box.y0) * H;
  const aspect = pxW / pxH;
  let planeW: number;
  let planeH: number;
  if (mode === 'figure') {
    planeH = 1.5;
    planeW = planeH * aspect;
    if (planeW > 1.5) {
      planeW = 1.5;
      planeH = 1.5 / aspect;
    }
  } else {
    const L = 1.6;
    planeW = aspect >= 1 ? L : L * aspect;
    planeH = aspect >= 1 ? L / aspect : L;
  }
  const yc = mode === 'figure' ? SNOW_LEVEL + 0.03 + planeH / 2 : 0.1; // figure stands on the snow pile

  // Relief: at most 25% of the subject's width. Keep the corners inside the glass (radius 0.9).
  let amp = Math.min(0.25 * planeW, 0.35);
  const halfW = planeW / 2;
  const cornerR2 = Math.max(
    halfW ** 2 + (yc + planeH / 2) ** 2,
    halfW ** 2 + (yc - planeH / 2) ** 2,
  );
  // Only the diorama's rectangle has to stay inside the glass. The figure is cut out, so its corners are empty.
  if (mode !== 'figure') amp = Math.min(amp, 2 * Math.sqrt(Math.max(0.0001, 0.81 - cornerR2)));

  // Positions and UVs.
  const pos = new Float32Array(S * S * 3);
  const uv = new Float32Array(S * S * 2);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      const u = i / N;
      const v = j / N;
      pos[k * 3] = (u - 0.5) * planeW;
      pos[k * 3 + 1] = (0.5 - v) * planeH + yc;
      pos[k * 3 + 2] = (h[k] - 0.5) * amp;
      uv[k * 2] = u;
      uv[k * 2 + 1] = 1 - v;
    }
  }

  // Triangles: skip quads that stretch across depth jumps.
  const JUMP = 0.12;
  const idx: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a0 = j * S + i;
      const b0 = a0 + 1;
      const c0 = a0 + S;
      const d0 = c0 + 1;
      const hs = [h[a0], h[b0], h[c0], h[d0]];
      if (Math.max(...hs) - Math.min(...hs) > JUMP) continue;
      idx.push(a0, c0, b0, b0, c0, d0);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();

  // Texture: the cropped photo, with alpha from the mask (figure) or a soft oval fade (diorama).
  const x0 = Math.round(box.x0 * W);
  const y0 = Math.round(box.y0 * H);
  const cw = Math.round(pxW);
  const ch = Math.round(pxH);
  const tex = document.createElement('canvas');
  tex.width = cw;
  tex.height = ch;
  const g = tex.getContext('2d')!;
  g.drawImage(photo, x0, y0, cw, ch, 0, 0, cw, ch);
  const img = g.getImageData(0, 0, cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const p = y * cw + x;
      if (mode === 'figure') {
        img.data[p * 4 + 3] = a.mask[(y0 + y) * W + (x0 + x)];
      } else {
        const nx = (x / (cw - 1)) * 2 - 1;
        const ny = (y / (ch - 1)) * 2 - 1;
        const r = Math.sqrt(nx * nx + ny * ny);
        img.data[p * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, (1.0 - r) / 0.25)));
      }
    }
  }
  g.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(tex);
  texture.colorSpace = THREE.SRGBColorSpace;

  const material =
    mode === 'figure'
      ? new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide })
      : new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1;
  if (mode === 'figure') return { mesh, texture };

  // Diorama: a flat copy of the photo behind the relief fills the holes left by removed
  // triangles, so they show photo colour rather than dark glass.
  const backing = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeH), material);
  backing.position.set(0, yc, -amp / 2 - 0.01);
  backing.renderOrder = 0;
  const group = new THREE.Group();
  group.add(backing, mesh);
  return { mesh: group as unknown as THREE.Mesh, texture };
}
