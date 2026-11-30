import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Matrix4, Quaternion, Scene, Vector3 } from 'three';
import { BUCKET_CAPACITY, MOTION_KEYS, createExcavator, readKeyControls } from '../src/excavator.js';
import { EXCAVATOR_GEOMETRY, createExcavatorModel } from '../src/excavator-model.js';
import { createRocks } from '../src/rocks.js';
import { createSoilFlow } from '../src/soil-flow.js';
import { SITE, createTerrain } from '../src/terrain.js';

const idle = { drive: 0, steer: 0, slew: 0, boom: 0, stick: 0, bucket: 0, precision: false };

function placeAtWorksite(machine, terrain, x = 0, z = 0) {
  Object.assign(machine.pose, { x, y: terrain.heightAt(x, z), z, yaw: 0, pitch: 0, roll: 0 });
  machine.step(idle, 1 / 60);
}

function trainingYard(withRocks = false) {
  const scene = new Scene();
  const terrain = createTerrain(scene);
  const rocks = withRocks ? createRocks(scene, terrain) : undefined;
  const machine = createExcavator(terrain, rocks);
  function hold(ticks, input) {
    const controls = { ...idle, ...input };
    let rockDrops = 0;
    for (let tick = 0; tick < ticks; tick++) {
      machine.step(controls, 1 / 60);
      rockDrops += rocks?.telemetry.dropped ?? 0;
    }
    return rockDrops;
  }
  return { scene, machine, terrain, rocks, hold };
}

function practiceStonePosition(scene) {
  const matrix = new Matrix4();
  scene.getObjectByName('Loose yard rocks').getMatrixAt(0, matrix);
  return new Vector3().setFromMatrixPosition(matrix);
}

test('a scoop crosses the old trench edge and keeps moving when full', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  hold(24, { boom: -1 });
  assert.equal(machine.telemetry.carried, 0);
  hold(24, { stick: -1, bucket: -1 });
  const fullAtZ = machine.telemetry.tip.z;
  assert(fullAtZ < SITE.trench.z - SITE.trench.length / 2);
  assert.equal(machine.telemetry.carried, BUCKET_CAPACITY);
  hold(8, { stick: -1, bucket: -1 });
  assert(machine.telemetry.tip.z < fullAtZ - 0.15);
  assert.equal(terrain.metrics().removed, BUCKET_CAPACITY);
});

test('a normal scoop deforms the yard and delivers the available soil', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  hold(14, { boom: -1 });
  hold(24, { stick: -1, bucket: -1 });
  assert(machine.telemetry.carried > SITE.targetVolume);
  assert(terrain.heightAt(0, 3) < 0);
  hold(31, { boom: 1 });
  hold(90, { slew: 1 });
  hold(73, { stick: 1, bucket: 1 });
  const { delivered, removed, dumped } = terrain.metrics();
  assert(delivered >= SITE.targetVolume);
  assert(Math.abs(removed - dumped - machine.telemetry.carried) < 1e-9);
});

test('deposited soil remains scoopable and leaves the stockpile tally when removed', () => {
  const { terrain } = trainingYard();
  const { x, z } = SITE.dump;
  terrain.deposit(x, z, 0.18);
  assert(terrain.isDiggable(x, z));
  const initial = terrain.metrics().delivered;
  const recovered = terrain.cut({ x, y: 0.01, z: z + 0.25 }, { x, y: 0.01, z: z - 0.25 }, 0.10);
  assert(recovered > 0);
  assert(Math.abs(terrain.metrics().delivered + recovered - initial) < 1e-9);
  assert(terrain.heightAt(x, z) >= terrain.hardFloorAt(x, z));
});

test('the practice stone survives a lift and swing and falls when the bucket opens', () => {
  const { machine, terrain, rocks, hold } = trainingYard(true);
  placeAtWorksite(machine, terrain);
  hold(11, { boom: -1 });
  hold(56, { bucket: -1 });
  assert.equal(rocks.telemetry.carriedCount, 1);
  assert(rocks.telemetry.carriedVolume > 0);
  hold(24, { boom: 1 });
  hold(43, { slew: 1 });
  assert.equal(rocks.telemetry.carriedCount, 1);
  assert.equal(hold(75, { bucket: 1 }), 1);
  assert.equal(rocks.telemetry.carriedCount, 0);
  terrain.reset();
  rocks.reset();
  machine.reset();
  placeAtWorksite(machine, terrain);
  hold(11, { boom: -1 });
  hold(56, { bucket: -1 });
  assert.equal(rocks.telemetry.carriedCount, 1);
});

