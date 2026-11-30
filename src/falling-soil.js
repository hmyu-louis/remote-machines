import {
  Color, DynamicDrawUsage, Float32BufferAttribute, IcosahedronGeometry,
  InstancedBufferAttribute, InstancedMesh, MeshStandardMaterial, Object3D, Vector3,
} from 'three';

const parcelLimit = 96;
const fullTurn = 2 * Math.PI;
const clumpScales = [0.42, 0.23, 0.16, 0.12, 0.07].map(Math.cbrt);
const darkSoil = new Color(0x644124);
const lightSoil = new Color(0xb28656);

function seededUnit(seed) {
  let bits = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 0x100000000;
}

function clumpGeometry() {
  const geometry = new IcosahedronGeometry(1, 1);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let vertex = 0; vertex < position.count; vertex++) {
    const x = position.getX(vertex);
    const y = position.getY(vertex);
    const z = position.getZ(vertex);
    const seed = Math.imul(Math.round(x * 8192), 73856093)
      ^ Math.imul(Math.round(y * 8192), 19349663)
      ^ Math.imul(Math.round(z * 8192), 83492791);
    const radius = 0.83 + 0.35 * seededUnit(seed);
    position.setXYZ(vertex, x * radius, y * radius, z * radius);
    const shade = 0.78 + 0.22 * seededUnit(Math.floor(vertex / 3) + 2349);
    colors.fill(shade, vertex * 3, vertex * 3 + 3);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createFallingSoil(scene) {
  const capacity = parcelLimit * clumpScales.length;
  const material = new MeshStandardMaterial({ roughness: 1, flatShading: true, vertexColors: true });
  const clumps = new InstancedMesh(clumpGeometry(), material, capacity);
  clumps.name = 'Falling soil';
  clumps.count = 0;
  clumps.visible = false;
  clumps.castShadow = true;
  clumps.receiveShadow = true;
  clumps.frustumCulled = false;
  clumps.instanceMatrix.setUsage(DynamicDrawUsage);
  clumps.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage);
  scene.add(clumps);

  const center = new Vector3();
  const transform = new Object3D();
  const tint = new Color();

  function update(parcels, alpha) {
    const parcelCount = Math.min(parcels.length, parcelLimit);
    let instance = 0;
    for (let index = 0; index < parcelCount; index++) {
      const parcel = parcels[index];
      if (parcel.volume <= 0) continue;
      center.lerpVectors(parcel.previous, parcel.position, alpha);
      const radius = Math.cbrt(parcel.volume / (4 * Math.PI / 3));
      const separation = radius * (0.70 + 1.30 * Math.min(parcel.age, 0.52));
      for (let clump = 0; clump < clumpScales.length; clump++) {
        const seed = Math.imul(parcel.id + 311, 9637) + clump * 1871;
        const form = seededUnit(seed + 1);
        const azimuth = seededUnit(seed + 2) * fullTurn;
        const spread = clump === 0 ? separation * 0.18 : separation * (0.74 + form * 0.48);
        transform.position.set(center.x + Math.cos(azimuth) * spread,
          center.y + radius * (seededUnit(seed + 3) - 0.36),
          center.z + Math.sin(azimuth) * spread);
        transform.rotation.set(azimuth + parcel.age * (3 + form * 5),
          seededUnit(seed + 4) * fullTurn - parcel.age * 4, azimuth - parcel.age * 2.5);
        const size = radius * clumpScales[clump];
        transform.scale.set(size * (0.95 + form * 0.45), size * (0.74 + form * 0.20), size);
        transform.updateMatrix();
        tint.copy(darkSoil).lerp(lightSoil, 0.26 + seededUnit(seed + 5) * 0.63);
        clumps.setMatrixAt(instance, transform.matrix);
        clumps.setColorAt(instance, tint);
        instance++;
      }
    }
    clumps.count = instance;
    clumps.visible = instance > 0;
    if (instance > 0) {
      clumps.instanceMatrix.needsUpdate = true;
      clumps.instanceColor.needsUpdate = true;
    }
  }

  return { update };
}
