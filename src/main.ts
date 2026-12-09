import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Snow, snowTop, SNOW_LEVEL, SNOW_R } from './snow';
import { STRINGS } from './strings';
import { buildRelief, type Analysis, type Mode } from './relief';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import '@fontsource/mountains-of-christmas/700.css';
import { SCENES, buildScene, disposeScene } from './scenes';

const MAX_TILT = THREE.MathUtils.degToRad(25);
const FOV = 32;
const isPhone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;

document.title = STRINGS.pageTitle;

// ---- Renderer and scene ----
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 0); // the warm backdrop is CSS, behind the canvas
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.getElementById('app')!.appendChild(renderer.domElement);
// Phones can drop the WebGL context under memory pressure. By default that is permanent and
// leaves a blank globe. Allow the browser to restore it instead.
renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault(), false);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;

// Warm key from upper left (casts the soft shadow), cool dim rim from behind, soft sky fill.
const key = new THREE.DirectionalLight(0xffd6a0, 2.6);
key.position.set(-2.5, 4.5, 3.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -2.5;
key.shadow.camera.right = 2.5;
key.shadow.camera.top = 2.5;
key.shadow.camera.bottom = -2.5;
key.shadow.camera.near = 1;
key.shadow.camera.far = 14;
key.shadow.bias = -0.0005;
key.shadow.normalBias = 0.02;
key.shadow.radius = 4;
const rimLight = new THREE.DirectionalLight(0xa9c4ff, 0.6);
rimLight.position.set(3, 2, -4);
const sky = new THREE.HemisphereLight(0xfff3e0, 0x3b2a1e, 0.35);
scene.add(key, rimLight, sky);

const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);

// Everything inside the globe tilts together.
const globe = new THREE.Group();
scene.add(globe);

// ---- Base: walnut plinth, gold bands, a red lacquer collar and a brass nameplate ----
// The nameplate text is the user's own, kept on this device.
const LABEL_KEY = 'plateText';
let plateText = localStorage.getItem(LABEL_KEY) ?? STRINGS.title;
let plateTex: THREE.CanvasTexture;
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeatX = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(repeatX, 1);
  t.anisotropy = 4;
  return t;
}
const woodTex = canvasTex(512, 128, (g) => {
  g.fillStyle = '#4a2a17';
  g.fillRect(0, 0, 512, 128);
  for (let i = 0; i < 90; i++) {
    g.strokeStyle = `rgba(${i % 2 ? '20,10,4' : '120,70,36'},${0.1 + Math.random() * 0.18})`;
    g.lineWidth = 0.6 + Math.random() * 2;
    const y = Math.random() * 128;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(170, y + Math.random() * 8 - 4, 340, y + Math.random() * 8 - 4, 512, y);
    g.stroke();
  }
}, 3);
// Red collar: deep lacquer with a gold diamond-and-dot band.
const collarTex = canvasTex(256, 64, (g) => {
  g.fillStyle = '#7d1022';
  g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#e8c068';
  for (let i = 0; i < 8; i++) {
    const x = 16 + i * 32;
    g.beginPath();
    g.moveTo(x, 20);
    g.lineTo(x + 8, 32);
    g.lineTo(x, 44);
    g.lineTo(x - 8, 32);
    g.fill();
    g.beginPath();
    g.arc(x + 16, 32, 2.2, 0, Math.PI * 2);
    g.fill();
  }
  g.fillRect(0, 12, 256, 1.5);
  g.fillRect(0, 51, 256, 1.5);
}, 3);
const wood = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.15 });
const gold = new THREE.MeshStandardMaterial({ color: 0xe0b45a, metalness: 1, roughness: 0.22, envMapIntensity: 1.8 });
const lacquer = new THREE.MeshPhysicalMaterial({ map: collarTex, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });

// The base is a little narrower than it was, so the camera can come closer to the glass.
const baseGroup = new THREE.Group();
baseGroup.scale.set(0.84, 1, 0.84);
scene.add(baseGroup);