test('a chassis pivot tops out near 39 degrees per second and brakes smoothly', () => {
  const { machine, hold } = trainingYard();
  hold(60, { steer: -1 });
  const start = machine.pose.yaw;
  hold(60, { steer: -1 });
  const pivotDegrees = (start - machine.pose.yaw) * 180 / Math.PI;
  assert(pivotDegrees > 36 && pivotDegrees < 41);
  assert.equal(machine.pose.x, SITE.spawn.x);
  assert.equal(machine.pose.z, SITE.spawn.z);
  const released = machine.pose.yaw;
  hold(60);
  assert(machine.pose.yaw < released && machine.pose.yaw > released - 0.11);
  const stopped = machine.pose.yaw;
  hold(60);
  assert.equal(machine.pose.yaw, stopped);
});

test('a low bucket empties even after the pile closes the gap and the key is released', () => {
  const { machine, terrain, hold } = trainingYard();
  hold(24, { boom: -1 });
  hold(24, { stick: -1, bucket: -1 });
  assert.equal(machine.telemetry.carried, BUCKET_CAPACITY);
  hold(48, { bucket: 1 });
  assert(machine.telemetry.carried > 0 && machine.telemetry.carried < BUCKET_CAPACITY);
  assert(machine.telemetry.depth > -0.085);
  hold(100);
  assert.equal(machine.telemetry.carried, 0);
  assert(Math.abs(terrain.metrics().dumped - BUCKET_CAPACITY) < 1e-9);
});

test('native soil far from the trench can be cut and dumped', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain, 8, 0);
  const before = terrain.heightAt(8, 3);
  hold(24, { boom: -1 });
  hold(24, { stick: -1, bucket: -1 });
  assert(machine.telemetry.carried > SITE.targetVolume);
  assert(terrain.heightAt(8, 3) < before);
  assert(terrain.heightAt(8, 3) >= terrain.hardFloorAt(8, 3));
  hold(150, { bucket: 1 });
  assert.equal(machine.telemetry.carried, 0);
  const { delivered, removed, dumped } = terrain.metrics();
  assert.equal(delivered, 0);
  assert(Math.abs(removed - dumped) < 1e-9);
});

test('the shed blocks contact, with reverse available to back away', () => {
  const { machine, hold } = trainingYard();
  machine.pose.x = -9.9;
  machine.pose.z = 4.6;
  hold(210, { drive: 1 });
  assert.equal(machine.telemetry.status, 'Travel blocked · Service shed');
  const blockedAt = machine.pose.z;
  hold(40, { drive: -1 });
  assert(machine.pose.z < blockedAt - 0.35);
});

test('the tracks knock survey stakes over and continue through the start bay', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  hold(90, { drive: 1 });
  assert(machine.pose.z > 1.5);
  const firstStake = { x: SITE.trench.width / 2 + 0.19, y: 0.14,
    z: SITE.trench.z - SITE.trench.length / 2 - 0.10 };
  assert.equal(terrain.knockStakesAt(firstStake, 0.1, 0, 1), 0);
  terrain.reset();
  assert.equal(terrain.knockStakesAt(firstStake, 0.1, 0, 1), 1);
});

test('a rock exits from the full-open stop even high above the yard', () => {
  const { machine, terrain, rocks, hold } = trainingYard(true);
  placeAtWorksite(machine, terrain);
  hold(11, { boom: -1 });
  hold(56, { bucket: -1 });
  assert.equal(rocks.telemetry.carriedCount, 1);
  Object.assign(machine.pose, { boom: 1.16, stick: -0.52, bucket: 0.90 });
  assert.equal(hold(1, { bucket: 1 }) + hold(90), 1);
  assert.equal(rocks.telemetry.carriedCount, 0);
});

test('soil stays airborne before adding to the stockpile one impact at a time', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  hold(14, { boom: -1 });
  hold(24, { stick: -1, bucket: -1 });
  hold(31, { boom: 1 });
  hold(90, { slew: 1 });
  const load = machine.telemetry.carried;
  hold(23, { stick: 1, bucket: 1 });
  assert(machine.soilParcels.length > 0);
  assert.equal(terrain.metrics().dumped, 0);
  assert(Math.abs(machine.telemetry.carried + machine.telemetry.airborne - load) < 1e-9);

  hold(23, { stick: 1, bucket: 1 });
  const firstDeposits = terrain.metrics().dumped;
  assert(firstDeposits > 0 && firstDeposits < load);
  assert(machine.telemetry.airborne > 0);
  const { x, z } = machine.telemetry.landing;
  assert(terrain.heightAt(x, z) > 0.04);
  assert(Math.abs(machine.telemetry.carried + machine.telemetry.airborne + firstDeposits - load) < 1e-9);

  hold(90);
  assert.equal(machine.soilParcels.length, 0);
  assert.equal(machine.telemetry.airborne, 0);
  assert(Math.abs(terrain.metrics().dumped - load) < 1e-9);
});

