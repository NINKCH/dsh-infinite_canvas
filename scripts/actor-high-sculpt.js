// Bind-space edits for the Petite game export (metres, Y up, face towards +Z).
// Every layer samples the same continuous field, including separately modelled
// teeth, corneas, hair and clothes. No reference meshes or vertex ids required.

import { BODY_SHAPE_DOMAIN as BODY, HIGH_FACE_KEYS as FACE } from '../actor-spec.js';

// Keep the first eight controls in the director's bodyShapeOf convention.
// bust, belly, muscle, shoulder, hip, waist, chestFlat, head
const PRESETS = {
  female_standard: [1, 0.04, 0, 0.94, 1.10, 0.88, 0, 1],
  female_slim: [0.78, -0.03, 0, 0.88, 0.98, 0.84, 0, 1],
  female_muscular: [0.90, -0.02, 0.38, 1.06, 1.10, 0.92, 0, 1],
  female_plump: [1.15, 0.32, 0.02, 1.02, 1.24, 1.00, 0, 1],
  female_teen: [0.62, 0.03, 0, 0.90, 1.02, 0.90, 0, 1],
  female_child: [0.18, 0.06, 0, 0.82, 0.90, 0.94, 0, 1.18],
  male_standard: [0, 0, 0.50, 1.14, 0.96, 1.24, 0.10, 1],
  male_slim: [0, -0.02, 0.25, 1.04, 0.96, 1.10, 0.10, 1],
  male_muscular: [0, -0.02, 0.85, 1.30, 1.08, 1.20, 0.12, 0.98],
  male_plump: [0, 0.55, 0.18, 1.16, 1.24, 1.30, 0.02, 1],
  male_teen: [0, 0.02, 0.30, 1.00, 0.98, 1.12, 0.08, 1.08],
  male_child: [0, 0.06, 0.10, 0.86, 0.88, 1.06, 0.04, 1.18],
};

export function hfBodyDefaults(presetId) {
  const row = Object.hasOwn(PRESETS, presetId) ? PRESETS[presetId] : PRESETS.female_standard;
  return Object.fromEntries(Object.keys(BODY).map((key, i) => [key, row[i] ?? 0]));
}

function bounded(v, lo, hi, fallback) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

function controls(spec) {
  const preset = spec?.body?.preset;
  const body = hfBodyDefaults(preset);
  for (const [k, [lo, hi]] of Object.entries(BODY)) {
    body[k] = bounded(spec?.body?.shape?.[k], lo, hi, body[k]);
  }
  const face = {};
  for (const k of FACE) face[k] = bounded(spec?.face?.[k], -1, 1, 0);
  return { body, face, male: Object.hasOwn(PRESETS, preset) && preset.startsWith('male_') };
}

// Cubic falloffs with zero derivative at the edge of each edit region.
function ramp(lo, hi, v) {
  if (v <= lo) return 0;
  if (v >= hi) return 1;
  const t = (v - lo) / (hi - lo);
  return t * t * (3 - 2 * t);
}
function bell(v, c, r) {
  return 1 - ramp(0, r, Math.abs(v - c));
}