function lathe(pts: number[][], mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 128), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  baseGroup.add(m);
  return m;
}
function ring(r: number, y: number, tube: number): void {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 20, 160), gold);
  m.rotation.x = Math.PI / 2;
  m.position.y = y;
  m.castShadow = true;
  baseGroup.add(m);
}
// Plinth: rounded foot, then a wider moulded step.
lathe([[0, -1.55], [1.2, -1.55], [1.33, -1.52], [1.38, -1.45], [1.38, -1.36], [1.32, -1.3], [1.26, -1.3], [1.26, -1.26], [0, -1.26]], wood);
// Collar: curved red shoulder up to the glass.
lathe([[1.26, -1.26], [1.24, -1.18], [1.2, -1.1], [1.12, -1.04], [0.98, -1.0], [0, -1.0]], lacquer);
ring(1.31, -1.3, 0.035);
ring(1.27, -1.26, 0.03);
ring(1.0, -1.0, 0.05); // gold collar where the glass meets the base
ring(1.1, -1.04, 0.022);
// Brass nameplate on the front of the plinth.
const plate = new THREE.Mesh(
  new THREE.PlaneGeometry(0.62, 0.17),
  new THREE.MeshStandardMaterial({ map: plateTexture(), metalness: 0.9, roughness: 0.3, envMapIntensity: 1.4 }),
);
plate.position.set(0, -1.41, 1.395);
plate.rotation.x = -0.08;
baseGroup.add(plate);
// Invisible, larger than the plate, so a finger can hit it easily.
const plateHit = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
plateHit.position.copy(plate.position);
plateHit.position.z += 0.02;
baseGroup.add(plateHit);
function drawPlate(g: CanvasRenderingContext2D): void {
  const grd = g.createLinearGradient(0, 0, 0, 96);
  grd.addColorStop(0, '#f3d98a');
  grd.addColorStop(1, '#b98a35');
  g.fillStyle = grd;
  g.fillRect(0, 0, 360, 96);
  g.strokeStyle = '#6b4a14';
  g.lineWidth = 3;
  g.strokeRect(5, 5, 350, 86);
  g.fillStyle = '#4b300c';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // Shrink long text until it fits inside the frame.
  let size = 46;
  do g.font = `700 ${size--}px 'Mountains of Christmas', serif`;
  while (g.measureText(plateText).width > 320 && size > 14);
  g.fillText(plateText, 180, 52);
}
function plateTexture(): THREE.CanvasTexture {
  plateTex = canvasTex(360, 96, drawPlate);
  // The font may not be ready on first draw: paint again once it is.
  void document.fonts.load("700 46px 'Mountains of Christmas'").then(() => redrawPlate());
  return plateTex;
}
function redrawPlate(): void {
  drawPlate((plateTex.image as HTMLCanvasElement).getContext('2d')!);
  plateTex.needsUpdate = true;
}

// Fairy lights: small glowing bulbs around the top rim of the pedestal, alternating red and gold.
const BULBS = 18;
const bulbGeo = new THREE.SphereGeometry(0.035, 16, 12);
for (let i = 0; i < BULBS; i++) {
  const a = (i / BULBS) * Math.PI * 2;
  const bulb = new THREE.Mesh(
    bulbGeo,
    new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffc54d : 0xff3b3b }),
  );
  bulb.position.set(Math.cos(a) * 1.13, -1.06, Math.sin(a) * 1.13);
  baseGroup.add(bulb);
}

