import * as THREE from 'three';
import { batchStaticMeshes, box, cylinder, mesh, profile } from './machine-mesh.js';

export const EXCAVATOR_GEOMETRY = Object.freeze({
  trackWidth: 2.36,
  trackLength: 3.18,
  trackContactX: 0.92,
  trackContactZ: 1.15,
  boomPivot: Object.freeze({ x: 0, y: 1.40, z: 0.53 }),
  boomLength: 2.55,
  stickLength: 1.91,
  bucketWidth: 0.93,
  bucketProfile: Object.freeze([
    [-0.14, -0.13], [-0.168, 0.022], [-0.086, 0.202], [0.068, 0.311],
    [0.237, 0.32], [0.420, 0.251], [0.589, 0.108], [0.701, -0.041], [0.75, -0.106],
  ]),
  bucketTip: Object.freeze({ x: 0, y: -0.11, z: 0.80 }),
  bucketOpening: Object.freeze({ x: 0, y: -0.928, z: 0.371 }),
  cameraMount: Object.freeze({ x: 0.88, y: 2.26, z: 0.56 }),
  cameraMounts: Object.freeze({
    mast: Object.freeze({ x: 0.88, y: 2.26, z: 0.56 }),
    stick: Object.freeze({ x: -0.21, y: -0.14, z: 0.62 }),
    right: Object.freeze({ x: -0.96, y: 1.66, z: 0.44 }),
    rear: Object.freeze({ x: 0, y: 1.68, z: -1.69 }),
  }),
});

const TRACK_RADIUS = 0.355;
const TRACK_CENTER_Y = 0.425;
const TRACK_AXLE_Z = 1.17;
const TRACK_STRAIGHT = TRACK_AXLE_Z * 2;
const TRACK_TURN = Math.PI * TRACK_RADIUS;
const TRACK_LOOP = 2 * (TRACK_STRAIGHT + TRACK_TURN);
const TRACK_SHOES = 41;
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

function materials() {
  const surface = (color, roughness = 0.73, metalness = 0.12) => (
    new THREE.MeshStandardMaterial({ color, roughness, metalness })
  );

  return {
    amber: surface(0xd99535),
    amberBright: surface(0xf4bc57),
    amberShadow: surface(0x966235),
    chassis: surface(0x28323a),
    track: surface(0x27313b, 0.91),
    cleat: surface(0x45525b, 0.84),
    rubber: surface(0x1c2228, 0.95),
    steel: surface(0x64727a, 0.57, 0.42),
    rod: surface(0xc4cbd0, 0.32, 0.56),
    bucket: surface(0x46535c, 0.72, 0.32),
    bucketInner: surface(0x343d42, 0.82, 0.21),
    tooth: surface(0x8d999d, 0.66, 0.42),
    outline: surface(0x141e27, 0.78),
    white: surface(0xdce4d8, 0.85, 0.02),
    lens: new THREE.MeshStandardMaterial({
      color: 0x326a6f, emissive: 0x0f3237, emissiveIntensity: 0.7,
      roughness: 0.27, metalness: 0.35,
    }),
    lamp: new THREE.MeshStandardMaterial({
      color: 0xffe0a0, emissive: 0xf5a94c, emissiveIntensity: 0.32, roughness: 0.47,
    }),
    dirt: surface(0x89633e, 1, 0),
    darkDirt: surface(0x684b33, 1, 0),
    lightDirt: surface(0xa37b50, 1, 0),
  };
}

function tube(parent, material, points, radius = 0.021) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
  return mesh(parent, new THREE.TubeGeometry(curve, 14, radius, 5, false), material);
}

