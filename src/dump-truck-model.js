import * as THREE from 'three';
import { DUMP_TRUCK as g, tailgateAngle } from './dump-truck.js';
import { batchStaticMeshes, box, cylinder, mesh, profile } from './machine-mesh.js';

function buildWheel(parent, m, side, axle) {
  const steering = new THREE.Group();
  steering.position.set(side * g.wheelX, g.wheelRadius, axle);
  const wheel = new THREE.Group();
  wheel.name = axle === g.frontAxle ? 'Front wheel' : 'Rear wheel';
  steering.add(wheel);
  parent.add(steering);

  cylinder(wheel, m.rubber, 0, 0, 0, 0.416, 0.37, 'x', 24);
  cylinder(wheel, m.tireSide, side * 0.177, 0, 0, 0.382, 0.026, 'x', 24);
  cylinder(wheel, m.chassis, side * 0.198, 0, 0, 0.275, 0.034, 'x', 20);
  cylinder(wheel, m.steel, side * 0.218, 0, 0, 0.225, 0.022, 'x', 18);
  cylinder(wheel, m.chassis, side * 0.233, 0, 0, 0.134, 0.034, 'x', 14);
  cylinder(wheel, m.amber, side * 0.257, 0, 0, 0.075, 0.030, 'x', 12);
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    cylinder(wheel, m.rod, side * 0.236, 0.175 * Math.cos(angle), 0.175 * Math.sin(angle),
      0.016, 0.023, 'x', 6);
  }
  for (let i = 0; i < 26; i++) {
    for (const offset of [-1, 1]) {
      const angle = (i + offset * 0.16) * 2 * Math.PI / 26;
      const tread = box(wheel, m.tireSide, offset * 0.103, 0.415 * Math.cos(angle), 0.415 * Math.sin(angle),
        0.178, 0.052, 0.072);
      tread.rotation.set(angle, offset * 0.28, 0, 'XYZ');
    }
  }
  batchStaticMeshes(wheel);
  return { steering, wheel };
}

function buildChassis(root, m) {
  for (const x of [-0.49, 0.49]) {
    box(root, m.chassis, x, 0.66, -0.03, 0.16, 0.28, 4.27);
    box(root, m.steel, x, 0.83, -0.81, 0.11, 0.06, 2.66);
  }
  for (const z of [g.frontAxle, g.rearAxle, g.tandemAxle]) {
    cylinder(root, m.chassis, 0, g.wheelRadius, z, 0.095, 1.58, 'x');
    cylinder(root, m.steel, 0, g.wheelRadius, z, 0.16, 0.32, 'x');
  }
  box(root, m.chassis, 0, 0.64, 2.21, 1.97, 0.25, 0.21);
  box(root, m.steel, 0, 0.53, -2.23, 1.92, 0.22, 0.13);
  box(root, m.amber, 0, 0.82, 2.23, 1.92, 0.07, 0.14);
  box(root, m.chassis, 0, 0.90, 0.64, 1.80, 0.17, 0.35);
  for (const sign of [-1, 1]) {
    for (const z of [0.15, -0.17]) {
      box(root, m.steel, sign * 0.83, 0.56, z, 0.32, 0.13, 0.30);
      box(root, m.chassis, sign * 0.87, 0.645, z, 0.26, 0.055, 0.22);
    }
    box(root, m.chassis, sign * 0.87, 0.38, -2.27, 0.34, 0.33, 0.045);
    box(root, m.red, sign * 0.80, 0.63, -2.306, 0.22, 0.094, 0.025);
  }
}

