import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Scene, Vector3 } from 'three';
import { createDumpTruck, DUMP_TRUCK, tailgateAngle } from '../src/dump-truck.js';
import { createDumpTruckModel } from '../src/dump-truck-model.js';
import { BUCKET_CAPACITY, createExcavator, readKeyControls } from '../src/excavator.js';
import { createRocks } from '../src/rocks.js';
import { createSoilFlow } from '../src/soil-flow.js';
import { createTerrain, SITE } from '../src/terrain.js';

const idle = readKeyControls(new Set());
const step = 1 / 60;
const close = (a, b) => assert(Math.abs(a - b) < 1e-8, `Expected ${a} to equal ${b}`);

function worksite(withRocks = false) {
  const scene = new Scene();
  const terrain = createTerrain(scene);
  const rocks = withRocks ? createRocks(scene, terrain) : undefined;
  const soil = createSoilFlow(terrain, rocks, (parcel) => truck.catchSoil(parcel));
  const truck = createDumpTruck(terrain, rocks, soil, (box) => excavator.blocksBox(box));
  const excavator = createExcavator(terrain, rocks, { soilFlow: soil, vehicle: truck });
  function hold(ticks, excavatorInput, truckInput) {
    const excavatorControls = { ...idle, ...excavatorInput };
    const truckControls = { ...idle, ...truckInput };
    for (let tick = 0; tick < ticks; tick++) {
      truck.step(truckControls, step);
      excavator.step(excavatorControls, step);
    }
  }
  return { excavator, hold, rocks, scene, soil, terrain, truck };
}

test('the excavator loads a truck that hauls the spoil and tips it into the stockpile', () => {
  const { excavator, hold, soil, terrain, truck } = worksite(true);
  hold(180, {}, { drive: 1 });
  hold(80);
  assert(truck.pose.z > SITE.carPark.z + SITE.carPark.length / 2);
  assert.equal(excavator.pose.x, SITE.spawn.x);
  assert.equal(excavator.pose.z, SITE.spawn.z);

  // Set the excavator alongside the parked truck, with the digging area ahead.
  const x = truck.pose.x + 3.7;
  const z = truck.pose.z - 1.02;
  Object.assign(excavator.pose, { x, z, y: terrain.heightAt(x, z), yaw: 0 });
  hold(1);
  hold(24, { boom: -1 });
  hold(24, { stick: -1, bucket: -1 });
  close(excavator.telemetry.carried, BUCKET_CAPACITY);
  hold(130, { boom: 1 });
  hold(50, { stick: 1 });
  hold(84, { slew: 1 });
  hold(30);
  hold(120, { bucket: 1 });
  close(truck.telemetry.carried, BUCKET_CAPACITY);
  close(soil.airborne, 0);
  close(terrain.metrics().dumped, 0);

  hold(100, { slew: -1 });
  hold(178, {}, { drive: -1 });
  hold(42);
  assert(truck.pose.z < -2.95);
  for (let i = 0; i < 150 && truck.pose.yaw < Math.PI / 2; i++) {
    hold(1, {}, { drive: 1, steer: 1 });
  }
  assert(truck.pose.yaw >= Math.PI / 2);
  truck.park();
  hold(25);
  for (let i = 0; i < 440 && truck.pose.x > SITE.dump.x - 1.4; i++) hold(1, {}, { drive: 1 });
  hold(60);
  close(truck.telemetry.carried, BUCKET_CAPACITY);

  hold(240, {}, { boom: 1 });
  close(truck.pose.bed, DUMP_TRUCK.maxTip);
  assert(tailgateAngle(truck.pose.bed) > 1);
  close(truck.telemetry.carried, 0);
  close(soil.airborne, 0);
  close(terrain.metrics().dumped, BUCKET_CAPACITY);
  assert(terrain.metrics().delivered >= SITE.targetVolume);
  hold(110, {}, { boom: -1 });
  close(truck.pose.bed, 0);
  close(tailgateAngle(truck.pose.bed), 0);
});

test('the bed stops accepting soil at capacity and spills the excess back onto the yard', () => {
  const { hold, soil, terrain, truck } = worksite();
  const center = new Vector3(truck.pose.x, truck.pose.y + 3, truck.pose.z - 0.72);
  for (let i = 0; i < 15; i++) {
    soil.release(0.1, center, new Vector3(1, 0, 0), new Vector3(0, -1, 0), new Vector3());
  }
  hold(180);
  close(truck.telemetry.carried, DUMP_TRUCK.capacity);
  close(terrain.metrics().dumped, 1.5 - DUMP_TRUCK.capacity);
  close(soil.airborne, 0);
});