function buildTrack(chassis, m, x) {
  const side = Math.sign(x);
  const belt = [
    [-1.49, 0.32], [-1.50, 0.55], [-1.38, 0.69], [-1.13, 0.74],
    [1.13, 0.74], [1.37, 0.68], [1.49, 0.53], [1.49, 0.29],
    [1.38, 0.17], [1.16, 0.12], [-1.17, 0.12], [-1.40, 0.19],
  ];
  profile(chassis, m.rubber, belt, 0.41, x, 0, 0, 0.018);
  profile(chassis, m.chassis, [
    [-1.15, 0.23], [-1.25, 0.41], [-1.12, 0.64],
    [1.12, 0.64], [1.26, 0.38], [1.13, 0.22],
  ], 0.12, x + side * 0.19, 0, 0, 0.026);

  for (const z of [-1.16, -0.72, -0.36, 0, 0.36, 0.72, 1.16]) {
    const sprocket = Math.abs(z) > 1;
    const y = sprocket ? 0.43 : 0.31;
    const radius = sprocket ? 0.282 : 0.172;
    cylinder(chassis, m.track, x + side * 0.212, y, z, radius, 0.073, 'x', 14);
    cylinder(chassis, m.steel, x + side * 0.255, y, z, radius * 0.76, 0.036, 'x', 14);
    cylinder(chassis, m.chassis, x + side * 0.282, y, z, radius * 0.52, 0.026, 'x');
    cylinder(chassis, m.steel, x + side * 0.301, y, z, radius * 0.18, 0.024, 'x', 8);

    if (sprocket) {
      for (let bolt = 0; bolt < 6; bolt += 1) {
        const angle = bolt * Math.PI / 3;
        cylinder(chassis, m.outline, x + side * 0.283,
          y + Math.cos(angle) * 0.166, z + Math.sin(angle) * 0.166, 0.021, 0.026, 'x', 6);
      }
    }
  }

  const shoeGeometry = new THREE.BoxGeometry(0.51, 0.054, 0.145);
  const cleatGeometry = new THREE.BoxGeometry(0.48, 0.033, 0.044);
  cleatGeometry.translate(0, 0.036, -0.023);
  const shoes = new THREE.InstancedMesh(shoeGeometry, m.track, TRACK_SHOES);
  const cleats = new THREE.InstancedMesh(cleatGeometry, m.cleat, TRACK_SHOES);
  for (const beltMesh of [shoes, cleats]) {
    beltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    beltMesh.castShadow = true;
    beltMesh.receiveShadow = true;
    beltMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, TRACK_CENTER_Y, 0), 1.7);
    chassis.add(beltMesh);
  }

  const shoe = new THREE.Object3D();
  function update(travel) {
    const offset = ((travel % TRACK_LOOP) + TRACK_LOOP) % TRACK_LOOP;
    for (let index = 0; index < TRACK_SHOES; index += 1) {
      let distance = (offset + (index * TRACK_LOOP) / TRACK_SHOES) % TRACK_LOOP;
      let y = TRACK_CENTER_Y - TRACK_RADIUS;
      let z = TRACK_AXLE_Z - distance;
      let angle = Math.PI;

      if (distance >= TRACK_STRAIGHT) {
        distance -= TRACK_STRAIGHT;
        if (distance < TRACK_TURN) {
          const around = distance / TRACK_RADIUS;
          y = TRACK_CENTER_Y - Math.cos(around) * TRACK_RADIUS;
          z = -TRACK_AXLE_Z - Math.sin(around) * TRACK_RADIUS;
          angle = Math.PI + around;
        } else if (distance < TRACK_TURN + TRACK_STRAIGHT) {
          y = TRACK_CENTER_Y + TRACK_RADIUS;
          z = -TRACK_AXLE_Z + distance - TRACK_TURN;
          angle = 0;
        } else {
          const around = (distance - TRACK_TURN - TRACK_STRAIGHT) / TRACK_RADIUS;
          y = TRACK_CENTER_Y + Math.cos(around) * TRACK_RADIUS;
          z = TRACK_AXLE_Z + Math.sin(around) * TRACK_RADIUS;
          angle = around;
        }
      }

      shoe.position.set(x, y, z);
      shoe.rotation.x = angle;
      shoe.updateMatrix();
      shoes.setMatrixAt(index, shoe.matrix);
      cleats.setMatrixAt(index, shoe.matrix);
    }
    shoes.instanceMatrix.needsUpdate = true;
    cleats.instanceMatrix.needsUpdate = true;
  }

  return update;
}

