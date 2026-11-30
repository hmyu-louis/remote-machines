import { Vector3 } from 'three';

const gravity = 9.81;
const clamp = (value, extent) => Math.max(-extent, Math.min(extent, value));

export function createSoilFlow(terrain, rocks, catchSoil) {
  const parcels = [];
  const pool = [];
  const impact = { position: new Vector3(), volume: 0 };
  const crossing = new Vector3();
  const probe = new Vector3();
  let sequence = 0;
  let airborne = 0;

  function release(volume, mouth, side, outward, inheritedVelocity, { spread = 0.63, exitSpeed = 0.26 } = {}) {
    const parcel = pool.pop() ?? { position: new Vector3(), previous: new Vector3(), velocity: new Vector3() };
    parcel.id = sequence++;
    parcel.volume = volume;
    parcel.age = 0;
    parcel.lastRock = null;
    parcel.rockContactUntil = 0;
    parcel.radius = Math.cbrt(volume) * 0.23;
    const lateral = (parcel.id * 0.61803398875 % 1) - 0.5;
    parcel.position.copy(mouth).addScaledVector(side, lateral * spread);
    parcel.position.x = clamp(parcel.position.x, terrain.fieldLimit);
    parcel.position.z = clamp(parcel.position.z, terrain.fieldLimit);
    const surface = terrain.heightAt(parcel.position.x, parcel.position.z);
    parcel.position.y = Math.max(parcel.position.y, surface + parcel.radius + 0.024);
    parcel.previous.copy(parcel.position);
    parcel.velocity.copy(inheritedVelocity).multiplyScalar(0.30).addScaledVector(outward, exitSpeed)
      .addScaledVector(side, lateral * 0.33);
    parcel.velocity.y = Math.min(-0.23, parcel.velocity.y);
    parcels.push(parcel);
    airborne += volume;
  }

  function groundDistance(point, radius) {
    return point.y - terrain.heightAt(point.x, point.z) - radius;
  }

  function resolveObstacles(parcel) {
    if (!terrain.obstacleHit) return;
    const travel = parcel.previous.distanceTo(parcel.position);
    const samples = Math.max(1, Math.ceil(travel / Math.max(0.04, parcel.radius * 0.7)));
    for (let i = 1; i <= samples; i++) {
      probe.lerpVectors(parcel.previous, parcel.position, i / samples);
      const hit = terrain.obstacleHit(probe, parcel.radius);
      if (!hit) continue;
      parcel.position.set(hit.x, hit.y, hit.z);
      const vn = parcel.velocity.x * hit.normalX + parcel.velocity.y * hit.normalY + parcel.velocity.z * hit.normalZ;
      if (vn < 0) {
        parcel.velocity.x -= 1.15 * vn * hit.normalX;
        parcel.velocity.y -= 1.15 * vn * hit.normalY;
        parcel.velocity.z -= 1.15 * vn * hit.normalZ;
      }
      if (hit.normalY > 0.7) {
        const horizSpeed = Math.hypot(parcel.velocity.x, parcel.velocity.z);
        if (horizSpeed < 0.75) {
          let sx = parcel.position.x - hit.obstacleX;
          let sz = parcel.position.z - hit.obstacleZ;
          const sLen = Math.hypot(sx, sz);
          if (sLen > 1e-4) {
            sx /= sLen;
            sz /= sLen;
          } else {
            sx = parcel.id % 2 ? 1 : -1;
            sz = 0;
          }
          parcel.velocity.x = sx * 0.75;
          parcel.velocity.z = sz * 0.75;
        }
      }
      break;
    }
  }

  function step(dt) {
    impact.volume = 0;
    for (let index = parcels.length - 1; index >= 0; index--) {
      const parcel = parcels[index];
      parcel.previous.copy(parcel.position);
      parcel.age += dt;
      parcel.velocity.y -= gravity * dt;
      parcel.position.addScaledVector(parcel.velocity, dt);
      rocks?.deflectSoil(parcel);
      resolveObstacles(parcel);
      const caught = catchSoil?.(parcel) ?? 0;
      parcel.volume -= caught;
      airborne -= caught;
      if (parcel.volume <= 0) {
        parcels.splice(index, 1);
        pool.push(parcel);
        continue;
      }
      parcel.position.x = clamp(parcel.position.x, terrain.fieldLimit);
      parcel.position.z = clamp(parcel.position.z, terrain.fieldLimit);
      const toGround = groundDistance(parcel.position, parcel.radius);
      if (toGround > 0 && parcel.age <= 5.0) continue;

      if (toGround <= 0) {
        const lastDistance = Math.max(0, groundDistance(parcel.previous, parcel.radius));
        const totalDistance = lastDistance - toGround;
        const fraction = totalDistance > 0 ? lastDistance / totalDistance : 0;
        crossing.lerpVectors(parcel.previous, parcel.position, fraction);
      } else {
        crossing.copy(parcel.position);
      }
      const deposited = terrain.deposit(crossing.x, crossing.z, parcel.volume);
      if (deposited <= 0) continue;
      impact.position.set(crossing.x, terrain.heightAt(crossing.x, crossing.z), crossing.z);
      impact.volume += deposited;
      parcel.volume -= deposited;
      airborne -= deposited;
      if (parcel.volume > 0) continue;
      parcels.splice(index, 1);
      pool.push(parcel);
    }
    if (parcels.length === 0) airborne = 0;
    return impact;
  }

  function reset() {
    pool.push(...parcels);
    parcels.length = 0;
    sequence = 0;
    airborne = 0;
    impact.volume = 0;
  }

  return { parcels, release, step, reset, get airborne() { return airborne; } };
}
