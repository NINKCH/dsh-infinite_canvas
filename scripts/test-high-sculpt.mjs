#!/usr/bin/env node
// Geometry-level regression, independent of the local asset pack and WebGL.
import assert from 'node:assert/strict';
import { THREE as T } from '../assets/actors/actor-high.js';
import { ACTOR_PRESET_IDS, BODY_SHAPE_DOMAIN, HIGH_FACE_KEYS } from '../actor-spec.js';
import { createSculptor, createDeformer, hfBodyDefaults } from './actor-high-sculpt.js';
import { prepareExpression, restAttributes } from './actor-high-expression.js';

const near = (a, b, tol = 1e-6) => assert(Math.abs(a - b) < tol, a + ' vs ' + b);
const nearPoint = (a, b) => a.forEach((v, i) => near(v, b[i]));
const landmarks = {
  hip: [0.147, 0.878, 0.035], belly: [0.046, 1.019, 0.113], muscle: [0.22, 1.26, 0.033],
  shoulder: [0.194, 1.35, -0.02], waist: [0.115, 1.072, 0.025], neck: [0.039, 1.45, 0.012],
  chestFlat: [0.042, 1.262, 0.13], bust: [0.074, 1.237, 0.144], head: [0.066, 1.59, 0.038],
  arm: [0.239, 1.272, 0.026], thigh: [0.16, 0.722, 0.042], calf: [0.152, 0.337, 0.028],
  legLength: [0.094, 0.914, 0.015], armLength: [0.42, 1.044, 0.113], torsoLength: [0, 1.34, 0.072],
  faceWidth: [0.062, 1.558, 0.059], cheekbone: [0.045, 1.565, 0.089],
  noseBridge: [0.001, 1.565, 0.117], eyeSpacing: [0.03, 1.584, 0.095],
  browBone: [0.032, 1.602, 0.101], jawLine: [0.047, 1.511, 0.063],
  faceLength: [0.017, 1.492, 0.098], chin: [0, 1.486, 0.105], chinWidth: [0.02, 1.491, 0.098],
  eyeSize: [0.04, 1.589, 0.091], eyeTilt: [0.041, 1.587, 0.09], noseWidth: [0.014, 1.548, 0.111],
  noseLength: [0.005, 1.549, 0.119], mouthWidth: [0.022, 1.516, 0.101],
  lipFullness: [0.008, 1.52, 0.112], forehead: [0.021, 1.632, 0.097],
  earSize: [0.079, 1.569, 0.006], cheekFullness: [0.045, 1.537, 0.085],
};

const shapeKeys = Object.keys(BODY_SHAPE_DOMAIN);
const keys = [...shapeKeys, ...HIGH_FACE_KEYS];
assert.equal(keys.length, 33);
const sliders = keys.map(k => {
  const [x, y, z] = landmarks[k];
  const value = BODY_SHAPE_DOMAIN[k]?.[1] ?? 1;
  const spec = shapeKeys.includes(k) ? { body: { shape: { [k]: value } } } : { face: { [k]: value } };
  const fn = createDeformer(spec);
  const [a, b, c] = fn(x, y, z);
  assert(Math.hypot(x - a, y - b, z - c) > 0.0005, 'no local response: ' + k);
  nearPoint(fn(-x, y, z), [-a, b, c]);
  nearPoint(fn(0.13, 0, 0.05), [0.13, 0, 0.05]);
  nearPoint(fn(0, 1.687658, 0.01), [0, 1.687658, 0.01]);
  if (HIGH_FACE_KEYS.includes(k)) nearPoint(fn(...landmarks.hip), landmarks.hip);
  return spec;
});

const presets = ACTOR_PRESET_IDS.map(preset => {
  const defaults = hfBodyDefaults(preset);
  for (const [k, [lo, hi]] of Object.entries(BODY_SHAPE_DOMAIN)) {
    assert(defaults[k] >= lo && defaults[k] <= hi, preset + '/' + k);
  }
  const fn = createDeformer({ body: { preset } });
  return JSON.stringify(Object.values(landmarks).map(p => fn(...p)));
});
assert.equal(new Set(presets).size, ACTOR_PRESET_IDS.length);
assert.deepEqual(hfBodyDefaults('unknown'), hfBodyDefaults('female_standard'));
nearPoint(createDeformer({ face: { eyeSize: NaN } })(...landmarks.eyeSize), landmarks.eyeSize);

