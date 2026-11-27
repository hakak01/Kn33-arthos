// The knee scan, and the normal 3D viewer used outside MR (phone/computer):
// one finger or mouse drag = rotate, pinch or mouse wheel = zoom, two fingers = pan.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * Load the knee scan (true scale, metres). Only the path is used; the file is never edited.
 * Returns { group, sizeM, triangles }. The group's origin is the centre of the knee.
 */
export async function loadKnee(url, onProgress) {
  const gltf = await new GLTFLoader().loadAsync(url, e => {
    if (onProgress && e.total) onProgress(e.loaded / e.total);
  });
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const centre = box.getCenter(new THREE.Vector3());
  model.position.sub(centre); // centre the knee on the group's origin
  const group = new THREE.Group();
  group.name = 'knee';
  group.add(model);
  let triangles = 0;
  model.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { group, sizeM: box.getSize(new THREE.Vector3()), triangles };
}

/** Orbit controls aimed at the knee centre. */
export function makeOrbit(camera, dom) {
  const c = new OrbitControls(camera, dom);
  c.enableDamping = true;
  c.dampingFactor = 0.12;
  c.minDistance = 0.08; // 80 mm
  c.maxDistance = 3;
  return c;
}

/** Put the camera where the whole knee fits on screen. */
export function frameKnee(camera, controls, sizeM) {
  const r = Math.max(sizeM.x, sizeM.y, sizeM.z) * 0.6;
  // use the narrower of the vertical and horizontal view angles (tall phone screens are narrow)
  const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  const dist = r / Math.sin(Math.min(halfV, halfH)) * 1.15;
  camera.position.set(dist * 0.6, dist * 0.35, dist * 0.75);
  controls.target.set(0, 0, 0);
  camera.lookAt(0, 0, 0);
  controls.update();
}
