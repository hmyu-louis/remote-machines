import * as THREE from 'three';
import { createDumpTruck, DUMP_TRUCK, tailgateAngle } from './dump-truck.js';
import { createDumpTruckModel } from './dump-truck-model.js';
import { BUCKET_CAPACITY, createExcavator, MOTION_KEYS, readKeyControls } from './excavator.js';
import { createExcavatorModel } from './excavator-model.js';
import { createFallingSoil } from './falling-soil.js';
import { createRocks } from './rocks.js';
import { createSiteRadar } from './site-radar.js';
import { createSoilFlow } from './soil-flow.js';
import { createTerrain, SITE } from './terrain.js';

const byId = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const fixedStep = 1 / 60;
const storageKey = 'remote-machines.teleop.v1';

const FEEDS = [
  {
    id: 'mast',
    label: 'Mast',
    tag: 'MAST',
    title: 'MAST CAM',
    fov: 66,
    defaultPan: 0,
    defaultPitch: -0.26,
    minPan: -2.36,
    maxPan: 2.36,
    minPitch: -1.19,
    maxPitch: 0.61,
  },
  {
    id: 'stick',
    label: 'Stick',
    tag: 'STICK',
    title: 'STICK CAM',
    fov: 72,
    defaultPan: -0.10,
    defaultPitch: -0.12,
    minPan: -0.96,
    maxPan: 0.96,
    minPitch: -1.13,
    maxPitch: 0.61,
  },
  {
    id: 'right',
    label: 'Right wing',
    tag: 'RIGHT',
    title: 'RIGHT CAM',
    fov: 70,
    defaultPan: 0,
    defaultPitch: -0.28,
    minPan: -1.13,
    maxPan: 2.18,
    minPitch: -1.13,
    maxPitch: 0.52,
  },
  {
    id: 'rear',
    label: 'Rear',
    tag: 'REAR',
    title: 'REAR CAM',
    fov: 76,
    defaultPan: 0,
    defaultPitch: -0.32,
    minPan: -2.01,
    maxPan: 2.01,
    minPitch: -1.13,
    maxPitch: 0.44,
  },
];
const MAST_FEED_INDEX = FEEDS.findIndex((feed) => feed.id === 'mast');
const TRUCK_FEEDS = [
  { ...FEEDS[0], id: 'nose', label: 'Drive', tag: 'DRIVE', title: 'DRIVE CAM', defaultPitch: -0.16 },
  { ...FEEDS[1], id: 'bed', label: 'Bed', tag: 'BED', title: 'BED CAM', defaultPan: 0, defaultPitch: -0.40 },
  { ...FEEDS[3], defaultPitch: -0.13 },
];
const neutralControls = { drive: 0, steer: 0, slew: 0, boom: 0, stick: 0, bucket: 0, precision: false };

function createCameraRig(feeds, onboard, orbit = 0.64, elevation = 0.49, distance = 9.4) {
  return {
    feeds,
    feedStates: feeds.map((feed) => ({ pan: feed.defaultPan, pitch: feed.defaultPitch })),
    view: { onboard, feedIndex: 0, zoomed: false, followTracks: false, orbit, elevation, distance, snap: true },
    chaseDefaults: { orbit, elevation, distance },
  };
}

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey)) ?? {};
    return {
      sensitivity: Number.isFinite(saved.sensitivity) ? clamp(saved.sensitivity, 0.5, 1.75) : 1,
      invertY: saved.invertY === true,
    };
  } catch {
    return { sensitivity: 1, invertY: false };
  }
}

function savePreferences(prefs) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch {
    // Session preferences remain active in memory.
  }
}

function zoomedFov(fov, zoomed) {
  if (!zoomed) return fov;
  return 2 * Math.atan(Math.tan((fov * Math.PI) / 360) / 2) * (180 / Math.PI);
}