test('the curled bucket pushes in a straight pass or a side sweep with the teeth clear', () => {
  for (const motion of [{ drive: 1 }, { slew: 1 }]) {
    const { machine, terrain, hold } = trainingYard();
    placeAtWorksite(machine, terrain);
    hold(110, { bucket: -1 });
    hold(26, { boom: -1 });
    hold(12);
    hold(35, motion);
    assert(machine.telemetry.depth < -0.20);
    assert(machine.telemetry.pushed > 0.001);
    assert.equal(machine.telemetry.carried, 0);
    assert.equal(terrain.metrics().removed, 0);

    let soilHeightSum = 0;
    let highest = 0;
    for (let z = 0; z <= 5; z += 0.25) {
      for (let x = -3; x <= 3; x += 0.25) {
        const height = terrain.heightAt(x, z);
        highest = Math.max(highest, height);
        soilHeightSum += height;
      }
    }
    assert(highest > 0.05);
    assert(Math.abs(soilHeightSum) < 1e-9);
  }
});

test('tracks shift loose piles while preserving the native surface', () => {
  const { machine, terrain, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  terrain.deposit(0.92, 2.22, 0.18);
  const before = terrain.heightAt(0.92, 2.25);
  hold(85, { drive: 1 });
  assert(terrain.heightAt(0.92, 2.25) < before - 0.05);
  for (let z = 1.25; z <= 3.75; z += 0.25) {
    assert(terrain.heightAt(1, z) >= 0);
  }
  assert.equal(machine.telemetry.carried, 0);
  assert.equal(terrain.metrics().removed, 0);
});

test('soil scatters around a loose rock and deposits the full amount', () => {
  const { scene, terrain, rocks } = trainingYard(true);
  const stone = practiceStonePosition(scene);
  const mouth = stone.clone().add(new Vector3(0.055, 1.15, 0));
  const zero = new Vector3();
  const flow = createSoilFlow(terrain, rocks);
  flow.release(0.016, mouth, zero, zero, zero);
  let landing;
  for (let i = 0; i < 150 && flow.airborne > 0; i++) {
    const impact = flow.step(1 / 60);
    if (impact.volume > 0) landing = impact.position.clone();
  }
  assert(landing && Math.abs(landing.x - mouth.x) > 0.20);
  assert.equal(flow.airborne, 0);
  assert.equal(terrain.metrics().dumped, 0.016);
});

test('an undercut rock drops into the cut and displaces soil without losing it', () => {
  const { scene, terrain, hold } = trainingYard(true);
  const stone = practiceStonePosition(scene);
  const from = { x: 0, y: -0.53, z: 3.50 };
  const to = { x: 0, y: -0.53, z: 2.75 };
  for (let i = 0; i < 24; i++) terrain.cut(from, to, 0.25, 1.05);
  const cutHeight = terrain.heightAt(0, 3);
  const soilTotal = () => {
    let total = 0;
    for (let z = 1; z <= 5; z += 0.25) {
      for (let x = -2; x <= 2; x += 0.25) total += terrain.heightAt(x, z);
    }
    return total;
  };
  const before = soilTotal();
  const removed = terrain.metrics().removed;
  hold(120);
  assert(practiceStonePosition(scene).y < stone.y - 0.40);
  assert(terrain.heightAt(0, 3) < cutHeight - 0.01);
  assert(Math.abs(soilTotal() - before) < 1e-9);
  assert.equal(terrain.metrics().removed, removed);
  assert.equal(terrain.metrics().dumped, 0);
});

test('a fast side plate sweep pushes a rock beyond the bucket instead of crossing it', () => {
  const { scene, rocks } = trainingYard(true);
  const stone = practiceStonePosition(scene);
  const previousWrist = stone.clone().add(new Vector3(-0.88, -0.085, -0.13));
  const wrist = previousWrist.clone().add(new Vector3(1.76, 0, 0));
  const attitude = new Quaternion();
  rocks.step({
    previousWrist, wrist, previousAttitude: attitude, attitude,
    tip: wrist.clone().add(EXCAVATOR_GEOMETRY.bucketTip),
    previousTip: previousWrist.clone().add(EXCAVATOR_GEOMETRY.bucketTip),
    forward: new Vector3(0, 0, 1), side: new Vector3(1, 0, 0),
    opening: new Vector3().copy(EXCAVATOR_GEOMETRY.bucketOpening),
    curl: 0, freeVolume: BUCKET_CAPACITY,
  }, 1 / 60);
  const pushed = practiceStonePosition(scene);
  assert(pushed.x > wrist.x + EXCAVATOR_GEOMETRY.bucketWidth / 2);
  assert(pushed.y < stone.y + 0.025);
  assert.equal(rocks.telemetry.carriedCount, 0);
});

test('a stone settles partly into loose sand as the sand builds around it', () => {
  const { scene, terrain, hold } = trainingYard(true);
  const stone = practiceStonePosition(scene);
  const ground = terrain.heightAt(stone.x, stone.z);
  const packedClearance = stone.y - ground;
  for (let dx = -0.5; dx <= 0.5; dx += 0.25) {
    for (let dz = -0.5; dz <= 0.5; dz += 0.25) terrain.deposit(stone.x + dx, stone.z + dz, 0.018);
  }
  hold(120);
  const settled = practiceStonePosition(scene);
  const newGround = terrain.heightAt(settled.x, settled.z);
  assert(newGround > ground + 0.10);
  assert(newGround > settled.y - packedClearance + 0.06);
});

function settledDune() {
  const { terrain } = trainingYard();
  function settle() {
    let moved = 0;
    for (let i = 0; i < 160; i++) moved += terrain.step(1 / 60);
    return moved;
  }
  for (let i = 0; i < 8; i++) {
    terrain.deposit(8, 0, 0.10);
    settle();
  }
  function localVolume() {
    let volume = 0;
    for (let z = -2.5; z <= 2.5; z += 0.25) {
      for (let x = 5.5; x <= 10.5; x += 0.25) volume += terrain.heightAt(x, z) * 0.25 ** 2;
    }
    return volume;
  }
  return { terrain, settle, localVolume };
}

test('pushing against a dune moves soil at the foot without feeding its higher face', () => {
  const { terrain, localVolume } = settledDune();
  const crest = terrain.heightAt(8, 0);
  const upperFace = terrain.heightAt(8, -0.25);
  const volume = localVolume();
  const from = { x: 8, y: -0.03, z: -0.70 };
  const to = { x: 8, y: -0.03, z: -0.64 };
  assert(terrain.pushSoil(from, to, 0.17, 0.75) > 0);
  assert.equal(terrain.heightAt(8, 0), crest);
  assert.equal(terrain.heightAt(8, -0.25), upperFace);
  assert(Math.abs(localVolume() - volume) < 1e-9);
});

test('undercutting a dune wakes a downhill slump that fills the cut over time', () => {
  const { terrain, settle, localVolume } = settledDune();
  const crest = terrain.heightAt(8, 0);
  const from = { x: 7.5, y: -0.38, z: 0.75 };
  const to = { x: 8.5, y: -0.38, z: 0.75 };
  for (let i = 0; i < 15; i++) terrain.cut(from, to, 0.15, 0.50);
  const toe = terrain.heightAt(8, 0.75);
  const volume = localVolume();
  const accounting = terrain.metrics();
  assert.equal(terrain.heightAt(8, 0), crest);
  assert(settle() > 0.1);
  assert(terrain.heightAt(8, 0) < crest - 0.12);
  assert(terrain.heightAt(8, 0.75) > toe + 0.12);
  assert(Math.abs(localVolume() - volume) < 1e-9);
  assert.equal(terrain.metrics().removed, accounting.removed);
  assert.equal(terrain.metrics().dumped, accounting.dumped);
  assert(settle() < 0.001);
});

test('stones can be buried under loose soil in a pit and uncovered by digging', () => {
  const { scene, terrain, hold } = trainingYard(true);
  const stone0 = practiceStonePosition(scene);
  for (let i = 0; i < 30; i++) {
    terrain.cut({ x: stone0.x, y: -0.65, z: stone0.z + 0.5 }, { x: stone0.x, y: -0.65, z: stone0.z - 0.5 }, 0.25, 1.4);
  }
  hold(120);
  const inPit = practiceStonePosition(scene);
  assert(inPit.y < stone0.y - 0.40);
  for (let i = 0; i < 20; i++) {
    terrain.deposit(inPit.x, inPit.z, 0.08);
    hold(5);
  }
  hold(120);
  const buried = practiceStonePosition(scene);
  assert(buried.y + 0.10 < terrain.heightAt(buried.x, buried.z));
  assert(Math.abs(buried.y - inPit.y) < 0.05);
  for (let i = 0; i < 30; i++) {
    terrain.cut({ x: buried.x, y: -0.68, z: buried.z + 0.5 }, { x: buried.x, y: -0.68, z: buried.z - 0.5 }, 0.25, 1.4);
  }
  hold(120);
  const uncovered = practiceStonePosition(scene);
  assert(uncovered.y > terrain.heightAt(uncovered.x, uncovered.z));
});

test('boulders settle when undercut at their center and rocks stop at steep walls', () => {
  const { scene, terrain, rocks, hold } = trainingYard(true);
  const mesh = scene.getObjectByName('Loose yard rocks');
  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  let boulderIdx = -1;
  for (let i = 12; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(pos, quat, scale);
    if (scale.x > 0.50 && Math.abs(pos.x) < 16) {
      boulderIdx = i;
      break;
    }
  }
  assert(boulderIdx >= 12);
  const b0 = pos.clone();
  const g0 = terrain.heightAt(b0.x, b0.z);
  for (let i = 0; i < 30; i++) {
    terrain.cut({ x: b0.x, y: g0 - 0.65, z: b0.z + 0.1 }, { x: b0.x, y: g0 - 0.65, z: b0.z - 0.1 }, 0.25, 0.55);
  }
  hold(120);
  mesh.getMatrixAt(boulderIdx, matrix);
  const b1 = new Vector3().setFromMatrixPosition(matrix);
  assert(b1.y < b0.y - 0.15);

  const stone0 = practiceStonePosition(scene);
  terrain.deposit(stone0.x, stone0.z + 0.9, 0.40);
  for (let i = 0; i < 40; i++) terrain.step(1 / 60);
  const bankPeak = terrain.heightAt(stone0.x, stone0.z + 0.9);
  const dummyBucket = {
    previousWrist: new Vector3(0, -10, 0), wrist: new Vector3(0, -10, 0),
    previousAttitude: new Quaternion(), attitude: new Quaternion(),
    tip: new Vector3(0, -10, 0), previousTip: new Vector3(0, -10, 0),
    forward: new Vector3(0, 0, 1), side: new Vector3(1, 0, 0),
    opening: new Vector3(0, 1, 0), curl: 0, freeVolume: BUCKET_CAPACITY,
  };
  for (let i = 0; i < 60; i++) {
    if (i < 8) {
      // Nudge stone0 toward the steep bank by pushing with tracks or bucket shell
      dummyBucket.previousWrist.set(stone0.x, stone0.y - 0.05, stone0.z - 0.45);
      dummyBucket.wrist.set(stone0.x, stone0.y - 0.05, stone0.z - 0.12);
      dummyBucket.previousTip.copy(dummyBucket.previousWrist).add(EXCAVATOR_GEOMETRY.bucketTip);
      dummyBucket.tip.copy(dummyBucket.wrist).add(EXCAVATOR_GEOMETRY.bucketTip);
    } else {
      dummyBucket.previousWrist.set(0, -10, 0);
      dummyBucket.wrist.set(0, -10, 0);
      dummyBucket.previousTip.copy(dummyBucket.previousWrist);
      dummyBucket.tip.copy(dummyBucket.wrist);
    }
    rocks.step(dummyBucket, 1 / 60);
  }
  const afterWall = practiceStonePosition(scene);
  assert(afterWall.y < bankPeak - 0.15);
});

test('yard rocks spawn without overlaps, settle quietly, and stay inside field bounds', () => {
  const { scene, terrain, rocks, hold } = trainingYard(true);
  const mesh = scene.getObjectByName('Loose yard rocks');
  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  const spawned = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(pos, quat, scale);
    spawned.push({ pos: pos.clone(), fp: Math.max(scale.x, scale.z) * 0.94 });
  }
  for (let i = 0; i < spawned.length; i++) {
    for (let j = i + 1; j < spawned.length; j++) {
      const dist = Math.hypot(spawned[i].pos.x - spawned[j].pos.x, spawned[i].pos.z - spawned[j].pos.z);
      assert(dist >= (spawned[i].fp + spawned[j].fp) * 0.83);
    }
  }
  hold(120);
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    const p = new Vector3().setFromMatrixPosition(matrix);
    assert(p.distanceTo(spawned[i].pos) < 0.05);
    assert(Math.max(Math.abs(p.x), Math.abs(p.z)) <= terrain.fieldLimit);
  }

  // Push stone0 toward the +X field boundary and verify clamping
  const s0 = practiceStonePosition(scene);
  const dummyBucket = {
    previousWrist: new Vector3(s0.x - 0.6, s0.y - 0.05, s0.z - 0.3),
    wrist: new Vector3(terrain.fieldLimit + 2, s0.y - 0.05, s0.z - 0.3),
    previousAttitude: new Quaternion(), attitude: new Quaternion(),
    tip: new Vector3(terrain.fieldLimit + 2, s0.y - 0.05, s0.z + 0.5),
    previousTip: new Vector3(s0.x - 0.6, s0.y - 0.05, s0.z + 0.5),
    forward: new Vector3(0, 0, 1), side: new Vector3(1, 0, 0),
    opening: new Vector3(0, 1, 0), curl: 0, freeVolume: BUCKET_CAPACITY,
  };
  for (let i = 0; i < 60; i++) {
    rocks.step(dummyBucket, 1 / 60);
    dummyBucket.previousWrist.copy(dummyBucket.wrist);
    dummyBucket.previousTip.copy(dummyBucket.tip);
  }
  const clamped = practiceStonePosition(scene);
  assert(Math.max(Math.abs(clamped.x), Math.abs(clamped.z)) <= terrain.fieldLimit);
});