function field({ body: b, face: f, male }) {
  // Legs and torso meet at the hip. Stature is an independent scale set by
  // the viewer, so these changes redistribute it between sole and crown.
  const head = (b.head - 1) * 0.53;
  const hipRise = 0.066 * b.legLength - 0.030 * b.torsoLength;
  const clavicleRise = 0.012 * b.legLength + 0.023 * b.torsoLength - 0.216 * head;
  const shoulder = 0.14 * (b.shoulder - 0.94);
  const hip = (b.hip - 1.10) * 0.65;
  const waist = (b.waist - 0.88) * 0.65;
  const belly = b.belly - 0.04;
  const build = 0.45 * Math.max(0, belly) + 0.15 * b.muscle;
  const neck = 0.155 * b.neck + 0.135 * b.muscle + (male ? 0.105 : 0);
  const jaw = 0.15 * f.jawLine + (male ? 0.095 : 0);
  const brow = 0.006 * f.browBone + (male ? 0.003 : 0);
  const armSize = 0.18 * b.arm + build * 0.75 + 0.09 * b.muscle;
  const eye = 0.14 * f.eyeSize;
  const tilt = 0.135 * f.eyeTilt;

  // Supplying a scratch array lets the dense body loop avoid per-vertex garbage.
  return function deform(x, y, z, out = [0, 0, 0]) {
    const side = x < 0 ? -1 : 1;
    const u = Math.abs(x);
    let X = u, Y = y, Z = z;
    if (y < 1.54) {
      // The A-pose puts the hands next to the hips at the same height.
      // Move them with the shoulders and keep them out of torso edits.
      const shoulderEdge = 0.118 + 0.070 * ramp(1.34, 1.66, 2.67 - y);
      const arm = ramp(shoulderEdge, shoulderEdge + 0.082, u)
        * ramp(0.73, 0.89, y) * (1 - ramp(1.38, 1.48, y));
      const core = 1 - arm;
      const pelvis = ramp(0.06, 0.924, y);
      const spine = ramp(0.924, 1.353, y);
      const upper = spine * core + arm;
      const rise = hipRise * pelvis * (1 - upper) + clavicleRise * upper;
      Y += rise * (1 - ramp(1.37, 1.535, y));

      if (y < 1.095 && core > 0) {
        // Radii around the tapered left/right leg axes. Ease to zero at
        // the sagittal plane so the inner thigh and joined shorts stay sewn.
        const leg = (bell(y, 0.702, 0.22) * (0.18 * b.thigh + build)
          + bell(y, 0.33, 0.164) * (0.20 * b.calf + 0.6 * build)) * core;
        const axis = 0.128 - 0.045 * y;
        X += (u - axis) * ramp(0, 0.062, u) * leg;
        Z += (z + 0.014 - 0.05 * ramp(0.36, 0.62, y)) * leg;
        const seat = bell(y, 0.866, 0.229) * hip * core;
        X += u * seat;
        Z += (z - 0.008) * 0.60 * seat;
      }
      if (y > 0.82 && y < 1.46) {
        const mid = waist * bell(y, 1.071, 0.238) * core;
        const front = ramp(-0.02, 0.119, z);
        const ribs = bell(y, 1.271, 0.185) * core;
        X += u * (mid + 0.15 * belly * bell(y, 1.018, 0.19) * core + 0.12 * b.muscle * ribs);
        Z += (z - 0.025) * (0.52 * mid + 0.1 * b.muscle * ribs);
        Z += 0.09 * belly * bell(y, 1.028, 0.173) * front * core;
        Z += ((b.bust - 1) * 0.031 * bell(y, 1.236, 0.104)
          * (0.43 + 0.57 * bell(u, 0.066, 0.083)) - 0.085 * b.chestFlat * ribs) * front * core;
      }
      if (y > 0.73 && u > 0) {
        const cap = ramp(1.115, 1.337, y) * (1 - ramp(1.362, 1.464, y));
        X += shoulder * (arm + core * cap * ramp(0.013, 0.184, u));
        if (arm > 0) {
          // Project onto the two arm segments, blending their local radial
          // directions through the elbow. Fingers follow the wrist rigidly.
          const a = bounded(((u - 0.1653) * 0.1337 - (y - 1.3496) * 0.1752 + (z + 0.0242) * 0.006) / 0.04861, 0, 1, 0);
          const d = bounded(((u - 0.299) * 0.108 - (y - 1.1744) * 0.1292 + (z + 0.0182) * 0.132) / 0.0458, 0, 1, 0);
          const elbow = ramp(0.78, 1.20, a + d);
          const radius = armSize * arm * (bell(a, 0.47, 0.65) * (1 - elbow) + bell(d, 0.36, 0.61) * elbow * 0.66);
          const reach = 0.136 * b.armLength * arm;
          const ax = 0.1337 * a, ay = -0.1752 * a, az = 0.006 * a;
          X += radius * (u - (0.1653 + ax) * (1 - elbow) - (0.299 + 0.108 * d) * elbow) + reach * (ax + 0.108 * d);
          Y += radius * (y - (1.3496 + ay) * (1 - elbow) - (1.1744 - 0.1292 * d) * elbow) + reach * (ay - 0.1292 * d);
          Z += radius * (z - (-0.0242 + az) * (1 - elbow) - (-0.0182 + 0.132 * d) * elbow) + reach * (az + 0.132 * d);
        }
      }
      if (y > 1.36) {
        const collar = neck * bell(y, 1.445, 0.089) * (1 - ramp(0.046, 0.106, u));
        X += u * collar;
        Z += (z + 0.01) * collar * (1 - ramp(0.032, 0.111, z));
      }
    }

    if (y > 1.37) {
      const skull = head * ramp(1.37, 1.535, y);
      X += u * skull;
      Y += (y - 1.687658) * skull;
      Z += (z - 0.01) * skull;
      if (y > 1.42 && y < 1.70 && u < 0.16) {
        const front = ramp(-0.024, 0.064, z);
        const face = bell(y, 1.547, 0.126);
        const lower = bell(y, 1.493, 0.069) * front;
        const jawWidth = jaw * bell(y, 1.508, 0.064) * ramp(-0.022, 0.029, z);
        X += u * (0.114 * f.faceWidth * face + jawWidth + 0.18 * f.chinWidth * lower * (1 - ramp(0.018, 0.055, u)));
        Y -= 0.012 * f.faceLength * lower;
        Z += 0.011 * f.chin * bell(y, 1.487, 0.028) * bell(u, 0, 0.045) * front;
        const cheek = bell(u, 0.048, 0.044) * ramp(0.013, 0.069, z);
        const arch = f.cheekbone * bell(y, 1.561, 0.033) * cheek;
        const full = f.cheekFullness * bell(y, 1.535, 0.043) * cheek;
        X += 0.0058 * arch + 0.005 * full;
        Z += 0.0048 * arch + 0.007 * full;
        const ear = f.earSize * ramp(0.051, 0.071, u) * bell(z, 0.005, 0.059) * bell(y, 1.56, 0.077);
        X += (u - 0.059) * 0.27 * ear;
        Y += (y - 1.56) * 0.23 * ear;

        if (z > 0.038) {
          // Smooth support with a flat centre keeps cornea, lids and lashes
          // in one frame as eye spacing, canthus tilt and aperture change.
          const ex = u - 0.030, ey = y - 1.5845;
          const eyeMask = ramp(0, 0.021, u) * (1 - ramp(0.042, 0.072, u))
            * (1 - ramp(0.013, 0.036, Math.abs(ey))) * ramp(0.038, 0.066, z);
          X += (0.004 * f.eyeSpacing + eye * ex - tilt * ey) * eyeMask;
          Y += (eye * ey + tilt * ex) * eyeMask;
          Z += eye * (z - 0.083) * eyeMask;
          X += 0.003 * f.eyeSpacing * bell(y, 1.602, 0.013) * bell(u, 0.03, 0.029) * front;
          Z += brow * bell(y, 1.602, 0.021) * bell(u, 0.029, 0.037) * front;
          Z += 0.008 * f.forehead * bell(y, 1.634, 0.042) * bell(u, 0, 0.080) * front;
          const nose = ramp(0.083, 0.112, z);
          Z += 0.009 * f.noseBridge * bell(y, 1.566, 0.041) * bell(u, 0, 0.022) * nose;
          Y -= 0.006 * f.noseLength * bell(y, 1.55, 0.027) * bell(u, 0, 0.024) * nose;
          X += 0.23 * f.noseWidth * u * (1 - ramp(0.012, 0.032, u)) * bell(y, 1.549, 0.023) * front;
          const mouth = (1 - ramp(0.022, 0.046, u)) * bell(y, 1.516, 0.032) * front;
          X += 0.19 * f.mouthWidth * u * mouth;
          const lip = f.lipFullness * mouth * bell(y, 1.516, 0.018) * ramp(0.09, 0.107, z);
          Y += 0.33 * (y - 1.516) * lip;
          Z += 0.003 * lip;
        }
      }
    }
    out[0] = side * X;
    out[1] = Y;
    out[2] = Z;
    return out;
  };
}