// Two materials can share the same position/normal buffer. Exercise an off-axis
// joint, pivot transforms, morph data, a clothing layer, and complete reset.
const pivot = new T.Group(), root = new T.Group();
pivot.add(root);
const a = new T.Bone(), b = new T.Bone();
a.position.set(0, 0.92, 0.022);
a.rotation.z = Math.PI / 3;
b.position.set(0.455, 0.045, -0.04);
a.add(b); root.add(a); root.updateMatrixWorld(true);
const rig = new T.Skeleton([a, b]), geo = new T.BufferGeometry();
const vertices = Object.values(landmarks);
const attr = (name, values) => geo.setAttribute(name, new T.Float32BufferAttribute(vertices.flatMap(() => values), values.length));
geo.setAttribute('position', new T.Float32BufferAttribute(vertices.flat(), 3));
attr('normal', [0, 0, 1]);
attr('tangent', [1, 0, 0, -1]);
attr('skinIndex', [0, 1, 0, 0]);
attr('skinWeight', [0.4, 0.6, 0, 0]);
geo.morphTargetsRelative = true;
const smile = new T.Float32BufferAttribute(vertices.flatMap(() => [0, 0.001, 0]), 3);
geo.morphAttributes.position = [smile];
const skin = new T.SkinnedMesh(geo);
skin.bind(rig);
skin.morphTargetInfluences[0] = 0.75;
const cloth = new T.Mesh(geo.clone());
root.add(skin, new T.Mesh(geo), cloth);
const sculpt = createSculptor(T, root);
const { position, normal, tangent } = geo.attributes;
const raw = position.array.slice(), oldB = b.position.clone(), oldInverse = rig.boneInverses[1].clone();
const pos = new T.Vector3(), n = new T.Vector3(), t = new T.Vector3();
const full = { body: { preset: 'male_muscular', shape: { armLength: 0.7, legLength: 1 } }, face: { noseLength: -0.95 } };
for (const spec of [full, ...sliders, full]) {
  const fn = createDeformer(spec);
  assert.equal(sculpt.apply(spec), true);
  assert.equal(sculpt.apply({ ...spec, morphs: { Happy: 1 } }), false);
  assert.deepEqual(cloth.geometry.attributes.position.array, position.array);
  for (let i = 0; i < vertices.length; i++) {
    pos.fromBufferAttribute(position, i);
    nearPoint(pos.toArray(), fn(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]));
    nearPoint(skin.applyBoneTransform(i, pos.clone()).toArray(), pos.toArray());
    n.fromBufferAttribute(normal, i); t.fromBufferAttribute(tangent, i);
    near(n.length(), 1); near(t.length(), 1); near(n.dot(t), 0);
    assert.equal(tangent.getW(i), -1);
  }
}
assert(!b.position.equals(oldB));
assert(!rig.boneInverses[1].equals(oldInverse));
assert.equal(geo.morphAttributes.position[0], smile);
assert.equal(skin.morphTargetInfluences[0], 0.75);
const first = position.array.slice(), joint = b.position.clone();
pivot.rotation.y = Math.PI / 4;
pivot.scale.setScalar(1.2);
sculpt.apply({}); sculpt.apply(full);
assert.deepEqual(position.array, first);
assert(b.position.equals(joint));
sculpt.apply({});
assert.deepEqual(position.array, raw);
assert(b.position.equals(oldB));
assert(rig.boneInverses[1].equals(oldInverse));
sculpt.dispose();
// Keep the GLB rest mesh exportable independently of the expression on screen.
{
  const shape = new T.BufferGeometry();
  const vec = a => new T.Float32BufferAttribute(a, 3);
  shape.setAttribute('position', vec([0,1,2]));
  shape.setAttribute('normal', vec([1,0,0]));
  shape.morphTargetsRelative = true;
  shape.morphAttributes.position = [vec([1,0,0]), vec([0,-1,0])];
  shape.morphAttributes.normal = [vec([0,1,0]), vec([0,0,1])];
  const face = new T.Mesh(shape), blend = prepareExpression(face);
  face.morphTargetInfluences = [.5,.25];
  blend();
  nearPoint([...shape.attributes.position.array], [.5,.75,2]);
  nearPoint([...shape.attributes.normal.array], [1,.5,.25]);
  nearPoint([...restAttributes(face).position.array], [0,1,2]);
  const version = shape.attributes.position.version;
  blend();
  assert.equal(shape.attributes.position.version, version);
  restAttributes(face).position.setXYZ(0, 3, 4, 5).needsUpdate = true;
  blend();
  nearPoint([...shape.attributes.position.array], [3.5,3.75,5]);
  face.morphTargetInfluences.fill(0);
  blend();
  nearPoint([...shape.attributes.position.array], [3,4,5]);
}
console.log('✓ 高精度演员变形：12 体型、33 项独立调节、蒙皮关节重定位、服装跟随、表情保留、法线切线与无损复位');
