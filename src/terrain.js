import * as THREE from 'three';

export const SITE = {
  halfSize: 22,
  spawn: { x: 6.6, z: -8.0, yaw: 0 },
  truckSpawn: { x: 8.98, z: -8.0, yaw: 0 },
  carPark: { x: 8.8, z: -8.6, width: 7.2, length: 5.4 },
  trench: { x: 0, z: 3.85, width: 1.45, length: 2.5, depth: 0.5 },
  workArea: { x: 0, z: 3.85, width: 5.5, length: 5.4 },
  dump: { x: -3.8, z: 0.5, radius: 1.65 },
  bedrock: -0.72,
  targetVolume: 0.10,
};

const CELL_SIZE = 0.25;
const CHUNKS_PER_SIDE = 4;
const CHUNK_SIZE = SITE.halfSize * 2 / CHUNKS_PER_SIDE;
const CHUNK_STEPS = CHUNK_SIZE / CELL_SIZE;
const LAST_NODE = CHUNK_STEPS * CHUNKS_PER_SIDE;
const STRIDE = LAST_NODE + 1;
const NODE_AREA = CELL_SIZE * CELL_SIZE;
const FIELD_LIMIT = SITE.halfSize - CELL_SIZE;
const MIN_BITE_MOVEMENT = 0.0002;
const MAX_DEPTH_PER_STEP = 0.046;
const LIP_REACH = 0.30;
const TOOTH_CLEARANCE = 0.018;
const DEPOSIT_RADIUS = 0.65;
const LOOSE_FRICTION = Math.tan(35 * Math.PI / 180);
const PACKED_FRICTION = Math.tan(49 * Math.PI / 180);
const MAX_SLOPE_CELLS = 520;
const SLOPE_TOLERANCE = 0.002;
const CONTACT_LIFT = 0.075;
const REPOSE_NEIGHBORS = [
  [-1, 0, CELL_SIZE], [1, 0, CELL_SIZE], [0, -1, CELL_SIZE], [0, 1, CELL_SIZE],
  [-1, -1, CELL_SIZE * Math.SQRT2], [1, -1, CELL_SIZE * Math.SQRT2],
  [-1, 1, CELL_SIZE * Math.SQRT2], [1, 1, CELL_SIZE * Math.SQRT2],
];
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const YARD_COLOR = new THREE.Color(0x9b886d);
const RIM_COLOR = new THREE.Color(0x7c715e);
const ROAD_COLOR = new THREE.Color(0x888375);
const TRENCH_COLOR = new THREE.Color(0xb08762);
const DUMP_COLOR = new THREE.Color(0x9f815e);

function coordinate(index) {
  return index * CELL_SIZE - SITE.halfSize;
}

function gridCoordinate(worldCoordinate) {
  return (worldCoordinate + SITE.halfSize) / CELL_SIZE;
}

function nodeIndex(x, z) {
  return z * STRIDE + x;
}

function noise(x, z) {
  const key = Math.imul(x + 11, 721927) ^ Math.imul(z + 39, 1376312589);
  return (Math.imul(key ^ (key >>> 15), 1597334677) >>> 0) / 4294967296;
}

export const YARD_RIM_ROCKS = Array.from({ length: 86 }, (_, index) => {
  const side = index % 2 === 0 ? -1 : 1;
  const x = side * (11.8 + noise(index, 44) * 8.9);
  const z = -16 + noise(index, 27) * 36;
  const radius = 0.16 + noise(index, 6) ** 2 * 0.79;
  const tint = new THREE.Color(0x8b7a61).multiplyScalar(0.61 + noise(index, 31) * 0.52).getHex();
  return [x, z, radius, tint];
});

function isInTrench(x, z) {
  const { trench } = SITE;
  return Math.abs(x - trench.x) <= trench.width / 2 && Math.abs(z - trench.z) <= trench.length / 2;
}

function isGradeHeight(difference) {
  return Math.abs(difference + SITE.trench.depth) <= 0.10;
}

function isDumpSite(x, z) {
  const { dump } = SITE;
  return Math.hypot(x - dump.x, z - dump.z) <= dump.radius;
}

function originalHeight(x, z) {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const rim = THREE.MathUtils.smoothstep(edge, 12, 22);
  const roughness = Math.sin(x * 0.47 + z * 0.34) * 0.25 + Math.cos(z * 0.53 - x * 0.17) * 0.18;
  const ridge = Math.exp(-((x + 10.5) ** 2 / 15 + (z - 13) ** 2 / 24)) * 1.1;
  return rim * (0.65 + roughness) + ridge * rim;
}

function originalColor(x, z, nodeX, nodeZ, output) {
  const midtone = 0.945 + noise(nodeX, nodeZ) * 0.10 + Math.sin(x * 0.52 + z * 0.34) * 0.026;
  const edge = Math.max(Math.abs(x), Math.abs(z));
  output.copy(YARD_COLOR).lerp(RIM_COLOR, smoothstep(edge, 8, 21));
  const { carPark } = SITE;
  const padEdge = Math.min(carPark.width / 2 - Math.abs(x - carPark.x), carPark.length / 2 - Math.abs(z - carPark.z));
  if (padEdge > -0.25) output.lerp(ROAD_COLOR, smoothstep(padEdge, -0.25, 0.35) * 0.58);
  const { workArea } = SITE;
  const border = Math.min(workArea.width / 2 - Math.abs(x - workArea.x), workArea.length / 2 - Math.abs(z - workArea.z));
  output.lerp(TRENCH_COLOR, smoothstep(border, -0.3, 0.7) * 0.36);
  if (isInTrench(x, z)) output.lerp(TRENCH_COLOR, 0.34);
  if (isDumpSite(x, z)) output.lerp(DUMP_COLOR, 0.3);
  return output.multiplyScalar(midtone);
}

