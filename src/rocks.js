import {
  Color, DodecahedronGeometry, DynamicDrawUsage, InstancedMesh, MathUtils, Matrix4,
  MeshStandardMaterial, Object3D, Quaternion, Vector3,
} from 'three';
import { EXCAVATOR_GEOMETRY } from './excavator-model.js';
import { SITE, YARD_RIM_ROCKS } from './terrain.js';

// Each entry sets the worksite ground position, broad radius, and stone tint.
const practiceDeposits = [
  [0.06, 3.12, 0.166, 0x6f7068],
  [1.66, 3.24, 0.196, 0x686f6b], [1.92, 3.63, 0.139, 0x8b8171],
  [2.25, 3.48, 0.210, 0x8b8980], [2.53, 3.05, 0.137, 0x747a73],
  [2.64, 3.66, 0.170, 0x746c5c], [2.10, 3.92, 0.123, 0x8e8f80],
  [-1.83, 3.53, 0.203, 0x7e8076], [-2.18, 3.38, 0.141, 0x746e62],
  [-2.34, 3.78, 0.125, 0x8c8d7b], [-2.57, 3.38, 0.171, 0x646c66],
  [-2.10, 4.10, 0.182, 0x8d8171],
];
const deposits = [
  ...practiceDeposits.map(([x, z, radius, tint]) => [x, z, radius, tint]),
  ...YARD_RIM_ROCKS,
];
const pocketSlots = [[0, -0.56], [-0.22, -0.54], [0.22, -0.54], [-0.21, -0.27], [0.21, -0.27]];
const openingDown = -EXCAVATOR_GEOMETRY.bucketOpening.y;
const openingForward = EXCAVATOR_GEOMETRY.bucketOpening.z;
const halfLip = EXCAVATOR_GEOMETRY.bucketWidth / 2;
const trackHalfLength = EXCAVATOR_GEOMETRY.trackLength / 2;
const trackHalfWidth = EXCAVATOR_GEOMETRY.trackWidth / 2 - EXCAVATOR_GEOMETRY.trackContactX;
const trackCenters = [-EXCAVATOR_GEOMETRY.trackContactX, EXCAVATOR_GEOMETRY.trackContactX];
const maximumStoneRadius = 0.29;
const movementAxes = ['y', 'x', 'z'];
const bucketProfile = EXCAVATOR_GEOMETRY.bucketProfile;
const shellProfile = [...bucketProfile, [EXCAVATOR_GEOMETRY.bucketTip.z, EXCAVATOR_GEOMETRY.bucketTip.y]];
const up = new Vector3(0, 1, 0);
const { clamp } = MathUtils;
const isStowed = (rock) => rock.slot >= 0 || rock.onTruck;

function stoneGeometry() {
  const geometry = new DodecahedronGeometry(1, 0);
  const positions = geometry.attributes.position;
  const supportPoints = new Map();
  for (let index = 0; index < positions.count; index++) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const wobble = 1 + Math.sin(x * 11.3 + y * 23.9 + z * 17.1) * 0.11;
    const point = new Vector3(x * wobble, y * wobble, z * wobble);
    positions.setXYZ(index, point.x, point.y, point.z);
    supportPoints.set(`${x},${y},${z}`, point);
  }
  geometry.computeVertexNormals();
  return { geometry, supportPoints: [...supportPoints.values()] };
}

