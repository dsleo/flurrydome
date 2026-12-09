import * as THREE from 'three';

// Glass sphere radius and the usable inner radius for flakes (keeps a margin from the glass).
const FLAKE_LIMIT = 0.92;

// Height of the snow surface at (x, z): a flat level across the glass with a low dome in the middle.
// Inside the sphere, this level is at most radius sqrt(1 - SNOW_LEVEL^2) from the centre.
export const SNOW_LEVEL = -0.5;
export const SNOW_R = Math.sqrt(0.995 ** 2 - SNOW_LEVEL ** 2); // radius of the surface where it meets the glass
export function snowTop(x: number, z: number): number {
  const r = Math.hypot(x, z);
  return SNOW_LEVEL + 0.07 * Math.max(0, 1 - (r / SNOW_R) ** 2);
}

const GRAVITY = 0.06; // world units / s^2, gentle fall
const DRAG = 0.45; // velocity damping per second: 6-10 s to slow to a near stop

const vertexShader = /* glsl */ `
  attribute float aSize;
  uniform float uScale;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
  }
`;

const fragmentShader = /* glsl */ `
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    float a = smoothstep(0.5, 0.2, d);
    if (a < 0.01) discard;
    gl_FragColor = vec4(1.0, 0.99, 0.97, a * 0.95);
  }
`;

export class Snow {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly phase: Float32Array;
  private readonly settled: Uint8Array;
  private readonly sizes: Float32Array;
  private readonly uniforms = { uScale: { value: 1 } };
  private shakeTime = 0;

  constructor(count: number) {
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.phase = new Float32Array(count);
    this.settled = new Uint8Array(count);
    const sizes = new Float32Array(count);
    this.sizes = sizes;

    for (let i = 0; i < count; i++) {
      // Uniform point inside a sphere of radius FLAKE_LIMIT.
      const dir = randomUnit();
      const r = FLAKE_LIMIT * Math.cbrt(Math.random());
      this.pos[i * 3] = dir.x * r;
      this.pos[i * 3 + 1] = dir.y * r;
      this.pos[i * 3 + 2] = dir.z * r;
      this.phase[i] = Math.random() * Math.PI * 2;
      // Mostly small flakes, a few big ones. Values are world-space diameters.
      sizes[i] = 0.006 + 0.018 * Math.random() ** 3;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
  }

  // Converts world size to device pixels: pixels per world unit at distance 1.
  setPixelScale(scale: number): void {
    this.uniforms.uScale.value = scale;
  }

  // Gives every flake a random kick and wakes the settled ones.
  shake(strength: number): void {
    const n = this.phase.length;
    for (let i = 0; i < n; i++) {
      const d = randomUnit();
      const k = strength * (0.5 + Math.random());
      this.vel[i * 3] += d.x * k;
      this.vel[i * 3 + 1] += d.y * k;
      this.vel[i * 3 + 2] += d.z * k;
      this.settled[i] = 0;
    }
    this.shakeTime = 1.5;
  }

  update(dt: number, t: number): void {
    const n = this.phase.length;
    const swirl = this.shakeTime > 0 ? 0.6 : 0.12;
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    const damp = Math.exp(-DRAG * dt);

    for (let i = 0; i < n; i++) {
      if (this.settled[i]) continue;
      const ix = i * 3;
      const ph = this.phase[i];
      const size = this.sizes[i];

      // Fall, swirl, and drag.
      this.vel[ix] += Math.sin(t * 0.8 + ph) * swirl * dt;
      this.vel[ix + 2] += Math.cos(t * 0.7 + ph) * swirl * dt;
      this.vel[ix + 1] -= GRAVITY * dt;
      this.vel[ix] *= damp;
      this.vel[ix + 1] *= damp;
      this.vel[ix + 2] *= damp;

      this.pos[ix] += this.vel[ix] * dt;
      this.pos[ix + 1] += this.vel[ix + 1] * dt;
      this.pos[ix + 2] += this.vel[ix + 2] * dt;

      // Stay inside the glass: push back and reflect the outward velocity.
      const x = this.pos[ix];
      const y = this.pos[ix + 1];
      const z = this.pos[ix + 2];
      const r = Math.hypot(x, y, z);
      if (r > FLAKE_LIMIT) {
        const nx = x / r;
        const ny = y / r;
        const nz = z / r;
        this.pos[ix] = nx * FLAKE_LIMIT;
        this.pos[ix + 1] = ny * FLAKE_LIMIT;
        this.pos[ix + 2] = nz * FLAKE_LIMIT;
        const vn = this.vel[ix] * nx + this.vel[ix + 1] * ny + this.vel[ix + 2] * nz;
        if (vn > 0) {
          this.vel[ix] -= 1.4 * vn * nx;
          this.vel[ix + 1] -= 1.4 * vn * ny;
          this.vel[ix + 2] -= 1.4 * vn * nz;
        }
      }

      // Land on the snow.
      const floor = snowTop(this.pos[ix], this.pos[ix + 2]) + size * 0.5;
      if (this.pos[ix + 1] < floor) {
        this.pos[ix + 1] = floor;
        this.vel[ix] = 0;
        this.vel[ix + 1] = 0;
        this.vel[ix + 2] = 0;
        this.settled[i] = 1;
      }
    }

    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

function randomUnit(): THREE.Vector3 {
  // Rejection-free: uniform point on the sphere.
  const u = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return new THREE.Vector3(s * Math.cos(a), u, s * Math.sin(a));
}
