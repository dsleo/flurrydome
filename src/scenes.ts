// Real winter photos for the back wall of the globe (all CC0, see THIRD_PARTY.md). Each photo is
// wrapped on the inside of the back of the glass, with its bottom edge at the snow line.
import * as THREE from 'three';

export const SCENES = ['forest', 'village', 'mountains'] as const;
export type SceneId = (typeof SCENES)[number];

const SKY_R = 0.97; // just inside the glass
const ARC = 3.0; // how far around the back the photo reaches, in radians
const TOP = 0.3; // polar angle of the photo's top edge
const BOTTOM = 2.1; // polar angle of its bottom edge, about 30 degrees below the horizon

const loader = new THREE.TextureLoader();

export function buildScene(id: SceneId): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x8fa6c4, side: THREE.BackSide, depthWrite: false });
  const geo = new THREE.SphereGeometry(SKY_R, 96, 64);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  group.add(mesh);
  loader.load(`${import.meta.env.BASE_URL}backdrops/${id}.jpg`, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    // The photo covers ARC radians around the back of the globe (-z is the middle of phi, u = 0.75)
    // and TOP..BOTTOM of the polar angle. Beyond that its edge pixels stretch, so no gap shows.
    // The negative x repeat un-mirrors the image, which is seen from inside the sphere.
    const k = (2 * Math.PI) / ARC;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(-k, Math.PI / (BOTTOM - TOP));
    tex.offset.set(0.5 + 0.75 * k, -(1 - BOTTOM / Math.PI) * tex.repeat.y);
    mat.map = tex;
    mat.color.set(0xffffff);
    mat.needsUpdate = true;
  });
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
