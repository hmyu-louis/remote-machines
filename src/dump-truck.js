import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { SITE } from './terrain.js';
import { boxTouchesPoint, setVehicleBox } from './vehicle-bounds.js';

export const DUMP_TRUCK = Object.freeze({
  width: 2.08, length: 4.64, wheelRadius: 0.44, wheelX: 0.84,
  frontAxle: 1.48, rearAxle: -0.97, tandemAxle: -1.88,
  bedHalfWidth: 0.91, bedLength: 2.92, bedWall: 0.59,
  hingeY: 1.06, hingeZ: -2.24, maxTip: MathUtils.degToRad(58), capacity: 1.25,
});

const g = DUMP_TRUCK;
const neutralSoilVelocity = new Vector3();
const truckPour = { spread: 1.44, exitSpeed: 0.92 };
const clamp = MathUtils.clamp;
const approach = (value, target, distance) => value + clamp(target - value, -distance, distance);

export function tailgateAngle(tip) {
  return clamp((tip - 0.22) * 2.03, 0, 1.60);
}

export function createDumpTruck(terrain, rocks, soilFlow, excavatorBlocksBox) {
  const pose = {};
  const previous = {};
  const candidate = {};
  const renderPose = {};
  const telemetry = { status: '', travelSpeed: 0, carried: 0, rockCount: 0, rockVolume: 0 };
  const cargo = new Map();
  const boxes = Array.from({ length: 7 }, () => new OBB());
  const scratchBox = new OBB();
  const rotation = new Euler(0, 0, 0, 'YXZ');
  const attitude = new Quaternion();
  const bedAttitude = new Quaternion();
  const inverseBed = new Quaternion();
  const tilt = new Quaternion();
  const gateTilt = new Quaternion();
  const pitchAxis = new Vector3(1, 0, 0);
  const origin = new Vector3();
  const hinge = new Vector3();
  const center = new Vector3();
  const from = new Vector3();
  const to = new Vector3();
  const contact = new Vector3();
  const outlet = new Vector3();
  const outward = new Vector3();
  const side = new Vector3();
  const renderAttitude = new Quaternion();
  const renderBed = new Quaternion();
  const renderHinge = new Vector3();
  const rockPosition = new Vector3();
  const rockRotation = new Quaternion();
  let speed = 0;
  let pourBudget = 0;

  function groundAt(state, x, z) {
    const cos = Math.cos(state.yaw);
    const sin = Math.sin(state.yaw);
    return terrain.heightAt(state.x + cos * x - sin * z, state.z + sin * x + cos * z);
  }

  function support(state) {
    const fl = groundAt(state, g.wheelX, g.frontAxle);
    const fr = groundAt(state, -g.wheelX, g.frontAxle);
    const rl = Math.max(groundAt(state, g.wheelX, g.rearAxle), groundAt(state, g.wheelX, g.tandemAxle));
    const rr = Math.max(groundAt(state, -g.wheelX, g.rearAxle), groundAt(state, -g.wheelX, g.tandemAxle));
    state.pitch = Math.atan2((fl + fr - rl - rr) / 2, g.frontAxle - g.rearAxle);
    state.roll = Math.atan2((fr + rr - fl - rl) / 2, 2 * g.wheelX);
    const front = (fl + fr) / 2;
    const rear = (rl + rr) / 2;
    state.y = MathUtils.lerp(front, rear, g.frontAxle / (g.frontAxle - g.rearAxle));
    return Math.max(fl, fr, rl, rr) - Math.min(fl, fr, rl, rr);
  }

  function bedFrame(state, chassis, bed, pivot) {
    chassis.setFromEuler(rotation.set(-state.pitch, -state.yaw, -state.roll));
    pivot.set(0, g.hingeY, g.hingeZ).applyQuaternion(chassis);
    pivot.x += state.x;
    pivot.y += state.y;
    pivot.z += state.z;
    bed.copy(chassis).multiply(tilt.setFromAxisAngle(pitchAxis, -state.bed));
  }

  function updateBounds(state) {
    origin.set(state.x, state.y, state.z);
    bedFrame(state, attitude, bedAttitude, hinge);
    inverseBed.copy(bedAttitude).invert();

    function part(index, x, y, z, width, height, length, frame, position) {
      center.set(x, y, z).applyQuaternion(frame).add(position);
      rotation.setFromQuaternion(frame);
      setVehicleBox(boxes[index], center.x, center.y, center.z, width, height, length,
        rotation.y, rotation.x, rotation.z);
    }

    part(0, 0, 0.48, 0, g.width, 0.88, g.length, attitude, origin);
    part(1, 0, 1.43, 1.43, 1.76, 1.01, 1.54, attitude, origin);
    part(2, 0, -0.055, g.bedLength / 2, 1.98, 0.11, g.bedLength, bedAttitude, hinge);
    for (const [index, sign] of [[3, -1], [4, 1]]) {
      part(index, sign * (g.bedHalfWidth + 0.05), g.bedWall / 2, g.bedLength / 2,
        0.10, g.bedWall, g.bedLength, bedAttitude, hinge);
    }
    part(5, 0, g.bedWall / 2, g.bedLength - 0.05, 1.82, g.bedWall, 0.10, bedAttitude, hinge);
    center.set(0, g.bedWall, 0).applyQuaternion(bedAttitude).add(hinge);
    outlet.copy(center);
    tilt.copy(bedAttitude).multiply(gateTilt.setFromAxisAngle(pitchAxis, tailgateAngle(state.bed)));
    part(6, 0, -g.bedWall / 2, 0, 1.82, g.bedWall, 0.085, tilt, outlet);
  }

  function raisedBedObstacle() {
    for (const obstacle of terrain.obstacles) {
      if (obstacle.top < hinge.y - 0.30
        || Math.abs(hinge.x - obstacle.x) > g.bedLength + obstacle.halfWidth + 0.6
        || Math.abs(hinge.z - obstacle.z) > g.bedLength + obstacle.halfLength + 0.6) continue;
      setVehicleBox(scratchBox, obstacle.x, (obstacle.bottom + obstacle.top) / 2, obstacle.z,
        obstacle.halfWidth * 2, obstacle.top - obstacle.bottom, obstacle.halfLength * 2, 0);
      for (let i = 2; i < boxes.length; i++) {
        if (boxes[i].intersectsOBB(scratchBox)) return obstacle.name;
      }
    }
    return null;
  }

  function drive(controls, dt) {
    const scale = controls.precision ? 0.32 : 1;
    const maxSpeed = pose.bed > 0.12 ? 0.90 : (controls.drive < 0 ? 2.15 : 4.15);
    let target = controls.drive * maxSpeed * scale;
    if (target * speed < 0) target = 0;
    speed = approach(speed, target, (Math.abs(target) < Math.abs(speed) ? 5 : 2.65) * dt);
    pose.steer = approach(pose.steer, controls.steer * 0.62, dt * 2.2);
    const distance = speed * dt;
    const yawChange = distance * Math.tan(pose.steer) / (g.frontAxle - g.rearAxle);
    const heading = pose.yaw + yawChange / 2;
    Object.assign(candidate, pose, {
      x: pose.x - Math.sin(heading) * distance,
      z: pose.z + Math.cos(heading) * distance,
      yaw: pose.yaw + yawChange,
    });
    const change = support(candidate);
    const limit = terrain.fieldLimit - Math.hypot(g.width, g.length) / 2;
    if (distance !== 0) {
      const obstacle = Math.abs(candidate.x) > limit || Math.abs(candidate.z) > limit ? 'Yard boundary'
        : terrain.chassisObstacleAt(candidate.x, candidate.z, candidate.yaw, g.width / 2, g.length / 2,
          candidate.y + 0.04, candidate.y + 1.99)
          || rocks?.chassisObstacleAt(candidate.x, candidate.z, candidate.yaw, g.width / 2, g.length / 2,
            candidate.y + 0.04, candidate.y + 1.99, pose.x, pose.z);
      if (obstacle || change > Math.max(0.66, support({ ...pose }) + 0.001)) {
        telemetry.status = `Travel blocked · ${obstacle || 'Uneven ground'}`;
        speed = 0;
        return;
      }
    }
    if (distance === 0 && Math.abs(candidate.y - pose.y) < 0.00001
      && Math.abs(candidate.pitch - pose.pitch) < 0.00001 && Math.abs(candidate.roll - pose.roll) < 0.00001) return;
    updateBounds(candidate);
    const bodyObstacle = (boxes.some(excavatorBlocksBox) && 'R-01 Excavator')
      || (candidate.bed > 0 && raisedBedObstacle());
    if (bodyObstacle) {
      telemetry.status = `Travel blocked · ${bodyObstacle}`;
      updateBounds(pose);
      speed = 0;
      return;
    }
    Object.assign(pose, candidate);
    pose.leftTravel += distance + yawChange * g.wheelX;
    pose.rightTravel += distance - yawChange * g.wheelX;
    telemetry.travelSpeed = speed;
    if (distance !== 0) terrain.knockStakesUnderChassis(pose.x, pose.z, pose.yaw, g.width / 2, g.length / 2,
      pose.x - previous.x, pose.z - previous.z);
  }

  function step(controls, dt) {
    Object.assign(previous, pose);
    telemetry.status = '';
    telemetry.travelSpeed = 0;
    drive(controls, dt);

    const angle = clamp(pose.bed + controls.boom * dt * (controls.precision ? 0.23 : 0.70), 0, g.maxTip);
    if (angle !== pose.bed) {
      Object.assign(candidate, pose, { bed: angle });
      updateBounds(candidate);
      const obstruction = raisedBedObstacle() || (boxes.slice(2).some(excavatorBlocksBox) && 'R-01 Excavator');
      if (obstruction) {
        telemetry.status = `Bed blocked · ${obstruction}`;
        updateBounds(pose);
      } else {
        pose.bed = angle;
      }
    }

    if (pose.bed < 0.36 || pose.bed + pose.pitch < 0.47 || telemetry.carried <= 0) {
      pourBudget = 0;
      return;
    }
    pourBudget += dt * (0.34 + pose.bed * 0.62);
    const released = Math.min(telemetry.carried, pourBudget);
    if (released < 0.018 && released < telemetry.carried) return;
    outlet.set(0, -0.06, -0.28).applyQuaternion(bedAttitude).add(hinge);
    side.set(1, 0, 0).applyQuaternion(bedAttitude);
    outward.set(0, 0, -1).applyQuaternion(attitude);
    soilFlow.release(released, outlet, side, outward, neutralSoilVelocity, truckPour);
    telemetry.carried -= released;
    pose.fill = telemetry.carried / g.capacity;
    pourBudget -= released;
  }

  function bedContact(start, end, height, margin = 0) {
    if (pose.bed > 0.22) return false;
    from.copy(start).sub(hinge).applyQuaternion(inverseBed);
    to.copy(end).sub(hinge).applyQuaternion(inverseBed);
    if (from.y < height || to.y >= height) return false;
    contact.lerpVectors(from, to, (from.y - height) / (from.y - to.y));
    return Math.abs(contact.x) < g.bedHalfWidth - margin
      && contact.z > 0.065 + margin && contact.z < g.bedLength - 0.10 - margin;
  }

  function freeVolume() {
    return Math.max(0, g.capacity - telemetry.carried - telemetry.rockVolume);
  }

  function spillFromBed(position, radius) {
    const edge = (Math.sign(contact.x) || 1) * (g.bedHalfWidth + 0.13 + radius);
    position.set(edge, g.bedWall + radius, contact.z).applyQuaternion(bedAttitude).add(hinge);
  }

  function catchSoil(parcel) {
    if (!bedContact(parcel.previous, parcel.position, parcel.radius)) return 0;
    const accepted = Math.min(parcel.volume, freeVolume());
    telemetry.carried += accepted;
    pose.fill = telemetry.carried / g.capacity;
    // Once full, spill excess over the nearest side.
    if (accepted < parcel.volume) {
      spillFromBed(parcel.position, parcel.radius);
      parcel.previous.copy(parcel.position);
    }
    return accepted;
  }

  function findRockSpace(rock) {
    const radius = rock.footprint;
    const sideLimit = g.bedHalfWidth - radius;
    const rearLimit = 0.065 + radius;
    const frontLimit = g.bedLength - 0.10 - radius;
    const x = clamp(contact.x, -sideLimit, sideLimit);
    const z = clamp(contact.z, rearLimit, frontLimit);

    function clearAt(x, z) {
      for (const [other, { offset }] of cargo) {
        if (Math.hypot(x - offset.x, z - offset.z) < radius + other.footprint) return false;
      }
      return true;
    }

    const height = rock.height + 0.014;
    if (clearAt(x, z)) return new Vector3(x, height, z);
    let closest = null;
    let distance = 0.80;
    for (let dz = rearLimit; dz <= frontLimit; dz += 0.18) {
      for (let dx = -sideLimit; dx <= sideLimit; dx += 0.18) {
        const gap = Math.hypot(dx - x, dz - z);
        if (gap >= distance || !clearAt(dx, dz)) continue;
        closest = new Vector3(dx, height, dz);
        distance = gap;
      }
    }
    return closest;
  }

  function catchRock(rock, start) {
    if (!rock.collectable || !bedContact(start, rock.position, rock.height, rock.footprint * 0.35)) return;
    const offset = rock.volume <= freeVolume() + 1e-10 ? findRockSpace(rock) : null;
    if (!offset) {
      spillFromBed(rock.position, rock.footprint);
      rock.velocity.set(Math.sign(contact.x || 1) * 0.4, 0, 0).applyQuaternion(bedAttitude);
      rock.stepStart.copy(rock.position);
      return;
    }
    const localRotation = new Quaternion().multiplyQuaternions(inverseBed, rock.rotation);
    cargo.set(rock, { offset, localRotation, previousZ: offset.z, speed: 0 });
    rock.onTruck = true;
    rock.velocity.set(0, 0, 0);
    telemetry.rockCount = cargo.size;
    telemetry.rockVolume += rock.volume;
    rock.position.copy(offset).applyQuaternion(bedAttitude).add(hinge);
  }

  function moveRock(rock, dt) {
    const load = cargo.get(rock);
    const { offset, localRotation } = load;
    load.previousZ = offset.z;
    const grade = pose.bed + pose.pitch;
    const acceleration = 9.81 * (Math.sin(grade) - Math.cos(grade) * 0.43);
    load.speed = Math.max(0, load.speed + acceleration * dt);
    if (pose.bed < 0.22) load.speed = 0;
    let nextZ = offset.z - load.speed * dt;
    const gateClearance = g.bedWall * (1 - Math.max(0, Math.cos(tailgateAngle(pose.bed))));
    if (gateClearance < 2 * rock.height && nextZ < rock.footprint) {
      nextZ = Math.min(offset.z, rock.footprint);
      load.speed = 0;
    }
    for (const [other, ahead] of cargo) {
      if (ahead.offset.z >= offset.z) continue;
      const spacing = (rock.footprint + other.footprint) ** 2 - (offset.x - ahead.offset.x) ** 2;
      if (spacing <= 0) continue;
      const stop = ahead.offset.z + Math.sqrt(spacing);
      if (nextZ >= stop) continue;
      nextZ = Math.min(offset.z, stop);
      load.speed = Math.min(load.speed, ahead.speed);
    }
    offset.z = nextZ;
    rock.position.copy(offset).applyQuaternion(bedAttitude).add(hinge);
    rock.rotation.copy(bedAttitude).multiply(localRotation);
    if (offset.z > -0.16 - rock.footprint) return;

    cargo.delete(rock);
    telemetry.rockCount = cargo.size;
    telemetry.rockVolume = cargo.size ? Math.max(0, telemetry.rockVolume - rock.volume) : 0;
    rock.onTruck = false;
    rock.velocity.set(0, 0, -load.speed).applyQuaternion(bedAttitude);
    rock.velocity.addScaledVector(outward.set(0, 0, 1).applyQuaternion(attitude), speed);
  }

  function renderRocks(state, alpha, draw) {
    if (cargo.size === 0) return;
    bedFrame(state, renderAttitude, renderBed, renderHinge);
    for (const [rock, { offset, localRotation, previousZ }] of cargo) {
      rockPosition.set(offset.x, offset.y, MathUtils.lerp(previousZ, offset.z, alpha))
        .applyQuaternion(renderBed).add(renderHinge);
      rockRotation.copy(renderBed).multiply(localRotation);
      draw(rock, rockPosition, rockRotation);
    }
  }

  function chassisObstacleAt(x, z, yaw, halfWidth, halfLength, bottom, top) {
    setVehicleBox(scratchBox, x, (bottom + top) / 2, z, 2 * halfWidth, top - bottom, 2 * halfLength, -yaw);
    return boxes.some((box) => box.intersectsOBB(scratchBox)) ? 'R-02 Dump Truck' : null;
  }

  function armObstacleAt(point, radius) {
    return boxes.some((box) => boxTouchesPoint(box, point, radius)) ? 'R-02 Dump Truck' : null;
  }

  function interpolate(alpha) {
    for (const name of Object.keys(pose)) renderPose[name] = MathUtils.lerp(previous[name], pose[name], alpha);
    return renderPose;
  }

  function reset() {
    for (const rock of cargo.keys()) rock.onTruck = false;
    cargo.clear();
    Object.assign(pose, SITE.truckSpawn, { y: 0, pitch: 0, roll: 0, steer: 0, bed: 0, fill: 0,
      leftTravel: 0, rightTravel: 0 });
    support(pose);
    updateBounds(pose);
    Object.assign(previous, pose);
    Object.assign(telemetry, { status: '', travelSpeed: 0, carried: 0, rockCount: 0, rockVolume: 0 });
    speed = 0;
    pourBudget = 0;
  }

  function park() {
    speed = 0;
    telemetry.travelSpeed = 0;
  }

  reset();
  return {
    pose, telemetry, step, park, reset, interpolate, catchSoil, catchRock, moveRock, renderRocks,
    chassisObstacleAt, armObstacleAt,
  };
}
