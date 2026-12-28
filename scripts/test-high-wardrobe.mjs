#!/usr/bin/env node
// Geometry-level regression, independent of WebGL and the private base pack.
import assert from 'node:assert/strict';
import { THREE } from '../assets/actors/actor-high.js';
import { buildWardrobe, tintWardrobe } from './actor-high-wardrobe.js';

const root = new THREE.Group();
function fixture(name, type, color) {
  const group = new THREE.Group();
  group.name = name;
  if (type) group.userData.ultrahumanGarment = { type };
  const mat = new THREE.MeshStandardMaterial({ color, roughness: .68 });
  mat.name = 'jersey';
  group.add(new THREE.Mesh(new THREE.BufferGeometry(), mat));
  root.add(group);
  return mat;
}
const top = fixture('Sand_crop_top', null, '#d6a278');
const bottom = fixture('unrelated', 'sandShorts', '#ba8452');
const untouched = fixture('Fitted_body', null, '#ffeedd');
const appearance = {
  colors: { top: '#274252' },
  outfit: { colorway: { top: '#235565', bottom: '#b82842' }, cut: { roughness: .5 } },
};
tintWardrobe(THREE, appearance, root);
assert.equal(top.color.getHexString(), '274252');
assert.equal(bottom.color.getHexString(), 'b82842');
assert.equal(untouched.color.getHexString(), 'ffeedd');
tintWardrobe(THREE, appearance, root);
assert.equal(top.color.getHexString(), '274252');
assert.ok(Math.abs(top.roughness - .65) < 1e-8);
tintWardrobe(THREE, {}, root);
assert.equal(top.color.getHexString(), 'd6a278');
assert.equal(bottom.color.getHexString(), 'ba8452');
assert.equal(top.roughness, .68);

function make(outfit, accessories = []) {
  const group = buildWardrobe(THREE, { outfit, accessories }, root);
  assert.equal(root.children.length, 3);
  assert.ok(group.children.length <= 18, 'Expected one batch per finish');
  for (const mesh of group.children) {
    assert.ok(mesh.isMesh && mesh.material.isMeshStandardMaterial);
    const g = mesh.geometry, n = g.attributes.position.count;
    for (const key of ['normal', 'uv', 'position']) {
      assert.equal(g.attributes[key].count, n);
      assert.ok(g.attributes[key].array.every(Number.isFinite), mesh.name + ' ' + key);
    }
    assert.ok(g.index.array.every(i => i < n), mesh.name);
    assert.equal(g.index.count % 3, 0);
    const normal = mesh.material.normalMap;
    if (normal) {
      assert.ok(normal.isDataTexture);
      assert.equal(normal.wrapS, THREE.RepeatWrapping);
      assert.equal(normal.image.data.length, normal.image.width * normal.image.height * 4);
    }
  }
  return group;
}
function bounds(group, mesh) {
  return new THREE.Box3().setFromObject(mesh ? group.getObjectByName('IC_' + mesh) : group);
}
assert.equal(make({ top: 'original', bottom: 'original', shoes: 'original' }).children.length, 0);
const cases = [
  ['tee', 'shorts', null, 'sneakers'], ['jacket', 'jeans', null, 'boots'],
  ['shirt', 'pants', null, 'heels'], ['blouse', 'skirt'], ['coat', 'skirt'],
  ['original', 'original', 'dress_a'], ['original', 'original', 'dress_b'],
  ['original', 'original', 'dress_qipao'],
];
for (const [top, bottom, dress, shoes] of cases) {
  const g = make({ top, bottom, dress, shoes });
  assert.ok(g.getObjectByName('IC_Bodice')?.material.normalMap, top);
  const panel = dress || bottom === 'skirt' ? 'Skirt' : 'TrouserLeg';
  assert.ok(bounds(g, panel).min.y < .72);
  if (shoes) assert.ok(bounds(g, 'Outsole').min.y < 0);
  assert.ok(bounds(g).max.y < 1.48 && bounds(g).max.x < .5);
}

