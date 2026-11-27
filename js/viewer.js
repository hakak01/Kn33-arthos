// The knee scan, and the normal 3D viewer used outside MR (phone/computer):
// one finger or mouse drag = rotate, pinch or mouse wheel = zoom, two fingers = pan.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

// BVH = a search tree over the 40k triangles: fast tap picking and "nearest point on the bone"
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * Load the knee scan (true scale, metres). Only the path is used; the file is never edited.
 * Returns { group, model, centre, sizeM, triangles, meshes, closest(p) }.
 * "Scan frame" = the file's own coordinates = the frame of `model`. Landmarks and the registration use it.
 * In the viewer the group's origin is the centre of the knee (model shifted by -centre).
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
  const meshes = [];
  group.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert();
  model.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    g.computeBoundsTree();
    const meshToModel = new THREE.Matrix4().multiplyMatrices(toModel, o.matrixWorld); // fixed: node transforms only
    meshes.push({ mesh: o, meshToModel, modelToMesh: meshToModel.clone().invert() });
    o.userData.solidMaterial = o.material;
  });
  const v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  /** Nearest point on the scan surface to scan-frame point p ([x,y,z] metres). */
  function closest(p) {
    let best = null, bd = Infinity;
    for (const m of meshes) {
      v.fromArray(p).applyMatrix4(m.modelToMesh);
      m.mesh.geometry.boundsTree.closestPointToPoint(v, hit);
      const q = hit.point.clone().applyMatrix4(m.meshToModel), d = q.distanceTo(v.fromArray(p));
      if (d < bd) { bd = d; best = q; }
    }
    return best.toArray();
  }
  return { group, model, centre, sizeM: box.getSize(new THREE.Vector3()), triangles, meshes, closest };
}

/** Viewer pose: knee centred on the origin. */
export function kneeToViewer(knee) {
  knee.group.position.set(0, 0, 0); knee.group.quaternion.identity();
  knee.model.position.copy(knee.centre).negate(); knee.model.quaternion.identity();
}

/** Registered pose: scan frame -> room by T = { R: [9] row-major, t: [3] }. */
export function kneeToRoom(knee, T) {
  const R = T.R, m = new THREE.Matrix4().set(R[0], R[1], R[2], T.t[0], R[3], R[4], R[5], T.t[1], R[6], R[7], R[8], T.t[2], 0, 0, 0, 1);
  knee.group.position.set(0, 0, 0); knee.group.quaternion.identity();
  m.decompose(knee.model.position, knee.model.quaternion, new THREE.Vector3());
}

const seeThrough = new Map();
/** 'solid' or 'see' (see-through, so the real bone shows under it). */
export function setKneeLook(knee, look) {
  for (const { mesh } of knee.meshes) {
    if (look !== 'see') { mesh.material = mesh.userData.solidMaterial; continue; }
    if (!seeThrough.has(mesh)) {
      const mat = mesh.userData.solidMaterial.clone();
      mat.transparent = true; mat.opacity = 0.45; mat.depthWrite = false;
      seeThrough.set(mesh, mat);
    }
    mesh.material = seeThrough.get(mesh);
  }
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