function addLighting(scene) {
  scene.background = new THREE.Color(0xc0d4d6);
  scene.fog = new THREE.FogExp2(0xc0d4d6, 0.017);
  scene.add(new THREE.HemisphereLight(0xe2f2ff, 0x997653, 2.05));

  const sun = new THREE.DirectionalLight(0xffe2b5, 2.55);
  sun.position.set(-11, 19, -9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 0.2, far: 49 });
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.045;
  sun.shadow.radius = 1.7;
  scene.add(sun, sun.target);
  return sun;
}

function makeDust(scene) {
  const size = 28;
  const positions = new Float32Array(size * 3);
  const velocity = Array.from({ length: size }, () => new THREE.Vector3());
  const life = new Float32Array(size);
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', attribute);

  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  const context = sprite.getContext('2d');
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, 'rgba(255,255,255,.9)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);

  const dust = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xb58a5a, map: new THREE.CanvasTexture(sprite), size: 0.33,
    opacity: 0.45, transparent: true, depthWrite: false,
  }));
  dust.frustumCulled = false;
  scene.add(dust);
  let index = 0;

  function reset() {
    life.fill(0);
    positions.fill(-1000);
    attribute.needsUpdate = true;
  }

  reset();
  return {
    spawn(point) {
      const i = index;
      index = (index + 1) % size;
      life[i] = 0.30 + Math.random() * 0.30;
      positions[i * 3] = point.x + (Math.random() - 0.5) * 0.35;
      positions[i * 3 + 1] = point.y + 0.11;
      positions[i * 3 + 2] = point.z + (Math.random() - 0.5) * 0.35;
      velocity[i].set(Math.random() - 0.5, 0.30 + Math.random() * 0.35, Math.random() - 0.5);
    },
    step(dt) {
      for (let i = 0; i < size; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        positions[i * 3] += velocity[i].x * dt;
        positions[i * 3 + 1] = life[i] > 0 ? positions[i * 3 + 1] + velocity[i].y * dt : -1000;
        positions[i * 3 + 2] += velocity[i].z * dt;
        attribute.needsUpdate = true;
      }
    },
    reset,
  };
}