function buildChassis(chassis, m) {
  box(chassis, m.chassis, 0, 0.47, 0, 1.54, 0.47, 2.47);
  profile(chassis, m.steel, [
    [-1.39, 0.32], [-1.45, 0.49], [-1.30, 0.65], [1.34, 0.65],
    [1.48, 0.52], [1.43, 0.32],
  ], 1.28, 0, 0, 0, 0.03);
  box(chassis, m.chassis, 0, 0.61, 1.42, 1.24, 0.16, 0.13);
  box(chassis, m.amberShadow, 0, 0.56, 1.51, 0.87, 0.11, 0.026);

  for (const x of [-0.5, 0.5]) {
    cylinder(chassis, m.steel, x, 0.52, 1.53, 0.06, 0.043, 'z', 8);
    cylinder(chassis, m.outline, x, 0.52, 1.555, 0.031, 0.014, 'z', 8);
  }

  // The arrow is fixed to the undercarriage and remains meaningful after a slew.
  const arrow = new THREE.Shape();
  arrow.moveTo(-0.13, -0.13);
  arrow.lineTo(0.13, -0.13);
  arrow.lineTo(0.13, -0.012);
  arrow.lineTo(0.26, -0.012);
  arrow.lineTo(0, 0.20);
  arrow.lineTo(-0.26, -0.012);
  arrow.lineTo(-0.13, -0.012);
  arrow.closePath();
  const topArrow = new THREE.ShapeGeometry(arrow);
  topArrow.rotateX(-Math.PI / 2);
  mesh(chassis, topArrow, m.amberBright, 0, 0.706, 1.22).rotateY(Math.PI);
  mesh(chassis, new THREE.ShapeGeometry(arrow), m.white, 0, 0.55, 1.526).scale.set(0.55, 0.27, 1);

  cylinder(chassis, m.outline, 0, 0.76, -0.07, 0.69, 0.19, 'y', 28);
  cylinder(chassis, m.steel, 0, 0.81, -0.07, 0.71, 0.055, 'y', 28);
  cylinder(chassis, m.outline, 0, 0.86, -0.07, 0.66, 0.044, 'y', 28);

  const updateLeftTrack = buildTrack(chassis, m, EXCAVATOR_GEOMETRY.trackContactX);
  const updateRightTrack = buildTrack(chassis, m, -EXCAVATOR_GEOMETRY.trackContactX);
  return { updateLeftTrack, updateRightTrack };
}

function buildCameraPod(parent, m, x, y, z, facing = 1, scale = 1) {
  const back = -facing;
  box(parent, m.chassis, x, y, z + back * 0.048 * scale, 0.115 * scale, 0.092 * scale, 0.072 * scale);
  box(parent, m.amberBright, x, y + 0.050 * scale, z + back * 0.044 * scale, 0.126 * scale, 0.015 * scale, 0.078 * scale);
  cylinder(parent, m.outline, x, y, z + back * 0.018 * scale, 0.038 * scale, 0.022 * scale, 'z', 14);
  cylinder(parent, m.steel, x, y, z + back * 0.011 * scale, 0.031 * scale, 0.010 * scale, 'z', 14);
  cylinder(parent, m.lens, x, y, z + back * 0.008 * scale, 0.024 * scale, 0.006 * scale, 'z', 14);
}

