// Experiment: full 3D from one photo, in the browser. TripoSR ONNX port (MIT) run with
// ONNX Runtime Web (WebGPU, WASM fallback). Not part of the 2.5D app.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as ort from 'onnxruntime-web/webgpu';
import { marchingCubes } from 'isosurface';

// Pinned revision of cgb/triposr-onnx-webgpu (MIT). Recorded in THIRD_PARTY.md.
const BASE = 'https://huggingface.co/cgb/triposr-onnx-webgpu/resolve/6f63d20348a169e9a2f04bdd8c520816dd3200e0/';
const THRESHOLD = 25; // TripoSR's default iso-level on density
const PLANE_C = 40;
const PLANE_RES = 64;
const IMG = 512;
const BATCH = 32768;

const statusEl = document.getElementById('status') as HTMLSpanElement;
const fileEl = document.getElementById('file') as HTMLInputElement;
const resEl = document.getElementById('res') as HTMLSelectElement;
const say = (s: string) => {
  statusEl.textContent = s;
};

// ---------- three.js scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
document.getElementById('app')!.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b140f);
const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.05, 50);
camera.position.set(0, 0.3, 3.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xfff4e0, 0x3a2a1c, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(2, 3, 2);
scene.add(key);
let mesh: THREE.Mesh | null = null;
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// ---------- worker: cutout mask (reuses the app's vision worker, depth output ignored) ----------
const worker = new Worker(new URL('../../src/vision.worker.ts', import.meta.url), { type: 'module' });
function askWorker(msg: any, transfer: Transferable[] = []): Promise<any> {
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') say(`Loading cutout model ${m.label} ${m.pct}%`);
      if (m.type === 'error') reject(new Error(m.message));
      if (m.type === 'ready' || m.type === 'result') resolve(m);
    };
    worker.postMessage(msg, transfer);
  });
}
let workerReady: Promise<void> | null = null;
function ensureWorker() {
  if (!workerReady) workerReady = askWorker({ type: 'load', forceCPU: false }).then(() => undefined);
  return workerReady;
}

// ---------- ONNX sessions ----------
let triSession: ort.InferenceSession | null = null;
let decSession: ort.InferenceSession | null = null;
async function ensureSessions() {
  if (triSession && decSession) return;
  say('Loading TripoSR (about 485 MB the first time)...');
  const ep = ['webgpu', 'wasm'];
  triSession = await ort.InferenceSession.create(BASE + 'triplane_q8.onnx', {
    executionProviders: ep,
    externalData: [{ path: 'triplane_q8.onnx.data', data: BASE + 'triplane_q8.onnx.data' }],
  });
  decSession = await ort.InferenceSession.create(BASE + 'decoder.onnx', { executionProviders: ep });
}

// ---------- image prep: cut-out on mid grey, subject 85% of the frame (per the port's README) ----------
function prepare(photo: ImageBitmap, mask: Uint8Array, W: number, H: number): Float32Array {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (mask[y * W + x] > 127) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  const src = document.createElement('canvas');
  src.width = W; src.height = H;
  const sg = src.getContext('2d')!;
  sg.drawImage(photo, 0, 0, W, H);
  const img = sg.getImageData(0, 0, W, H);
  for (let i = 0; i < W * H; i++) img.data[i * 4 + 3] = mask[i];
  sg.putImageData(img, 0, 0);

  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = (0.85 * IMG) / Math.max(bw, bh);
  const out = document.createElement('canvas');
  out.width = IMG; out.height = IMG;
  const og = out.getContext('2d')!;
  og.fillStyle = 'rgb(128,128,128)';
  og.fillRect(0, 0, IMG, IMG);
  og.imageSmoothingQuality = 'high';
  og.drawImage(src, x0, y0, bw, bh, IMG / 2 - (bw * k) / 2, IMG / 2 - (bh * k) / 2, bw * k, bh * k);
  const px = og.getImageData(0, 0, IMG, IMG).data;
  const chw = new Float32Array(3 * IMG * IMG);
  for (let i = 0; i < IMG * IMG; i++) {
    chw[i] = px[i * 4] / 255;
    chw[IMG * IMG + i] = px[i * 4 + 1] / 255;
    chw[2 * IMG * IMG + i] = px[i * 4 + 2] / 255;
  }
  return chw;
}

// ---------- feature sampling: the grid_sample step that the port leaves to the caller ----------
// Triplane layout [3 planes, 40 channels, 64, 64]. Planes are xy, xz, yz. Bilinear, align_corners=false,
// zeros outside. Features are concatenated plane by plane: 3 x 40 = 120.
function sampleFeatures(tri: Float32Array, pts: Float32Array, n: number, out: Float32Array): void {
  out.fill(0, 0, n * 120);
  const R = PLANE_RES;
  const planeStride = PLANE_C * R * R;
  for (let q = 0; q < n; q++) {
    const x = pts[q * 3];
    const y = pts[q * 3 + 1];
    const z = pts[q * 3 + 2];
    const coords: [number, number][] = [[x, y], [x, z], [y, z]];
    for (let p = 0; p < 3; p++) {
      const ix = ((coords[p][0] + 1) * R - 1) / 2;
      const iy = ((coords[p][1] + 1) * R - 1) / 2;
      const ax = Math.floor(ix), ay = Math.floor(iy);
      const fx = ix - ax, fy = iy - ay;
      for (let t = 0; t < 4; t++) {
        const xx = ax + (t & 1);
        const yy = ay + (t >> 1);
        if (xx < 0 || yy < 0 || xx >= R || yy >= R) continue;
        const w = (t & 1 ? fx : 1 - fx) * (t >> 1 ? fy : 1 - fy);
        if (w === 0) continue;
        const base = p * planeStride + yy * R + xx;
        for (let c = 0; c < PLANE_C; c++) {
          out[q * 120 + p * PLANE_C + c] += w * tri[base + c * R * R];
        }
      }
    }
  }
}

