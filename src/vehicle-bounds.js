import { Euler, Matrix3, Matrix4, Sphere, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';

const rotation = new Matrix3();
const matrix = new Matrix4();
const angles = new Euler(0, 0, 0, 'YXZ');
const point = new Sphere();

export function setVehicleBox(box, x, y, z, width, height, length, yaw, pitch = 0, roll = 0) {
  box.center.set(x, y, z);
  box.halfSize.set(width / 2, height / 2, length / 2);
  rotation.setFromMatrix4(matrix.makeRotationFromEuler(angles.set(pitch, yaw, roll)));
  box.rotation.copy(rotation);
  return box;
}

export function boxTouchesPoint(box, position, radius) {
  point.center.copy(position);
  point.radius = radius;
  return box.intersectsSphere(point);
}

export function boxTouchesLink(box, start, end, radius, sample) {
  const steps = Math.max(1, Math.ceil(start.distanceTo(end) / radius));
  for (let i = 0; i <= steps; i++) {
    sample.lerpVectors(start, end, i / steps);
    if (boxTouchesPoint(box, sample, radius)) return true;
  }
  return false;
}