function buildNose(root, m) {
  profile(root, m.amber, [[0.62, 0.94], [0.62, 1.54], [0.88, 1.84], [1.55, 1.84],
    [1.73, 1.59], [2.12, 1.52], [2.20, 1.34], [2.20, 0.94]], 1.68, 0, 0, 0, 0.035);
  box(root, m.steel, 0, 1.17, 2.217, 1.14, 0.33, 0.045);
  for (let i = 0; i < 6; i++) {
    box(root, m.chassis, 0, 1.04 + i * 0.051, 2.246, 1.03, 0.027, 0.035);
  }
  for (const sign of [-1, 1]) {
    const x = sign * 0.86;
    // Put the gasket and glazing on separate planes outside the beveled cab.
    profile(root, m.chassis, [[0.73, 1.47], [0.90, 1.79], [1.49, 1.79], [1.66, 1.58],
      [1.57, 1.47]], 0.022, sign * 0.879);
    profile(root, m.glass, [[0.755, 1.489], [0.913, 1.768], [1.48, 1.768], [1.635, 1.579],
      [1.56, 1.489]], 0.008, sign * 0.892);
    box(root, m.darkAmber, sign * 0.85, 1.29, 1.18, 0.075, 0.31, 0.68);
    box(root, m.amber, x, 0.89, 1.46, 0.35, 0.10, 1.01);
    box(root, m.chassis, sign * 0.73, 1.37, 2.194, 0.28, 0.24, 0.105);
    box(root, m.lamp, sign * 0.73, 1.39, 2.253, 0.213, 0.11, 0.024);
    box(root, m.red, x, 1.30, 1.91, 0.040, 0.058, 0.096);
    for (let k = 0; k < 5; k++) {
      box(root, m.chassis, sign * 0.898, 1.29, 0.96 + k * 0.09, 0.018, 0.136, 0.035);
    }
    cylinder(root, m.steel, sign * 0.92, 1.55, 0.70, 0.025, 0.49);
    box(root, m.steel, sign * 0.92, 1.79, 1.07, 0.043, 0.043, 0.77);
  }
  cylinder(root, m.chassis, -0.63, 1.96, 0.85, 0.055, 0.40);
  cylinder(root, m.rod, -0.63, 2.14, 0.85, 0.074, 0.04);
  cylinder(root, m.darkAmber, 0.57, 1.89, 0.98, 0.077, 0.064);
  mesh(root, new THREE.SphereGeometry(0.068, 12, 8), m.lamp, 0.57, 1.94, 0.98);
}

function buildBed(bed, m) {
  const { bedLength: length, bedWall: wall, bedHalfWidth: halfWidth } = g;
  box(bed, m.bed, 0, -0.055, length / 2, 1.98, 0.11, length);
  box(bed, m.liner, 0, 0.002, length / 2, 2 * halfWidth, 0.018, length - 0.10);
  box(bed, m.bed, 0, wall / 2, length - 0.048, 1.94, wall, 0.10);
  box(bed, m.darkAmber, 0, wall - 0.026, length - 0.04, 2.06, 0.092, 0.17);
  for (const sign of [-1, 1]) {
    const x = sign * (halfWidth + 0.046);
    profile(bed, m.amber, [[0, 0.013], [0, wall], [length, wall], [length, 0.15],
      [length - 0.26, 0.013]], 0.092, x);
    box(bed, m.liner, sign * (halfWidth - 0.012), 0.24, length / 2, 0.026, 0.45, length - 0.13);
    box(bed, m.darkAmber, x, 0.016, length / 2, 0.14, 0.075, length);
    box(bed, m.darkAmber, x, wall + 0.008, length / 2, 0.15, 0.082, length + 0.04);
    for (const z of [0.17, 0.70, 1.26, 1.82, 2.38, 2.77]) {
      const rib = box(bed, m.darkAmber, sign * 1.01, 0.285, z, 0.075, 0.50, 0.09);
      rib.rotation.x = -0.12;
    }
    for (const z of [0.40, 1.44, 2.56]) {
      box(bed, m.white, sign * 1.036, 0.103, z, 0.02, 0.038, 0.22);
    }
    cylinder(bed, m.steel, sign * 0.87, -0.096, 0.056, 0.093, 0.24, 'x');
  }
  const gate = new THREE.Group();
  gate.name = 'Tailgate';
  gate.position.set(0, wall, 0);
  bed.add(gate);
  box(gate, m.bed, 0, -wall / 2, 0, 1.82, wall, 0.085);
  for (const y of [-0.07, -0.29, -0.51]) {
    box(gate, m.darkAmber, 0, y, -0.049, 1.79, 0.063, 0.077);
  }
  for (const x of [-0.68, -0.23, 0.23, 0.68]) {
    const stripe = box(gate, m.white, x, -0.475, -0.093, 0.18, 0.038, 0.02);
    stripe.rotation.z = x < 0 ? 0.34 : -0.34;
  }
  batchStaticMeshes(gate);
  return gate;
}

function buildLoad(bed, m) {
  const load = new THREE.Group();
  load.position.z = g.bedLength / 2;
  bed.add(load);
  for (const [x, z, sx, sy, sz] of [
    [0, -0.46, 0.82, 0.52, 0.9], [-0.16, 0.22, 0.69, 0.43, 0.71],
    [0.23, 0.65, 0.61, 0.32, 0.75], [0.27, -0.78, 0.54, 0.37, 0.59],
  ]) {
    const geometry = new THREE.IcosahedronGeometry(1, 2);
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) positions.setY(i, Math.max(positions.getY(i), 0));
    geometry.computeVertexNormals();
    const mound = mesh(load, geometry, m.soil, x, 0.015, z);
    mound.scale.set(sx, sy, sz);
    mound.rotation.y = z * 5;
  }
  batchStaticMeshes(load);
  return load;
}