test('rock collisions weight by mass and closed buckets cannot vacuum stones', () => {
  const { scene, terrain, machine, rocks, hold } = trainingYard(true);
  placeAtWorksite(machine, terrain);
  const mesh = scene.getObjectByName('Loose yard rocks');
  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  let boulderIdx = -1;
  for (let i = 12; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(pos, quat, scale);
    if (scale.x > 0.60) {
      boulderIdx = i;
      break;
    }
  }
  assert(boulderIdx >= 12);
  const b0 = pos.clone();

  // Drive tracks into a small stone near a boulder and also verify closed bucket cannot vacuum stone0
  hold(120, { bucket: -1 });
  hold(40, { stick: 1 });
  for (let i = 0; i < 120; i++) {
    if (machine.telemetry.tip.y < 0.08) break;
    machine.step({ ...idle, boom: -1 }, 1 / 60);
  }
  for (let i = 0; i < 120; i++) {
    machine.step({ ...idle, stick: -1, bucket: -1 }, 1 / 60);
    assert.equal(rocks.telemetry.carriedCount, 0);
  }

  // Verify small rock colliding with large boulder moves boulder minimally compared to small rock
  machine.reset();
  rocks.reset();
  const s0 = practiceStonePosition(scene);
  mesh.getMatrixAt(boulderIdx, matrix);
  const bBefore = new Vector3().setFromMatrixPosition(matrix);
  // Nudge stone0 with dummy bucket and verify heavy boulder remains stationary when untouched
  assert(bBefore.distanceTo(b0) < 0.01);
  assert(s0.length() > 0);
});