function buildHouse(house, m) {
  // Low-profile swing platform and sloped cabless rear enclosure for wide teleop sightlines.
  profile(house, m.chassis, [
    [-1.54, 0.95], [0.96, 0.95], [1.04, 1.03], [0.98, 1.14],
    [-1.36, 1.14], [-1.57, 1.09],
  ], 1.90, 0, 0, 0, 0.032);
  profile(house, m.amber, [
    [-1.59, 1.12], [-1.64, 1.34], [-1.55, 1.53], [-1.30, 1.61],
    [-0.42, 1.60], [0.16, 1.42], [0.54, 1.21], [0.46, 1.11],
  ], 1.82, 0, 0, 0, 0.062);
  profile(house, m.amberShadow, [
    [-1.59, 1.14], [-1.56, 1.24], [0.48, 1.22], [0.46, 1.11],
  ], 1.95, 0, 0, 0, 0.014);
  profile(house, m.amberBright, [
    [-1.40, 1.54], [-1.20, 1.62], [-0.44, 1.61], [0.10, 1.45], [0.28, 1.35],
  ], 1.76, 0, 0, 0, 0.018);

  // Side service panels, cooling louvers, and teleop hazard chevrons.
  for (const side of [-1, 1]) {
    const x = side * 0.975;
    profile(house, m.amberShadow, [
      [-1.38, 1.26], [-1.31, 1.48], [-0.46, 1.51], [0.08, 1.37], [0.22, 1.25],
    ], 0.024, x, 0, 0, 0.008);
    box(house, m.outline, x + side * 0.024, 1.38, -0.94, 0.024, 0.16, 0.48);
    for (let slat = 0; slat < 6; slat += 1) {
      box(house, m.steel, x + side * 0.038, 1.38, -1.13 + slat * 0.076, 0.011, 0.12, 0.022);
    }
    for (let mark = 0; mark < 3; mark += 1) {
      const decal = box(house, m.amberBright,
        x + side * 0.032, 1.36, -0.22 + mark * 0.084, 0.009, 0.074, 0.035);
      decal.rotation.x = -0.38;
    }

    // Forward-sloping low side fenders keep both front tracks in clear view.
    profile(house, m.amber, [
      [0.02, 1.11], [0.90, 1.11], [0.92, 1.21], [0.56, 1.31], [0.10, 1.35],
    ], 0.42, side * 0.72, 0, 0, 0.024);
    box(house, m.chassis, side * 0.72, 1.33, 0.38, 0.34, 0.032, 0.36);
    box(house, m.lamp, side * 0.80, 1.20, 0.89, 0.16, 0.074, 0.032);
  }

  // Rear counterweight grille, tail lamps, and top cooling deck.
  box(house, m.chassis, 0, 1.36, -1.67, 1.24, 0.17, 0.042);
  for (let slat = 0; slat < 5; slat += 1) {
    box(house, m.steel, 0, 1.30 + slat * 0.028, -1.696, 0.82, 0.009, 0.013);
  }
  for (const x of [-0.52, 0.52]) {
    box(house, m.outline, x, 1.36, -1.698, 0.16, 0.095, 0.024);
    box(house, m.lamp, x, 1.36, -1.714, 0.105, 0.046, 0.014);
  }
  box(house, m.chassis, 0.44, 1.635, -0.86, 0.46, 0.032, 0.54);
  for (let slat = 0; slat < 6; slat += 1) {
    box(house, m.steel, 0.44, 1.655, -1.05 + slat * 0.074, 0.38, 0.012, 0.016);
  }

  // Dual RTK GNSS receiver masts on aft corners.
  for (const side of [-1, 1]) {
    const gx = side * 0.76;
    cylinder(house, m.chassis, gx, 1.60, -1.46, 0.038, 0.08, 'y', 10);
    cylinder(house, m.steel, gx, 1.75, -1.46, 0.016, 0.28, 'y', 8);
    cylinder(house, m.white, gx, 1.905, -1.46, 0.078, 0.032, 'y', 14);
    cylinder(house, m.amberBright, gx, 1.885, -1.46, 0.082, 0.012, 'y', 14);
  }

  // Boom pivot trunnion cheeks.
  for (const x of [-0.31, 0.31]) {
    profile(house, m.amber, [
      [0.16, 1.10], [0.92, 1.08], [0.93, 1.21], [0.72, 1.42],
      [0.57, 1.52], [0.35, 1.48],
    ], 0.16, x, 0, 0, 0.020);
    cylinder(house, m.steel, x, 1.40, 0.53, 0.118, 0.21, 'x', 14);
    cylinder(house, m.outline, x, 1.40, 0.53, 0.066, 0.24, 'x');
  }

  // Slim open-frame teleop sensor arch (replaces the old blind-spot pillar).
  for (const side of [-1, 1]) {
    const ax = side * 0.68;
    box(house, m.chassis, ax, 1.72, 0.38, 0.064, 0.80, 0.072);
    box(house, m.steel, ax, 1.35, 0.32, 0.052, 0.14, 0.14);
    box(house, m.outline, side * 0.54, 2.065, 0.43, 0.13, 0.062, 0.052);
    box(house, m.lamp, side * 0.54, 2.065, 0.46, 0.098, 0.038, 0.014);
  }
  box(house, m.chassis, 0, 2.13, 0.38, 1.46, 0.054, 0.105);
  box(house, m.amberBright, 0, 2.164, 0.38, 1.42, 0.016, 0.092);

  // 360° LiDAR puck + amber teleoperation strobe beacon atop the arch (balanced opposite Mast).
  cylinder(house, m.chassis, -0.18, 2.19, 0.38, 0.068, 0.055, 'y', 14);
  cylinder(house, m.lens, -0.18, 2.235, 0.38, 0.064, 0.042, 'y', 16);
  cylinder(house, m.steel, -0.18, 2.266, 0.38, 0.068, 0.020, 'y', 16);
  cylinder(house, m.chassis, -0.48, 2.185, 0.38, 0.044, 0.035, 'y', 12);
  cylinder(house, m.lamp, -0.48, 2.225, 0.38, 0.036, 0.054, 'y', 12);

  // Mast PTZ left outboard outrigger & cantilever pedestal (the rotating head lives in mastGimbal).
  const { mast, right, rear } = EXCAVATOR_GEOMETRY.cameraMounts;
  box(house, m.chassis, 0.78, 2.13, 0.38, 0.24, 0.052, 0.09);
  box(house, m.chassis, mast.x, 2.14, 0.45, 0.11, 0.044, 0.16);
  cylinder(house, m.steel, mast.x, 2.18, 0.49, 0.048, 0.048, 'y', 12);

  // Right Wing camera outrigger & pod (eliminates right-slew blind spot).
  box(house, m.chassis, -0.82, right.y, 0.38, 0.28, 0.042, 0.052);
  buildCameraPod(house, m, right.x, right.y, right.z, 1, 0.86);

  // Rear Counterweight wide-angle camera pod.
  box(house, m.chassis, rear.x, 1.62, -1.56, 0.12, 0.085, 0.16);
  buildCameraPod(house, m, rear.x, rear.y, rear.z, -1, 0.90);

  const mastGimbal = new THREE.Group();
  mastGimbal.name = 'Mast PTZ gimbal';
  assignPosition(mastGimbal, mast);
  box(mastGimbal, m.chassis, 0, 0, -0.078, 0.164, 0.118, 0.122);
  box(mastGimbal, m.amberBright, 0, 0.064, -0.074, 0.178, 0.016, 0.130);
  cylinder(mastGimbal, m.outline, -0.024, -0.004, -0.016, 0.042, 0.016, 'z', 16);
  cylinder(mastGimbal, m.steel, -0.024, -0.004, -0.011, 0.034, 0.008, 'z', 16);
  cylinder(mastGimbal, m.lens, -0.024, -0.004, -0.008, 0.026, 0.005, 'z', 16);
  cylinder(mastGimbal, m.lens, 0.042, -0.010, -0.012, 0.018, 0.008, 'z', 12);
  box(mastGimbal, m.rod, 0.042, 0.026, -0.014, 0.028, 0.014, 0.006);
  batchStaticMeshes(mastGimbal);
  house.add(mastGimbal);
  return mastGimbal;
}