export function createDeformer(spec) { return field(controls(spec)); }
export function deformPoint(x, y, z, spec) { return createDeformer(spec)(x, y, z); }

// Keep a drag local. In particular, eye/forehead drags should not update the
// 83k vertices of the dental mesh or the body below the neck. These conservative
// bounds include the sampling stencil used to transform normals.
const EDIT_BOUNDS = {
  hip: [0.63, 1.10], waist: [0.83, 1.32], chestFlat: [1.08, 1.46], bust: [1.13, 1.35],
  muscle: [0.16, 1.54], belly: [0.16, 1.49], shoulder: [0.72, 1.49],
  neck: [1.35, 1.54], thigh: [0.47, 0.93], calf: [0.16, 0.5],
  arm: [0.72, 1.49, 0.115], armLength: [0.72, 1.49, 0.115],
  eyeSize: [1.545, 1.625], eyeTilt: [1.545, 1.625], eyeSpacing: [1.545, 1.625],
  browBone: [1.58, 1.625], forehead: [1.59, 1.68], cheekbone: [1.525, 1.60],
  earSize: [1.48, 1.64, 0.050], noseBridge: [1.52, 1.61], noseWidth: [1.52, 1.58],
  noseLength: [1.52, 1.58], lipFullness: [1.49, 1.54], mouthWidth: [1.48, 1.55],
};