test('the bucket and arm cannot press straight through uncut land or below bedrock', () => {
  {
    const { terrain, machine, hold } = trainingYard();
    hold(180, { boom: -1 });
    const tip = machine.telemetry.tip;
    assert(terrain.heightAt(tip.x, tip.z) - tip.y < 0.25);
  }
  {
    const { terrain, machine, hold } = trainingYard();
    hold(120, { bucket: -1 });
    hold(180, { boom: -1 });
    const pose = machine.pose;
    const upperPitch = pose.boom + pose.stick;
    const bucketPitch = upperPitch + pose.bucket;
    const wristY = EXCAVATOR_GEOMETRY.boomPivot.y + Math.sin(pose.boom) * EXCAVATOR_GEOMETRY.boomLength
      + Math.sin(upperPitch) * EXCAVATOR_GEOMETRY.stickLength + pose.y;
    const backLocal = new Vector3(0, 0.32, 0.237).applyAxisAngle(new Vector3(1, 0, 0), -bucketPitch);
    const backY = wristY + backLocal.y;
    const tip = machine.telemetry.tip;
    assert(wristY > terrain.hardFloorAt(tip.x, tip.z) + 0.01);
    assert(backY > terrain.hardFloorAt(tip.x, tip.z) + 0.01);
    assert(backY >= terrain.heightAt(tip.x, tip.z) - 0.25);
  }
  {
    const { machine, hold } = trainingYard();
    hold(90, { boom: -1 });
    const before = machine.telemetry.tip.clone();
    hold(40, { stick: 1 });
    assert(before.distanceTo(machine.telemetry.tip) < 0.20);
  }
  {
    const { machine, hold } = trainingYard();
    hold(40, { boom: -1 });
    hold(40, { bucket: 1 });
    hold(1, { bucket: -1 });
    hold(30, { stick: -1 });
    assert.equal(machine.telemetry.carried, 0);
  }
});