function start(renderer) {
  const viewport = byId('viewport');
  const canvas = renderer.domElement;
  viewport.append(canvas);
  canvas.tabIndex = -1;
  canvas.setAttribute('aria-label', '3D worksite view');
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new THREE.Scene();
  const sun = addLighting(scene);
  const terrain = createTerrain(scene);
  const rocks = createRocks(scene, terrain);
  const soilFlow = createSoilFlow(terrain, rocks, (parcel) => truck.catchSoil(parcel));
  const truck = createDumpTruck(terrain, rocks, soilFlow, (box) => machine.blocksBox(box));
  const machine = createExcavator(terrain, rocks, { soilFlow, vehicle: truck });
  const model = createExcavatorModel();
  const truckModel = createDumpTruckModel();
  scene.add(model.root, truckModel.root);
  const fallingSoil = createFallingSoil(scene);
  const dust = makeDust(scene);
  const siteRadar = createSiteRadar(byId('site-radar'));

  const prefs = readPreferences();
  const camera = new THREE.PerspectiveCamera(FEEDS[0].fov, 1, 0.05, 125);
  const excavatorRig = createCameraRig(FEEDS, true);
  const truckRig = createCameraRig(TRUCK_FEEDS, true, 0.95, 0.44, 8.0);
  let drivingTruck = false;
  let { view, feeds, feedStates, chaseDefaults } = excavatorRig;

  const wantedCamera = new THREE.Vector3();
  const wantedTarget = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const lookDirection = new THREE.Vector3();
  const cameraDir = new THREE.Vector3();
  const cameraAttitude = new THREE.Quaternion();
  const sightEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const sightQuat = new THREE.Quaternion();
  const toothWorld = new THREE.Vector3();
  const toothProjected = new THREE.Vector3();

  const ui = {
    hud: byId('hud'),
    linkLabel: byId('hud-link-label'),
    jobSummary: byId('job-summary'),
    status: byId('machine-status'),
    lockHint: byId('mouse-lock-hint'),
    ptzAngles: byId('ptz-angles'),
    toothMarker: byId('tooth-marker'),
    toothLabel: byId('tooth-marker-label'),
    viewLabel: byId('view-label'),
    feedLabel: byId('feed-label'),
    zoomLabel: byId('zoom-label'),
    radarCamTag: byId('radar-cam-tag'),
    cameraButton: byId('camera-button'),
    feedButton: byId('feed-button'),
    zoomButton: byId('zoom-button'),
    pauseButton: byId('pause-button'),
    vehicleButton: byId('vehicle-button'),
    vehicleLabel: byId('vehicle-label'),
    vehicleControls: byId('vehicle-controls'),
    speed: byId('travel-speed'),
    driveMode: byId('drive-mode'),
    depth: byId('depth-value'),
    depthLabel: byId('depth-label'),
    rocks: byId('rocks-carried'),
    bucket: byId('bucket-volume'),
    fillBar: byId('bucket-fill-bar'),
    progress: byId('bucket-progress'),
    loadLabel: byId('load-label'),
    bearings: byId('bearing-rose'),
    tilt: byId('chassis-tilt'),
    track: byId('track-heading'),
    headingLabel: byId('heading-label'),
    slew: byId('slew-angle'),
    jointLabel: byId('joint-label'),
    camBearing: byId('cam-bearing'),
    boom: byId('boom-angle'),
    boomLabel: byId('boom-label'),
    stick: byId('stick-angle'),
    bucketAngle: byId('bucket-angle'),
    pause: byId('pause-overlay'),
    resume: byId('resume-button'),
    restart: byId('restart-button'),
    sensitivity: byId('mouse-sensitivity'),
    sensitivityValue: byId('sensitivity-value'),
    invertY: byId('invert-y'),
  };

  const keys = new Set();
  const controls = { ...neutralControls };
  let paused = false;
  let mouseLocked = false;
  let pointerLockBlocked = false;
  let dragPointer = null;
  let viewportWidth = 1;
  let viewportHeight = 1;
  let lastFrame = 0;
  let accumulator = 0;
  let nextHudUpdate = 0;
  let nextRadarUpdate = 0;
  let completed = false;
  let lastDust = 0;

  function text(element, value) {
    if (element && element.textContent !== value) element.textContent = value;
  }

  function captureMouse() {
    if (paused || pointerLockBlocked || document.pointerLockElement === canvas) return;
    try {
      const request = canvas.requestPointerLock?.();
      if (request && typeof request.catch === 'function') {
        request.catch(() => { pointerLockBlocked = true; });
      }
    } catch {
      pointerLockBlocked = true;
    }
  }

  function releaseMouse() {
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
  }

  function syncCameraOptics() {
    const activeFeed = feeds[view.feedIndex];
    const baseFov = view.onboard ? activeFeed.fov : 46;
    camera.fov = zoomedFov(baseFov, view.zoomed);
    camera.updateProjectionMatrix();

    ui.hud.dataset.view = view.onboard ? 'onboard' : 'chase';
    ui.hud.dataset.camera = view.onboard ? activeFeed.id : 'chase';
    const zoomText = view.zoomed ? '2×' : '1×';
    const modeTitle = view.onboard
      ? activeFeed.title
      : (drivingTruck ? 'CHASE CAM' : (view.followTracks ? 'TRACK CHASE' : 'HOUSE CHASE'));

    text(ui.linkLabel, `${drivingTruck ? 'R-02' : 'R-01'} TELEOP · ${modeTitle} · ${zoomText}`);
    text(ui.viewLabel, view.onboard ? 'Onboard' : (!drivingTruck && view.followTracks ? 'Track cam' : 'Chase'));
    text(ui.feedLabel, activeFeed.label);
    text(ui.zoomLabel, zoomText);
    text(ui.radarCamTag, view.onboard ? `${activeFeed.tag} ${zoomText}` : `CHASE ${zoomText}`);
    ui.cameraButton.setAttribute('aria-pressed', String(view.onboard));
    ui.zoomButton.setAttribute('aria-pressed', String(view.zoomed));
  }

  function toggleView() {
    view.onboard = !view.onboard;
    view.snap = true;
    syncCameraOptics();
  }

  function selectVehicle(useTruck) {
    if (useTruck === drivingTruck) return;
    (drivingTruck ? truck : machine).park();
    keys.clear();
    drivingTruck = useTruck;
    ({ view, feeds, feedStates, chaseDefaults } = drivingTruck ? truckRig : excavatorRig);
    view.snap = true;
    nextHudUpdate = nextRadarUpdate = 0;
    ui.hud.dataset.vehicle = drivingTruck ? 'truck' : 'excavator';
    ui.vehicleButton.setAttribute('aria-label', drivingTruck ? 'Switch to excavator' : 'Switch to dump truck');
    text(ui.vehicleLabel, drivingTruck ? 'Dump truck' : 'Excavator');
    ui.vehicleControls.hidden = !drivingTruck;
    text(ui.depthLabel, drivingTruck ? 'Steering' : 'Cutting edge');
    text(ui.loadLabel, drivingTruck ? 'Bed load' : 'Bucket');
    ui.progress.setAttribute('aria-label', drivingTruck ? 'Dump bed fill' : 'Bucket fill');
    text(ui.headingLabel, drivingTruck ? 'Heading' : 'Tracks');
    text(ui.jointLabel, drivingTruck ? 'Bed' : 'Slew');
    text(ui.boomLabel, drivingTruck ? 'Tailgate' : 'Boom');
    for (const element of [ui.stick, ui.bucketAngle]) element.parentElement.hidden = drivingTruck;
    syncCameraOptics();
  }

  function selectFeed(nextIndex) {
    view.feedIndex = nextIndex % feeds.length;
    view.onboard = true;
    view.snap = true;
    syncCameraOptics();
  }

  function cycleFeed() {
    if (!view.onboard) {
      view.onboard = true;
      view.snap = true;
      syncCameraOptics();
      return;
    }
    selectFeed(view.feedIndex + 1);
  }

  function toggleZoom() {
    view.zoomed = !view.zoomed;
    syncCameraOptics();
  }

  function recenterCamera() {
    if (view.onboard) {
      const spec = feeds[view.feedIndex];
      feedStates[view.feedIndex].pan = spec.defaultPan;
      feedStates[view.feedIndex].pitch = spec.defaultPitch;
    } else {
      Object.assign(view, chaseDefaults);
      view.snap = true;
    }
  }

  function applyLookDelta(dx, dy) {
    const scale = 0.009 * prefs.sensitivity;
    const gain = scale * (view.zoomed ? 0.225 : 0.45);
    const vertical = prefs.invertY ? 1 : -1;

    if (view.onboard) {
      const spec = feeds[view.feedIndex];
      const state = feedStates[view.feedIndex];
      state.pan = clamp(state.pan + dx * gain, spec.minPan, spec.maxPan);
      state.pitch = clamp(state.pitch + dy * gain * vertical, spec.minPitch, spec.maxPitch);
    } else {
      view.orbit -= dx * gain * 1.15;
      view.elevation = clamp(view.elevation - dy * gain * 1.05 * vertical, 0.12, 1.28);
    }
  }

  function resize() {
    viewportWidth = Math.max(1, viewport.clientWidth);
    viewportHeight = Math.max(1, viewport.clientHeight);
    renderer.setSize(viewportWidth, viewportHeight, false);
    camera.aspect = viewportWidth / viewportHeight;
    camera.updateProjectionMatrix();
    siteRadar.resize();
    nextRadarUpdate = 0;
  }

  function moveCamera(pose, dt) {
    if (view.onboard) {
      const spec = feeds[view.feedIndex];
      const state = feedStates[view.feedIndex];
      const mount = (drivingTruck ? truckModel : model).cameraMounts[spec.id];
      mount.getWorldPosition(camera.position);
      mount.getWorldQuaternion(cameraAttitude);
      sightEuler.set(-state.pitch, -state.pan, 0, 'YXZ');
      sightQuat.setFromEuler(sightEuler);
      cameraAttitude.multiply(sightQuat);

      lookDirection.set(0, 0, 1).applyQuaternion(cameraAttitude);
      wantedTarget.copy(camera.position).add(lookDirection);
      camera.up.set(0, 1, 0).applyQuaternion(cameraAttitude);
      camera.lookAt(wantedTarget);
      return;
    }

    const chassisFollow = drivingTruck || view.followTracks;
    const heading = pose.yaw + (chassisFollow ? 0 : pose.slew);
    const lookAhead = chassisFollow ? 0.50 : 1.22;
    wantedTarget.set(
      pose.x - Math.sin(heading) * lookAhead,
      pose.y + (drivingTruck ? 1.18 : 0.95),
      pose.z + Math.cos(heading) * lookAhead,
    );
    const turn = heading + view.orbit;
    const run = view.distance * Math.cos(view.elevation);
    wantedCamera.set(
      wantedTarget.x + Math.sin(turn) * run,
      wantedTarget.y + Math.sin(view.elevation) * view.distance,
      wantedTarget.z - Math.cos(turn) * run,
    );
    wantedCamera.y = Math.max(wantedCamera.y, terrain.heightAt(wantedCamera.x, wantedCamera.z) + 0.42);
    const blend = view.snap ? 1 : 1 - Math.exp(-8 * dt);
    camera.position.lerp(wantedCamera, blend);
    lookAt.lerp(wantedTarget, blend);
    camera.position.y = Math.max(camera.position.y, terrain.heightAt(camera.position.x, camera.position.z) + 0.42);
    camera.up.set(0, 1, 0);
    camera.lookAt(lookAt);
    view.snap = false;
  }

  function updateMarkers() {
    if (view.onboard) {
      const state = feedStates[view.feedIndex];
      const panDeg = Math.round(THREE.MathUtils.radToDeg(state.pan));
      const pitchDeg = Math.round(THREE.MathUtils.radToDeg(state.pitch));
      const panSign = panDeg > 0 ? '+' : '';
      const pitchSign = pitchDeg > 0 ? '+' : '';
      text(ui.ptzAngles, `PAN ${panSign}${panDeg}° · TILT ${pitchSign}${pitchDeg}°`);
    }

    const { depth } = machine.telemetry;
    if (drivingTruck || !view.onboard || depth < -0.08) {
      ui.toothMarker.hidden = true;
      return;
    }

    model.toothCenter.getWorldPosition(toothWorld);
    camera.updateMatrixWorld();
    toothProjected.copy(toothWorld).project(camera);
    if (toothProjected.z >= 1 || Math.abs(toothProjected.x) > 0.96 || Math.abs(toothProjected.y) > 0.92) {
      ui.toothMarker.hidden = true;
      return;
    }

    const px = (toothProjected.x * 0.5 + 0.5) * viewportWidth;
    const py = (-toothProjected.y * 0.5 + 0.5) * viewportHeight;
    ui.toothMarker.hidden = false;
    ui.toothMarker.dataset.below = String(depth > 0.01);
    ui.toothMarker.style.left = `${px.toFixed(1)}px`;
    ui.toothMarker.style.top = `${py.toFixed(1)}px`;
    text(ui.toothLabel, depth > 0.01 ? `${depth.toFixed(2)}m CUT` : 'SURFACE');
  }

  function setPaused(value, shouldCapture = false) {
    if (value === paused) {
      if (!paused && shouldCapture) captureMouse();
      return;
    }
    paused = value;
    accumulator = 0;
    keys.clear();
    dragPointer = null;
    ui.pause.hidden = !paused;
    if (paused) {
      mouseLocked = false;
      releaseMouse();
      if (document.hasFocus()) ui.resume.focus();
    } else {
      if (shouldCapture) captureMouse();
      canvas.focus({ preventScroll: true });
    }
  }

  function restart() {
    terrain.reset();
    rocks.reset();
    machine.reset();
    truck.reset();
    selectVehicle(false);
    dust.reset();
    completed = false;
    lastDust = 0;
    view.snap = true;
    setPaused(false, true);
    updateHud();
  }

  function updateHud() {
    const { carried, status, travelSpeed } = (drivingTruck ? truck : machine).telemetry;
    const { airborne, depth } = machine.telemetry;
    const carriedCount = drivingTruck ? truck.telemetry.rockCount : rocks.telemetry.carriedCount;
    const occupiedVolume = carried + (drivingTruck ? truck.telemetry.rockVolume : rocks.telemetry.carriedVolume);
    const capacity = drivingTruck ? DUMP_TRUCK.capacity : BUCKET_CAPACITY;
    const pose = (drivingTruck ? truck : machine).pose;
    const { delivered, grade } = terrain.metrics();
    const bearing = (radians) => ((THREE.MathUtils.radToDeg(radians) % 360) + 360) % 360;
    const signedDeg = (radians) => Math.round(((THREE.MathUtils.radToDeg(radians) + 540) % 360) - 180);
    const fmtSigned = (deg) => `${deg > 0 ? '+' : ''}${deg}°`;

    completed ||= delivered >= SITE.targetVolume - 0.00001;
    const gradePct = Math.round(clamp(grade, 0, 1) * 100);
    text(
      ui.jobSummary,
      `STOCKPILE ${delivered.toFixed(2)} / ${SITE.targetVolume.toFixed(2)} m³ · TRENCH GRADE ${gradePct}%`,
    );

    const alertText = completed && !status
      ? 'TARGET DELIVERED · KEEP OPERATING OR ESC TO RESET'
      : (status || (airborne > 0 ? 'Spoil discharging' : ''));
    ui.status.hidden = !alertText;
    ui.status.dataset.tone = completed && !status ? 'complete' : 'warn';
    if (alertText) text(ui.status, alertText);

    ui.lockHint.hidden = mouseLocked;

    const speedAbs = Math.abs(travelSpeed);
    text(ui.speed, speedAbs.toFixed(2));
    text(
      ui.driveMode,
      controls.precision ? 'Fine 32%' : (travelSpeed < -0.03 ? 'Reverse' : (carriedCount ? 'Rock load' : 'Standard')),
    );
    text(ui.bucket, `${occupiedVolume.toFixed(2)} / ${capacity.toFixed(2)} m³`);
    text(ui.rocks, String(carriedCount));

    const fillPct = clamp((occupiedVolume / capacity) * 100, 0, 100);
    ui.fillBar.style.width = `${fillPct.toFixed(1)}%`;
    ui.progress.setAttribute('aria-valuenow', String(Math.round(fillPct)));

    camera.getWorldDirection(cameraDir);
    const camHeading = Math.atan2(-cameraDir.x, cameraDir.z);
    const trackDeg = Math.round(bearing(pose.yaw)) % 360;
    const camDeg = Math.round(bearing(camHeading)) % 360;
    const pitchDeg = Math.round(THREE.MathUtils.radToDeg(pose.pitch));
    const rollDeg = Math.round(THREE.MathUtils.radToDeg(pose.roll));

    text(ui.tilt, `PITCH ${fmtSigned(pitchDeg)} · ROLL ${fmtSigned(rollDeg)}`);
    text(ui.track, `${String(trackDeg).padStart(3, '0')}°`);
    text(ui.camBearing, `${String(camDeg).padStart(3, '0')}°`);
    if (drivingTruck) {
      text(ui.depth, fmtSigned(Math.round(THREE.MathUtils.radToDeg(pose.steer))));
      text(ui.boom, tailgateAngle(pose.bed) > 0 ? 'Open' : 'Closed');
      text(ui.slew, fmtSigned(Math.round(THREE.MathUtils.radToDeg(pose.bed))));
    } else {
      text(ui.depth, `${Math.abs(depth).toFixed(2)} m ${depth > 0.005 ? 'below' : 'above'}`);
      text(ui.slew, fmtSigned(signedDeg(pose.slew)));
      text(ui.boom, fmtSigned(Math.round(THREE.MathUtils.radToDeg(pose.boom))));
      text(ui.stick, fmtSigned(Math.round(THREE.MathUtils.radToDeg(pose.stick))));
      text(ui.bucketAngle, fmtSigned(Math.round(THREE.MathUtils.radToDeg(pose.bucket))));
    }

    ui.bearings.style.setProperty('--track-bearing', `${bearing(pose.yaw)}deg`);
    ui.bearings.style.setProperty('--house-bearing', `${bearing(pose.yaw + (pose.slew ?? 0))}deg`);
    ui.bearings.style.setProperty('--cam-bearing', `${bearing(camHeading)}deg`);
  }

  if (ui.sensitivity) {
    ui.sensitivity.value = String(prefs.sensitivity);
    text(ui.sensitivityValue, `${prefs.sensitivity.toFixed(2)}×`);
    ui.sensitivity.addEventListener('input', () => {
      prefs.sensitivity = clamp(Number(ui.sensitivity.value), 0.5, 1.75);
      text(ui.sensitivityValue, `${prefs.sensitivity.toFixed(2)}×`);
      savePreferences(prefs);
    });
  }
  if (ui.invertY) {
    ui.invertY.checked = prefs.invertY;
    ui.invertY.addEventListener('change', () => {
      prefs.invertY = ui.invertY.checked;
      savePreferences(prefs);
    });
  }

  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { code } = event;
    if (code === 'Escape' && !event.repeat) {
      event.preventDefault();
      setPaused(!paused, false);
      return;
    }
    if (paused) return;

    if (code === 'Tab') {
      event.preventDefault();
      if (!event.repeat) cycleFeed();
    } else if (MOTION_KEYS.has(code)) {
      event.preventDefault();
      if (!event.repeat) keys.add(code);
    } else if (!event.repeat) {
      if (code === 'KeyY') selectVehicle(!drivingTruck);
      else if (code === 'KeyC') toggleView();
      else if (code === 'KeyZ') toggleZoom();
      else if (code === 'KeyR') recenterCamera();
      else if (code === 'KeyV' && !drivingTruck) {
        view.followTracks = !view.followTracks;
        syncCameraOptics();
      } else if (code === 'Digit1') selectFeed(0);
      else if (code === 'Digit2') selectFeed(1);
      else if (code === 'Digit3') selectFeed(2);
      else if (code === 'Digit4' && feeds.length === 4) selectFeed(3);
    }
  });

  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => setPaused(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });

  document.addEventListener('pointerlockerror', () => {
    pointerLockBlocked = true;
    mouseLocked = false;
  });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (!paused) {
        mouseLocked = true;
        dragPointer = null;
        ui.lockHint.hidden = true;
      } else {
        releaseMouse();
      }
    } else if (mouseLocked) {
      mouseLocked = false;
      ui.lockHint.hidden = false;
      if (!paused) setPaused(true);
    }
  });

  document.addEventListener('mousemove', (event) => {
    if (paused || !mouseLocked) return;
    applyLookDelta(event.movementX, event.movementY);
  });

  ui.cameraButton.addEventListener('click', () => {
    toggleView();
    canvas.focus({ preventScroll: true });
  });
  ui.vehicleButton.addEventListener('click', () => {
    selectVehicle(!drivingTruck);
    canvas.focus({ preventScroll: true });
  });
  ui.feedButton.addEventListener('click', () => {
    cycleFeed();
    canvas.focus({ preventScroll: true });
  });
  ui.zoomButton.addEventListener('click', () => {
    toggleZoom();
    canvas.focus({ preventScroll: true });
  });
  ui.pauseButton.addEventListener('click', () => setPaused(true));
  ui.resume.addEventListener('click', () => setPaused(false, true));
  ui.restart.addEventListener('click', restart);

  viewport.addEventListener('contextmenu', (event) => event.preventDefault());
  viewport.addEventListener('pointerdown', (event) => {
    if (paused) return;
    if (event.button === 0 && !mouseLocked) {
      pointerLockBlocked = false;
      captureMouse();
    }
    if (!mouseLocked && (event.button === 0 || event.button === 2)) {
      viewport.setPointerCapture(event.pointerId);
      dragPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  });
  viewport.addEventListener('pointermove', (event) => {
    if (paused || mouseLocked || !dragPointer || dragPointer.id !== event.pointerId) return;
    const dx = event.clientX - dragPointer.x;
    const dy = event.clientY - dragPointer.y;
    dragPointer.x = event.clientX;
    dragPointer.y = event.clientY;
    applyLookDelta(dx * 1.35, dy * 1.35);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    viewport.addEventListener(type, () => { dragPointer = null; });
  }
  viewport.addEventListener('wheel', (event) => {
    if (paused) return;
    event.preventDefault();
    if (view.onboard) {
      if (event.deltaY < -4 && !view.zoomed) toggleZoom();
      else if (event.deltaY > 4 && view.zoomed) toggleZoom();
    } else {
      view.distance = clamp(view.distance * Math.exp(event.deltaY * 0.0012), 4.2, 17.5);
    }
  }, { passive: false });

  function frame(timestamp) {
    const dt = Math.min(Math.max(0, (timestamp - (lastFrame || timestamp)) / 1000), 0.10);
    lastFrame = timestamp;
    if (!paused) {
      accumulator += dt;
      const commands = readKeyControls(keys, controls);
      while (accumulator >= fixedStep) {
        truck.step(drivingTruck ? commands : neutralControls, fixedStep);
        machine.step(drivingTruck ? neutralControls : commands, fixedStep);
        accumulator -= fixedStep;
        lastDust -= fixedStep;
        const { deposit, pushed, cut, displaced, landing, pushPoint, tip } = machine.telemetry;
        const rockImpact = rocks.telemetry.displacedSoil > 0;
        if (lastDust <= 0 && (cut || displaced || pushed || deposit || rockImpact)) {
          const dustOrigin = rockImpact
            ? rocks.telemetry.impactPoint
            : (deposit ? landing : (pushed ? pushPoint : tip));
          dust.spawn(dustOrigin);
          lastDust = 0.04;
        }
      }
      dust.step(dt);
      terrain.sync();
    }

    const alpha = paused ? 1 : accumulator / fixedStep;
    const excavatorPose = machine.interpolate(alpha);
    const truckPose = truck.interpolate(alpha);
    const pose = drivingTruck ? truckPose : excavatorPose;
    model.setPose(excavatorPose, excavatorRig.feedStates[MAST_FEED_INDEX]);
    truckModel.setPose(truckPose);
    truck.renderRocks(truckPose, alpha, rocks.drawCargo);
    model.root.updateMatrixWorld(true);
    truckModel.root.updateMatrixWorld(true);
    fallingSoil.update(machine.soilParcels, alpha);
    sun.target.position.set(pose.x, 0, pose.z);
    sun.position.set(pose.x - 11, 19, pose.z - 9);
    moveCamera(pose, dt);
    updateMarkers();

    if (timestamp >= nextHudUpdate) {
      updateHud();
      nextHudUpdate = timestamp + 75;
    }
    if (timestamp >= nextRadarUpdate) {
      camera.getWorldDirection(cameraDir);
      const vFovRad = THREE.MathUtils.degToRad(camera.fov);
      const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * camera.aspect);
      siteRadar.draw({
        pose,
        drivingTruck,
        otherPose: drivingTruck ? excavatorPose : truckPose,
        tip: drivingTruck ? null : machine.telemetry.tip,
        terrain,
        rocks,
        cameraPos: camera.position,
        cameraDir,
        cameraHFov: hFovRad,
        onboard: view.onboard,
      });
      nextRadarUpdate = timestamp + 33;
    }

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  new ResizeObserver(resize).observe(viewport);
  resize();
  syncCameraOptics();
  updateHud();
  requestAnimationFrame(frame);
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
} catch (error) {
  byId('load-error').hidden = false;
  console.error(error);
}
if (renderer) start(renderer);