export function createRocks(scene, terrain) {
  const { geometry, supportPoints } = stoneGeometry();
  const material = new MeshStandardMaterial({ roughness: 1, flatShading: true });
  const group = new InstancedMesh(geometry, material, deposits.length);
  group.name = 'Loose yard rocks';
  group.castShadow = true;
  group.receiveShadow = true;
  group.frustumCulled = false;
  group.instanceMatrix.setUsage(DynamicDrawUsage);
  scene.add(group);

  const transform = new Object3D();
  const inverse = new Quaternion();
  const rollAxis = new Vector3();
  const roll = new Quaternion();
  const rockColor = new Color();
  const rocks = deposits.map(([x, z, radius, tint], index) => {
    const scale = new Vector3(radius * (0.93 + Math.sin(index * 2.1) * 0.11),
      radius * (0.65 + Math.cos(index * 2.3) * 0.09), radius * (0.85 + Math.sin(index * 3) * 0.10));
    group.setColorAt(index, rockColor.setHex(tint));
    return {
      index, x, z, scale,
      footprint: Math.max(scale.x, scale.z) * 0.94,
      volume: 4 * Math.PI * scale.x * scale.y * scale.z / 3,
      collectable: radius <= maximumStoneRadius,
      position: new Vector3(), velocity: new Vector3(), rotation: new Quaternion(),
      stepStart: new Vector3(),
      drawnPosition: new Vector3(), drawnRotation: new Quaternion(),
      stowedRotation: new Quaternion().setFromAxisAngle(up, Math.sin(index * 4) * 2),
      localRotation: new Quaternion(), offset: new Vector3(),
      support: Array.from({ length: supportPoints.length + 1 }, () => new Vector3()), supportCount: 0,
      height: 0, slot: -1, onTruck: false, cooldown: 0, tumble: 0, exiting: false,
    };
  });

  const telemetry = { carriedVolume: 0, carriedCount: 0, pickedUp: 0, dropped: 0,
    displacedSoil: 0, impactPoint: new Vector3() };
  const sweep = new Vector3();
  const opening = new Vector3();
  const across = new Vector3();
  const back = new Vector3();
  const vertical = new Vector3();
  const along = new Vector3();
  const relative = new Vector3();
  const currentBucketInverse = new Quaternion();
  const previousBucketInverse = new Quaternion();
  const shellFrom = new Vector3();
  const shellTo = new Vector3();
  const shellTravel = new Vector3();
  const shellSample = new Vector3();
  const shellPoint = new Vector3();
  const shellNormal = new Vector3();
  const shellVelocity = new Vector3();
  const escapeDirection = new Vector3();
  const lastCarriedPosition = new Vector3();
  const proposedPosition = new Vector3();
  const axisStart = new Vector3();
  const obstacleProbe = new Vector3();
  const soilTravel = new Vector3();
  const soilNormal = new Vector3();
  const groundStart = new Vector3();
  const bucketRotation = new Quaternion();
  const basis = new Matrix4();
  const trackFrame = { x: 0, y: 0, z: 0, dx: 0, dz: 0, sin: 0, cos: 1, deltaSin: 0, deltaCos: 0 };

  // Deterministically separate rim rocks from earlier rocks and scenery obstacles without moving practiceDeposits.
  for (let i = practiceDeposits.length; i < rocks.length; i++) {
    const rock = rocks[i];
    const limit = (terrain.fieldLimit ?? SITE.halfSize - 0.25) - rock.footprint;
    for (let attempt = 0; attempt < 24; attempt++) {
      let conflict = false;
      const groundY = terrain.heightAt(rock.x, rock.z);
      obstacleProbe.set(rock.x, groundY + rock.scale.y, rock.z);
      if (terrain.obstacleAt?.(obstacleProbe, rock.footprint + 0.15)) {
        conflict = true;
      } else if (SITE.carPark
        && Math.abs(rock.x - SITE.carPark.x) < SITE.carPark.width / 2 + 0.6
        && Math.abs(rock.z - SITE.carPark.z) < SITE.carPark.length / 2 + 0.6) {
        conflict = true;
      } else {
        for (let j = 0; j < i; j++) {
          const other = rocks[j];
          const minDist = (rock.footprint + other.footprint) * 0.95;
          if (Math.hypot(rock.x - other.x, rock.z - other.z) < minDist) {
            conflict = true;
            break;
          }
        }
      }
      if (!conflict) break;
      const angle = i * 2.39996 + attempt * 0.7;
      const step = 0.22 + rock.footprint * 0.65;
      rock.x = clamp(rock.x + Math.cos(angle) * step, -limit, limit);
      rock.z = clamp(rock.z + Math.sin(angle) * step, -limit, limit);
    }
  }

  const chassisBoxCenters = [-EXCAVATOR_GEOMETRY.trackContactX, 0, EXCAVATOR_GEOMETRY.trackContactX];
  const chassisBellyHalfWidth = EXCAVATOR_GEOMETRY.trackContactX - trackHalfWidth;

  function restingHeight(rock) {
    let lowest = Infinity;
    for (let i = 0; i < supportPoints.length; i++) {
      const sample = rock.support[i].copy(supportPoints[i]).multiply(rock.scale).applyQuaternion(rock.rotation);
      if (sample.y < lowest) lowest = sample.y;
    }
    const height = -lowest;
    const capCutoff = -height * 0.35;
    let count = 0;
    for (let i = 0; i < supportPoints.length; i++) {
      if (rock.support[i].y > capCutoff) continue;
      rock.support[count].copy(rock.support[i]);
      count++;
    }
    if (count < 3) {
      count = 0;
      for (let i = 0; i < supportPoints.length; i++) {
        const sample = rock.support[i].copy(supportPoints[i]).multiply(rock.scale).applyQuaternion(rock.rotation);
        if (sample.y > 0) continue;
        rock.support[count].copy(sample);
        count++;
      }
    }
    rock.support[count].set(0, -height, 0);
    rock.supportCount = count + 1;
    return height;
  }

  function firmHeightSample(x, z) {
    return terrain.firmHeightAt ? terrain.firmHeightAt(x, z) : terrain.heightAt(x, z) - terrain.looseDepthAt(x, z);
  }

  function firmSupportingHeight(rock, x = rock.position.x, z = rock.position.z) {
    let support = -Infinity;
    for (let i = 0; i < rock.supportCount; i++) {
      const point = rock.support[i];
      const contactX = x + point.x;
      const contactZ = z + point.z;
      support = Math.max(support, firmHeightSample(contactX, contactZ) - point.y);
    }
    return support;
  }

  function surfaceSupportingHeight(rock, x = rock.position.x, z = rock.position.z) {
    let support = -Infinity;
    for (let i = 0; i < rock.supportCount; i++) {
      const point = rock.support[i];
      const contactX = x + point.x;
      const contactZ = z + point.z;
      const embed = Math.min(terrain.looseDepthAt(contactX, contactZ), rock.height * 0.45);
      support = Math.max(support, terrain.heightAt(contactX, contactZ) - embed - point.y);
    }
    return support;
  }

  function clampToYard(rock) {
    const limit = (terrain.fieldLimit ?? SITE.halfSize - 0.25) - rock.footprint;
    if (rock.position.x > limit) {
      rock.position.x = limit;
      if (rock.velocity.x > 0) rock.velocity.x = 0;
    } else if (rock.position.x < -limit) {
      rock.position.x = -limit;
      if (rock.velocity.x < 0) rock.velocity.x = 0;
    }
    if (rock.position.z > limit) {
      rock.position.z = limit;
      if (rock.velocity.z > 0) rock.velocity.z = 0;
    } else if (rock.position.z < -limit) {
      rock.position.z = -limit;
      if (rock.velocity.z < 0) rock.velocity.z = 0;
    }
  }

  function updateMesh(rock, position, rotation, force = false) {
    const samePosition = position.distanceToSquared(rock.drawnPosition) < 1e-10;
    const sameRotation = Math.abs(rotation.dot(rock.drawnRotation)) > 1 - 1e-10;
    if (samePosition && sameRotation && !force) return false;
    transform.position.copy(position);
    transform.quaternion.copy(rotation);
    transform.scale.copy(rock.scale);
    transform.updateMatrix();
    group.setMatrixAt(rock.index, transform.matrix);
    rock.drawnPosition.copy(position);
    rock.drawnRotation.copy(rotation);
    return true;
  }

  function drawCargo(rock, position, rotation) {
    if (updateMesh(rock, position, rotation)) group.instanceMatrix.needsUpdate = true;
  }

  function syncMeshes(force = false) {
    let changed = false;
    for (const rock of rocks) {
      if (updateMesh(rock, rock.position, rock.rotation, force)) changed = true;
    }
    if (changed) group.instanceMatrix.needsUpdate = true;
  }

  function reset() {
    Object.assign(telemetry, { carriedVolume: 0, carriedCount: 0, pickedUp: 0, dropped: 0, displacedSoil: 0 });
    rocks.forEach((rock, index) => {
      rock.rotation.setFromAxisAngle(up, (index + 2) * 2.39);
      rock.height = restingHeight(rock);
      rock.position.set(rock.x, 0, rock.z);
      rock.position.y = surfaceSupportingHeight(rock);
      rock.velocity.set(0, 0, 0);
      rock.slot = -1;
      rock.onTruck = false;
      rock.cooldown = 0;
      rock.tumble = 0;
      rock.exiting = false;
    });
    syncMeshes(true);
  }

  function alignBucket(bucket) {
    opening.copy(bucket.opening).normalize();
    if (bucket.side) across.copy(bucket.side);
    else across.set(bucket.forward.z, 0, -bucket.forward.x);
    across.addScaledVector(opening, -across.dot(opening)).normalize();
    back.crossVectors(opening, across);
    vertical.copy(back).multiplyScalar(openingForward).addScaledVector(opening, -openingDown);
    along.copy(back).multiplyScalar(openingDown).addScaledVector(opening, openingForward);
    basis.makeBasis(across, vertical, along);
    bucketRotation.setFromRotationMatrix(basis).normalize();
  }

  function choosePocket(rock, lateral, longitudinal) {
    let nearest = -1;
    let bestDistance = Infinity;
    for (const [index, [x, z]] of pocketSlots.entries()) {
      const blocked = rocks.some((other) => {
        if (other.slot < 0) return false;
        const [otherX, otherZ] = pocketSlots[other.slot];
        return Math.hypot(otherX - x, otherZ - z) < (rock.footprint + other.footprint) * 0.87;
      });
      if (blocked) continue;
      const distance = (lateral - x) ** 2 + (longitudinal - z) ** 2;
      if (distance < bestDistance) {
        nearest = index;
        bestDistance = distance;
      }
    }
    return nearest;
  }

  function tryCapture(rock, bucket, sweepLengthSq, inward) {
    if (rock.cooldown > 0) return false;
    relative.copy(rock.position).sub(bucket.previousTip);
    const fraction = clamp(relative.dot(sweep) / sweepLengthSq, 0, 1);
    relative.addScaledVector(sweep, -fraction);
    const lateral = relative.dot(across);
    const rise = relative.dot(vertical);
    const reach = relative.dot(along);
    const radius = rock.footprint;
    const fromEdge = Math.max(0, Math.abs(lateral) - halfLip);
    const penetration = radius + 0.045 - Math.hypot(rise, reach, fromEdge);
    const contact = penetration > 0;
    const surfaceY = terrain.heightAt(rock.position.x, rock.position.z);
    const exposedEnough = rock.position.y + rock.height * 0.35 >= surfaceY - 0.08
      || Math.min(bucket.previousTip.y, bucket.tip.y) <= rock.position.y + 0.04;
    const wrapsAround = rock.collectable && inward > 0.0007 && bucket.curl > 0.02 && opening.y > -0.83
      && exposedEnough
      && Math.abs(lateral) + radius < halfLip + 0.018
      && rise >= -radius * 0.82 && rise <= radius * 1.35
      && reach > -radius * 1.5 && reach < radius * 0.66
      && Math.min(bucket.previousTip.y, bucket.tip.y) < rock.position.y + 0.022;
    const hasRoom = telemetry.carriedVolume + rock.volume <= bucket.freeVolume + 0.00001;

    if (contact && wrapsAround && hasRoom) {
      const slot = choosePocket(rock, lateral, reach);
      if (slot >= 0) {
        rock.slot = slot;
        rock.offset.copy(rock.position).sub(bucket.tip).applyQuaternion(inverse.copy(bucketRotation).invert());
        rock.localRotation.copy(inverse).multiply(rock.rotation);
        rock.velocity.set(0, 0, 0);
        rock.tumble = 0;
        rock.exiting = false;
        telemetry.carriedVolume += rock.volume;
        telemetry.carriedCount++;
        telemetry.pickedUp++;
        return true;
      }
    }

    return false;
  }

  function shellDistance(point) {
    const x = clamp(point.x, -halfLip, halfLip);
    let closest = Infinity;
    let sideDistance = Infinity;
    let sideY = 0;
    let sideZ = 0;
    let insideSide = false;
    for (let i = 1; i <= shellProfile.length; i++) {
      const [z, y] = shellProfile[i - 1];
      const [endZ, endY] = shellProfile[i % shellProfile.length];
      const dy = endY - y;
      const dz = endZ - z;
      const along = clamp(((point.y - y) * dy + (point.z - z) * dz) / (dy * dy + dz * dz), 0, 1);
      const nearY = y + dy * along;
      const nearZ = z + dz * along;
      const distance = (point.y - nearY) ** 2 + (point.z - nearZ) ** 2;
      if (distance < sideDistance) {
        sideDistance = distance;
        sideY = nearY;
        sideZ = nearZ;
      }
      if ((z > point.z) !== (endZ > point.z) && point.y < y + dy * (point.z - z) / dz) insideSide = !insideSide;
      // The end segment closes the side plates only. The mouth has no collision panel.
      if (i === shellProfile.length || distance + (point.x - x) ** 2 >= closest) continue;
      closest = distance + (point.x - x) ** 2;
      shellPoint.set(x, nearY, nearZ);
    }
    const sideX = Math.sign(point.x || 1) * halfLip;
    const sideCandidate = (point.x - sideX) ** 2 + (insideSide ? 0 : sideDistance);
    if (sideCandidate < closest) {
      closest = sideCandidate;
      shellPoint.set(sideX, insideSide ? point.y : sideY, insideSide ? point.z : sideZ);
    }
    return Math.sqrt(closest);
  }

  function resolveBucketShell(rock, bucket, dt) {
    const { position, stepStart, velocity } = rock;
    const radius = Math.min(rock.footprint, rock.height * 1.25) + 0.014;
    shellFrom.copy(stepStart).sub(bucket.previousWrist).applyQuaternion(previousBucketInverse);
    shellTo.copy(position).sub(bucket.wrist).applyQuaternion(currentBucketInverse);
    if (Math.min(shellFrom.x, shellTo.x) > halfLip + radius || Math.max(shellFrom.x, shellTo.x) < -halfLip - radius
      || Math.min(shellFrom.y, shellTo.y) > 0.35 + radius || Math.max(shellFrom.y, shellTo.y) < -0.16 - radius
      || Math.min(shellFrom.z, shellTo.z) > 0.80 + radius || Math.max(shellFrom.z, shellTo.z) < -0.18 - radius) return;

    shellTravel.subVectors(shellTo, shellFrom);
    const samples = Math.max(1, Math.ceil(shellTravel.length() / Math.max(0.014, radius * 0.32)));
    for (let index = 0; index <= samples; index++) {
      shellSample.lerpVectors(shellFrom, shellTo, index / samples);
      const gap = shellDistance(shellSample);
      if (gap >= radius) continue;
      shellNormal.subVectors(shellSample, shellPoint);
      if (gap < 0.00001) {
        if (shellTravel.lengthSq() > 1e-10) shellNormal.copy(shellTravel).negate();
        else shellNormal.set(Math.sign(shellSample.x) || 0, 1, 0);
      }
      if (shellNormal.lengthSq() < 1e-10) shellNormal.set(0, 1, 0);
      shellNormal.normalize();
      if (index > 0 && shellTravel.dot(shellNormal) >= -0.00001) continue;

      const pushOut = radius - gap + 0.001;
      shellSample.addScaledVector(shellNormal, pushOut);
      shellVelocity.copy(shellPoint).applyQuaternion(bucket.attitude).add(bucket.wrist);
      shellTo.copy(shellPoint).applyQuaternion(bucket.previousAttitude).add(bucket.previousWrist);
      shellVelocity.sub(shellTo).multiplyScalar(1 / dt).clampLength(0, 6);
      position.copy(shellSample).applyQuaternion(bucket.attitude).add(bucket.wrist);
      shellNormal.applyQuaternion(bucket.attitude);
      const inwardSpeed = velocity.dot(shellNormal) - shellVelocity.dot(shellNormal);
      if (inwardSpeed < 0) velocity.addScaledVector(shellNormal, -1.06 * inwardSpeed);

      const floor = firmSupportingHeight(rock);
      if (position.y >= floor) {
        clampToYard(rock);
        return;
      }
      position.y = floor;
      velocity.y = Math.max(0, velocity.y);
      if (shellNormal.y > -0.12) {
        clampToYard(rock);
        return;
      }

      // With solid ground below it, a pinched rock escapes toward a free side of the bucket.
      escapeDirection.set(shellNormal.x, 0, shellNormal.z);
      if (escapeDirection.lengthSq() < 0.09) {
        escapeDirection.set(across.x, 0, across.z).multiplyScalar(Math.sign(shellSample.x || 1));
      }
      escapeDirection.normalize();
      const maxAttempts = Math.ceil((halfLip + radius) / 0.04) + 4;
      const obsRadius = Math.max(rock.height, rock.footprint * 0.87);
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        shellSample.copy(position).sub(bucket.wrist).applyQuaternion(currentBucketInverse);
        if (shellDistance(shellSample) >= radius) break;
        const prevX = position.x;
        const prevY = position.y;
        const prevZ = position.z;
        position.addScaledVector(escapeDirection, 0.04);
        position.y = firmSupportingHeight(rock);
        if (terrain.obstacleAt?.(position, obsRadius)) {
          position.set(prevX, prevY, prevZ);
          break;
        }
      }
      velocity.addScaledVector(escapeDirection, 0.25);
      clampToYard(rock);
      return;
    }
  }

  function carry(rock, bucket, dt) {
    const [x, z] = pocketSlots[rock.slot];
    const release = bucket.releasing ?? false;
    if (bucket.curl > 0) rock.exiting = false;
    else if (release) rock.exiting = true;

    // Slide through the opening. With the bucket upright, gravity takes the
    // stone toward the lower edge of the mouth before it leaves the shell.
    const downhill = clamp(-along.y, -1, 1);
    const exitDepth = -rock.scale.y * 1.22 - 0.025;
    const exitReach = clamp(z + downhill * 0.21, -0.75, -0.18);
    const targetY = rock.exiting ? exitDepth : 0.225 - rock.scale.y * 0.28;
    const targetZ = rock.exiting ? exitReach : z;
    const rate = 1 - Math.exp(-(rock.exiting ? 14 : 9) * dt);
    rock.offset.x += (x - rock.offset.x) * rate;
    rock.offset.y += (targetY - rock.offset.y) * rate;
    rock.offset.z += (targetZ - rock.offset.z) * rate;
    rock.localRotation.slerp(rock.stowedRotation, rate);
    lastCarriedPosition.copy(rock.position);
    rock.position.copy(rock.offset).applyQuaternion(bucketRotation).add(bucket.tip);
    rock.rotation.copy(bucketRotation).multiply(rock.localRotation);

    if (!rock.exiting || rock.offset.y > 0.06) return;
    rock.height = restingHeight(rock);
    const firmFloor = firmSupportingHeight(rock);
    if (rock.offset.y > exitDepth + 0.035 && rock.position.y > firmFloor) return;

    rock.slot = -1;
    rock.exiting = false;
    rock.cooldown = 0.48;
    rock.tumble = 1.25;
    rock.velocity.subVectors(rock.position, lastCarriedPosition).multiplyScalar(0.74 / dt).clampLength(0, 2.2)
      .addScaledVector(vertical, -0.38);
    rock.position.y = Math.max(rock.position.y, firmFloor);
    if (rock.position.y === firmFloor) rock.velocity.y = Math.max(0, rock.velocity.y);
    const obsRadius = Math.max(rock.height, rock.footprint * 0.87);
    const hit = terrain.obstacleHit?.(rock.position, obsRadius);
    if (hit) {
      rock.position.set(hit.x, Math.max(hit.y, firmSupportingHeight(rock, hit.x, hit.z)), hit.z);
    }
    clampToYard(rock);
    telemetry.carriedVolume = Math.max(0, telemetry.carriedVolume - rock.volume);
    telemetry.carriedCount--;
    telemetry.dropped++;
  }

  function alignTracks(bucket) {
    const current = bucket.chassis;
    const previous = bucket.previousChassis;
    if (!current || !previous) return false;
    const dx = current.x - previous.x;
    const dz = current.z - previous.z;
    if (Math.abs(dx) + Math.abs(dz) + Math.abs(current.yaw - previous.yaw) < 1e-6) return false;

    const sin = Math.sin(current.yaw);
    const cos = Math.cos(current.yaw);
    Object.assign(trackFrame, { x: current.x, y: current.y, z: current.z, dx, dz, sin, cos,
      deltaSin: sin - Math.sin(previous.yaw), deltaCos: cos - Math.cos(previous.yaw) });
    return true;
  }

  function pushWithTracks(rock, dt) {
    const { x, y, z, dx, dz, cos, sin, deltaCos, deltaSin } = trackFrame;
    if (rock.position.y - rock.height > y + 0.88 || rock.position.y + rock.height < y - 0.13) return;
    const worldX = rock.position.x - x;
    const worldZ = rock.position.z - z;
    const localX = cos * worldX + sin * worldZ;
    const localZ = -sin * worldX + cos * worldZ;
    const radius = rock.footprint;
    if (Math.abs(localX) > EXCAVATOR_GEOMETRY.trackWidth / 2 + radius) return;
    const edgeZ = clamp(localZ, -trackHalfLength, trackHalfLength);
    if (Math.abs(localZ - edgeZ) >= radius) return;

    for (const center of chassisBoxCenters) {
      const boxHalfWidth = center === 0 ? chassisBellyHalfWidth : trackHalfWidth;
      const boxHalfLength = center === 0 ? trackHalfLength * 0.85 : trackHalfLength;
      if (center === 0 && rock.position.y + rock.height <= y + 0.30) continue;
      const boxEdgeZ = clamp(localZ, -boxHalfLength, boxHalfLength);
      const edgeX = clamp(localX, center - boxHalfWidth, center + boxHalfWidth);
      let normalX = localX - edgeX;
      let normalZ = localZ - boxEdgeZ;
      const distance = Math.hypot(normalX, normalZ);
      if (distance >= radius) continue;

      if (distance > 1e-5) {
        normalX /= distance;
        normalZ /= distance;
      } else if (boxHalfWidth - Math.abs(localX - center) < boxHalfLength - Math.abs(localZ)) {
        normalX = localX < center ? -1 : 1;
        normalZ = 0;
      } else {
        normalX = 0;
        normalZ = localZ < 0 ? -1 : 1;
      }

      const nx = cos * normalX - sin * normalZ;
      const nz = sin * normalX + cos * normalZ;
      const surfaceDx = dx + deltaCos * edgeX - deltaSin * boxEdgeZ;
      const surfaceDz = dz + deltaSin * edgeX + deltaCos * boxEdgeZ;
      const approach = (surfaceDx * nx + surfaceDz * nz) / dt;
      if (approach <= 0) continue;

      const speed = approach / (1 + rock.volume * 1.28);
      const needed = Math.max(0, speed - rock.velocity.x * nx - rock.velocity.z * nz);
      rock.velocity.x += nx * needed;
      rock.velocity.z += nz * needed;

      const overlap = rock.volume <= 0.20 ? (radius - distance) : Math.min(radius - distance, approach * dt * 0.76);
      rock.position.x += nx * overlap;
      rock.position.z += nz * overlap;
    }
  }

  function groundMotion(rock, dt) {
    const pos = rock.position;
    const velocity = rock.velocity;
    const startSurfaceFloor = surfaceSupportingHeight(rock);
    const startFirmFloor = firmSupportingHeight(rock);
    const wasAboveSurface = pos.y >= startSurfaceFloor - 0.015;
    const burialDepth = Math.max(0, terrain.heightAt(pos.x, pos.z) - (pos.y - rock.height));
    const burialFraction = clamp(burialDepth / Math.max(0.05, 2 * rock.height), 0, 1);
    const grounded = (pos.y <= startSurfaceFloor + 0.008 || pos.y <= startFirmFloor + 0.008) && velocity.y <= 0;
    if (grounded) {
      const spacing = clamp(rock.footprint * 0.65, 0.15, 0.45);
      const downhillX = (terrain.heightAt(pos.x - spacing, pos.z) - terrain.heightAt(pos.x + spacing, pos.z)) / (2 * spacing);
      const downhillZ = (terrain.heightAt(pos.x, pos.z - spacing) - terrain.heightAt(pos.x, pos.z + spacing)) / (2 * spacing);
      const slope = Math.hypot(downhillX, downhillZ);
      if (slope > 0.35) {
        const slopePush = (1 - burialFraction) * dt * 3.6;
        velocity.x += downhillX * slopePush;
        velocity.z += downhillZ * slopePush;
      } else if (burialFraction < 0.25 && Math.hypot(velocity.x, velocity.z) < 0.02) {
        const edgeDropX = (terrain.heightAt(pos.x - spacing, pos.z) - terrain.heightAt(pos.x + spacing, pos.z));
        const edgeDropZ = (terrain.heightAt(pos.x, pos.z - spacing) - terrain.heightAt(pos.x, pos.z + spacing));
        if (Math.hypot(edgeDropX, edgeDropZ) > rock.height * 0.55) {
          velocity.x += edgeDropX * dt * 2.2;
          velocity.z += edgeDropZ * dt * 2.2;
          rock.tumble = Math.max(rock.tumble, 0.35);
        }
      }
      const drag = Math.exp(-(4.4 + burialFraction * 22) * dt);
      velocity.x *= drag;
      velocity.z *= drag;
      if (Math.hypot(velocity.x, velocity.z) < 0.019) {
        velocity.x = 0;
        velocity.z = 0;
      }
    }

    const speed = Math.hypot(velocity.x, velocity.z);
    if (grounded && speed > 0 && burialFraction < 0.65) {
      rollAxis.set(velocity.z / speed, 0, -velocity.x / speed);
      roll.setFromAxisAngle(rollAxis, speed * dt / rock.footprint);
      rock.rotation.premultiply(roll);
      rock.height = restingHeight(rock);
    } else if (rock.tumble > 0.03) {
      rollAxis.set(velocity.z + 0.2, 0.15, -velocity.x + 0.3).normalize();
      roll.setFromAxisAngle(rollAxis, rock.tumble * dt * 4);
      rock.rotation.premultiply(roll);
      rock.height = restingHeight(rock);
      rock.tumble *= Math.exp(-1.16 * dt);
    }

    velocity.y -= 9.81 * dt;
    groundStart.copy(pos);
    pos.addScaledVector(velocity, dt);
    const horizontalSamples = Math.ceil(Math.hypot(pos.x - groundStart.x, pos.z - groundStart.z) / 0.065);
    const maxClimb = Math.min(0.11, rock.height * 0.65);
    if (wasAboveSurface && horizontalSamples > 0) {
      for (let i = 1; i <= horizontalSamples; i++) {
        const fraction = i / horizontalSamples;
        const x = MathUtils.lerp(groundStart.x, pos.x, fraction);
        const y = MathUtils.lerp(groundStart.y, pos.y, fraction);
        const z = MathUtils.lerp(groundStart.z, pos.z, fraction);
        const ridge = surfaceSupportingHeight(rock, x, z);
        if (ridge <= y + maxClimb) continue;
        const prevFrac = (i - 1) / horizontalSamples;
        pos.set(MathUtils.lerp(groundStart.x, pos.x, prevFrac), y, MathUtils.lerp(groundStart.z, pos.z, prevFrac));
        velocity.x *= -0.25;
        velocity.z *= -0.25;
        break;
      }
    }

    let firmFloor = firmSupportingHeight(rock);
    let surfaceFloor = Math.max(firmFloor, surfaceSupportingHeight(rock));
    if (wasAboveSurface) {
      if (pos.y < surfaceFloor) {
        if (velocity.y < -1.65) {
          const radius = Math.max(0.26, rock.footprint * 1.23);
          const depth = Math.min(0.12, rock.footprint * 0.05 - velocity.y * 0.015);
          const moved = terrain.pressSoil(pos.x, pos.z, radius, depth, Math.min(0.095, rock.volume * 0.32));
          if (moved > 0) {
            telemetry.displacedSoil += moved;
            telemetry.impactPoint.set(pos.x, terrain.heightAt(pos.x, pos.z), pos.z);
          }
          firmFloor = firmSupportingHeight(rock);
          surfaceFloor = Math.max(firmFloor, surfaceSupportingHeight(rock));
        }
        pos.y = surfaceFloor;
        if (velocity.y < -0.80) {
          velocity.multiplyScalar(0.71);
          velocity.y *= -0.35;
        } else {
          velocity.y = 0;
          rock.tumble = 0;
        }
      }
    } else {
      // Embedded or buried inside loose soil: loose overburden never lifts the rock upward,
      // while the soil column beneath still supports it until undercut.
      if (pos.y < firmFloor) {
        pos.y = firmFloor;
        if (velocity.y < 0) velocity.y = 0;
        rock.tumble = 0;
      } else if (pos.y <= surfaceFloor) {
        pos.y = Math.min(groundStart.y, surfaceFloor);
        if (velocity.y < 0) velocity.y = 0;
        rock.tumble = 0;
      }
    }
    clampToYard(rock);
  }

  function separateLoose() {
    for (let first = 0; first < rocks.length; first++) {
      const a = rocks[first];
      if (isStowed(a)) continue;
      for (let second = first + 1; second < rocks.length; second++) {
        const b = rocks[second];
        if (isStowed(b) || Math.abs(a.position.y - b.position.y) > a.height + b.height) continue;
        let dx = a.position.x - b.position.x;
        let dz = a.position.z - b.position.z;
        const collisionDistance = (a.footprint + b.footprint) * 0.83;
        if (Math.abs(dx) >= collisionDistance || Math.abs(dz) >= collisionDistance) continue;
        let distanceSq = dx ** 2 + dz ** 2;
        if (distanceSq >= collisionDistance ** 2) continue;
        if (distanceSq < 1e-8) {
          const angle = first * 1.6180339 + second * 2.3999632;
          dx = Math.cos(angle) * 1e-4;
          dz = Math.sin(angle) * 1e-4;
          distanceSq = dx * dx + dz * dz;
        }
        const distance = Math.sqrt(distanceSq);
        const totalVolume = a.volume + b.volume;
        const shareA = b.volume / totalVolume;
        const shareB = a.volume / totalVolume;
        const squeeze = (collisionDistance - distance) * 0.98;
        const nx = dx / distance;
        const nz = dz / distance;
        a.position.x += nx * squeeze * shareA;
        a.position.z += nz * squeeze * shareA;
        b.position.x -= nx * squeeze * shareB;
        b.position.z -= nz * squeeze * shareB;
        const approach = (b.velocity.x - a.velocity.x) * nx + (b.velocity.z - a.velocity.z) * nz;
        if (approach <= 0) continue;
        const impulse = approach * 1.08;
        a.velocity.x += nx * impulse * shareA;
        a.velocity.z += nz * impulse * shareA;
        b.velocity.x -= nx * impulse * shareB;
        b.velocity.z -= nz * impulse * shareB;
      }
    }
    for (const rock of rocks) {
      if (isStowed(rock)) continue;
      clampToYard(rock);
      const firmFloor = firmSupportingHeight(rock);
      if (rock.position.y < firmFloor) rock.position.y = firmFloor;
    }
  }

  function blockedFraction(start, end, radius) {
    const samples = Math.ceil(start.distanceTo(end) / Math.min(0.075, radius * 0.6));
    for (let index = 1; index <= samples; index++) {
      const fraction = index / samples;
      obstacleProbe.lerpVectors(start, end, fraction);
      if (terrain.obstacleAt(obstacleProbe, radius)) return fraction;
    }
    return 0;
  }

  function obstacleClearance(point, radius) {
    let clear = 0;
    let hit = radius;
    for (let iteration = 0; iteration < 9; iteration++) {
      const probe = (clear + hit) / 2;
      if (terrain.obstacleAt(point, probe)) hit = probe;
      else clear = probe;
    }
    return clear;
  }

  function resolveScenery(rock) {
    const { position, stepStart, velocity } = rock;
    if (position.distanceToSquared(stepStart) < 1e-12) return;
    const radius = Math.max(rock.height, rock.footprint * 0.87);
    if (!blockedFraction(stepStart, position, radius)) return;

    proposedPosition.copy(position);
    position.copy(stepStart);
    for (const axis of movementAxes) {
      if (Math.abs(position[axis] - proposedPosition[axis]) < 1e-6) continue;
      axisStart.copy(position);
      position[axis] = proposedPosition[axis];
      if (terrain.obstacleAt(axisStart, radius)) {
        if (!terrain.obstacleAt(position, radius)
          || obstacleClearance(position, radius) > obstacleClearance(axisStart, radius)) continue;
        position[axis] = axisStart[axis];
      } else {
        let hit = blockedFraction(axisStart, position, radius);
        if (!hit) continue;
        let clear = 0;
        for (let iteration = 0; iteration < 7; iteration++) {
          const fraction = (clear + hit) / 2;
          obstacleProbe.lerpVectors(axisStart, position, fraction);
          if (terrain.obstacleAt(obstacleProbe, radius)) hit = fraction;
          else clear = fraction;
        }
        position.lerpVectors(axisStart, position, clear);
      }
      velocity[axis] *= -0.24;
      if (Math.abs(velocity[axis]) < 0.03) velocity[axis] = 0;
    }
    const floor = firmSupportingHeight(rock);
    if (position.y < floor) position.y = floor;
    clampToYard(rock);
  }

  function isBlockingRock(rock) {
    if (isStowed(rock)) return false;
    if (rock.volume > 0.20) return true;
    const obsRadius = Math.max(rock.height, rock.footprint * 0.87) + 0.06;
    return Boolean(terrain.obstacleAt?.(rock.position, obsRadius));
  }

  function chassisObstacleAt(x, z, yaw, halfWidth, halfLength, bottom, top, prevX = x, prevZ = z) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (const rock of rocks) {
      if (!isBlockingRock(rock)) continue;
      if (top < rock.position.y - rock.height || bottom > rock.position.y + rock.height) continue;
      const dx = rock.position.x - x;
      const dz = rock.position.z - z;
      const radius = rock.footprint * 0.92;
      const localX = cos * dx + sin * dz;
      const localZ = -sin * dx + cos * dz;
      const nearX = clamp(localX, -halfWidth, halfWidth);
      const nearZ = clamp(localZ, -halfLength, halfLength);
      if ((localX - nearX) ** 2 + (localZ - nearZ) ** 2 > radius ** 2) continue;
      const nextDistSq = dx * dx + dz * dz;
      const prevDistSq = (rock.position.x - prevX) ** 2 + (rock.position.z - prevZ) ** 2;
      if (nextDistSq > prevDistSq + 1e-7) continue;
      return 'Boulder';
    }
    return null;
  }

  function armObstacleAt(point, radius, prevPoint = null) {
    for (const rock of rocks) {
      if (!isBlockingRock(rock)) continue;
      const horiz = rock.footprint * 0.92 + radius;
      const vert = rock.height + radius;
      const dx = point.x - rock.position.x;
      const dy = point.y - rock.position.y;
      const dz = point.z - rock.position.z;
      if ((dx * dx + dz * dz) / (horiz * horiz) + (dy * dy) / (vert * vert) > 1) continue;
      if (prevPoint) {
        const nextDistSq = dx * dx + dy * dy + dz * dz;
        const prevDistSq = (prevPoint.x - rock.position.x) ** 2
          + (prevPoint.y - rock.position.y) ** 2 + (prevPoint.z - rock.position.z) ** 2;
        if (nextDistSq > prevDistSq + 1e-7) continue;
      }
      return 'Boulder';
    }
    return null;
  }

  function deflectSoil(parcel) {
    const { previous, position, velocity, radius } = parcel;
    soilTravel.subVectors(position, previous);
    let fraction = 2;
    let closest;
    for (const rock of rocks) {
      if (isStowed(rock)) continue;
      const horizontal = rock.footprint + radius;
      const verticalRadius = rock.height + radius;
      const { x, y, z } = rock.position;
      if (Math.abs(x - position.x) > horizontal + Math.abs(soilTravel.x)
        || Math.abs(z - position.z) > horizontal + Math.abs(soilTravel.z)
        || Math.abs(y - position.y) > verticalRadius + Math.abs(soilTravel.y)) continue;

      const dx = soilTravel.x / horizontal;
      const dy = soilTravel.y / verticalRadius;
      const dz = soilTravel.z / horizontal;
      const sx = (previous.x - x) / horizontal;
      const sy = (previous.y - y) / verticalRadius;
      const sz = (previous.z - z) / horizontal;
      const speedSquared = dx * dx + dy * dy + dz * dz;
      const toward = sx * dx + sy * dy + sz * dz;
      const distance = sx * sx + sy * sy + sz * sz - 1;
      if (speedSquared === 0 || toward >= 0) continue;
      const discriminant = toward * toward - speedSquared * distance;
      if (discriminant < 0) continue;
      const contact = distance <= 0 ? 0 : (-toward - Math.sqrt(discriminant)) / speedSquared;
      if (contact > 1 || contact >= fraction) continue;
      const contactX = previous.x + soilTravel.x * contact;
      const contactY = previous.y + soilTravel.y * contact;
      const contactZ = previous.z + soilTravel.z * contact;
      if (contactY - radius < terrain.heightAt(contactX, contactZ)) continue;
      fraction = contact;
      closest = rock;
    }
    if (!closest) return;

    const horizontal = closest.footprint + radius;
    const verticalRadius = closest.height + radius;
    position.copy(previous).addScaledVector(soilTravel, fraction).sub(closest.position);
    const radial = Math.hypot(position.x / horizontal, position.y / verticalRadius, position.z / horizontal);
    if (radial < 0.00001) position.set(0, verticalRadius, 0);
    else position.multiplyScalar(1.01 / radial);
    soilNormal.set(position.x / horizontal ** 2, position.y / verticalRadius ** 2, position.z / horizontal ** 2).normalize();
    position.add(closest.position);
    const impactSpeed = Math.max(0, -velocity.dot(soilNormal));
    velocity.addScaledVector(soilNormal, impactSpeed * 1.10);
    const lateral = Math.hypot(soilNormal.x, soilNormal.z);
    const dx = lateral > 0.02 ? soilNormal.x / lateral : (parcel.id % 2 ? -1 : 1);
    const dz = lateral > 0.02 ? soilNormal.z / lateral : 0;
    const spread = clamp(impactSpeed * 0.21, 0.24, 0.85);
    velocity.x += dx * spread;
    velocity.z += dz * spread;

    if (parcel.lastRock === closest && parcel.age < parcel.rockContactUntil) return;
    const impulse = Math.min(0.25, impactSpeed * parcel.volume / (closest.volume * 14));
    closest.velocity.x -= dx * impulse;
    closest.velocity.z -= dz * impulse;
    parcel.lastRock = closest;
    parcel.rockContactUntil = parcel.age + 0.09;
  }

  function step(bucket, dt, truck) {
    telemetry.pickedUp = 0;
    telemetry.dropped = 0;
    telemetry.displacedSoil = 0;
    alignBucket(bucket);
    currentBucketInverse.copy(bucket.attitude).invert();
    previousBucketInverse.copy(bucket.previousAttitude).invert();
    sweep.subVectors(bucket.tip, bucket.previousTip);
    const sweepLengthSq = sweep.lengthSq();
    const inward = -sweep.dot(bucket.forward);
    const tracksMoving = alignTracks(bucket);
    for (const rock of rocks) {
      rock.cooldown = Math.max(0, rock.cooldown - dt);
      if (rock.onTruck) {
        truck.moveRock(rock, dt);
        if (!rock.onTruck) {
          rock.stepStart.copy(rock.position);
          rock.height = restingHeight(rock);
          rock.cooldown = 0.48;
          rock.tumble = 1.25;
        }
      } else if (rock.slot >= 0) {
        carry(rock, bucket, dt);
        if (rock.slot < 0) rock.stepStart.copy(rock.position);
      } else {
        rock.stepStart.copy(rock.position);
        const pickedUp = sweepLengthSq > 0.0000002 && tryCapture(rock, bucket, sweepLengthSq, inward);
        if (pickedUp) continue;
        if (tracksMoving) pushWithTracks(rock, dt);
        groundMotion(rock, dt);
        truck?.catchRock(rock, rock.stepStart);
      }
    }
    separateLoose();
    for (const rock of rocks) {
      if (isStowed(rock)) continue;
      resolveBucketShell(rock, bucket, dt);
      if (terrain.obstacleAt) resolveScenery(rock);
    }
    syncMeshes();
    return telemetry;
  }

  reset();
  return { items: rocks, step, reset, drawCargo, deflectSoil, chassisObstacleAt, armObstacleAt, telemetry };
}