function addBoxes(parent, tint, boxes) {
  if (!boxes.length) return;
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: tint, roughness: 0.81 }),
    boxes.length,
  );
  const transform = new THREE.Object3D();
  boxes.forEach(([x, y, z, width, height, depth, yaw = 0], index) => {
    transform.position.set(x, y, z);
    transform.scale.set(width, height, depth);
    transform.rotation.y = yaw;
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function addGroundMarks(parent, heightAt, groups) {
  const positions = [];
  const colors = [];
  const indices = [];
  for (const [tint, marks] of groups) {
    const color = new THREE.Color(tint);
    for (const [x, z, width, depth, yaw = 0] of marks) {
      const columns = Math.ceil(width / 0.12);
      const rows = Math.ceil(depth / 0.12);
      const start = positions.length / 3;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      for (let row = 0; row <= rows; row++) {
        const localZ = (row / rows - 0.5) * depth;
        for (let column = 0; column <= columns; column++) {
          const localX = (column / columns - 0.5) * width;
          positions.push(x + cos * localX + sin * localZ, 0, z - sin * localX + cos * localZ);
          colors.push(color.r, color.g, color.b);
          if (row === rows || column === columns) continue;
          const northwest = start + row * (columns + 1) + column;
          const southwest = northwest + columns + 1;
          indices.push(northwest, southwest, northwest + 1, southwest, southwest + 1, northwest + 1);
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  const position = new THREE.Float32BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  mesh.name = 'Yard markings';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  parent.add(mesh);

  return function syncGroundMarks(minX, minZ, maxX, maxZ) {
    let changed = false;
    for (let index = 0; index < position.count; index++) {
      const x = position.getX(index);
      const z = position.getZ(index);
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
      position.setY(index, Math.min(originalHeight(x, z), heightAt(x, z)) + 0.018);
      changed = true;
    }
    if (!changed) return;
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
}

function addSurveyStakes(parent, heightAt, positions) {
  const postGeometry = new THREE.BoxGeometry(0.045, 0.28, 0.045);
  const capGeometry = new THREE.BoxGeometry(0.077, 0.065, 0.077);
  const postMaterial = new THREE.MeshStandardMaterial({ color: 0x473f36, roughness: 0.81 });
  const capMaterial = new THREE.MeshStandardMaterial({ color: 0xf1ba66, roughness: 0.81 });
  const stakeRadius = 0.04;
  const stakeHeight = 0.323;
  const hinge = new THREE.Vector3();
  const stakes = positions.map(([x, z]) => {
    const pivot = new THREE.Group();
    pivot.name = 'Survey stake';
    const initialY = heightAt(x, z);
    pivot.position.set(x, initialY, z);
    const post = new THREE.Mesh(postGeometry, postMaterial);
    const cap = new THREE.Mesh(capGeometry, capMaterial);
    post.position.y = 0.14;
    cap.position.y = 0.29;
    post.castShadow = cap.castShadow = true;
    post.receiveShadow = cap.receiveShadow = true;
    pivot.add(post, cap);
    parent.add(pivot);
    return { x, z, pivot, initialY, baseY: initialY, knockedAt: null, directionX: 0, directionZ: 1 };
  });

  function updatePose(stake, now) {
    const { x, z, pivot } = stake;
    const groundHeight = heightAt(x, z);
    if (stake.knockedAt === null && groundHeight < stake.baseY - 0.06) {
      const spacing = 0.25;
      const dhX = heightAt(x - spacing, z) - heightAt(x + spacing, z);
      const dhZ = heightAt(x, z - spacing) - heightAt(x, z + spacing);
      stake.baseY = groundHeight;
      knockDown(stake, dhX, dhZ);
      return;
    }
    if (groundHeight < stake.baseY) stake.baseY = groundHeight;
    pivot.position.y = stake.baseY;
    if (stake.knockedAt === null) {
      pivot.quaternion.identity();
      return;
    }
    const { directionX, directionZ, knockedAt } = stake;
    const progress = clamp((now - knockedAt) / 240, 0, 1);
    const endHeight = heightAt(x + directionX * stakeHeight, z + directionZ * stakeHeight);
    const settledAngle = clamp(Math.atan2(stakeHeight, endHeight - stake.baseY), 0.95, 2.2);
    hinge.set(directionZ, 0, -directionX);
    pivot.quaternion.setFromAxisAngle(hinge, lerp(0.18, settledAngle, progress ** 2));
    pivot.position.y += 0.038 * progress;
  }

  function knockDown(stake, forceX, forceZ) {
    const forceLength = Math.hypot(forceX, forceZ);
    stake.directionX = forceLength > 0 ? forceX / forceLength : 0;
    stake.directionZ = forceLength > 0 ? forceZ / forceLength : 1;
    stake.knockedAt = performance.now();
    updatePose(stake, stake.knockedAt);
  }

  function knockStakesAt(point, radius, forceX, forceZ) {
    let knocked = 0;
    for (const stake of stakes) {
      if (stake.knockedAt !== null) continue;
      const groundHeight = heightAt(stake.x, stake.z);
      const dy = Math.max(0, groundHeight - point.y, point.y - groundHeight - stakeHeight);
      const distance = Math.max(0, Math.hypot(point.x - stake.x, point.z - stake.z) - stakeRadius);
      if (dy * dy + distance * distance > radius * radius) continue;
      knockDown(stake, forceX, forceZ);
      knocked++;
    }
    return knocked;
  }

  function knockStakesUnderChassis(x, z, yaw, halfWidth, halfLength, forceX, forceZ) {
    let knocked = 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (const stake of stakes) {
      if (stake.knockedAt !== null) continue;
      const dx = stake.x - x;
      const dz = stake.z - z;
      const side = Math.max(0, Math.abs(dx * cos + dz * sin) - halfWidth);
      const reach = Math.max(0, Math.abs(-dx * sin + dz * cos) - halfLength);
      if (side * side + reach * reach > stakeRadius * stakeRadius) continue;
      knockDown(stake, forceX, forceZ);
      knocked++;
    }
    return knocked;
  }

  function syncStakes() {
    const now = performance.now();
    for (const stake of stakes) updatePose(stake, now);
  }

  function resetStakes() {
    for (const stake of stakes) {
      stake.knockedAt = null;
      stake.baseY = stake.initialY;
    }
  }

  return { knockStakesAt, knockStakesUnderChassis, syncStakes, resetStakes };
}

function addSiteFeatures(parent, heightAt, registerObstacle) {
  const { trench, dump } = SITE;
  const paint = [];
  const groundPaint = [];
  const groundMarks = [];
  const surveyPositions = [];
  const panels = [];
  const steel = [];
  const perimeter = [];
  const barrier = [];

  function addFixed(group, name, box, foundation = false) {
    group.push(box);
    registerObstacle(name, box, foundation);
  }

  for (const side of [-1, 1]) {
    const trenchX = trench.x + side * (trench.width / 2 + 0.12);
    for (let i = -2; i <= 2; i++) {
      groundPaint.push([trenchX, trench.z + i * 0.52, 0.045, 0.34]);
    }
    for (const end of [-1, 1]) {
      const trenchZ = trench.z + end * (trench.length / 2 + 0.1);
      groundPaint.push([trench.x + side * 0.53, trenchZ, 0.41, 0.045]);
      surveyPositions.push([trenchX + side * 0.07, trenchZ]);
    }
  }

  // Corner car park markings and wheel stops.
  groundMarks.push([8.8, -10.75, 6.8, 0.06]);
  for (const x of [5.4, 7.8, 9.9, 12.2]) {
    groundMarks.push([x, -8.65, 0.06, 4.2]);
  }
  groundPaint.push([5.62, -6.55, 0.44, 0.055], [7.58, -6.55, 0.44, 0.055]);
  for (const [stopX, stopW] of [[6.6, 1.85], [8.85, 1.45], [11.05, 1.45]]) {
    addFixed(barrier, 'Car park curb', [stopX, heightAt(stopX, -10.55) + 0.06, -10.55, stopW, 0.12, 0.20], true);
  }

  for (let i = 0; i < 28; i++) {
    const angle = i / 28 * Math.PI * 2;
    const x = dump.x + Math.sin(angle) * dump.radius;
    const z = dump.z + Math.cos(angle) * dump.radius;
    groundMarks.push([x, z, 0.22, 0.052, angle]);
  }

  for (let i = -4; i <= 4; i++) {
    const x = i * 3.6;
    const z = 15.5;
    const groundY = heightAt(x, z);
    addFixed(perimeter, 'Perimeter fence', [x, groundY + 0.52, z, 0.13, 1.05, 0.13], true);
    if (i === 4) continue;
    addFixed(steel, 'Perimeter fence', [x + 1.8, heightAt(x + 1.8, z) + 0.81, z, 3.6, 0.10, 0.08]);
    addFixed(steel, 'Perimeter fence', [x + 1.8, heightAt(x + 1.8, z) + 0.38, z, 3.6, 0.10, 0.08]);
  }

  for (const x of [-11.5, -9.4]) {
    const z = -5.6;
    addFixed(barrier, 'Concrete barrier', [x, heightAt(x, z) + 0.17, z, 1.95, 0.34, 0.53], true);
    addFixed(steel, 'Concrete barrier', [x, heightAt(x, z) + 0.40, z, 1.88, 0.18, 0.27]);
    paint.push([x, heightAt(x, z) + 0.46, z - 0.145, 1.40, 0.055, 0.018]);
  }
  for (const x of [7.2, 10.4]) {
    const z = -11.55;
    addFixed(barrier, 'Concrete barrier', [x, heightAt(x, z) + 0.17, z, 1.95, 0.34, 0.53], true);
    addFixed(steel, 'Concrete barrier', [x, heightAt(x, z) + 0.40, z, 1.88, 0.18, 0.27]);
    paint.push([x, heightAt(x, z) + 0.46, z + 0.145, 1.40, 0.055, 0.018]);
  }

  const shedX = -9.9;
  const shedZ = 10.7;
  const shedY = heightAt(shedX, shedZ);
  addFixed(barrier, 'Service shed', [shedX, shedY + 0.11, shedZ, 4.4, 0.22, 3.34], true);
  addFixed(steel, 'Service shed', [shedX, shedY + 1.17, shedZ, 3.92, 1.94, 2.94]);
  addFixed(perimeter, 'Service shed', [shedX, shedY + 2.21, shedZ, 4.26, 0.16, 3.24]);
  perimeter.push([shedX + 0.75, shedY + 0.97, shedZ - 1.484, 1.05, 1.52, 0.047]);
  panels.push([shedX - 0.62, shedY + 1.47, shedZ - 1.484, 1.27, 0.59, 0.055]);
  for (const x of [shedX - 1.85, shedX + 1.85]) {
    addFixed(paint, 'Shed bollard', [x, shedY + 0.72, shedZ - 1.95, 0.10, 1.07, 0.10], true);
  }

  addBoxes(parent, 0xf1ba66, paint);
  addBoxes(parent, 0x473f36, panels);
  addBoxes(parent, 0x626d68, steel);
  addBoxes(parent, 0x3b4643, perimeter);
  addBoxes(parent, 0xa69d88, barrier);
  return {
    ...addSurveyStakes(parent, heightAt, surveyPositions),
    syncGroundMarks: addGroundMarks(parent, heightAt, [[0xf1ba66, groundPaint], [0xd5c3a2, groundMarks]]),
  };
}

export function createTerrain(scene) {
  const ground = new THREE.Group();
  ground.name = 'Training yard';
  scene.add(ground);

  const heights = new Float64Array(STRIDE * STRIDE);
  const baseline = new Float64Array(heights.length);
  const floors = new Float64Array(heights.length);
  const loose = new Float64Array(heights.length);
  const pending = new Uint8Array(heights.length);
  const slopeQueue = [];
  let slopeCursor = 0;
  const colors = new Float32Array(heights.length * 3);
  const gradeNodes = [];
  const stockpileNodes = [];
  const baseColor = new THREE.Color();
  const surfaceColor = new THREE.Color();
  const freshlyCut = new THREE.Color(0x725036);
  const freshSpoil = new THREE.Color(0x99724d);
  const gradeColor = new THREE.Color(0x96a983);
  const chunks = [];
  const obstacles = [];
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const candidates = [];
  const sweptNodes = new Set();
  let dirtyMinX = Infinity;
  let dirtyMinZ = Infinity;
  let dirtyMaxX = -Infinity;
  let dirtyMaxZ = -Infinity;
  let removed = 0;
  let dumped = 0;

  for (let z = 0; z <= LAST_NODE; z++) {
    for (let x = 0; x <= LAST_NODE; x++) {
      const index = nodeIndex(x, z);
      const worldX = coordinate(x);
      const worldZ = coordinate(z);
      heights[index] = baseline[index] = originalHeight(worldX, worldZ);
      floors[index] = baseline[index] + SITE.bedrock;
      originalColor(worldX, worldZ, x, z, baseColor).toArray(colors, index * 3);
      if (isInTrench(worldX, worldZ)) gradeNodes.push(index);
      if (isDumpSite(worldX, worldZ)) stockpileNodes.push(index);
    }
  }

  function sampleHeight(surface, x, z) {
    const gx = clamp(gridCoordinate(x), 0, LAST_NODE);
    const gz = clamp(gridCoordinate(z), 0, LAST_NODE);
    const ix = Math.min(Math.floor(gx), LAST_NODE - 1);
    const iz = Math.min(Math.floor(gz), LAST_NODE - 1);
    const fx = gx - ix;
    const fz = gz - iz;
    const northwest = surface[nodeIndex(ix, iz)];
    const northeast = surface[nodeIndex(ix + 1, iz)];
    const southwest = surface[nodeIndex(ix, iz + 1)];
    const southeast = surface[nodeIndex(ix + 1, iz + 1)];
    if (fx + fz <= 1) return northwest + (northeast - northwest) * fx + (southwest - northwest) * fz;
    return southeast + (southwest - southeast) * (1 - fx) + (northeast - southeast) * (1 - fz);
  }

  function heightAt(x, z) {
    return sampleHeight(heights, x, z);
  }

  function baselineAt(x, z) {
    return sampleHeight(baseline, x, z);
  }

  function hardFloorAt(x, z) {
    return sampleHeight(floors, x, z);
  }

  function looseDepthAt(x, z) {
    return sampleHeight(loose, x, z);
  }

  function firmHeightAt(x, z) {
    return Math.max(hardFloorAt(x, z), heightAt(x, z) - looseDepthAt(x, z));
  }

  function isWorkable(x, z) {
    return Math.max(Math.abs(x), Math.abs(z)) <= FIELD_LIMIT && baselineAt(x, z) > hardFloorAt(x, z) + 0.002;
  }

  function isDiggable(x, z) {
    return Math.max(Math.abs(x), Math.abs(z)) <= FIELD_LIMIT && heightAt(x, z) > hardFloorAt(x, z) + 0.002;
  }

  function isFoundationNode(index) {
    return floors[index] >= baseline[index] - 1e-6;
  }

  function registerObstacle(name, [x, y, z, width, height, depth], foundation) {
    const halfWidth = width / 2;
    const halfLength = depth / 2;
    const bottom = foundation ? Math.min(y - height / 2, heightAt(x, z)) : y - height / 2;
    obstacles.push({ name, x, z, halfWidth, halfLength, bottom, top: y + height / 2 });
    if (!foundation) return;

    const minX = Math.floor(gridCoordinate(x - halfWidth));
    const maxX = Math.ceil(gridCoordinate(x + halfWidth));
    const minZ = Math.floor(gridCoordinate(z - halfLength));
    const maxZ = Math.ceil(gridCoordinate(z + halfLength));
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        const node = nodeIndex(ix, iz);
        floors[node] = baseline[node];
      }
    }
  }

  function obstacleAt(point, radius = 0) {
    const radiusSquared = radius * radius;
    for (const obstacle of obstacles) {
      const dx = Math.max(0, Math.abs(point.x - obstacle.x) - obstacle.halfWidth);
      const dz = Math.max(0, Math.abs(point.z - obstacle.z) - obstacle.halfLength);
      const dy = Math.max(0, obstacle.bottom - point.y, point.y - obstacle.top);
      if (dx * dx + dy * dy + dz * dz <= radiusSquared) return obstacle.name;
    }
    return null;
  }

  function obstacleHit(point, radius = 0) {
    const radiusSquared = radius * radius;
    const clearance = radius + 0.002;
    for (const obstacle of obstacles) {
      const cx = clamp(point.x, obstacle.x - obstacle.halfWidth, obstacle.x + obstacle.halfWidth);
      const cy = clamp(point.y, obstacle.bottom, obstacle.top);
      const cz = clamp(point.z, obstacle.z - obstacle.halfLength, obstacle.z + obstacle.halfLength);
      const dx = point.x - cx;
      const dy = point.y - cy;
      const dz = point.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > radiusSquared) continue;
      let nx = dx;
      let ny = dy;
      let nz = dz;
      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) {
        nx /= dist;
        ny /= dist;
        nz /= dist;
        return {
          name: obstacle.name,
          normalX: nx, normalY: ny, normalZ: nz,
          x: cx + nx * clearance, y: cy + ny * clearance, z: cz + nz * clearance,
          obstacleX: obstacle.x, obstacleZ: obstacle.z,
        };
      }
      const penX = obstacle.halfWidth - Math.abs(point.x - obstacle.x);
      const penZ = obstacle.halfLength - Math.abs(point.z - obstacle.z);
      const penTop = obstacle.top - point.y;
      const penBottom = point.y - obstacle.bottom;
      if (penTop <= penX && penTop <= penZ && penTop <= penBottom) {
        return {
          name: obstacle.name,
          normalX: 0, normalY: 1, normalZ: 0,
          x: point.x, y: obstacle.top + clearance, z: point.z,
          obstacleX: obstacle.x, obstacleZ: obstacle.z,
        };
      }
      if (penX <= penZ) {
        nx = point.x >= obstacle.x ? 1 : -1;
        return {
          name: obstacle.name,
          normalX: nx, normalY: 0, normalZ: 0,
          x: obstacle.x + nx * (obstacle.halfWidth + clearance), y: point.y, z: point.z,
          obstacleX: obstacle.x, obstacleZ: obstacle.z,
        };
      }
      nz = point.z >= obstacle.z ? 1 : -1;
      return {
        name: obstacle.name,
        normalX: 0, normalY: 0, normalZ: nz,
        x: point.x, y: point.y, z: obstacle.z + nz * (obstacle.halfLength + clearance),
        obstacleX: obstacle.x, obstacleZ: obstacle.z,
      };
    }
    return null;
  }

  function chassisObstacleAt(x, z, yaw, halfWidth, halfLength, bottom, top) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const absCos = Math.abs(cos);
    const absSin = Math.abs(sin);
    const extentX = absCos * halfWidth + absSin * halfLength;
    const extentZ = absSin * halfWidth + absCos * halfLength;
    for (const obstacle of obstacles) {
      if (top < obstacle.bottom || bottom > obstacle.top) continue;
      const dx = obstacle.x - x;
      const dz = obstacle.z - z;
      if (Math.abs(dx) > extentX + obstacle.halfWidth || Math.abs(dz) > extentZ + obstacle.halfLength) continue;
      // The world axes bound the obstacle; these two axes bound the rotated chassis.
      const widthLimit = halfWidth + absCos * obstacle.halfWidth + absSin * obstacle.halfLength;
      const lengthLimit = halfLength + absSin * obstacle.halfWidth + absCos * obstacle.halfLength;
      if (Math.abs(dx * cos + dz * sin) <= widthLimit && Math.abs(-dx * sin + dz * cos) <= lengthLimit) {
        return obstacle.name;
      }
    }
    return null;
  }

  function markDirty(minX, minZ, maxX = minX, maxZ = minZ) {
    dirtyMinX = Math.min(dirtyMinX, minX);
    dirtyMinZ = Math.min(dirtyMinZ, minZ);
    dirtyMaxX = Math.max(dirtyMaxX, maxX);
    dirtyMaxZ = Math.max(dirtyMaxZ, maxZ);
  }

  function sync() {
    syncStakes();
    if (dirtyMinX === Infinity) return;
    for (const { startX, startZ, position, normal, color } of chunks) {
      const minX = Math.max(0, dirtyMinX - startX - 1);
      const maxX = Math.min(CHUNK_STEPS, dirtyMaxX - startX + 1);
      const minZ = Math.max(0, dirtyMinZ - startZ - 1);
      const maxZ = Math.min(CHUNK_STEPS, dirtyMaxZ - startZ + 1);
      if (maxX < minX || maxZ < minZ) continue;
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const gx = startX + x;
          const gz = startZ + z;
          const index = nodeIndex(gx, gz);
          const vertex = z * (CHUNK_STEPS + 1) + x;
          const height = heights[index];
          const delta = height - baseline[index];
          position.setY(vertex, height);

          const left = heights[nodeIndex(Math.max(0, gx - 1), gz)];
          const right = heights[nodeIndex(Math.min(LAST_NODE, gx + 1), gz)];
          const near = heights[nodeIndex(gx, Math.max(0, gz - 1))];
          const far = heights[nodeIndex(gx, Math.min(LAST_NODE, gz + 1))];
          const length = Math.hypot(left - right, CELL_SIZE * 2, near - far);
          normal.setXYZ(vertex, (left - right) / length, CELL_SIZE * 2 / length, (near - far) / length);

          surfaceColor.fromArray(colors, index * 3);
          if (delta < 0) {
            surfaceColor.lerp(freshlyCut, Math.min(0.77, -delta * 2.7));
            if (isGradeHeight(delta) && isInTrench(coordinate(gx), coordinate(gz))) surfaceColor.lerp(gradeColor, 0.27);
          } else if (delta > 0) {
            surfaceColor.lerp(freshSpoil, Math.min(1, delta * 3.6));
          }
          color.setXYZ(vertex, surfaceColor.r, surfaceColor.g, surfaceColor.b);
        }
        const rowStart = (z * (CHUNK_STEPS + 1) + minX) * 3;
        const rowSize = (maxX - minX + 1) * 3;
        position.addUpdateRange(rowStart, rowSize);
        normal.addUpdateRange(rowStart, rowSize);
        color.addUpdateRange(rowStart, rowSize);
      }
      position.needsUpdate = true;
      normal.needsUpdate = true;
      color.needsUpdate = true;
    }
    syncGroundMarks(coordinate(dirtyMinX - 1), coordinate(dirtyMinZ - 1),
      coordinate(dirtyMaxX + 1), coordinate(dirtyMaxZ + 1));
    dirtyMinX = dirtyMinZ = Infinity;
    dirtyMaxX = dirtyMaxZ = -Infinity;
  }

  for (let z = 0; z < CHUNKS_PER_SIDE; z++) {
    for (let x = 0; x < CHUNKS_PER_SIDE; x++) {
      const geometry = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_STEPS, CHUNK_STEPS);
      geometry.rotateX(-Math.PI / 2);
      const position = geometry.getAttribute('position').setUsage(THREE.DynamicDrawUsage);
      const normal = geometry.getAttribute('normal').setUsage(THREE.DynamicDrawUsage);
      const color = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('color', color);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), Math.hypot(CHUNK_SIZE / 2, CHUNK_SIZE / 2, 5));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(coordinate(x * CHUNK_STEPS) + CHUNK_SIZE / 2, 0, coordinate(z * CHUNK_STEPS) + CHUNK_SIZE / 2);
      mesh.receiveShadow = true;
      ground.add(mesh);
      chunks.push({ startX: x * CHUNK_STEPS, startZ: z * CHUNK_STEPS, position, normal, color });
    }
  }

  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(170, 170),
    new THREE.MeshStandardMaterial({ color: 0x81735e, roughness: 1 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.9;
  apron.receiveShadow = true;
  ground.add(apron);
  const { knockStakesAt, knockStakesUnderChassis, syncStakes, resetStakes, syncGroundMarks } =
    addSiteFeatures(ground, heightAt, registerObstacle);

  function gatherSweep(previous, next, width, heading, raisedOnly = false, side = null) {
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const travelSquared = dx * dx + dz * dz;
    const travel = Math.sqrt(travelSquared);
    const facingLength = heading ? Math.hypot(heading.x, heading.z) : 0;
    const forwardX = facingLength ? heading.x / facingLength : (travel ? dx / travel : 0);
    const forwardZ = facingLength ? heading.z / facingLength : (travel ? dz / travel : 1);
    const sideLength = side ? Math.hypot(side.x, side.z) : 0;
    const sideX = sideLength ? side.x / sideLength : forwardZ;
    const sideZ = sideLength ? side.z / sideLength : -forwardX;
    const sideSlope = side ? side.y : 0;
    const reach = width / 2 + CELL_SIZE / 2;
    const extent = Math.hypot(reach, LIP_REACH);
    const minX = clamp(Math.ceil(gridCoordinate(Math.min(previous.x, next.x) - extent)), 1, LAST_NODE - 1);
    const maxX = clamp(Math.floor(gridCoordinate(Math.max(previous.x, next.x) + extent)), 1, LAST_NODE - 1);
    const minZ = clamp(Math.ceil(gridCoordinate(Math.min(previous.z, next.z) - extent)), 1, LAST_NODE - 1);
    const maxZ = clamp(Math.floor(gridCoordinate(Math.max(previous.z, next.z) + extent)), 1, LAST_NODE - 1);
    let volume = 0;
    candidates.length = 0;

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const worldX = coordinate(x);
        const worldZ = coordinate(z);
        const fraction = travel
          ? clamp(((worldX - previous.x) * dx + (worldZ - previous.z) * dz) / travelSquared, 0, 1)
          : 1;
        const offsetX = worldX - lerp(previous.x, next.x, fraction);
        const offsetZ = worldZ - lerp(previous.z, next.z, fraction);
        const along = Math.abs(offsetX * forwardX + offsetZ * forwardZ);
        const signedAcross = offsetX * sideX + offsetZ * sideZ;
        const across = Math.abs(signedAcross);
        if (along >= LIP_REACH || across >= reach) continue;
        const index = nodeIndex(x, z);
        const floor = raisedOnly ? baseline[index] : floors[index];
        const cutY = lerp(previous.y, next.y, fraction) + signedAcross * sideSlope;
        const target = Math.max(floor, cutY - TOOTH_CLEARANCE);
        const depth = heights[index] - target;
        if (depth <= 0) continue;
        const alongWeight = 1 - smoothstep(along, CELL_SIZE / 2, LIP_REACH);
        const acrossWeight = smoothstep(reach - across, 0, CELL_SIZE);
        const bite = Math.min(depth, MAX_DEPTH_PER_STEP) * alongWeight * acrossWeight;
        volume += bite * NODE_AREA;
        candidates.push({ x, z, index, amount: bite });
      }
    }
    return { volume, forwardX, forwardZ };
  }

  function wakeSlope(x, z) {
    for (let iz = Math.max(1, z - 1); iz <= Math.min(LAST_NODE - 1, z + 1); iz++) {
      for (let ix = Math.max(1, x - 1); ix <= Math.min(LAST_NODE - 1, x + 1); ix++) {
        const index = nodeIndex(ix, iz);
        if (pending[index]) continue;
        pending[index] = 1;
        slopeQueue.push(index);
      }
    }
  }

  function changeSoil(x, z, index, delta) {
    heights[index] += delta;
    loose[index] = Math.max(0, loose[index] + delta);
    markDirty(x, z);
    wakeSlope(x, z);
  }

  function applySoilChanges(nodes, scale) {
    for (const { x, z, index, amount } of nodes) {
      changeSoil(x, z, index, amount * scale);
    }
  }

  const receiverAdded = new Map();
  const stagedTransfers = [];

  function shiftByContact(maxVolume, sourceVolume, centerX, centerZ, directionX, directionZ, mode) {
    const scale = Math.min(1, maxVolume / sourceVolume);
    sweptNodes.clear();
    for (const { index } of candidates) sweptNodes.add(index);
    receiverAdded.clear();
    stagedTransfers.length = 0;
    let shifted = 0;
    for (const { x, z, index, amount } of candidates) {
      const localX = coordinate(x) - centerX;
      const localZ = coordinate(z) - centerZ;
      const side = Math.sign(localX * directionX + localZ * directionZ);
      let best;
      let bestScore = -Infinity;
      for (const [dx, dz, stepDist] of REPOSE_NEIGHBORS) {
        let alignment = dx * directionX + dz * directionZ;
        if (mode === 'side') alignment = side ? alignment * side : Math.abs(alignment);
        if (mode === 'radial') alignment = Math.hypot(localX + dx * CELL_SIZE, localZ + dz * CELL_SIZE)
          - Math.hypot(localX, localZ);
        if (alignment <= 0.00001) continue;

        for (let steps = 1; steps <= 6; steps++) {
          const nx = x + dx * steps;
          const nz = z + dz * steps;
          if (nx <= 0 || nz <= 0 || nx >= LAST_NODE || nz >= LAST_NODE) break;
          const receiver = nodeIndex(nx, nz);
          if (isFoundationNode(receiver)) break;

          const effectiveHeight = heights[receiver] + (receiverAdded.get(receiver) ?? 0);
          // The tool can build a small lip. A neighboring crest above the contact cannot receive this soil.
          const rise = effectiveHeight - heights[index];
          const headroom = CONTACT_LIFT - rise;
          if (headroom <= 0) break;
          if (dx && dz && heightAt(coordinate(nx - dx / 2), coordinate(nz - dz / 2))
            > heights[index] + CONTACT_LIFT) break;
          if (sweptNodes.has(receiver)) continue;

          const distance = stepDist * steps;
          const score = alignment / distance - rise / distance;
          if (score > bestScore) {
            best = [nx, nz, receiver, headroom];
            bestScore = score;
          }
          break;
        }
      }
      if (!best) continue;
      const moved = Math.min(amount * scale, best[3] / 2);
      if (moved <= 0) continue;
      stagedTransfers.push(x, z, index, -moved, best[0], best[1], best[2], moved);
      receiverAdded.set(best[2], (receiverAdded.get(best[2]) ?? 0) + moved);
      shifted += moved * NODE_AREA;
    }
    for (let i = 0; i < stagedTransfers.length; i += 8) {
      changeSoil(stagedTransfers[i], stagedTransfers[i + 1], stagedTransfers[i + 2], stagedTransfers[i + 3]);
      changeSoil(stagedTransfers[i + 4], stagedTransfers[i + 5], stagedTransfers[i + 6], stagedTransfers[i + 7]);
    }
    return shifted;
  }

  function cut(previous, next, maxVolume, width = 0.85, heading, { displace = false, side = null } = {}) {
    if (maxVolume <= 0 || width <= 0) return 0;
    const movement = Math.hypot(next.x - previous.x, next.y - previous.y, next.z - previous.z);
    if (movement < MIN_BITE_MOVEMENT) return 0;
    const { volume, forwardX, forwardZ } = gatherSweep(previous, next, width, heading, false, side);
    if (volume <= 0) return 0;
    if (displace) return shiftByContact(maxVolume, volume, next.x, next.z, forwardZ, -forwardX, 'side');
    const scale = Math.min(1, maxVolume / volume);
    applySoilChanges(candidates, -scale);
    const moved = volume * scale;
    removed += moved;
    return moved;
  }

  function pushSoil(previous, next, maxVolume, width = 0.85, heading, { raisedOnly = false, side = null } = {}) {
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const travel = Math.hypot(dx, dz);
    if (maxVolume <= 0 || width <= 0 || travel < MIN_BITE_MOVEMENT) return 0;

    const { volume } = gatherSweep(previous, next, width, heading, raisedOnly, side);
    if (volume <= 0) return 0;
    return shiftByContact(maxVolume, volume, next.x, next.z, dx / travel, dz / travel, 'forward');
  }

  function pressSoil(x, z, radius, depth, maxVolume) {
    const minX = Math.max(1, Math.ceil(gridCoordinate(x - radius)));
    const maxX = Math.min(LAST_NODE - 1, Math.floor(gridCoordinate(x + radius)));
    const minZ = Math.max(1, Math.ceil(gridCoordinate(z - radius)));
    const maxZ = Math.min(LAST_NODE - 1, Math.floor(gridCoordinate(z + radius)));
    candidates.length = 0;
    let volume = 0;
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        const index = nodeIndex(ix, iz);
        if (isFoundationNode(index)) continue;
        const distance = Math.hypot(coordinate(ix) - x, coordinate(iz) - z);
        if (distance >= radius) continue;
        const amount = Math.min(depth * (1 - (distance / radius) ** 2), heights[index] - floors[index]);
        if (amount <= 0) continue;
        candidates.push({ x: ix, z: iz, index, amount });
        volume += amount * NODE_AREA;
      }
    }
    if (volume <= 0) return 0;
    return shiftByContact(maxVolume, volume, x, z, 0, 0, 'radial');
  }

  function spreadSpoil(x, z, volume, radius) {
    const minX = Math.max(1, Math.ceil(gridCoordinate(x - radius)));
    const maxX = Math.min(LAST_NODE - 1, Math.floor(gridCoordinate(x + radius)));
    const minZ = Math.max(1, Math.ceil(gridCoordinate(z - radius)));
    const maxZ = Math.min(LAST_NODE - 1, Math.floor(gridCoordinate(z + radius)));
    let totalWeight = 0;
    candidates.length = 0;
    const impactHeight = heightAt(x, z);

    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        const distance = Math.hypot(coordinate(ix) - x, coordinate(iz) - z);
        if (distance >= radius) continue;
        const index = nodeIndex(ix, iz);
        if (isFoundationNode(index)) continue;
        const midpoint = heightAt((coordinate(ix) + x) / 2, (coordinate(iz) + z) / 2);
        if (Math.max(heights[index], midpoint) > impactHeight + CONTACT_LIFT) continue;
        const moundHeight = Math.max(0, heights[index] - baseline[index]);
        const weight = (1 - distance / radius) ** 2 / (1 + moundHeight * 3);
        totalWeight += weight;
        candidates.push({ x: ix, z: iz, index, amount: weight });
      }
    }

    if (totalWeight <= 0) {
      candidates.length = 0;
      for (let iz = minZ; iz <= maxZ; iz++) {
        for (let ix = minX; ix <= maxX; ix++) {
          const distance = Math.hypot(coordinate(ix) - x, coordinate(iz) - z);
          if (distance >= radius) continue;
          const index = nodeIndex(ix, iz);
          if (isFoundationNode(index)) continue;
          const weight = (1 - distance / radius) ** 2 / (1 + Math.max(0, heights[index] - impactHeight) * 6);
          if (weight <= 0) continue;
          totalWeight += weight;
          candidates.push({ x: ix, z: iz, index, amount: weight });
        }
      }
    }

    if (totalWeight <= 0) {
      const cx = clamp(Math.round(gridCoordinate(x)), 1, LAST_NODE - 1);
      const cz = clamp(Math.round(gridCoordinate(z)), 1, LAST_NODE - 1);
      let bestIdx = -1;
      let bestX = cx;
      let bestZ = cz;
      let bestDistSq = Infinity;
      for (let r = 1; r <= 14; r++) {
        for (let iz = Math.max(1, cz - r); iz <= Math.min(LAST_NODE - 1, cz + r); iz++) {
          for (let ix = Math.max(1, cx - r); ix <= Math.min(LAST_NODE - 1, cx + r); ix++) {
            const idx = nodeIndex(ix, iz);
            if (isFoundationNode(idx)) continue;
            const dSq = (ix - cx) ** 2 + (iz - cz) ** 2;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = idx;
              bestX = ix;
              bestZ = iz;
            }
          }
        }
        if (bestIdx >= 0) break;
      }
      if (bestIdx >= 0) {
        changeSoil(bestX, bestZ, bestIdx, volume / NODE_AREA);
        return volume;
      }
      return 0;
    }
    applySoilChanges(candidates, volume / (totalWeight * NODE_AREA));
    return volume;
  }

  function step(dt) {
    const limit = Math.min(slopeQueue.length, slopeCursor + MAX_SLOPE_CELLS);
    const stepHeight = 1.25 * dt;
    let volume = 0;
    while (slopeCursor < limit) {
      const index = slopeQueue[slopeCursor++];
      pending[index] = 0;
      const available = heights[index] - floors[index];
      if (available <= SLOPE_TOLERANCE) continue;
      const x = index % STRIDE;
      const z = Math.floor(index / STRIDE);
      const sourceLoose = loose[index];
      const friction = sourceLoose > SLOPE_TOLERANCE ? LOOSE_FRICTION : PACKED_FRICTION;
      let excess = SLOPE_TOLERANCE;
      let receiverX = 0;
      let receiverZ = 0;

      for (const [dx, dz, distance] of REPOSE_NEIGHBORS) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx <= 0 || nz <= 0 || nx >= LAST_NODE || nz >= LAST_NODE) continue;
        const receiver = nodeIndex(nx, nz);
        if (floors[receiver] === baseline[receiver]) continue;
        // Dry slope limit: rise / run <= tan(phi). Transfer only excess height downhill.
        const difference = heights[index] - heights[receiver] - friction * distance;
        if (difference <= excess) continue;
        if (dx && dz && heightAt(coordinate(x + dx / 2), coordinate(z + dz / 2)) > heights[index]) continue;
        excess = difference;
        receiverX = nx;
        receiverZ = nz;
      }
      if (!receiverX) continue;
      const erodible = sourceLoose > SLOPE_TOLERANCE ? Math.min(available, sourceLoose) : available;
      const slide = Math.min(erodible, excess * 0.35, stepHeight);
      changeSoil(x, z, index, -slide);
      changeSoil(receiverX, receiverZ, nodeIndex(receiverX, receiverZ), slide);
      volume += slide * NODE_AREA;
    }
    if (slopeCursor >= 1024 || slopeCursor === slopeQueue.length) {
      slopeQueue.splice(0, slopeCursor);
      slopeCursor = 0;
    }
    return volume;
  }

  function deposit(x, z, volume) {
    if (volume <= 0 || Math.max(Math.abs(x), Math.abs(z)) > FIELD_LIMIT) return 0;
    const deposited = spreadSpoil(x, z, volume, DEPOSIT_RADIUS);
    dumped += deposited;
    return deposited;
  }

  function metrics() {
    let onGrade = 0;
    for (const index of gradeNodes) {
      if (isGradeHeight(heights[index] - baseline[index])) onGrade++;
    }
    let delivered = 0;
    for (const index of stockpileNodes) delivered += (heights[index] - baseline[index]) * NODE_AREA;
    return { removed, dumped, delivered: Math.max(0, delivered), grade: onGrade / gradeNodes.length };
  }

  function reset() {
    heights.set(baseline);
    loose.fill(0);
    pending.fill(0);
    slopeQueue.length = 0;
    slopeCursor = 0;
    removed = dumped = 0;
    resetStakes();
    markDirty(0, 0, LAST_NODE, LAST_NODE);
    sync();
  }

  reset();
  return {
    fieldLimit: FIELD_LIMIT, obstacles, heightAt, baselineAt, hardFloorAt, looseDepthAt, firmHeightAt,
    isWorkable, isDiggable, isDumpSite, obstacleAt, obstacleHit, chassisObstacleAt, cut, pushSoil, pressSoil,
    deposit, step, metrics, reset, sync, knockStakesAt, knockStakesUnderChassis,
  };
}