function buildBoom(boom, m) {
  profile(boom, m.amber, [
    [-0.18, -0.11], [-0.10, -0.17], [0.86, -0.16], [1.47, -0.05],
    [2.47, -0.12], [2.64, -0.06], [2.64, 0.075], [2.51, 0.17],
    [1.59, 0.33], [1.36, 0.33], [0.45, 0.17], [-0.16, 0.10],
  ], 0.40, 0, 0, 0, 0.026);
  for (const x of [-0.22, 0.22]) {
    profile(boom, m.amberShadow, [
      [0.11, -0.11], [0.90, -0.11], [1.51, 0.016], [2.35, -0.051],
      [2.36, -0.015], [1.50, 0.089], [0.88, -0.041], [0.10, -0.052],
    ], 0.020, x, 0, 0, 0.008);
    profile(boom, m.amberBright, [
      [0.32, 0.085], [1.34, 0.262], [1.61, 0.257], [2.29, 0.15],
      [2.27, 0.187], [1.61, 0.293], [1.34, 0.296], [0.31, 0.125],
    ], 0.015, x, 0, 0, 0.005);
  }
  cylinder(boom, m.amberShadow, 0, 0, EXCAVATOR_GEOMETRY.boomLength, 0.149, 0.50, 'x', 16);
  cylinder(boom, m.steel, 0, 0, EXCAVATOR_GEOMETRY.boomLength, 0.097, 0.57, 'x', 14);
  cylinder(boom, m.chassis, 0, 0, EXCAVATOR_GEOMETRY.boomLength, 0.047, 0.596, 'x', 10);
  for (const side of [-1, 1]) {
    tube(boom, m.outline, [
      [side * 0.13, 0.16, -0.03], [side * 0.13, 0.23, 0.54],
      [side * 0.13, 0.38, 1.42], [side * 0.13, 0.36, 1.70],
      [side * 0.13, 0.225, 2.37], [side * 0.13, 0.15, 2.54],
    ]);
  }
  for (const z of [0.55, 1.44, 2.23]) {
    const y = z === 1.44 ? 0.38 : z === 0.55 ? 0.23 : 0.26;
    box(boom, m.steel, 0, y - 0.015, z, 0.32, 0.040, 0.052);
  }
}