// Soft floor that only shows the base's shadow.
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(12, 12),
  new THREE.ShadowMaterial({ opacity: 0.45 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -1.52;
floor.receiveShadow = true;
scene.add(floor);

// ---- Snow pile on the glass floor ----
// Drifts: soft waves that fade out at the rim so the snow meets the glass.
function moundHeight(x: number, z: number): number {
  const rim = 1 - Math.min(1, (Math.hypot(x, z) / SNOW_R) ** 4);
  const drift =
    0.02 * Math.sin(x * 7 + 0.7) * Math.cos(z * 9) +
    0.01 * Math.sin(x * 19 + z * 14) +
    0.004 * Math.sin(x * 41 - z * 37);
  return snowTop(x, z) + drift * rim;
}
const moundGeo = new THREE.CircleGeometry(SNOW_R, 256);
moundGeo.rotateX(-Math.PI / 2);
const mp = moundGeo.attributes.position;
for (let i = 0; i < mp.count; i++) mp.setY(i, moundHeight(mp.getX(i), mp.getZ(i)));
moundGeo.computeVertexNormals();
const mound = new THREE.Mesh(
  moundGeo,
  new THREE.MeshPhysicalMaterial({
    color: 0xf6faff,
    roughness: 0.92,
    metalness: 0,
    sheen: 0.8, // soft edge light, as on fresh snow
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(0xdbe7ff),
    bumpMap: snowGrainTexture(),
    bumpScale: 1.2,
  }),
);
mound.receiveShadow = true;
globe.add(mound);
// Solid snow below the surface: a cap that fills the bottom of the glass, so no empty glass or
// base shows through under the pile.
const capTheta = Math.acos(SNOW_LEVEL / 0.995);
const snowBody = new THREE.Mesh(
  new THREE.SphereGeometry(0.995, 96, 24, 0, Math.PI * 2, capTheta, Math.PI - capTheta),
  new THREE.MeshStandardMaterial({ color: 0xeaf1fb, roughness: 0.95, bumpMap: snowGrainTexture(), bumpScale: 1.2 }),
);
snowBody.receiveShadow = true;
globe.add(snowBody);
globe.add(glints(260));

// ---- Photo: empty until the user picks one ----
let photoMesh: THREE.Object3D = new THREE.Group();
globe.add(photoMesh);

// ---- Snow ----
const snow = new Snow(isPhone ? 800 : 2000);
globe.add(snow.points);

// ---- Glass ----
const glass = new THREE.Mesh(
  new THREE.SphereGeometry(1, 128, 96),
  new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.03,
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    envMapIntensity: 1.6,
  }),
);
glass.renderOrder = 10;
glass.castShadow = true;
globe.add(glass);

// Rim glow plus two soft window highlights that stay fixed in the room.
const glassOverlay = new THREE.Mesh(
  new THREE.SphereGeometry(1.003, 128, 96),
  new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: new THREE.Color(0xffe6c4) },
      uKeyDir: { value: new THREE.Vector3(-2.5, 4.5, 3.5).normalize() },
      uFillDir: { value: new THREE.Vector3(2.5, 0.8, 3.0).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vWorldPos;
      varying vec3 vWorldN;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        vN = normal;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uRimColor;
      uniform vec3 uKeyDir;
      uniform vec3 uFillDir;
      varying vec3 vN;
      varying vec3 vWorldPos;
      varying vec3 vWorldN;
      void main() {
        vec3 N = normalize(vWorldN);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 3.0) * 0.55;
        // Tight, bright glints: sharp exponents keep them small so the photo stays clean.
        float spec = pow(max(dot(reflect(-uKeyDir, N), V), 0.0), 900.0) * 1.6
                   + pow(max(dot(reflect(-uFillDir, N), V), 0.0), 500.0) * 0.4;
        // Keep only the front hemisphere so highlights don't show through the back.
        float front = smoothstep(0.0, 0.2, ndv);
        vec3 col = uRimColor * rim + vec3(1.0, 0.98, 0.94) * spec;
        gl_FragColor = vec4(col * front, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }),
);
glassOverlay.renderOrder = 11;
globe.add(glassOverlay);

// ---- Interaction ----
let tiltX = 0;
let tiltY = 0;
let velX = 0; // tilt speed in radians per ms, kept after a flick so the globe glides
let velY = 0;
let curX = 0;
let curY = 0;
let dragging = false;
let lastX = 0;
let lastY = 0;
let lastMove = 0;
let lastFlick = 0;