export function createDumpTruckModel() {
  const material = (color, roughness = 0.75, metalness = 0.18) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const m = {
    amber: material(0xd99535), darkAmber: material(0xa36a2d), chassis: material(0x28323a),
    steel: material(0x606e76), rod: material(0xc4cbd0, 0.32, 0.56),
    bed: material(0x4c565b), liner: material(0x393f40),
    rubber: material(0x20262a, 0.96), tireSide: material(0x303639, 0.92),
    soil: new THREE.MeshStandardMaterial({ color: 0x88613d, roughness: 1, flatShading: true }),
    glass: material(0x2c454f, 0.27, 0.24), lens: material(0x326a6f, 0.3),
    lamp: material(0xffcf81), red: material(0xd94e35),
    white: material(0xe7d7b6),
  };
  const root = new THREE.Group();
  root.name = 'R-02 Dump Truck';
  const bed = new THREE.Group();
  bed.name = 'Dump bed pivot';
  bed.position.set(0, g.hingeY, g.hingeZ);
  root.add(bed);
  buildChassis(root, m);
  buildNose(root, m);
  const gate = buildBed(bed, m);
  const load = buildLoad(bed, m);

  function cameraPod(name, x, y, z, yaw) {
    const pod = new THREE.Group();
    pod.position.set(x, y, z);
    pod.rotation.y = yaw;
    root.add(pod);
    box(pod, m.chassis, 0, -0.12, -0.045, 0.14, 0.26, 0.15);
    box(pod, m.amber, 0, 0, 0, 0.22, 0.17, 0.23);
    cylinder(pod, m.lens, 0, 0, 0.121, 0.059, 0.036, 'z');
    const mount = new THREE.Object3D();
    mount.name = name;
    mount.position.z = 0.155;
    pod.add(mount);
    return mount;
  }

  const cameraMounts = {
    nose: cameraPod('Forward drive camera', 0.25, 2.04, 1.45, 0),
    bed: cameraPod('Bed camera', -0.42, 2.13, 0.93, Math.PI),
    rear: cameraPod('Reversing camera', 0, 0.78, -2.25, Math.PI),
  };
  batchStaticMeshes(root);
  batchStaticMeshes(bed);

  const wheels = [];
  for (const sign of [-1, 1]) {
    for (const z of [g.frontAxle, g.rearAxle, g.tandemAxle]) {
      wheels.push({ ...buildWheel(root, m, sign, z), sign, front: z === g.frontAxle });
    }
  }

  const hydraulics = [-0.34, 0.34].map((x) => ({
    base: new THREE.Vector3(x, 0.55, -0.68),
    pin: new THREE.Vector3(x, -0.17, 2.22),
    barrel: cylinder(root, m.chassis, 0, 0, 0, 0.10, 1),
    rod: cylinder(root, m.rod, 0, 0, 0, 0.052, 1),
  }));
  const end = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const axisX = new THREE.Vector3(1, 0, 0);
  const axisY = new THREE.Vector3(0, 1, 0);

  function setPose(pose) {
    root.position.set(pose.x, pose.y, pose.z);
    root.rotation.set(-pose.pitch, -pose.yaw, -pose.roll, 'YXZ');
    bed.rotation.x = -pose.bed;
    gate.rotation.x = tailgateAngle(pose.bed);
    load.visible = pose.fill > 0;
    const size = Math.cbrt(pose.fill);
    load.scale.set(size, size, size);
    load.position.z = g.bedLength * (0.50 - 0.32 * (pose.bed / g.maxTip));
    for (const { wheel, steering, sign, front } of wheels) {
      if (front) steering.rotation.y = -pose.steer;
      wheel.rotation.x = (sign === 1 ? pose.leftTravel : pose.rightTravel) / g.wheelRadius;
    }
    for (const { base, pin, barrel, rod } of hydraulics) {
      end.copy(pin).applyAxisAngle(axisX, -pose.bed).add(bed.position);
      direction.subVectors(end, base);
      const length = direction.length();
      const caseLength = Math.min(0.73, length);
      direction.divideScalar(length);
      barrel.quaternion.setFromUnitVectors(axisY, direction);
      rod.quaternion.copy(barrel.quaternion);
      barrel.position.copy(base).addScaledVector(direction, caseLength / 2);
      barrel.scale.y = caseLength;
      rod.position.copy(base).lerp(end, 0.5);
      rod.scale.y = length;
    }
  }

  return { root, cameraMounts, setPose };
}