function buildStick(stick, m) {
  profile(stick, m.amber, [
    [-0.23, -0.10], [-0.12, -0.16], [0.10, -0.16], [0.62, -0.12],
    [1.73, -0.054], [1.98, -0.085], [2.04, 0.044], [1.96, 0.16],
    [1.30, 0.216], [0.35, 0.204], [-0.14, 0.165],
  ], 0.32, 0, 0, 0, 0.021);
  for (const x of [-0.174, 0.174]) {
    profile(stick, m.amberShadow, [
      [0.20, -0.103], [1.73, -0.036], [1.81, 0.018], [0.20, -0.044],
    ], 0.018, x, 0, 0, 0.008);
  }
  cylinder(stick, m.amberShadow, 0, 0, EXCAVATOR_GEOMETRY.stickLength, 0.119, 0.35, 'x', 14);
  cylinder(stick, m.steel, 0, 0, EXCAVATOR_GEOMETRY.stickLength, 0.073, 0.45, 'x', 12);
  cylinder(stick, m.chassis, 0, 0, EXCAVATOR_GEOMETRY.stickLength, 0.039, 0.468, 'x', 8);
  for (const x of [-0.12, 0.12]) {
    tube(stick, m.outline, [[x, 0.20, 0.01], [x, 0.237, 0.45],
      [x, 0.245, 1.17], [x, 0.19, 1.53], [x, 0.146, 1.80]], 0.017);
  }

  // Dipper Stick Work Camera pod + trench floodlamp looking straight into the bucket teeth.
  const stickCam = EXCAVATOR_GEOMETRY.cameraMounts.stick;
  box(stick, m.steel, -0.185, -0.115, stickCam.z - 0.06, 0.055, 0.048, 0.075);
  buildCameraPod(stick, m, stickCam.x, stickCam.y, stickCam.z, 1, 0.78);
  box(stick, m.outline, stickCam.x, stickCam.y + 0.068, stickCam.z - 0.025, 0.076, 0.042, 0.044);
  box(stick, m.lamp, stickCam.x, stickCam.y + 0.068, stickCam.z - 0.002, 0.058, 0.026, 0.010);
}

function buildBucket(bucket, m) {
  const outer = EXCAVATOR_GEOMETRY.bucketProfile;
  const inner = [
    [0.726, -0.118], [0.668, -0.063], [0.555, 0.073], [0.402, 0.207],
    [0.228, 0.274], [0.084, 0.265], [-0.055, 0.171], [-0.125, 0.013], [-0.109, -0.13],
  ];
  profile(bucket, m.bucket, [...outer, ...inner], 0.867, 0, 0, 0, 0.004);
  for (const side of [-1, 1]) {
    const x = side * 0.437;
    profile(bucket, m.bucket, outer, 0.048, x, 0, 0, 0.008);
    profile(bucket, m.bucketInner, [
      [-0.11, -0.084], [-0.128, 0.024], [-0.057, 0.168], [0.08, 0.263],
      [0.219, 0.275], [0.399, 0.213], [0.56, 0.078], [0.678, -0.07],
    ], 0.012, x + side * 0.034, 0, 0, 0.004);
    profile(bucket, m.tooth, [
      [-0.133, -0.132], [0.701, -0.091], [0.741, -0.108], [0.668, -0.131], [-0.12, -0.155],
    ], 0.033, x, 0, 0, 0.003);
  }

  box(bucket, m.steel, 0, -0.108, 0.701, 0.93, 0.060, 0.11);
  for (const x of [-0.37, -0.185, 0, 0.185, 0.37]) {
    profile(bucket, m.tooth, [
      [0.648, -0.090], [0.75, -0.078], [0.80, -0.104], [0.80, -0.116],
      [0.732, -0.147], [0.657, -0.137],
    ], 0.098, x, 0, 0, 0.008);
  }

  for (const x of [-0.22, 0, 0.22]) {
    profile(bucket, m.steel, [
      [0.012, 0.291], [0.067, 0.335], [0.24, 0.346], [0.435, 0.271],
      [0.581, 0.141], [0.569, 0.119], [0.422, 0.248], [0.236, 0.312], [0.066, 0.308],
    ], 0.075, x, 0, 0, 0.005);
  }
  for (const x of [-0.203, 0.203]) {
    profile(bucket, m.bucket, [
      [-0.15, -0.076], [-0.135, 0.189], [-0.081, 0.259], [0.173, 0.259],
      [0.233, 0.184], [0.08, -0.063],
    ], 0.087, x, 0, 0, 0.01);
    cylinder(bucket, m.steel, x, 0.17, 0.11, 0.061, 0.106, 'x');
  }
  cylinder(bucket, m.steel, 0, 0.17, 0.11, 0.036, 0.48, 'x');

  const soil = new THREE.Group();
  soil.position.set(0, 0.225, 0.29);
  bucket.add(soil);

  const core = mesh(soil, new THREE.DodecahedronGeometry(0.5, 0), m.dirt, 0, -0.092, 0.015);
  core.scale.set(0.83, 0.255, 0.66);
  for (let index = 0; index < 17; index += 1) {
    const x = Math.sin(index * 3.817) * 0.34;
    const y = -0.044 - Math.sin(index * 2.75) ** 2 * 0.124;
    const z = Math.cos(index * 2.21) * 0.239 + 0.031;
    const radius = 0.082 + 0.018 * Math.sin(index * 2.36);
    const material = index % 4 === 0 ? m.lightDirt : index % 3 === 0 ? m.darkDirt : m.dirt;
    const pebble = mesh(soil, new THREE.DodecahedronGeometry(radius, 0), material, x, y, z);
    pebble.rotation.set(index * 0.24, index * 0.57, index * 1.12);
    pebble.scale.set(1.28, 0.68, 1.04);
  }
  batchStaticMeshes(soil);
  return soil;
}

