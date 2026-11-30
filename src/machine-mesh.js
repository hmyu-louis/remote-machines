import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

export function box(parent, material, x, y, z, width, height, length) {
  return mesh(parent, new THREE.BoxGeometry(width, height, length), material, x, y, z);
}

export function cylinder(parent, material, x, y, z, radius, depth, axis = 'y', sides = 12) {
  const geometry = new THREE.CylinderGeometry(radius, radius, depth, sides);
  if (axis === 'x') geometry.rotateZ(Math.PI / 2);
  if (axis === 'z') geometry.rotateX(Math.PI / 2);
  return mesh(parent, geometry, material, x, y, z);
}

// Side-profile points use [forward, up]. The extrusion spans the machine's width.
export function profile(parent, material, points, width, x = 0, y = 0, z = 0, bevel = 0) {
  const shape = new THREE.Shape();
  shape.moveTo(...points[0]);
  for (const point of points.slice(1)) shape.lineTo(...point);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    steps: 1,
  });
  geometry.translate(0, 0, -width / 2);
  geometry.rotateY(-Math.PI / 2);
  return mesh(parent, geometry, material, x, y, z);
}

export function batchStaticMeshes(parent) {
  const batches = new Map();
  for (const child of parent.children) {
    if (!child.isMesh || child.isInstancedMesh) continue;
    const objects = batches.get(child.material) ?? [];
    objects.push(child);
    batches.set(child.material, objects);
  }

  for (const [material, objects] of batches) {
    if (objects.length < 2) continue;
    const geometries = objects.map((object) => {
      object.updateMatrix();
      const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry;
      geometry.deleteAttribute('uv');
      return geometry.applyMatrix4(object.matrix);
    });
    mesh(parent, mergeGeometries(geometries), material);
    parent.remove(...objects);
    for (const geometry of geometries) geometry.dispose();
    for (const object of objects) {
      if (object.geometry.index) object.geometry.dispose();
    }
  }
}