function affectedRegion(prev, next) {
  if (prev.male !== next.male) return [-Infinity, Infinity, 0];
  let lo = Infinity, hi = -Infinity, left = Infinity;
  for (const section of ['face', 'body']) {
    for (const key of Object.keys(next[section])) {
      if (prev[section][key] === next[section][key]) continue;
      const bounds = EDIT_BOUNDS[key] || (section === 'face' ? [1.41, 1.71] : [-Infinity, Infinity]);
      lo = Math.min(lo, bounds[0]);
      hi = Math.max(hi, bounds[1]);
      left = Math.min(left, bounds[2] || 0);
    }
  }
  return [lo, hi, left];
}

// Keep custom split normals on the original UV seams. Transform a tangent and
// bitangent by the local differential, then take their cross product. This
// also handles the stand-alone brow and lash cards (shared positions, distinct
// triangles per material), where a per-draw recompute would break the seams.
function sculptSurface(surface, deform, [lo, hi, left]) {
  const { pos, normal, tangent, p, n, t } = surface;
  const pt = [], along = [], across = [];
  const eps = 0.00001;
  let changed = false;
  for (let i = 0, j = 0, k = 0; i < p.length; i += 3, j++, k += 4) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (y < lo || y > hi || Math.abs(x) < left) continue;
    changed = true;
    if (!deform) {
      pos.setXYZ(j, x, y, z);
      if (n) normal.setXYZ(j, n[i], n[i + 1], n[i + 2]);
      if (t) tangent.setXYZ(j, t[k], t[k + 1], t[k + 2]);
      continue;
    }
    deform(x, y, z, pt);
    pos.setXYZ(j, pt[0], pt[1], pt[2]);
    if (!n) continue;
    const nx = n[i], ny = n[i + 1], nz = n[i + 2];
    let tx, ty, tz;
    if (t) {
      tx = t[k]; ty = t[k + 1]; tz = t[k + 2];
    } else if (Math.abs(ny) < 0.9) {
      tx = nz; ty = 0; tz = -nx;
    } else {
      tx = 0; ty = -nz; tz = ny;
    }
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    deform(x + tx * eps, y + ty * eps, z + tz * eps, along);
    deform(x + bx * eps, y + by * eps, z + bz * eps, across);
    const ax = along[0] - pt[0], ay = along[1] - pt[1], az = along[2] - pt[2];
    const dx = across[0] - pt[0], dy = across[1] - pt[1], dz = across[2] - pt[2];
    const fx = ay * dz - az * dy, fy = az * dx - ax * dz, fz = ax * dy - ay * dx;
    const mag = Math.sqrt(fx * fx + fy * fy + fz * fz);
    if (mag > 1e-14) normal.setXYZ(j, fx / mag, fy / mag, fz / mag);
    else normal.setXYZ(j, nx, ny, nz);
    if (t) {
      const len = Math.sqrt(ax * ax + ay * ay + az * az);
      if (len > 1e-10) tangent.setXYZ(j, ax / len, ay / len, az / len);
      else tangent.setXYZ(j, tx, ty, tz);
    }
  }
  if (!changed) return;
  pos.needsUpdate = true;
  if (normal) normal.needsUpdate = true;
  if (tangent) tangent.needsUpdate = true;
  for (const mesh of surface.meshes) {
    mesh.geometry.boundingBox = mesh.geometry.boundingSphere = null;
    if (mesh.isSkinnedMesh) mesh.boundingBox = mesh.boundingSphere = null;
  }
}