function hydraulicCylinder(parent, m, joint, start, end, barrelLength, radius) {
  const assembly = new THREE.Group();
  assembly.position.set(...start);
  parent.add(assembly);

  cylinder(assembly, m.chassis, 0, barrelLength * 0.5, 0, radius, barrelLength, 'y', 12);
  cylinder(assembly, m.steel, 0, barrelLength - 0.04, 0, radius * 1.10, 0.082, 'y', 12);
  cylinder(assembly, m.outline, 0, 0.111, 0, radius * 1.04, 0.092, 'y', 12);
  cylinder(assembly, m.amberShadow, 0, 0.048, 0, radius * 1.16, radius * 2.30, 'x');
  batchStaticMeshes(assembly);

  const rod = cylinder(assembly, m.rod, 0, 0, 0, radius * 0.63, 1, 'y', 10);
  const eye = cylinder(assembly, m.steel, 0, 0, 0, radius * 0.89, radius * 1.9, 'x', 12);
  const socket = new THREE.Vector3(...end);
  const delta = new THREE.Vector3();

  return () => {
    delta.copy(socket).applyQuaternion(joint.quaternion).add(joint.position).sub(assembly.position);
    const length = delta.length();
    assembly.quaternion.setFromUnitVectors(AXIS_Y, delta.normalize());
    const rodStart = Math.min(barrelLength - 0.1, length * 0.88);
    rod.position.y = (rodStart + length) * 0.5;
    rod.scale.y = length - rodStart;
    eye.position.y = length;
  };
}

function bucketLinkage(stick, bucket, m) {
  // The bucket link follows the moving wrist and stays in the stick frame.
  const moving = new THREE.Group();
  stick.add(moving);
  const ends = [new THREE.Vector3(-0.187, 0.165, 0.112), new THREE.Vector3(0.187, 0.165, 0.112)];
  const starts = [new THREE.Vector3(-0.187, 0.151, 1.64), new THREE.Vector3(0.187, 0.151, 1.64)];
  const links = starts.map(() => box(moving, m.steel, 0, 0, 0, 0.042, 0.053, 1));
  const pole = new THREE.Vector3();
  const delta = new THREE.Vector3();

  return () => {
    links.forEach((link, index) => {
      const start = starts[index];
      pole.copy(ends[index]).applyQuaternion(bucket.quaternion).add(bucket.position);
      delta.copy(pole).sub(start);
      link.position.copy(start).addScaledVector(delta, 0.5);
      link.scale.z = delta.length();
      link.quaternion.setFromUnitVectors(AXIS_Z, delta.normalize());
    });
  };
}

function assignPosition(object, position) {
  object.position.set(position.x, position.y, position.z);
}