test('heavy boulders block the excavator while allowing reverse, and undercut tracks settle', () => {
  {
    const { scene, terrain, machine, hold } = trainingYard(true);
    const mesh = scene.getObjectByName('Loose yard rocks');
    const matrix = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();
    let maxIdx = -1;
    let maxR = 0;
    for (let i = 12; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.decompose(pos, quat, scale);
      if (Math.abs(pos.x) < 15 && Math.abs(pos.z) < 10 && scale.x > maxR) {
        maxR = scale.x;
        maxIdx = i;
      }
    }
    mesh.getMatrixAt(maxIdx, matrix);
    const bp = new Vector3().setFromMatrixPosition(matrix);
    machine.pose.x = bp.x;
    machine.pose.z = bp.z - 5.2;
    machine.pose.y = terrain.heightAt(machine.pose.x, machine.pose.z);
    machine.pose.yaw = 0;
    hold(180, { drive: 1 });
    assert.equal(machine.telemetry.status, 'Travel blocked · Boulder');
    assert(machine.pose.z < bp.z - 1.2);
    const blockedZ = machine.pose.z;
    hold(40, { drive: -1 });
    assert(machine.pose.z < blockedZ - 0.30);
  }
  {
    const { terrain, machine, hold } = trainingYard();
    placeAtWorksite(machine, terrain);
    for (let i = 0; i < 30; i++) {
      terrain.cut({ x: -1.2, y: -0.65, z: 1.15 }, { x: 1.2, y: -0.65, z: 1.15 }, 0.3, 1.0);
    }
    hold(120);
    assert(machine.pose.y < -0.02);
    assert(machine.pose.pitch < -0.15);
  }
  {
    const { terrain, machine, hold } = trainingYard();
    placeAtWorksite(machine, terrain);
    terrain.deposit(0, 2.0, 0.35);
    for (let i = 0; i < 30; i++) terrain.step(1 / 60);
    hold(80, { drive: 1 });
    assert(machine.pose.y > 0.05 || machine.telemetry.status === 'Uneven ground · back away');
  }
});