// Bone inverses are in model space. They exclude the preview pivot, even if
// the viewer has already rotated and rescaled the character since loading.
function makeRig(THREE, skeleton) {
  const indices = new Map(skeleton.bones.map((bone, i) => [bone, i]));
  const joints = skeleton.bones.map((bone, i) => {
    const inverse = skeleton.boneInverses[i].clone();
    const bind = inverse.clone().invert();
    return {
      bone, inverse, bind, parent: indices.get(bone.parent), local: bone.position.clone(),
      original: new THREE.Vector3().setFromMatrixPosition(bind), moved: new THREE.Vector3(),
    };
  });
  return function fitRig(deform) {
    const sample = [];
    for (const joint of joints) {
      const { original, moved } = joint;
      if (deform) moved.fromArray(deform(original.x, original.y, original.z, sample));
      else moved.copy(original);
    }
    const localDelta = new THREE.Vector3();
    const parentLinear = new THREE.Matrix3();
    for (let i = 0; i < joints.length; i++) {
      const { bone, parent, local, bind, inverse, original, moved } = joints[i];
      bone.position.copy(local);
      if (deform) {
        localDelta.subVectors(moved, original);
        if (parent !== undefined) {
          const p = joints[parent];
          localDelta.sub(p.moved).add(p.original).applyMatrix3(parentLinear.setFromMatrix4(p.inverse));
        }
        bone.position.add(localDelta);
        skeleton.boneInverses[i].copy(bind).setPosition(moved).invert();
      } else skeleton.boneInverses[i].copy(inverse);
      bone.updateMatrix();
    }
  };
}

function snapshot(attr) {
  if (!attr) return null;
  if (!attr.isInterleavedBufferAttribute && !attr.normalized) return attr.array.slice();
  const result = new Float32Array(attr.itemSize * attr.count);
  for (let i = 0; i < attr.count; i++) {
    for (let c = 0; c < attr.itemSize; c++) result[i * attr.itemSize + c] = attr.getComponent(i, c);
  }
  return result;
}

const NEUTRAL = JSON.stringify(controls({}));

/** Create once per freshly loaded scene. Relative ARKit channels remain separate
 * from the rest shape. Repeated applies never read back the last edited shape. */
export function createSculptor(THREE, root) {
  const surfaces = new Map(), rigs = new Map();
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const { position: pos, normal, tangent } = mesh.geometry.attributes;
    if (!pos) return;
    // The exported shirt and shorts share their accessors across primitives.
    if (!surfaces.has(pos)) {
      surfaces.set(pos, {
        pos, normal, tangent, p: snapshot(pos), n: snapshot(normal), t: snapshot(tangent), meshes: [],
      });
    }
    surfaces.get(pos).meshes.push(mesh);
    if (mesh.skeleton && !rigs.has(mesh.skeleton)) rigs.set(mesh.skeleton, makeRig(THREE, mesh.skeleton));
  });
  let last = NEUTRAL, previous = controls({});
  return {
    apply(spec) {
      const c = controls(spec), key = JSON.stringify(c);
      if (key === last) return false;
      const deform = key === NEUTRAL ? null : field(c);
      const region = deform ? affectedRegion(previous, c) : [-Infinity, Infinity, 0];
      for (const surface of surfaces.values()) sculptSurface(surface, deform, region);
      for (const fitRig of rigs.values()) fitRig(deform);
      root.updateMatrixWorld(true);
      last = key;
      previous = c;
      return true;
    },
    dispose() { surfaces.clear(); rigs.clear(); },
  };
}