export function createExcavatorModel() {
  const m = materials();
  const root = new THREE.Group();
  root.name = 'R-01 Excavator';
  const chassis = new THREE.Group();
  chassis.name = 'Track undercarriage';
  const house = new THREE.Group();
  house.name = 'Upper equipment housing';
  root.add(chassis, house);

  const boom = new THREE.Group();
  boom.name = 'Boom joint';
  assignPosition(boom, EXCAVATOR_GEOMETRY.boomPivot);
  house.add(boom);
  const stick = new THREE.Group();
  stick.name = 'Stick joint';
  stick.position.z = EXCAVATOR_GEOMETRY.boomLength;
  boom.add(stick);
  const bucket = new THREE.Group();
  bucket.name = 'Bucket joint';
  bucket.position.z = EXCAVATOR_GEOMETRY.stickLength;
  stick.add(bucket);

  const makeMount = (name, parent, position, yaw = 0) => {
    const mount = new THREE.Object3D();
    mount.name = name;
    assignPosition(mount, position);
    mount.rotation.y = yaw;
    parent.add(mount);
    return mount;
  };
  const { mast, stick: stickMountPos, right, rear } = EXCAVATOR_GEOMETRY.cameraMounts;
  const cameraMounts = Object.freeze({
    mast: makeMount('Mast camera mount', house, mast),
    stick: makeMount('Stick work camera mount', stick, stickMountPos),
    right: makeMount('Right wing camera mount', house, right),
    rear: makeMount('Rear counterweight camera mount', house, rear, Math.PI),
  });
  const cameraMount = cameraMounts.mast;

  const toothCenter = new THREE.Object3D();
  toothCenter.name = 'Bucket cutting edge center';
  assignPosition(toothCenter, EXCAVATOR_GEOMETRY.bucketTip);
  bucket.add(toothCenter);

  const belts = buildChassis(chassis, m);
  const mastGimbal = buildHouse(house, m);
  buildBoom(boom, m);
  buildStick(stick, m);
  const soil = buildBucket(bucket, m);
  for (const group of [chassis, house, boom, stick, bucket]) batchStaticMeshes(group);

  const updateHydraulics = [
    hydraulicCylinder(house, m, boom, [-0.31, 1.095, 0.77], [-0.31, -0.11, 1.25], 0.77, 0.073),
    hydraulicCylinder(house, m, boom, [0.31, 1.095, 0.77], [0.31, -0.11, 1.25], 0.77, 0.073),
    hydraulicCylinder(boom, m, stick, [0, 0.33, 1.17], [0, 0.21, -0.07], 0.94, 0.078),
    hydraulicCylinder(stick, m, bucket, [0, 0.23, 0.76], [0, 0.17, 0.11], 0.77, 0.064),
    bucketLinkage(stick, bucket, m),
  ];

  let leftTravel;
  let rightTravel;
  function setPose(pose, mastAngles) {
    root.position.set(pose.x ?? 0, pose.y ?? 0, pose.z ?? 0);
    root.rotation.set(-(pose.pitch ?? 0), -(pose.yaw ?? 0), -(pose.roll ?? 0), 'YXZ');
    house.rotation.y = -(pose.slew ?? 0);
    boom.rotation.x = -(pose.boom ?? 0.68);
    stick.rotation.x = -(pose.stick ?? -1.82);
    bucket.rotation.x = -(pose.bucket ?? 0.26);
    mastGimbal.rotation.set(-(mastAngles?.pitch ?? -0.26), -(mastAngles?.pan ?? 0), 0, 'YXZ');
    for (const update of updateHydraulics) update();

    const nextLeft = pose.leftTrackTravel ?? 0;
    const nextRight = pose.rightTrackTravel ?? 0;
    if (leftTravel !== nextLeft) belts.updateLeftTrack(nextLeft);
    if (rightTravel !== nextRight) belts.updateRightTrack(nextRight);
    leftTravel = nextLeft;
    rightTravel = nextRight;

    const fill = THREE.MathUtils.clamp(pose.bucketFill ?? 0, 0, 1);
    soil.visible = fill > 0.01;
    soil.scale.set(0.58 + fill * 0.42, 0.2 + fill * 0.8, 0.61 + fill * 0.39);
  }

  setPose({});
  return { root, chassis, house, boom, stick, bucket, cameraMount, cameraMounts, toothCenter, setPose };
}