const canvas = renderer.domElement;
canvas.style.touchAction = 'none';
let downX = 0;
let downY = 0;
let downT = 0;
canvas.addEventListener('pointerdown', (e) => {
  downX = e.clientX;
  downY = e.clientY;
  downT = performance.now();
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  lastMove = performance.now();
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  const now = performance.now();
  const speed = Math.hypot(dx, dy) / Math.max(1, now - lastMove); // px per ms
  lastX = e.clientX;
  lastY = e.clientY;
  const dtMs = Math.max(1, now - lastMove);
  lastMove = now;
  tiltY = clamp(tiltY + dx * 0.006, -MAX_TILT, MAX_TILT);
  tiltX = clamp(tiltX + dy * 0.006, -MAX_TILT, MAX_TILT);
  velY = (dx * 0.006) / dtMs;
  velX = (dy * 0.006) / dtMs;
  if (speed > 2 && now - lastFlick > 800) {
    lastFlick = now;
    snow.shake(1.2);
  }
});
const endDrag = () => {
  dragging = false;
  // Holding still before letting go means no glide.
  if (performance.now() - lastMove > 80) {
    velX = 0;
    velY = 0;
  }
};
// A short tap on the nameplate lets the user type their own text.
const raycaster = new THREE.Raycaster();
function editPlate(): void {
  const t = prompt(STRINGS.labelPrompt, plateText); // ponytail: native prompt, no custom dialog
  if (t === null) return; // cancelled
  plateText = t.trim().slice(0, 30);
  localStorage.setItem(LABEL_KEY, plateText);
  redrawPlate();
}
canvas.addEventListener('pointerup', (e) => {
  endDrag();
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8 || performance.now() - downT > 500) return;
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  if (raycaster.intersectObject(plateHit).length) editPlate();
});
canvas.addEventListener('pointercancel', endDrag);

const hint = document.getElementById('hint')!;
document.getElementById('title')!.textContent = STRINGS.title;
hint.textContent = STRINGS.hint;

// ---- Buttons ----
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const chooseBtn = $<HTMLButtonElement>('choose');
const shakeButton = $<HTMLButtonElement>('shake');
const shareBtn = $<HTMLButtonElement>('share');
const fileInput = $<HTMLInputElement>('file');
const status = $('status');
// Icon-only buttons: the words go to aria-label and the tooltip.
for (const [b, label] of [[chooseBtn, STRINGS.choosePhoto], [shakeButton, STRINGS.shake], [shareBtn, STRINGS.share]] as const) {
  b.setAttribute('aria-label', label);
  b.title = label;
}

// ---- Landscape behind the photo ----
const sceneBtn = $<HTMLButtonElement>('scene');
let sceneIndex = -1;
let sceneGroup: THREE.Group | null = null;
function setScene(i: number): void {
  if (sceneGroup) {
    globe.remove(sceneGroup);
    disposeScene(sceneGroup);
  }
  sceneIndex = i;
  sceneGroup = buildScene(SCENES[i]);
  globe.add(sceneGroup);
  const sceneLabel = `${STRINGS.sceneButton}: ${STRINGS.sceneNames[SCENES[i]]}`;
  sceneBtn.setAttribute('aria-label', sceneLabel);
  sceneBtn.title = sceneLabel;
}
sceneBtn.addEventListener('click', () => setScene((sceneIndex + 1) % SCENES.length));
setScene(0);

chooseBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (file) void handleFile(file);
});
shakeButton.addEventListener('click', () => {
  buzz(15);
  snow.shake(1.6);
  void enableMotion();
});
shareBtn.addEventListener('click', () => void shareClip());