test('an excavator rock rides in the truck bed and returns to the yard when tipped', () => {
  const { excavator, hold, rocks, scene, terrain, truck } = worksite(true);
  Object.assign(excavator.pose, { x: 0, z: 0, y: terrain.heightAt(0, 0) });
  Object.assign(truck.pose, { x: -4.7, z: 0.5, y: 0.1, yaw: Math.PI / 2 });
  const rock = rocks.items[0];
  hold(1);
  hold(11, { boom: -1 });
  hold(56, { bucket: -1 });
  assert(rock.slot >= 0);

  hold(120, { boom: 1 });
  hold(55, { stick: 1 });
  hold(84, { slew: 1 });
  hold(30);
  hold(120, { bucket: 1 });
  assert.equal(rock.slot, -1);
  assert(rock.onTruck);
  assert.equal(truck.telemetry.rockCount, 1);
  close(truck.telemetry.rockVolume, rock.volume);
  assert(truck.telemetry.carried > 0);
  const instances = scene.getObjectByName('Loose yard rocks');
  const matrix = new Matrix4();
  truck.renderRocks({ ...truck.pose, x: truck.pose.x + 0.1 }, 1, rocks.drawCargo);
  instances.getMatrixAt(rock.index, matrix);
  assert(Math.abs(new Vector3().setFromMatrixPosition(matrix).x - rock.position.x - 0.1) < 1e-6);

  const startX = rock.position.x;
  hold(110, {}, { drive: 1 });
  hold(60);
  assert(rock.onTruck);
  assert(rock.position.x < startX - 5);
  const tailgateX = truck.pose.x - DUMP_TRUCK.hingeZ;

  hold(25, {}, { boom: 1 });
  assert(rock.onTruck);
  hold(100, {}, { boom: 1 });
  hold(125);
  assert.equal(truck.telemetry.rockCount, 0);
  close(truck.telemetry.rockVolume, 0);
  assert.equal(rock.onTruck, false);
  assert(rock.position.x > tailgateX);
  assert(rock.position.y < terrain.heightAt(rock.position.x, rock.position.z) + 0.35);
  assert(rock.velocity.length() < 0.01);
});

test('bed capacity is shared between rocks and soil, and yard reset clears rock cargo', () => {
  const { hold, rocks, soil, terrain, truck } = worksite(true);
  const rock = rocks.items[0];
  rock.position.set(truck.pose.x, truck.pose.y + 2, truck.pose.z - 0.84);
  rock.velocity.set(0, 0, 0);
  hold(80);
  assert(rock.onTruck);
  const center = new Vector3(truck.pose.x, truck.pose.y + 3, truck.pose.z - 0.72);
  for (let i = 0; i < 15; i++) {
    soil.release(0.1, center, new Vector3(1, 0, 0), new Vector3(0, -1, 0), new Vector3());
  }
  hold(180);
  close(truck.telemetry.carried + truck.telemetry.rockVolume, DUMP_TRUCK.capacity);
  close(truck.telemetry.rockVolume, rock.volume);
  close(terrain.metrics().dumped, 1.5 - truck.telemetry.carried);

  rocks.reset();
  truck.reset();
  hold(2);
  assert.equal(rock.onTruck, false);
  assert.equal(truck.telemetry.rockCount, 0);
  close(rock.position.x, rock.x);
  close(rock.position.z, rock.z);
});

test('the truck is blocked by the parking curb and can drive away again', () => {
  const { hold, truck } = worksite(true);
  hold(100, {}, { drive: -1 });
  assert.match(truck.telemetry.status, /Car park curb/);
  close(truck.telemetry.travelSpeed, 0);
  hold(100, {}, { drive: 1 });
  assert(truck.pose.z > SITE.truckSpawn.z + 2);
});

test('the model rolls its wheels and opens the tailgate on the bed pivot', () => {
  const { truck } = worksite();
  const model = createDumpTruckModel();
  const bed = model.root.getObjectByName('Dump bed pivot');
  const frontWheel = model.root.getObjectByName('Front wheel');
  model.setPose({ ...truck.pose, bed: DUMP_TRUCK.maxTip, steer: 0.4,
    leftTravel: DUMP_TRUCK.wheelRadius, rightTravel: DUMP_TRUCK.wheelRadius });
  close(bed.rotation.x, -DUMP_TRUCK.maxTip);
  close(bed.getObjectByName('Tailgate').rotation.x, tailgateAngle(DUMP_TRUCK.maxTip));
  close(frontWheel.rotation.x, 1);
  close(frontWheel.parent.rotation.y, -0.4);
  for (const id of ['nose', 'bed', 'rear']) assert(model.cameraMounts[id]);
});