// Check every independent cut control by comparing actual geometry or material.
const skirt = cut => make({ bottom: 'skirt', cut });
assert.ok(bounds(skirt({ length: 1 }), 'Skirt').min.y < bounds(skirt({ length: 0 }), 'Skirt').min.y - .4);
assert.ok(bounds(skirt({ flare: 1 }), 'Skirt').max.x > bounds(skirt({ flare: 0 }), 'Skirt').max.x + .1);
const edge = g => g.getObjectByName('IC_Skirt').geometry.attributes.position;
const loose = edge(skirt({ waist: 1 })), tight = edge(skirt({ waist: 0 }));
assert.ok(loose.getZ(loose.count - 1) > tight.getZ(tight.count - 1) + .012);
assert.ok(edge(skirt({ pleats: 1 })).count > edge(skirt({ pleats: 0 })).count);
const coat = sleeve => bounds(make({ top: 'coat', cut: { sleeve } }), 'Bodice');
assert.ok(coat(1).max.x > coat(0).max.x + .1);

// Fit across the DSH Cast 01 lining in bind space. At the side seam the
// long coat should clear the waistband without adding multiple allowances.
const tailored = buildWardrobe(THREE, { body: { preset: 'male_slim' },
  outfit: { top: 'coat', bottom: 'pants', cut: { length: .88, waist: .43 } } });
const torso = tailored.getObjectByName('IC_Bodice').geometry.attributes.position;
const widthNear = (y, maxX) => {
  let w = 0;
  for (let i = 0; i < torso.count; i++) {
    const x = torso.getX(i);
    if (Math.abs(torso.getY(i) - y) < .008 && x < maxX) w = Math.max(w, x);
  }
  return w;
};
const waist = widthNear(1.075, .205), hip = widthNear(.86, .23);
assert.ok(waist > .129 && waist < .164, 'coat waist should follow the dart');
assert.ok(hip > .183 && hip < .207, 'coat hip should clear the lining without ballooning');
assert.ok(tailored.getObjectByName('IC_ShirtFront'));
const jacket = make({ top: 'jacket', bottom: 'pants', cut: { roughness: .12, length: .37 } });
for (const collar of ['bomber', 'sport']) {
  const zip = make({ top: 'jacket', cut: { collar } });
  assert(zip.getObjectByName('IC_RibNeck') || zip.children.some(m => m.material.name === 'IC_Facing'));
  assert(zip.children.some(m => m.material.name === 'IC_Fastener'));
  assert.equal(zip.children.some(m => m.material.name === 'IC_Piping'), collar === 'sport');
}
assert.ok(jacket.getObjectByName('IC_Bodice').material.roughness > .58);
assert.ok(jacket.getObjectByName('IC_TrouserLeg').material.roughness > .69);
assert.ok(bounds(jacket, 'TrouserLeg').min.y < .14, 'full-length trousers reach ankle');

const jewels = ['earrings', 'necklace', 'glasses', 'crown'];
const set = make({}, jewels.map(kind => ({ kind, color: '#b6a770', gem: '#befcf3', size: 1.3, length: .9 })));
assert.equal(set.children.length, 8);
for (const mesh of set.children) {
  assert.equal(mesh.userData.bone === 'Head', !/necklace/i.test(mesh.name));
  const metal = mesh.material.metalness > .8;
  assert.equal(mesh.material.color.getHexString(), metal ? 'b6a770' : 'befcf3');
}
for (const kind of jewels) {
  const small = bounds(make({}, [{ kind, length: 0 }]));
  const large = bounds(make({}, [{ kind, length: 1 }]));
  assert.ok(large.max.y - large.min.y > small.max.y - small.min.y + .006, kind);
}
console.log('✓ High actor garments, footwear and jewellery — cuts, UVs, PBR finishes, batching and restorable lining colors');