// Snow texture for the bump map: soft crystal bumps on mid grey.
function snowGrainTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 320; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 3 + Math.random() * 11;
    const v = 110 + Math.random() * 40;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgb(${v},${v},${v})`);
    grad.addColorStop(1, 'rgba(128,128,128,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

// Round sprite for the glints.
function discTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

// A few small sparkles on the snow surface.
function glints(count: number): THREE.Points {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * SNOW_R * 0.9;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    pos.set([x, moundHeight(x, z) + 0.006, z], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.018,
    sizeAttenuation: true,
    map: discTexture(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  return new THREE.Points(geo, mat);
}

// ---- Photo pipeline ----
let worker: Worker;
let waiter: ((m: any) => void) | null = null;
function startWorker(): void {
  worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') {
      status.textContent = STRINGS.modelProgress.replace('{label}', m.label).replace('{pct}', String(m.pct));
      return;
    }
    const w = waiter;
    waiter = null;
    w?.(m);
  };
  // If the worker dies (for example, out of memory), fail the pending request and start a fresh
  // worker, so the next photo can try again instead of waiting forever.
  worker.onerror = (e) => {
    console.error('Vision worker crashed', e);
    worker.terminate();
    const w = waiter;
    waiter = null;
    w?.({ type: 'error', message: 'worker crashed' });
    modelsReady = null;
    startWorker();
  };
}
startWorker();

// The worker answers one request at a time and the waiter is a single slot, so requests run
// strictly in order. Without this, a second upload overwrote the first one's waiter and the
// two photos' results got swapped.
let queue: Promise<unknown> = Promise.resolve();
function ask(msg: unknown, transfer: Transferable[] = []): Promise<any> {
  const p = queue.then(
    () =>
      new Promise((resolve, reject) => {
        waiter = (m) => (m.type === 'error' ? reject(new Error(m.message)) : resolve(m));
        worker.postMessage(msg, transfer);
      }),
  );
  queue = p.catch(() => undefined);
  return p;
}

let modelsReady: Promise<string> | null = null;
function ensureModels(): Promise<string> {
  if (!modelsReady) {
    // ?cpu forces the WASM path, for testing the fallback.
    // Phones always use it: WebGPU memory crashes the tab on an iPhone 14.
    const forceCPU = isPhone || new URLSearchParams(location.search).has('cpu');
    modelsReady = ask({ type: 'load', forceCPU, small: isPhone }).then((m) => m.device as string);
    modelsReady.catch(() => (modelsReady = null));
  }
  return modelsReady;
}

let lastPhoto: HTMLCanvasElement | null = null;
let lastAnalysis: Analysis | null = null;
let mode: Mode = 'figure';

async function decodeToCanvas(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); // honours EXIF rotation
  const s = Math.min(1, (isPhone ? 768 : 1024) / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

// Latest upload wins: an older upload that finishes after a newer one is dropped.
let latestUpload = 0;

async function handleFile(file: File): Promise<void> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    status.textContent = STRINGS.unsupportedFile;
    return;
  }
  const id = ++latestUpload;
  let canvas: HTMLCanvasElement;
  try {
    canvas = await decodeToCanvas(file);
  } catch {
    status.textContent = STRINGS.decodeFailed;
    return;
  }
  try {
    status.textContent = STRINGS.loadingModels;
    await ensureModels();
    status.textContent = STRINGS.processing;
    const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
    const r = await ask({ type: 'run', blob });
    if (id !== latestUpload) return; // a newer photo was chosen meanwhile
    lastPhoto = canvas;
    lastAnalysis = { W: r.W, H: r.H, mask: r.mask, depth: r.depth, device: r.device };
    mode = 'figure'; // Figure only
    applyMode();
    startClip();
  } catch (err) {
    console.error(err);
    status.textContent = STRINGS.modelFailed;
  }
}

function applyMode(): void {
  if (!lastPhoto || !lastAnalysis) return;
  const rel = buildRelief(lastPhoto, lastAnalysis, mode);
  globe.remove(photoMesh);
  // Free the previous photo's GPU memory: geometry, texture and material. Otherwise every
  // new upload leaks a full-size texture until the tab runs out of memory.
  photoMesh.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      const m = o.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
  });
  photoMesh = rel.mesh;
  globe.add(photoMesh);
}

// ---- Device motion (phones): shake the globe when the phone is jolted ----
let motionOn = false;
let lastShakeAt = 0;
// Tilt from the phone's pose: the first reading is taken as level, and the globe follows the change.
let orBeta: number | null = null;
let orGamma: number | null = null;
let orX = 0; // target tilt from the phone, radians
let orY = 0;
let oriX = 0; // smoothed copy, so sensor jitter doesn't shake the globe
let oriY = 0;
function angleDiff(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}
async function askPermission(name: 'DeviceMotionEvent' | 'DeviceOrientationEvent'): Promise<boolean> {
  const D = (window as any)[name];
  if (!D || typeof D.requestPermission !== 'function') return true;
  try {
    // iOS: must be called from a tap, which the Shake button provides.
    return (await D.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}
async function enableMotion(): Promise<void> {
  if (motionOn) return;
  motionOn = true;
  // Both requests start in the same tap, so iOS shows one prompt for motion and orientation.
  const [motion, orientation] = await Promise.all([
    askPermission('DeviceMotionEvent'),
    askPermission('DeviceOrientationEvent'),
  ]);
  if (!motion && !orientation) {
    motionOn = false;
    return;
  }
  if (motion) {
    window.addEventListener('devicemotion', (e) => {
      const a = e.accelerationIncludingGravity;
      if (!a) return;
      const g = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
      const now = performance.now();
      if (Math.abs(g - 9.81) > 12 && now - lastShakeAt > 800) {
        lastShakeAt = now;
        buzz(25);
        snow.shake(1.6);
      }
    });
  }
  if (orientation) {
    window.addEventListener('deviceorientation', (e) => {
      if (e.beta == null || e.gamma == null) return;
      orBeta ??= e.beta;
      orGamma ??= e.gamma;
      // Up to 45 degrees of phone tilt maps to about 22 degrees of globe tilt, within MAX_TILT.
      orX = THREE.MathUtils.degToRad(clamp(angleDiff(e.beta, orBeta), -45, 45) * 0.5);
      orY = THREE.MathUtils.degToRad(clamp(angleDiff(e.gamma, orGamma), -45, 45) * 0.5);
    });
  }
}

// ---- Auto GIF: after each photo, shake the snow and keep ~3 s as a GIF to share ----
const GIF_FPS = 12;
const GIF_FRAMES = 36;
let capBlend = 0; // 0 normal view, 1 level view used for GIF capture
let clip: File | null = null;
let cap: { c: HTMLCanvasElement; frames: ImageData[]; last: number; id: number } | null = null;

function startClip(): void {
  clip = null;
  shareBtn.hidden = false;
  shareBtn.disabled = true;
  shareBtn.classList.add('busy');
  const w = isPhone ? 300 : 400;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.round((w * canvas.height) / canvas.width);
  cap = { c, frames: [], last: 0, id: latestUpload };
  snow.shake(1.6);
  status.textContent = STRINGS.gifMaking;
}

// Called right after each render, while the canvas still holds the frame.
function captureFrame(now: number): void {
  if (!cap || capBlend < 0.95 || now - cap.last < 1000 / GIF_FPS) return; // wait until the view has levelled
  cap.last = now;
  const g = cap.c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(canvas, 0, 0, cap.c.width, cap.c.height);
  cap.frames.push(g.getImageData(0, 0, cap.c.width, cap.c.height));
  if (cap.frames.length >= GIF_FRAMES) {
    const done = cap;
    cap = null;
    void encodeClip(done.frames, done.id);
  }
}

async function encodeClip(frames: ImageData[], id: number): Promise<void> {
  const enc = GIFEncoder();
  for (const f of frames) {
    const pal = quantize(f.data, 128);
    enc.writeFrame(applyPalette(f.data, pal), f.width, f.height, { palette: pal, delay: 1000 / GIF_FPS });
    await new Promise((r) => setTimeout(r)); // let the page breathe between frames
  }
  enc.finish();
  if (id !== latestUpload) return; // a newer photo started its own clip
  clip = new File([enc.bytes()], 'flurrydome.gif', { type: 'image/gif' });
  shareBtn.disabled = false;
  shareBtn.classList.remove('busy');
  status.textContent = STRINGS.gifReady;
}

async function shareClip(): Promise<void> {
  if (!clip) return;
  try {
    if (navigator.canShare?.({ files: [clip] })) {
      await navigator.share({ files: [clip] });
      return;
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') return; // the user closed the share sheet
  }
  // No share sheet (desktop): download the file.
  const a = document.createElement('a');
  a.href = URL.createObjectURL(clip);
  a.download = clip.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---- Sizing ----
function resize(): void {
  // Size from the page element, not innerHeight: on iPhone Safari innerHeight changes as the
  // toolbar shows and hides, which left the canvas short and the globe sitting too high.
  const app = document.getElementById('app')!;
  const w = app.clientWidth;
  const h = app.clientHeight;
  renderer.setSize(w, h, false); // CSS sets the canvas to 100% of the page element
  const aspect = w / h;
  camera.aspect = aspect;
  // Keep the whole globe in view on narrow screens: visible half-width >= 1.0 and half-height >= 1.85.
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dist = Math.max(1.0 / (tanHalf * aspect), 1.85 / tanHalf);
  camera.position.set(0, 0.4, dist);
  camera.lookAt(0, -0.3, 0);
  camera.updateProjectionMatrix();
  const drawH = renderer.domElement.height;
  snow.setPixelScale(drawH / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))));
}
window.addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
resize();

// ---- Loop ----
const startMs = performance.now();
let lastMs = startMs;

// ?fps shows a frame-rate readout, for measuring on a real screen.
const fpsEl = new URLSearchParams(location.search).has('fps') ? document.createElement('div') : null;
if (fpsEl) {
  fpsEl.className = 'fps';
  document.body.appendChild(fpsEl);
}
let fpsFrames = 0;
let fpsSince = startMs;

function frame(): void {
  const now = performance.now();
  if (fpsEl) {
    fpsFrames++;
    if (now - fpsSince >= 1000) {
      fpsEl.textContent = `${((fpsFrames * 1000) / (now - fpsSince)).toFixed(1)} fps`;
      fpsFrames = 0;
      fpsSince = now;
    }
  }
  const dt = Math.min((now - lastMs) / 1000, 0.05);
  lastMs = now;
  const t = (now - startMs) / 1000;

  // After a flick, the globe keeps gliding and slows down.
  if (!dragging) {
    tiltY = clamp(tiltY + velY * dt * 1000, -MAX_TILT, MAX_TILT);
    tiltX = clamp(tiltX + velX * dt * 1000, -MAX_TILT, MAX_TILT);
    const decay = Math.exp(-dt * 4);
    velX *= decay;
    velY *= decay;
  }

  // Ease toward the target tilt, then add a slow idle sway, always within the limit.
  curX += (tiltX - curX) * Math.min(1, dt * 10);
  curY += (tiltY - curY) * Math.min(1, dt * 10);
  oriX += (orX - oriX) * Math.min(1, dt * 6);
  oriY += (orY - oriY) * Math.min(1, dt * 6);
  const sway = Math.sin(t * 0.4) * 0.035;
  // While the GIF is captured, keep the globe level and the camera low, so the clip doesn't show
  // the snow floor from above. The globe only turns gently side to side.
  capBlend += ((cap ? 1 : 0) - capBlend) * Math.min(1, dt * 6);
  const calm = 1 - capBlend;
  globe.rotation.set(
    clamp(curX + oriX + sway * 0.4, -MAX_TILT, MAX_TILT) * calm,
    clamp(curY + oriY + sway, -MAX_TILT, MAX_TILT) * calm + capBlend * Math.sin(t * 2.2) * 0.14,
    0,
  );
  camera.position.y = 0.4 * calm;
  camera.lookAt(0, -0.3, 0);

  snow.update(dt, t);
  renderer.render(scene, camera);
  captureFrame(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- Helpers ----
// Short vibration where supported (Android and some browsers). Silent elsewhere.
function buzz(ms: number): void {
  navigator.vibrate?.(ms);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}