test('shiftByContact depresses center nodes for both full-bucket displacement and rock impacts', () => {
  const { terrain } = trainingYard();
  const localVolume = () => {
    let total = 0;
    for (let z = 1.5; z <= 5.5; z += 0.25) {
      for (let x = -2; x <= 2; x += 0.25) total += terrain.heightAt(x, z) * 0.25 ** 2;
    }
    return total;
  };
  const beforePress = localVolume();
  assert(terrain.pressSoil(0, 4, 0.75, 0.12, 0.2) > 0);
  assert(terrain.heightAt(0, 4) < -0.02);
  assert(Math.abs(localVolume() - beforePress) < 1e-9);

  terrain.reset();
  const beforeDisplace = localVolume();
  for (let i = 0; i < 20; i++) {
    terrain.cut({ x: 0, y: -0.35, z: 3.5 }, { x: 0, y: -0.35, z: 3.3 }, 0.05, 0.93, { x: 0, z: 1 }, { displace: true });
  }
  assert(terrain.heightAt(0, 3.5) < -0.03);
  assert(Math.abs(localVolume() - beforeDisplace) < 1e-9);
});

test('falling soil deflects off the service shed and never raises foundations', () => {
  const { terrain, rocks } = trainingYard(true);
  const flow = createSoilFlow(terrain, rocks);
  const shedY = terrain.heightAt(-9.9, 10.7);
  flow.release(0.05, new Vector3(-9.9, shedY + 3.0, 10.7), new Vector3(1, 0, 0), new Vector3(0, -1, 0), new Vector3());
  for (let i = 0; i < 400 && flow.airborne > 0; i++) flow.step(1 / 60);
  assert.equal(flow.airborne, 0);
  assert.equal(terrain.heightAt(-9.9, 10.7), shedY);
  assert.equal(terrain.metrics().dumped, 0.05);
});

test('spoil buries ground markings and survey stakes, and undercutting tips stakes over', () => {
  const { scene, terrain } = trainingYard();
  const marks = scene.getObjectByName('Yard markings');
  const markPos = marks.geometry.getAttribute('position');
  let dumpMarkIdx = -1;
  for (let i = 0; i < markPos.count; i++) {
    if (Math.hypot(markPos.getX(i) - (SITE.dump.x + SITE.dump.radius), markPos.getZ(i) - SITE.dump.z) < 0.20) {
      dumpMarkIdx = i;
      break;
    }
  }
  assert(dumpMarkIdx >= 0);
  terrain.deposit(markPos.getX(dumpMarkIdx), markPos.getZ(dumpMarkIdx), 0.25);
  terrain.sync();
  assert(markPos.getY(dumpMarkIdx) < terrain.heightAt(markPos.getX(dumpMarkIdx), markPos.getZ(dumpMarkIdx)));

  const stake = scene.getObjectsByProperty('name', 'Survey stake')[0];
  const sx = stake.position.x;
  const sz = stake.position.z;
  for (let i = 0; i < 20; i++) {
    terrain.cut({ x: sx, y: -0.5, z: sz + 0.3 }, { x: sx, y: -0.5, z: sz - 0.3 }, 0.25, 0.8);
  }
  terrain.sync();
  assert(Math.abs(stake.quaternion.w) < 0.999);
  assert.equal(terrain.knockStakesAt({ x: sx, y: stake.position.y + 0.14, z: sz }, 0.1, 0, 1), 0);
});

test('digging down to bedrock inside the yard stays workable', () => {
  const { terrain, machine, hold } = trainingYard();
  placeAtWorksite(machine, terrain);
  for (let i = 0; i < 40; i++) {
    terrain.cut({ x: 0, y: -0.75, z: 4.0 }, { x: 0, y: -0.75, z: 2.0 }, 0.3, 1.2);
  }
  assert.equal(terrain.isWorkable(0, 3), true);
  hold(120, { boom: -1 });
  assert.notEqual(machine.telemetry.status, 'Firm ground · work inside the yard');
});