// Samples and decodes points in batches. Returns density (and colour, if asked) per point.
async function evalPoints(tri: Float32Array, pts: Float32Array, n: number, wantColor: boolean) {
  const density = new Float32Array(n);
  const color = wantColor ? new Float32Array(n * 3) : null;
  const names = decSession.outputNames as string[];
  const dName = names.find((s) => /dens/i.test(s)) ?? names[0];
  const cName = names.find((s) => /col/i.test(s)) ?? names[1];
  const feats = new Float32Array(BATCH * 120);
  const chunk = new Float32Array(BATCH * 3);
  for (let s = 0; s < n; s += BATCH) {
    const m = Math.min(BATCH, n - s);
    chunk.set(pts.subarray(s * 3, (s + m) * 3));
    sampleFeatures(tri, chunk, m, feats);
    const res = await decSession.run({ [decSession.inputNames[0]]: new ort.Tensor('float32', feats, [BATCH, 120]) });
    density.set((res[dName].data as Float32Array).subarray(0, m), s);
    if (color && cName) color.set((res[cName].data as Float32Array).subarray(0, m * 3), s * 3);
  }
  return { density, color };
}

// ---------- full pipeline ----------
async function build(file: File) {
  const R = Number(resEl.value);
  const t0 = performance.now();
  await ensureWorker();
  say('Cutting out the subject...');
  const bitmap = await createImageBitmap(file);
  const r = await askWorker({ type: 'run', blob: file }, []);
  const t1 = performance.now();

  await ensureSessions();
  const t2 = performance.now();
  say('Running the image encoder...');
  const chw = prepare(bitmap, r.mask, r.W, r.H);
  const tensor = new ort.Tensor('float32', chw, [1, 3, IMG, IMG]);
  const triOut = await triSession.run({ [triSession.inputNames[0]]: tensor });
  const tri = triOut[triSession.outputNames[0]].data as Float32Array;
  const t3 = performance.now();

  // Density on the grid, [-1,1]^3, index = x + R*(y + R*z).
  say(`Sampling a ${R}^3 grid and decoding...`);
  const N = R * R * R;
  const pts = new Float32Array(N * 3);
  for (let k = 0; k < R; k++) for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const idx = i + R * (j + R * k);
    pts[idx * 3] = -1 + (2 * i) / (R - 1);
    pts[idx * 3 + 1] = -1 + (2 * j) / (R - 1);
    pts[idx * 3 + 2] = -1 + (2 * k) / (R - 1);
  }
  const { density } = await evalPoints(tri, pts, N, false);
  const t4 = performance.now();
  let dmin = Infinity, dmax = -Infinity, dsum = 0;
  for (const v of density) { if (v < dmin) dmin = v; if (v > dmax) dmax = v; dsum += v; }
  console.log('density min/mean/max', dmin, dsum / N, dmax);
  say(`Density ${dmin.toFixed(2)} .. ${dmax.toFixed(2)} (mean ${(dsum / N).toFixed(2)}). Extracting the surface...`);

  say('Extracting the surface...');
  const field = (x: number, y: number, z: number) => density[x + R * (y + R * z)] - THRESHOLD;
  // Default bounds sample at integer grid indices 0..R-1. Passing [0, R-1] gives fractional samples.
  const surf = marchingCubes([R, R, R], field);
  const verts = surf.positions as number[][];
  const cells = surf.cells as number[][];
  const t5 = performance.now();

  if (verts.length === 0) {
    say('No surface found at this threshold. Try another photo.');
    return;
  }

  // Vertex colours from the decoder, at the vertex positions.
  const vn = verts.length;
  const pos = new Float32Array(vn * 3);
  for (let v = 0; v < vn; v++) {
    const [gx, gy, gz] = verts[v];
    pos[v * 3] = -1 + (2 * gx) / (R - 1);
    pos[v * 3 + 1] = -1 + (2 * gy) / (R - 1);
    pos[v * 3 + 2] = -1 + (2 * gz) / (R - 1);
  }
  const { color } = await evalPoints(tri, pos, vn, true);

  const idx = new Uint32Array(cells.length * 3);
  cells.forEach((c, i) => idx.set(c, i * 3));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color!, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  if (mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }
  mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0 }));
  scene.add(mesh);

  const s = (a: number, b: number) => ((b - a) / 1000).toFixed(1);
  say(
    `Done. ${vn} vertices, ${cells.length} triangles. Cutout ${s(t0, t1)} s, load ${s(t1, t2)} s, encoder ${s(t2, t3)} s, grid ${s(t3, t4)} s, surface ${s(t4, t5)} s, colour ${s(t5, performance.now())} s. Drag to rotate freely.`,
  );
}

fileEl.addEventListener('change', async () => {
  const f = fileEl.files?.[0];
  if (!f) return;
  try {
    await build(f);
  } catch (err) {
    say(`Failed: ${String(err)}`);
    console.error(err);
  }
});
