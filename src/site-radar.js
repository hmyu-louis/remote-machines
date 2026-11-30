import { DUMP_TRUCK } from './dump-truck.js';
import { EXCAVATOR_GEOMETRY } from './excavator-model.js';
import { SITE } from './terrain.js';

const RADAR_RANGE = 14.5;
const TAIL_SWING_RADIUS = 1.66;

export function createSiteRadar(canvas) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return { draw() {}, resize() {} };

  let width = 0;
  let height = 0;
  let cx = 0;
  let cy = 0;
  let radius = 0;

  function resize() {
    width = canvas.clientWidth || 168;
    height = canvas.clientHeight || 168;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(width * dpr);
    const ph = Math.round(height * dpr);
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    ctx.setTransform(pw / width, 0, 0, ph / height, 0, 0);
    cx = width * 0.5;
    cy = height * 0.5;
    radius = Math.min(width, height) * 0.455;
  }

  function drawWorldBox(worldX, worldZ, boxWidth, boxLength, cosRef, sinRef, originX, originZ, scale, fill, stroke, dashed = false) {
    const hw = boxWidth * 0.5;
    const hl = boxLength * 0.5;
    const corners = [
      [worldX - hw, worldZ - hl],
      [worldX + hw, worldZ - hl],
      [worldX + hw, worldZ + hl],
      [worldX - hw, worldZ + hl],
    ];
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const dx = corners[i][0] - originX;
      const dz = corners[i][1] - originZ;
      const rx = (-dx * cosRef - dz * sinRef) * scale;
      const fz = (-dx * sinRef + dz * cosRef) * scale;
      const px = cx + rx;
      const py = cy - fz;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.setLineDash(dashed ? [3, 3] : []);
      ctx.strokeStyle = stroke;
      ctx.stroke();
      if (dashed) ctx.setLineDash([]);
    }
  }

  function draw({ pose, otherPose, drivingTruck, tip, terrain, rocks, cameraPos, cameraDir, cameraHFov, onboard }) {
    if (!width || !height) resize();
    if (!width || !height) return;

    const scale = radius / RADAR_RANGE;
    const refHeading = pose.yaw + (pose.slew ?? 0);
    const cosRef = Math.cos(refHeading);
    const sinRef = Math.sin(refHeading);
    const toRadarX = (wx, wz) => cx + (-(wx - pose.x) * cosRef - (wz - pose.z) * sinRef) * scale;
    const toRadarY = (wx, wz) => cy - (-(wx - pose.x) * sinRef + (wz - pose.z) * cosRef) * scale;

    ctx.clearRect(0, 0, width, height);

    const ringStroke = onboard ? 'rgba(156, 221, 166, 0.22)' : 'rgba(148, 179, 206, 0.24)';
    const outerStroke = onboard ? 'rgba(156, 221, 166, 0.44)' : 'rgba(175, 195, 223, 0.42)';
    const discFill = onboard ? 'rgba(5, 16, 9, 0.72)' : 'rgba(8, 14, 25, 0.72)';

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = discFill;
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    // Range rings (5 m, 10 m) and crosshairs.
    ctx.lineWidth = 1;
    ctx.strokeStyle = ringStroke;
    for (const rMeters of [5, 10]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rMeters * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.stroke();

    // Car park apron.
    if (SITE.carPark) {
      drawWorldBox(
        SITE.carPark.x, SITE.carPark.z, SITE.carPark.width, SITE.carPark.length,
        cosRef, sinRef, pose.x, pose.z, scale,
        onboard ? 'rgba(140, 175, 146, 0.09)' : 'rgba(160, 175, 190, 0.10)',
        onboard ? 'rgba(156, 221, 166, 0.22)' : 'rgba(175, 195, 223, 0.22)',
      );
    }

    // Marked trench zone.
    drawWorldBox(
      SITE.trench.x, SITE.trench.z, SITE.trench.width, SITE.trench.length,
      cosRef, sinRef, pose.x, pose.z, scale,
      onboard ? 'rgba(178, 243, 187, 0.12)' : 'rgba(248, 183, 81, 0.14)',
      onboard ? 'rgba(178, 243, 187, 0.68)' : 'rgba(248, 183, 81, 0.78)',
      true,
    );

    // Stockpile dump ring.
    const dumpX = toRadarX(SITE.dump.x, SITE.dump.z);
    const dumpY = toRadarY(SITE.dump.x, SITE.dump.z);
    ctx.beginPath();
    ctx.arc(dumpX, dumpY, SITE.dump.radius * scale, 0, Math.PI * 2);
    ctx.fillStyle = onboard ? 'rgba(142, 231, 248, 0.10)' : 'rgba(142, 231, 248, 0.12)';
    ctx.fill();
    ctx.setLineDash([3, 2]);
    ctx.strokeStyle = onboard ? '#9ef0c8' : '#8ee7f8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    // Static site obstacles (shed, barriers, curbs, fence, parked car).
    if (terrain.obstacles) {
      ctx.lineWidth = 1;
      for (const obs of terrain.obstacles) {
        if (Math.hypot(obs.x - pose.x, obs.z - pose.z) - Math.hypot(obs.halfWidth, obs.halfLength) > RADAR_RANGE) {
          continue;
        }
        const isCar = obs.name === 'Parked car';
        const isCurb = obs.top - obs.bottom < 0.25;
        const fill = isCar
          ? 'rgba(255, 144, 133, 0.34)'
          : (isCurb ? 'rgba(180, 196, 206, 0.18)' : 'rgba(255, 166, 128, 0.22)');
        const stroke = isCar
          ? '#ff9085'
          : (isCurb ? 'rgba(180, 196, 206, 0.38)' : 'rgba(255, 166, 128, 0.62)');
        drawWorldBox(
          obs.x, obs.z, obs.halfWidth * 2, obs.halfLength * 2,
          cosRef, sinRef, pose.x, pose.z, scale, fill, stroke,
        );
      }
    }

    // Loose rocks and boulders within radar range.
    if (rocks?.items) {
      for (const rock of rocks.items) {
        if (rock.slot >= 0 || rock.onTruck) continue;
        const dist = Math.hypot(rock.position.x - pose.x, rock.position.z - pose.z);
        if (dist > RADAR_RANGE + 0.6) continue;
        const rx = toRadarX(rock.position.x, rock.position.z);
        const ry = toRadarY(rock.position.x, rock.position.z);
        const rPx = Math.max(rock.volume > 0.20 ? 2.6 : 1.6, rock.footprint * scale);
        ctx.beginPath();
        ctx.arc(rx, ry, rPx, 0, Math.PI * 2);
        if (rock.volume > 0.20) {
          ctx.fillStyle = 'rgba(226, 188, 138, 0.68)';
          ctx.fill();
          ctx.lineWidth = 0.9;
          ctx.strokeStyle = '#ffd59e';
          ctx.stroke();
        } else {
          ctx.fillStyle = onboard ? 'rgba(198, 238, 180, 0.78)' : 'rgba(217, 239, 131, 0.82)';
          ctx.fill();
        }
      }
    }

    // Active camera horizontal FOV wedge.
    if (cameraPos && cameraDir) {
      const horizLen = Math.hypot(cameraDir.x, cameraDir.z);
      if (horizLen > 0.02) {
        const camX = onboard ? toRadarX(cameraPos.x, cameraPos.z) : cx;
        const camY = onboard ? toRadarY(cameraPos.x, cameraPos.z) : cy;
        const dirRight = (-cameraDir.x * cosRef - cameraDir.z * sinRef) / horizLen;
        const dirFwd = (-cameraDir.x * sinRef + cameraDir.z * cosRef) / horizLen;
        const angle = Math.atan2(-dirFwd, dirRight);
        const halfCone = Math.max(0.18, (cameraHFov || 1.0) * 0.5);
        const coneLen = onboard ? radius * 0.92 : radius * 0.68;

        ctx.beginPath();
        ctx.moveTo(camX, camY);
        ctx.arc(camX, camY, coneLen, angle - halfCone, angle + halfCone);
        ctx.closePath();
        ctx.fillStyle = onboard ? 'rgba(178, 243, 187, 0.14)' : 'rgba(142, 231, 248, 0.11)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = onboard ? 'rgba(178, 243, 187, 0.38)' : 'rgba(142, 231, 248, 0.32)';
        ctx.stroke();
      }
    }

    if (otherPose) {
      const w = drivingTruck ? EXCAVATOR_GEOMETRY.trackWidth : DUMP_TRUCK.width;
      const l = drivingTruck ? EXCAVATOR_GEOMETRY.trackLength : DUMP_TRUCK.length;
      ctx.save();
      ctx.translate(toRadarX(otherPose.x, otherPose.z), toRadarY(otherPose.x, otherPose.z));
      ctx.rotate(otherPose.yaw - refHeading);
      ctx.fillStyle = 'rgba(248, 183, 81, 0.28)';
      ctx.strokeStyle = '#f8b751';
      ctx.lineWidth = 1;
      ctx.fillRect(-w * scale / 2, -l * scale / 2, w * scale, l * scale);
      ctx.strokeRect(-w * scale / 2, -l * scale / 2, w * scale, l * scale);
      ctx.restore();
    }

    if (!drivingTruck) {
      ctx.beginPath();
      ctx.setLineDash([2, 3]);
      ctx.arc(cx, cy, TAIL_SWING_RADIUS * scale, 0, Math.PI * 2);
      ctx.strokeStyle = onboard ? 'rgba(255, 203, 138, 0.34)' : 'rgba(248, 183, 81, 0.34)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const trackRel = pose.yaw - refHeading;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(trackRel);
    const halfW = (drivingTruck ? DUMP_TRUCK.width : EXCAVATOR_GEOMETRY.trackWidth) * scale / 2;
    const halfL = (drivingTruck ? DUMP_TRUCK.length : EXCAVATOR_GEOMETRY.trackLength) * scale / 2;
    const shoeW = Math.max(2.2, 0.44 * scale);
    ctx.fillStyle = 'rgba(142, 231, 248, 0.24)';
    ctx.strokeStyle = '#8ee7f8';
    ctx.lineWidth = 1.1;
    if (drivingTruck) {
      ctx.fillRect(-halfW, -halfL, halfW * 2, halfL * 2);
      ctx.strokeRect(-halfW, -halfL, halfW * 2, halfL * 2);
      ctx.strokeRect(-halfW * 0.8, -0.64 * scale, halfW * 1.6, 2.88 * scale);
    } else {
      for (const side of [-1, 1]) {
        const tx = side * (halfW - shoeW * 0.5) - shoeW * 0.5;
        ctx.fillRect(tx, -halfL, shoeW, halfL * 2);
        ctx.strokeRect(tx, -halfL, shoeW, halfL * 2);
      }
    }
    // Forward track direction arrow so W/S orientation is unmistakable during slew.
    ctx.beginPath();
    ctx.moveTo(0, -halfL - 4.2);
    ctx.lineTo(3.4, -halfL + 1.2);
    ctx.lineTo(-3.4, -halfL + 1.2);
    ctx.closePath();
    ctx.fillStyle = '#8ee7f8';
    ctx.fill();
    ctx.restore();

    // Boom / stick reach line and bucket cutting-edge marker (house faces straight UP at cx, cy).
    if (tip) {
      const tipX = toRadarX(tip.x, tip.z);
      const tipY = toRadarY(tip.x, tip.z);
      ctx.beginPath();
      ctx.moveTo(cx, cy - 2);
      ctx.lineTo(tipX, tipY);
      ctx.lineWidth = 2;
      ctx.strokeStyle = onboard ? '#b2f3bb' : '#f8b751';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(tipX, tipY, 3.1, 0, Math.PI * 2);
      ctx.fillStyle = onboard ? '#e5ffe9' : '#ffd28a';
      ctx.fill();
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = '#091219';
      ctx.stroke();
    }

    if (!drivingTruck) {
      ctx.beginPath();
      ctx.roundRect(cx - 4.2, cy - 4.8, 8.4, 9.8, 1.8);
      ctx.fillStyle = onboard ? '#b2f3bb' : '#f8b751';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#091219';
      ctx.stroke();
    }

    ctx.restore();

    // Outer bezel ring & rotating North marker.
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = outerStroke;
    ctx.stroke();

    // World North (+Z) in radar coordinates: world heading 0 -> angle = -refHeading - PI/2.
    const northAngle = -refHeading - Math.PI * 0.5;
    const nx = cx + Math.cos(northAngle) * (radius + 5.5);
    const ny = cy + Math.sin(northAngle) * (radius + 5.5);
    ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = onboard ? '#b2f3bb' : '#c7d8ea';
    ctx.fillText('N', nx, ny);

    ctx.font = '600 8px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = onboard ? 'rgba(178, 243, 187, 0.78)' : 'rgba(169, 182, 199, 0.82)';
    ctx.fillText(`${Math.round(RADAR_RANGE)}m`, 4, height - 5);
  }

  return { draw, resize };
}