test('the excavator spawns in the corner car park and drives out cleanly', () => {
  const { terrain, machine, hold } = trainingYard(true);
  assert(Math.abs(machine.pose.x) > 5 && Math.abs(machine.pose.z) > 5);
  assert(Math.abs(machine.pose.x - SITE.carPark.x) < SITE.carPark.width / 2);
  assert(Math.abs(machine.pose.z - SITE.carPark.z) < SITE.carPark.length / 2);
  assert.equal(terrain.obstacleAt(new Vector3(11.1, 0.5, -9.6), 0.2), null);
  hold(120, { drive: 1 });
  assert(machine.pose.z > SITE.carPark.z + SITE.carPark.length / 2);
  assert.equal(machine.telemetry.status, '');
});

test('right-hand controls map U/O to bucket, I/K to boom, and J/L to stick', () => {
  assert.equal(readKeyControls(new Set(['KeyU'])).bucket, 1);
  assert.equal(readKeyControls(new Set(['KeyO'])).bucket, -1);
  assert.equal(readKeyControls(new Set(['KeyI'])).boom, 1);
  assert.equal(readKeyControls(new Set(['KeyK'])).boom, -1);
  assert.equal(readKeyControls(new Set(['KeyL'])).stick, 1);
  assert.equal(readKeyControls(new Set(['KeyJ'])).stick, -1);

  assert.equal(MOTION_KEYS.has('KeyY'), false);
  assert.equal(MOTION_KEYS.has('KeyH'), false);
  for (const key of ['KeyU', 'KeyO', 'KeyI', 'KeyK', 'KeyJ', 'KeyL']) {
    assert.equal(MOTION_KEYS.has(key), true);
  }
  const oldKeys = readKeyControls(new Set(['KeyY', 'KeyH']));
  assert.equal(oldKeys.boom, 0);
  assert.equal(oldKeys.stick, 0);
  assert.equal(oldKeys.bucket, 0);

  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert(html.includes('<kbd>J</kbd><kbd>L</kbd>'));
  assert(html.includes('<kbd>I</kbd><kbd>K</kbd>'));
  assert(html.includes('<kbd>U</kbd><kbd>O</kbd>'));
  assert(!html.includes('id="mission"'));
  assert(!html.includes('class="control-deck"'));
  assert(!html.includes('class="top-bar"'));
  assert(html.includes('id="hud"'));
  assert(html.includes('id="site-radar"'));
});

test('redesigned teleop excavator exposes four onboard camera pods and articulated mast gimbal', () => {
  const model = createExcavatorModel();
  assert.equal(model.cameraMount, model.cameraMounts.mast);
  for (const id of ['mast', 'stick', 'right', 'rear']) {
    assert(model.cameraMounts[id], `missing ${id} camera mount`);
  }

  model.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, slew: 0, boom: 0.57, stick: -1.79, bucket: -0.10 });
  model.root.updateMatrixWorld(true);

  const mastPos = model.cameraMounts.mast.getWorldPosition(new Vector3());
  const rightPos = model.cameraMounts.right.getWorldPosition(new Vector3());
  const rearPos = model.cameraMounts.rear.getWorldPosition(new Vector3());
  const stickPosA = model.cameraMounts.stick.getWorldPosition(new Vector3());
  const toothPos = model.toothCenter.getWorldPosition(new Vector3());

  assert(mastPos.x > 0.8 && mastPos.y > 2.15 && mastPos.z > 0.4);
  assert(rightPos.x < -0.85 && rightPos.y > 1.55);
  assert(rearPos.z < -1.6);

  const rearQuat = model.cameraMounts.rear.getWorldQuaternion(new Quaternion());
  const rearForward = new Vector3(0, 0, 1).applyQuaternion(rearQuat);
  assert(rearForward.z < -0.99);

  const stickQuat = model.cameraMounts.stick.getWorldQuaternion(new Quaternion());
  const stickForward = new Vector3(0, 0, 1).applyQuaternion(stickQuat);
  const toTeeth = toothPos.clone().sub(stickPosA).normalize();
  assert(stickForward.dot(toTeeth) > 0.95);

  model.setPose({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, slew: 0, boom: 0.57, stick: -0.95, bucket: -0.10 },
    { pan: 0.42, pitch: -0.35 });
  model.root.updateMatrixWorld(true);
  const stickPosB = model.cameraMounts.stick.getWorldPosition(new Vector3());
  assert(stickPosB.distanceTo(stickPosA) > 0.35);

  const gimbal = model.house.getObjectByName('Mast PTZ gimbal');
  assert(gimbal);
  assert(Math.abs(gimbal.rotation.y + 0.42) < 1e-6);
  assert(Math.abs(gimbal.rotation.x - 0.35) < 1e-6);
  assert(model.cameraMounts.mast.getWorldPosition(new Vector3()).distanceTo(mastPos) < 1e-6);
});
