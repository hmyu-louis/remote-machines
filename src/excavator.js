import { Euler, Quaternion, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { EXCAVATOR_GEOMETRY as geometry } from './excavator-model.js';
import { createSoilFlow } from './soil-flow.js';
import { SITE } from './terrain.js';
import { boxTouchesLink, boxTouchesPoint, setVehicleBox } from './vehicle-bounds.js';

export const BUCKET_CAPACITY = 0.25;
export const MOTION_KEYS = new Set([
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
  'KeyJ', 'KeyL', 'KeyI', 'KeyK', 'KeyU', 'KeyO',
  'ShiftLeft', 'ShiftRight',
]);

export function readKeyControls(keys, target = {}) {
  const axis = (positive, negative) => Number(keys.has(positive)) - Number(keys.has(negative));
  target.drive = axis('KeyW', 'KeyS');
  target.steer = axis('KeyD', 'KeyA');
  target.slew = axis('KeyE', 'KeyQ');
  target.boom = axis('KeyI', 'KeyK');
  target.stick = axis('KeyL', 'KeyJ');
  target.bucket = axis('KeyU', 'KeyO');
  target.precision = keys.has('ShiftLeft') || keys.has('ShiftRight');
  return target;
}

const trackHalfGauge = geometry.trackContactX;
const trackHalfContactLength = geometry.trackContactZ;
const trackTopSpeed = 1.65;
const trackTurnSpeed = 0.62;
const trackHeightVariation = 0.37;
const slewTopSpeed = 1.13;
const precisionScale = 0.32;
const jointSettings = {
  boom: { min: -0.25, max: 1.16, speed: 0.66, flow: 1.0 },
  stick: { min: -2.38, max: -0.52, speed: 0.92, flow: 0.85 },
  bucket: { min: -1.58, max: 0.90, speed: 1.39, flow: 0.70 },
};
const jointNames = Object.keys(jointSettings);
const pitchAxis = new Vector3(1, 0, 0);
const downRange = 0.025;
const gradingDepth = 0.14;
const maxToothBite = 0.18;
const backContactDepth = 0.045;
const toothClearance = 0.055;
const displacement = { displace: true };
const raisedSpoil = { raisedOnly: true };
const soilParcelVolume = 0.011;
const bucketContactFractions = [0, 0.33, 0.66, 1];
const bucketContactSides = [-1, 0, 1];
const bucketPushFaces = [
  { point: new Vector3(0, 0.320, 0.237), width: 0.86, side: 0 },
  { point: new Vector3(0, 0.251, 0.420), width: 0.86, side: 0 },
  { point: new Vector3(0, 0.199, -0.086), width: 0.78, side: 0 },
  { point: new Vector3(-0.46, 0.238, 0.330), width: 0.52, side: -1 },
  { point: new Vector3(0.46, 0.238, 0.330), width: 0.52, side: 1 },
];
const bucketWidthOffsets = [-0.38, 0, 0.38];
const trackPushFaces = [
  { side: trackHalfGauge, travel: 'leftTrackTravel' },
  { side: -trackHalfGauge, travel: 'rightTrackTravel' },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function approach(value, target, distance) {
  return value + clamp(target - value, -distance, distance);
}

function driveRate(value, target, acceleration, brake, dt) {
  const reversing = value * target < 0;
  const stopTarget = reversing ? 0 : target;
  const slowing = reversing || Math.abs(target) < Math.abs(value);
  return approach(value, stopTarget, (slowing ? brake : acceleration) * dt);
}

function initialPose(terrain) {
  return {
    x: SITE.spawn.x,
    y: terrain.heightAt(SITE.spawn.x, SITE.spawn.z),
    z: SITE.spawn.z,
    yaw: SITE.spawn.yaw,
    pitch: 0,
    roll: 0,
    slew: 0,
    boom: 0.57,
    stick: -1.79,
    bucket: -0.10,
    leftTrackTravel: 0,
    rightTrackTravel: 0,
    bucketFill: 0,
  };
}

function toolGeometry(pose, tool) {
  const upperPitch = pose.boom + pose.stick;
  const bucketPitch = upperPitch + pose.bucket;
  tool.pivot.copy(geometry.boomPivot);
  tool.elbow.set(tool.pivot.x, tool.pivot.y + Math.sin(pose.boom) * geometry.boomLength,
    tool.pivot.z + Math.cos(pose.boom) * geometry.boomLength);
  tool.wrist.set(tool.pivot.x, tool.elbow.y + Math.sin(upperPitch) * geometry.stickLength,
    tool.elbow.z + Math.cos(upperPitch) * geometry.stickLength);
  tool.tip.copy(geometry.bucketTip).applyAxisAngle(pitchAxis, -bucketPitch).add(tool.wrist);
  tool.opening.copy(geometry.bucketOpening).applyAxisAngle(pitchAxis, -bucketPitch);
  tool.localHeight = tool.tip.y;
  tool.localReach = tool.tip.z;
  tool.rotation.set(-pose.pitch, -pose.yaw, -pose.roll, 'YXZ');
  tool.attitude.setFromEuler(tool.rotation).multiply(tool.slewRotation.setFromAxisAngle(tool.yAxis, -pose.slew));
  tool.bucketAttitude.copy(tool.attitude).multiply(tool.bucketRotation.setFromAxisAngle(pitchAxis, -bucketPitch));
  tool.origin.set(pose.x, pose.y, pose.z);
  for (const point of tool.points) point.applyQuaternion(tool.attitude).add(tool.origin);
  tool.opening.applyQuaternion(tool.attitude);
  tool.forward.set(0, 0, 1).applyQuaternion(tool.attitude);
  tool.side.set(1, 0, 0).applyQuaternion(tool.attitude);
  tool.bucketForward.set(0, 0, 1).applyQuaternion(tool.bucketAttitude);
  return tool;
}

function toolSample() {
  const sample = {
    pivot: new Vector3(), elbow: new Vector3(), wrist: new Vector3(), tip: new Vector3(),
    forward: new Vector3(),
    side: new Vector3(),
    bucketForward: new Vector3(),
    opening: new Vector3(),
    rotation: new Euler(),
    yAxis: new Vector3(0, 1, 0),
    origin: new Vector3(),
    attitude: new Quaternion(),
    slewRotation: new Quaternion(),
    bucketAttitude: new Quaternion(),
    bucketRotation: new Quaternion(),
  };
  sample.points = [sample.pivot, sample.elbow, sample.wrist, sample.tip];
  return sample;
}

export function createExcavator(terrain, rocks, { soilFlow = createSoilFlow(terrain, rocks), vehicle } = {}) {
  const pose = initialPose(terrain);
  const previous = { ...pose };
  const candidate = { ...pose };
  const renderPose = { ...pose };
  const poseFields = Object.keys(pose);
  const jointRates = { boom: 0, stick: 0, bucket: 0 };
  const jointTargets = { ...jointRates };
  const tool = toolSample();
  const nextTool = toolSample();
  const movement = new Vector3();
  const contactPoint = new Vector3();
  const trackFrom = new Vector3();
  const trackTo = new Vector3();
  const previousFaces = bucketPushFaces.map(() => new Vector3());
  const previousTip = new Vector3();
  const previousWrist = new Vector3();
  const previousBucketAttitude = new Quaternion();
  const dumpExit = new Vector3();
  const mouthNormal = new Vector3();
  const landing = new Vector3();
  const pushPoint = new Vector3();
  const prevContactPoint = new Vector3();
  const sampleScratch = new Vector3();
  const createArmSamples = () => Array.from({ length: 15 }, () => ({ point: new Vector3(), kind: 'tooth', clearance: 0 }));
  const startArmSamples = createArmSamples();
  const nextArmSamples = createArmSamples();
  const chassisBox = new OBB();
  const houseBox = new OBB();
  const collisionSample = new Vector3();
  const telemetry = {
    status: '', carried: 0, airborne: 0, cut: 0, displaced: 0, pushed: 0, deposit: 0, depth: 0, travelSpeed: 0,
    tip: tool.tip, landing, pushPoint,
  };
  const rockBucket = { previousTip, tip: tool.tip, opening: tool.opening, forward: tool.forward, side: tool.side,
    previousWrist, wrist: tool.wrist, previousAttitude: previousBucketAttitude, attitude: tool.bucketAttitude,
    chassis: pose, previousChassis: previous, releasing: false,
    curl: 0, freeVolume: BUCKET_CAPACITY };
  let driveSpeed = 0;
  let turnSpeed = 0;
  let slewRate = 0;
  let openRequested = false;
  let pourBudget = 0;

  function groundAt(x, z, yaw, lateral, longitudinal) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    return terrain.heightAt(x + cos * lateral - sin * longitudinal,
      z + sin * lateral + cos * longitudinal);
  }

  function collectArmSamples(sample, out) {
    let idx = 0;
    out[idx].point.copy(sample.elbow);
    out[idx].kind = 'link';
    out[idx++].clearance = 0.05;

    out[idx].point.lerpVectors(sample.elbow, sample.wrist, 0.5);
    out[idx].kind = 'link';
    out[idx++].clearance = 0.04;

    out[idx].point.copy(sample.wrist);
    out[idx].kind = 'link';
    out[idx++].clearance = 0.03;

    for (let f = 0; f < 3; f++) {
      const face = bucketPushFaces[f];
      for (const ox of bucketWidthOffsets) {
        out[idx].point.set(ox, face.point.y, face.point.z).applyQuaternion(sample.bucketAttitude).add(sample.wrist);
        out[idx].kind = 'back';
        out[idx++].clearance = 0;
      }
    }

    const halfWidth = geometry.bucketWidth * 0.32;
    for (const side of bucketContactSides) {
      out[idx].point.copy(sample.tip).addScaledVector(sample.side, side * halfWidth);
      out[idx].kind = 'tooth';
      out[idx++].clearance = 0;
    }
    return idx;
  }

  function support(next) {
    const { x, z, yaw } = next;
    const frontLeft = groundAt(x, z, yaw, trackHalfGauge, trackHalfContactLength);
    const midLeft = groundAt(x, z, yaw, trackHalfGauge, 0);
    const rearLeft = groundAt(x, z, yaw, trackHalfGauge, -trackHalfContactLength);
    const frontRight = groundAt(x, z, yaw, -trackHalfGauge, trackHalfContactLength);
    const midRight = groundAt(x, z, yaw, -trackHalfGauge, 0);
    const rearRight = groundAt(x, z, yaw, -trackHalfGauge, -trackHalfContactLength);
    const cornerAvg = (frontLeft + frontRight + rearLeft + rearRight) / 4;
    const midAvg = (midLeft + midRight) / 2;
    next.y = cornerAvg + Math.max(0, midAvg - cornerAvg) * 0.85;
    next.pitch = Math.atan2((frontLeft + frontRight - rearLeft - rearRight) / 2,
      2 * trackHalfContactLength);
    next.roll = Math.atan2((frontRight + rearRight - frontLeft - rearLeft) / 2,
      2 * trackHalfGauge);
    return Math.max(frontLeft, midLeft, rearLeft, frontRight, midRight, rearRight)
      - Math.min(frontLeft, midLeft, rearLeft, frontRight, midRight, rearRight);
  }

  function bellyClearanceViolation(next) {
    const { x, y, z, yaw } = next;
    for (const offset of [-0.55, 0, 0.55]) {
      if (groundAt(x, z, yaw, 0, offset) > y + 0.34) return true;
    }
    return false;
  }

  function tipClearance(point) {
    return point.y - terrain.heightAt(point.x, point.z);
  }

  function deepestBackClearance(sample) {
    let minClearance = Infinity;
    for (let f = 0; f < 3; f++) {
      const face = bucketPushFaces[f];
      for (const ox of bucketWidthOffsets) {
        sampleScratch.set(ox, face.point.y, face.point.z).applyQuaternion(sample.bucketAttitude).add(sample.wrist);
        minClearance = Math.min(minClearance, tipClearance(sampleScratch));
      }
    }
    return minClearance;
  }

  function canMoveTool(next) {
    const currentClearance = tipClearance(tool.tip);
    const nextClearance = tipClearance(next.tip);
    const currentBack = deepestBackClearance(tool);
    const nextBack = deepestBackClearance(next);
    if (nextBack < -0.065 && nextBack <= currentBack + 0.001) return false;
    return nextClearance > -downRange
      || (nextClearance > currentClearance && next.tip.y > tool.tip.y + 0.002)
      || (nextClearance > -gradingDepth && terrain.isWorkable(next.tip.x, next.tip.z)
        && next.tip.y > terrain.hardFloorAt(next.tip.x, next.tip.z) + 0.012);
  }

  function linkObstacle(start, end, radius, prevStart = null, prevEnd = null) {
    const samples = Math.ceil(start.distanceTo(end) / (radius * 1.6));
    for (let i = 0; i <= samples; i++) {
      const frac = i / samples;
      contactPoint.lerpVectors(start, end, frac);
      if (prevStart && prevEnd) prevContactPoint.lerpVectors(prevStart, prevEnd, frac);
      const hit = terrain.obstacleAt(contactPoint, radius)
        || vehicle?.armObstacleAt(contactPoint, radius)
        || rocks?.armObstacleAt?.(contactPoint, radius, prevStart && prevEnd ? prevContactPoint : null);
      if (hit) return hit;
    }
    return null;
  }

  function armObstacle(sample, prevSample = tool) {
    const linkageHit = linkObstacle(sample.pivot, sample.elbow, 0.21, prevSample.pivot, prevSample.elbow)
      || linkObstacle(sample.elbow, sample.wrist, 0.19, prevSample.elbow, prevSample.wrist);
    if (linkageHit) return linkageHit;

    const across = geometry.bucketWidth / 2 - 0.14;
    for (const fraction of bucketContactFractions) {
      for (const side of bucketContactSides) {
        contactPoint.lerpVectors(sample.wrist, sample.tip, fraction).addScaledVector(sample.side, side * across);
        prevContactPoint.lerpVectors(prevSample.wrist, prevSample.tip, fraction)
          .addScaledVector(prevSample.side, side * across);
        const hit = terrain.obstacleAt(contactPoint, 0.15)
          || vehicle?.armObstacleAt(contactPoint, 0.15)
          || rocks?.armObstacleAt?.(contactPoint, 0.15, prevContactPoint);
        if (hit) return hit;
      }
    }
    return null;
  }

  function houseObstacle(next, prev = pose) {
    const heading = next.yaw + next.slew;
    const prevHeading = prev.yaw + prev.slew;
    const hx = next.x + Math.sin(heading) * 0.40;
    const hz = next.z - Math.cos(heading) * 0.40;
    const prevHx = prev.x + Math.sin(prevHeading) * 0.40;
    const prevHz = prev.z - Math.cos(prevHeading) * 0.40;
    return terrain.chassisObstacleAt(hx, hz, heading, 0.94, 1.22, next.y + 0.81, next.y + 1.85)
      || vehicle?.chassisObstacleAt(hx, hz, heading, 0.94, 1.22, next.y + 0.81, next.y + 1.85)
      || rocks?.chassisObstacleAt?.(hx, hz, heading, 0.94, 1.22, next.y + 0.81, next.y + 1.85, prevHx, prevHz);
  }

  function frameObstacle(next, sample, prev = pose, prevSample = tool) {
    return terrain.chassisObstacleAt(next.x, next.z, next.yaw,
      geometry.trackWidth / 2, geometry.trackLength / 2, next.y + 0.02, next.y + 0.83)
      || vehicle?.chassisObstacleAt(next.x, next.z, next.yaw,
        geometry.trackWidth / 2, geometry.trackLength / 2, next.y + 0.02, next.y + 0.83)
      || rocks?.chassisObstacleAt?.(next.x, next.z, next.yaw,
        geometry.trackWidth / 2, geometry.trackLength / 2, next.y + 0.02, next.y + 0.83, prev.x, prev.z)
      || houseObstacle(next, prev) || armObstacle(sample, prevSample);
  }

  function settleTracks(dt) {
    Object.assign(candidate, pose);
    support(candidate);
    candidate.pitch = clamp(candidate.pitch, -0.45, 0.45);
    candidate.roll = clamp(candidate.roll, -0.45, 0.45);
    candidate.y = approach(pose.y, candidate.y, 0.82 * dt);
    candidate.pitch = approach(pose.pitch, candidate.pitch, 1.25 * dt);
    candidate.roll = approach(pose.roll, candidate.roll, 1.25 * dt);
    if (pose.y === candidate.y && pose.pitch === candidate.pitch && pose.roll === candidate.roll) return;
    if (frameObstacle(candidate, toolGeometry(candidate, nextTool))) return;
    Object.assign(pose, candidate);
    toolGeometry(pose, tool);
  }

  function moveTracks(controls, speedScale, dt) {
    driveSpeed = driveRate(driveSpeed, controls.drive * trackTopSpeed * speedScale, 2.0, 3.9, dt);
    turnSpeed = driveRate(turnSpeed, controls.steer * trackTurnSpeed * speedScale, 1.10, 2.2, dt);
    if (driveSpeed === 0 && turnSpeed === 0) {
      settleTracks(dt);
      return;
    }

    const scale = trackTopSpeed / Math.max(trackTopSpeed, Math.abs(driveSpeed) + Math.abs(turnSpeed));
    const leftRate = (driveSpeed + turnSpeed) * scale;
    const rightRate = (driveSpeed - turnSpeed) * scale;

    const yawChange = (leftRate - rightRate) * dt / (trackHalfGauge * 2);
    const distance = (leftRate + rightRate) * dt / 2;
    const heading = pose.yaw + yawChange / 2;
    const boundary = SITE.halfSize - 3;
    Object.assign(candidate, pose, {
      x: clamp(pose.x - Math.sin(heading) * distance, -boundary, boundary),
      z: clamp(pose.z + Math.cos(heading) * distance, -boundary, boundary),
      yaw: pose.yaw + yawChange,
    });
    const variation = support(candidate);
    const bellyBlocked = bellyClearanceViolation(candidate) && !bellyClearanceViolation(pose);
    if ((variation >= trackHeightVariation && variation >= support({ ...pose }) - 0.0001) || bellyBlocked) {
      telemetry.status = 'Uneven ground · back away';
    } else if (!canMoveTool(toolGeometry(candidate, nextTool))) {
      telemetry.status = 'Lift the bucket to travel';
    } else {
      const obstacle = frameObstacle(candidate, nextTool);
      if (obstacle) {
        telemetry.status = `Travel blocked · ${obstacle}`;
      } else {
        Object.assign(pose, candidate);
        pose.leftTrackTravel += leftRate * dt;
        pose.rightTrackTravel += rightRate * dt;
        telemetry.travelSpeed = (leftRate + rightRate) / 2;
        toolGeometry(pose, tool);
        return;
      }
    }
    driveSpeed = 0;
    turnSpeed = 0;
  }

  function moveHouse(controls, speedScale, dt) {
    slewRate = driveRate(slewRate, controls.slew * slewTopSpeed * speedScale, 1.7, 3.2, dt);
    if (slewRate === 0) return;
    Object.assign(candidate, pose, { slew: pose.slew + slewRate * dt });
    if (!canMoveTool(toolGeometry(candidate, nextTool))) {
      telemetry.status = 'Lift the bucket before swinging';
      slewRate = 0;
      return;
    }
    const obstacle = houseObstacle(candidate) || armObstacle(nextTool);
    if (obstacle) {
      telemetry.status = `Swing blocked · ${obstacle}`;
      slewRate = 0;
      return;
    }
    pose.slew = candidate.slew;
    toolGeometry(pose, tool);
  }

  function positionArm(fraction, dt) {
    for (const name of jointNames) {
      const joint = jointSettings[name];
      candidate[name] = clamp(pose[name] + jointRates[name] * fraction * dt, joint.min, joint.max);
    }
    return toolGeometry(candidate, nextTool);
  }

  function constrainArm(controls, dt) {
    const sampleCount = collectArmSamples(tool, startArmSamples);
    const insideMachine = (sample) => sample.localReach < 1.59 && sample.localHeight < 1.16;
    const activelyCutting = !readyToUnload() && controls.bucket <= 0
      && (controls.stick < 0 || (controls.bucket < 0 && pose.bucket > jointSettings.bucket.min + 0.02))
      && tool.opening.y > -0.75 && tool.opening.y < 0.78;
    const uncurling = controls.bucket > 0 && controls.stick <= 0 && controls.boom >= 0;
    const toothLimit = activelyCutting ? 0.42 : (uncurling ? 0.30 : maxToothBite);
    const backLimit = activelyCutting ? 0.34 : backContactDepth;

    function strikesFloor(sample) {
      collectArmSamples(sample, nextArmSamples);
      for (let i = 0; i < sampleCount; i++) {
        const startP = startArmSamples[i].point;
        const nextP = nextArmSamples[i].point;
        const startClear = startP.y - terrain.hardFloorAt(startP.x, startP.z);
        const nextClear = nextP.y - terrain.hardFloorAt(nextP.x, nextP.z);
        if (nextClear < Math.min(0.012, startClear - 0.0005)) return true;
      }
      return false;
    }

    function strikesUncutGround(sample) {
      collectArmSamples(sample, nextArmSamples);
      movement.subVectors(sample.tip, tool.tip);
      const pull = -(movement.x * sample.forward.x + movement.z * sample.forward.z);
      for (let i = 0; i < sampleCount; i++) {
        const { point: startP } = startArmSamples[i];
        const { point: nextP, kind, clearance } = nextArmSamples[i];
        const startSurfClear = startP.y - terrain.heightAt(startP.x, startP.z);
        const nextSurfClear = nextP.y - terrain.heightAt(nextP.x, nextP.z);
        if (kind === 'link') {
          if (nextSurfClear < clearance && nextSurfClear < startSurfClear - 0.0005) return 'ground';
        } else if (kind === 'back') {
          if (nextSurfClear < -backLimit && nextSurfClear < startSurfClear - 0.0005) return 'ground';
        } else {
          const workable = terrain.isWorkable(nextP.x, nextP.z);
          if (!workable) {
            if (nextSurfClear < -downRange && nextSurfClear < startSurfClear - 0.0005) return 'firm';
            continue;
          }
          if (nextSurfClear < -toothLimit && nextSurfClear < startSurfClear - 0.0005) return 'ground';
          if (controls.stick > 0 && pull < -0.0003 && -pull > movement.y * 1.5 && startSurfClear < -0.05
            && nextSurfClear < -0.06 && nextSurfClear < startSurfClear + 0.001) {
            return 'ground';
          }
        }
      }
      return null;
    }

    const bedrockBlocked = strikesFloor(nextTool);
    const groundBlocked = strikesUncutGround(nextTool);
    const machineBlocked = insideMachine(nextTool);
    const obstacle = armObstacle(nextTool);
    if (!bedrockBlocked && !groundBlocked && !machineBlocked && !obstacle) return;

    let low = 0;
    let high = 1;
    for (let i = 0; i < 7; i++) {
      const fraction = (low + high) / 2;
      positionArm(fraction, dt);
      if (!insideMachine(nextTool) && !strikesFloor(nextTool)
        && !strikesUncutGround(nextTool) && !armObstacle(nextTool)) {
        low = fraction;
      } else {
        high = fraction;
      }
    }
    positionArm(low, dt);
    if (obstacle) telemetry.status = `Arm contact · ${obstacle}`;
    else if (bedrockBlocked) telemetry.status = 'Bedrock · raise the boom';
    else if (groundBlocked === 'firm') telemetry.status = 'Firm ground · work inside the yard';
    else if (groundBlocked === 'ground') telemetry.status = 'Ground resistance · curl and pull to cut';
    else telemetry.status = 'Arm tucked in · lift or extend';
  }

  function moveArm(controls, speedScale, dt) {
    let flow = 0;
    for (const name of jointNames) {
      const joint = jointSettings[name];
      const demand = controls[name];
      const range = demand > 0 ? joint.max - pose[name] : pose[name] - joint.min;
      const easing = range <= 0.001 ? 0 : clamp(range / 0.15, 0.23, 1);
      jointTargets[name] = demand * joint.speed * speedScale * easing;
      flow += Math.abs(jointTargets[name]) / joint.speed * joint.flow;
    }
    const flowScale = Math.min(1, 1.55 / Math.max(flow, 0.001));
    const currentDepth = Math.max(0, -tipClearance(tool.tip), -deepestBackClearance(tool));
    for (const name of jointNames) {
      let pushesDeeper = jointTargets[name] < 0;
      if (!pushesDeeper && jointTargets[name] > 0 && currentDepth > 0.005) {
        Object.assign(candidate, pose);
        candidate[name] = clamp(pose[name] + Math.sign(jointTargets[name]) * 0.02,
          jointSettings[name].min, jointSettings[name].max);
        toolGeometry(candidate, nextTool);
        const probeDepth = Math.max(0, -tipClearance(nextTool.tip), -deepestBackClearance(nextTool));
        pushesDeeper = probeDepth > currentDepth + 0.0002;
      }
      const loadedMotion = pushesDeeper ? 1 / (1 + currentDepth * 4.5) : 1;
      jointRates[name] = driveRate(jointRates[name], jointTargets[name] * flowScale * loadedMotion,
        5, 12, dt);
    }
    if (jointNames.every((name) => jointRates[name] === 0)) return;

    Object.assign(candidate, pose);
    positionArm(1, dt);
    constrainArm(controls, dt);

    const clearance = tipClearance(nextTool.tip);
    const inWorkableYard = terrain.isWorkable(nextTool.tip.x, nextTool.tip.z);
    const inSoftSoil = terrain.isDiggable(nextTool.tip.x, nextTool.tip.z);
    movement.subVectors(nextTool.tip, tool.tip);
    if (inSoftSoil && clearance < 0.012 && movement.lengthSq() > 0.0000001) {
      const pull = -(movement.x * nextTool.forward.x + movement.z * nextTool.forward.z);
      const gathering = !readyToUnload() && controls.bucket <= 0
        && (jointRates.stick < -0.02 || jointRates.bucket < -0.02)
        && pull > 0.00015 && nextTool.opening.y > -0.75 && nextTool.opening.y < 0.78;
      const available = BUCKET_CAPACITY - telemetry.carried - (rocks?.telemetry.carriedVolume ?? 0);
      if (gathering && available > 0.000001) {
        const maxCut = Math.min(available, dt * 0.94 / (1 + currentDepth * 1.5));
        telemetry.cut = terrain.cut(tool.tip, nextTool.tip, maxCut, geometry.bucketWidth,
          nextTool.forward, { side: nextTool.side });
        telemetry.carried += telemetry.cut;
      }

      if (tipClearance(nextTool.tip) < -toothClearance && (Math.abs(pull) > 0.00015 || movement.y < -0.0003)) {
        telemetry.displaced = terrain.cut(tool.tip, nextTool.tip, dt * 0.83, geometry.bucketWidth,
          nextTool.forward, { displace: true, side: nextTool.side });
      }
      if (!telemetry.status && currentDepth > 0.14) telemetry.status = 'Deep cut · slower hydraulics';
    }

    if (inWorkableYard || canMoveTool(nextTool) || (nextTool.tip.y > tool.tip.y && clearance >= -currentDepth - 0.012)) {
      for (const name of jointNames) pose[name] = candidate[name];
      toolGeometry(pose, tool);
    } else {
      telemetry.status = 'Firm ground · work inside the yard';
    }
  }

  function readyToUnload() {
    const atOpenStop = pose.bucket >= jointSettings.bucket.max - 0.065;
    return openRequested && (tool.opening.y < -0.23 || atOpenStop);
  }

  function pourSoil(dt) {
    if (telemetry.carried <= 0 || !readyToUnload()) {
      pourBudget = 0;
      return;
    }

    pourBudget += dt * (0.26 + 0.22 * Math.max(0, -tool.opening.y));
    const released = Math.min(telemetry.carried, pourBudget);
    if (released < soilParcelVolume && released < telemetry.carried) return;

    const mouthZ = clamp(0.30 - 0.34 * tool.bucketForward.y, 0.02, 0.64);
    dumpExit.set(0, -0.18, mouthZ).applyQuaternion(tool.bucketAttitude).add(tool.wrist);
    const groundCrowding = clamp((0.12 - tipClearance(dumpExit)) * 1.6, 0, 0.45);
    if (groundCrowding > 0) {
      const steps = Math.ceil(groundCrowding / 0.08);
      for (let s = 1; s <= steps; s++) {
        sampleScratch.copy(dumpExit).addScaledVector(tool.forward, groundCrowding * s / steps);
        if (terrain.obstacleAt(sampleScratch, 0.12)) break;
        dumpExit.addScaledVector(tool.forward, groundCrowding / steps);
      }
    }
    if (tipClearance(dumpExit) < -0.25) return;
    mouthNormal.set(0, -1, 0.027).applyQuaternion(tool.bucketAttitude);
    movement.subVectors(tool.tip, previousTip).multiplyScalar(1 / dt).clampLength(0, 2.2);
    soilFlow.release(released, dumpExit, tool.side, mouthNormal, movement);
    telemetry.carried -= released;
    pourBudget -= released;
  }

  function bucketFacePosition(face, target, lateral = 0) {
    target.set(face.point.x + lateral, face.point.y, face.point.z).applyQuaternion(tool.bucketAttitude).add(tool.wrist);
  }

  function pushWithBucket(dt) {
    let remaining = dt * 1.12;
    let backInContact = false;
    for (const [index, face] of bucketPushFaces.entries()) {
      let contactClearance = Infinity;
      if (face.side === 0) {
        for (const ox of [-0.36, 0, 0.36]) {
          bucketFacePosition(face, sampleScratch, ox);
          const c = tipClearance(sampleScratch);
          if (c < contactClearance) {
            contactClearance = c;
            contactPoint.copy(sampleScratch);
          }
        }
      } else {
        bucketFacePosition(face, contactPoint);
        contactClearance = tipClearance(contactPoint);
      }
      if (contactClearance > 0.025) continue;
      if (face.side === 0) backInContact = true;
      const from = previousFaces[index];
      movement.subVectors(contactPoint, from);
      if (face.side === 0 && from.y - contactPoint.y > 0.0005 && Math.hypot(movement.x, movement.z) < 0.0004
        && terrain.looseDepthAt(contactPoint.x, contactPoint.z) > 0.01) {
        const pressed = terrain.pressSoil(contactPoint.x, contactPoint.z, 0.42, 0.03, Math.min(remaining, dt * 0.45));
        if (pressed > 0) {
          if (!telemetry.pushed) pushPoint.copy(contactPoint);
          telemetry.pushed += pressed;
          remaining -= pressed;
          if (remaining <= 0.000001) break;
        }
        continue;
      }
      if (face.side && face.side * movement.dot(tool.side) <= 0.0003) continue;
      const heading = face.side ? tool.side : tool.forward;
      const moved = terrain.pushSoil(from, contactPoint, Math.min(remaining, dt * 0.53), face.width, heading);
      if (moved <= 0) continue;
      if (!telemetry.pushed) pushPoint.copy(contactPoint);
      telemetry.pushed += moved;
      remaining -= moved;
      if (remaining <= 0.000001) break;
    }

    const transported = pose.x !== previous.x || pose.z !== previous.z
      || pose.yaw !== previous.yaw || pose.slew !== previous.slew;
    if (transported && !telemetry.cut && tipClearance(tool.tip) <= 0.025) {
      const moved = terrain.pushSoil(previousTip, tool.tip, remaining, geometry.bucketWidth,
        tool.forward, { side: tool.side });
      if (moved > 0) {
        if (!telemetry.pushed) pushPoint.copy(tool.tip);
        telemetry.pushed += moved;
      }
    }
    return backInContact;
  }

  function trackFacePosition(state, side, end, target) {
    const cos = Math.cos(state.yaw);
    const sin = Math.sin(state.yaw);
    target.set(state.x + cos * side - sin * end,
      state.y + 0.015 + Math.sin(state.pitch) * end - Math.sin(state.roll) * side,
      state.z + sin * side + cos * end);
  }

  function pushWithTracks(dt) {
    for (const face of trackPushFaces) {
      const travel = pose[face.travel] - previous[face.travel];
      if (Math.abs(travel) < 0.0004) continue;
      const end = Math.sign(travel) * 1.37;
      trackFacePosition(previous, face.side, end, trackFrom);
      trackFacePosition(pose, face.side, end, trackTo);
      if (tipClearance(trackTo) > 0.025) continue;
      const moved = terrain.pushSoil(trackFrom, trackTo, dt * 0.42, 0.53, null, raisedSpoil);
      if (moved <= 0) continue;
      if (!telemetry.pushed) pushPoint.copy(trackTo);
      telemetry.pushed += moved;
    }
  }

  function knockSurveyStakes() {
    const dx = pose.x - previous.x;
    const dz = pose.z - previous.z;
    if (dx !== 0 || dz !== 0 || pose.yaw !== previous.yaw) {
      terrain.knockStakesUnderChassis(pose.x, pose.z, pose.yaw, geometry.trackWidth / 2,
        geometry.trackLength / 2, dx, dz);
    }

    movement.subVectors(tool.tip, previousTip);
    if (movement.lengthSq() < 1e-8 || tool.tip.y - terrain.heightAt(tool.tip.x, tool.tip.z) > 0.52) return;
    for (const side of bucketContactSides) {
      contactPoint.copy(tool.tip).addScaledVector(tool.side, side * (geometry.bucketWidth / 2 - 0.10));
      terrain.knockStakesAt(contactPoint, 0.12, movement.x, movement.z);
    }
  }

  function step(controls, dt) {
    Object.assign(previous, pose);
    telemetry.status = '';
    telemetry.cut = 0;
    telemetry.displaced = 0;
    telemetry.pushed = 0;
    telemetry.deposit = 0;
    telemetry.travelSpeed = 0;
    if (controls.bucket !== 0) openRequested = controls.bucket > 0;
    const speedScale = controls.precision ? precisionScale : 1;
    toolGeometry(pose, tool);
    previousTip.copy(tool.tip);
    previousWrist.copy(tool.wrist);
    previousBucketAttitude.copy(tool.bucketAttitude);
    for (const [index, face] of bucketPushFaces.entries()) bucketFacePosition(face, previousFaces[index]);
    moveTracks(controls, speedScale, dt);
    moveHouse(controls, speedScale, dt);
    moveArm(controls, speedScale, dt);
    knockSurveyStakes();
    const backInContact = pushWithBucket(dt);
    pushWithTracks(dt);
    if (rocks) {
      rockBucket.curl = controls.bucket < 0 && pose.bucket > jointSettings.bucket.min + 0.02
        ? Math.max(0, -controls.bucket) : 0;
      rockBucket.freeVolume = BUCKET_CAPACITY - telemetry.carried;
      rockBucket.releasing = readyToUnload();
      rocks.step(rockBucket, dt, vehicle);
    }
    pourSoil(dt);
    const impact = soilFlow.step(dt);
    telemetry.deposit = impact.volume;
    telemetry.airborne = soilFlow.airborne;
    if (impact.volume > 0) landing.copy(impact.position);
    const slid = terrain.step(dt);
    if (!telemetry.status && !telemetry.cut) {
      if (telemetry.pushed > 0.00015) telemetry.status = 'Pushing soil';
      else if (backInContact && pose.bucket < -1.1) telemetry.status = 'Bucket back on ground';
      else if (slid > 0.0005) telemetry.status = 'Soil sliding';
    }
    pose.bucketFill = telemetry.carried / BUCKET_CAPACITY;
    telemetry.depth = -tipClearance(tool.tip);
  }

  function interpolate(alpha) {
    for (const name of poseFields) {
      renderPose[name] = previous[name] + (pose[name] - previous[name]) * alpha;
    }
    return renderPose;
  }

  function blocksBox(box) {
    const reach = 6.1 + box.halfSize.length();
    if (Math.abs(box.center.x - pose.x) > reach || Math.abs(box.center.z - pose.z) > reach) return false;
    setVehicleBox(chassisBox, pose.x, pose.y + 0.425, pose.z, geometry.trackWidth, 0.81,
      geometry.trackLength, -pose.yaw, -pose.pitch, -pose.roll);
    const heading = pose.yaw + pose.slew;
    setVehicleBox(houseBox, pose.x + Math.sin(heading) * 0.4, pose.y + 1.33, pose.z - Math.cos(heading) * 0.4,
      1.88, 1.04, 2.44, -heading, -pose.pitch, -pose.roll);
    if (box.intersectsOBB(chassisBox) || box.intersectsOBB(houseBox)
      || boxTouchesLink(box, tool.pivot, tool.elbow, 0.21, collisionSample)
      || boxTouchesLink(box, tool.elbow, tool.wrist, 0.19, collisionSample)) return true;
    const across = geometry.bucketWidth / 2 - 0.14;
    for (const fraction of bucketContactFractions) {
      for (const side of bucketContactSides) {
        collisionSample.lerpVectors(tool.wrist, tool.tip, fraction).addScaledVector(tool.side, side * across);
        if (boxTouchesPoint(box, collisionSample, 0.15)) return true;
      }
    }
    return false;
  }

  function park() {
    driveSpeed = 0;
    turnSpeed = 0;
    slewRate = 0;
    for (const name of jointNames) jointRates[name] = 0;
    telemetry.travelSpeed = 0;
  }

  function reset() {
    Object.assign(pose, initialPose(terrain));
    Object.assign(previous, pose);
    for (const name of jointNames) jointRates[name] = 0;
    driveSpeed = 0;
    turnSpeed = 0;
    slewRate = 0;
    openRequested = false;
    pourBudget = 0;
    soilFlow.reset();
    Object.assign(telemetry, { status: '', carried: 0, airborne: 0, cut: 0, displaced: 0, pushed: 0, deposit: 0, travelSpeed: 0 });
    toolGeometry(pose, tool);
    telemetry.depth = -tipClearance(tool.tip);
  }

  reset();
  return { pose, telemetry, soilParcels: soilFlow.parcels, step, interpolate, reset, park, blocksBox };
}
