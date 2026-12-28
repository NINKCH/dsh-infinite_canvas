#!/usr/bin/env node
// No private GLB, browser, or GPU required.
import assert from 'node:assert/strict';
import { THREE } from '../assets/actors/actor-high.js';
import { createComplexion } from './actor-high-complexion.js';

const points = [
  [30, 1570, 94], [27, 1529, 98], [0, 1622, 102], [12, 1490, 105],
  [44, 1552, 93], [0, 1517, 111], [12, 1490, 105], [0, 1517, 70],
  [0, 1517, -40], [0, 1330, 91], [43, 1490, 2],
];
const rgb = (attribute, i) => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)];
const fixture = vertexColors => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat().map(n => n / 1000), 3));
  if (vertexColors) {
    geometry.setAttribute('color', new THREE.Uint8BufferAttribute(points.flatMap(() => [224, 192, 149, 154]), 4, true));
  }
  const material = new THREE.MeshStandardMaterial({ vertexColors });
  return new THREE.Mesh(geometry, material);
};

for (const existing of [false, true]) {
  const mesh = fixture(existing);
  const { geometry, material } = mesh;
  const previous = geometry.attributes.color;
  const saved = previous?.array.slice();
  const apply = createComplexion(THREE, mesh);
  assert.equal(apply({}), false);
  assert.equal(geometry.attributes.color, previous);
  const base = previous ? rgb(previous, 0) : [1, 1, 1];
  apply({ maturity: 1 });
  const tint = geometry.attributes.color;
  assert(material.vertexColors);
  for (const i of [0, 1, 2]) assert(tint.getX(i) < base[0] * .9, 'tear trough, fold, forehead');
  assert.equal(apply({ maturity: 2, stubble: NaN }), false);
  apply({ stubble: 1 });
  assert(tint.getX(3) < base[0] * .72);
  assert.deepEqual(rgb(tint, 3), rgb(tint, 6), 'UV seams do not split the beard');
  assert(Math.abs(tint.getX(0) - base[0]) < 1e-6);
  apply({ blush: 1 });
  assert(tint.getY(4) < base[1] * .65 && tint.getX(4) > base[0] * .99);
  apply({ lipTint: 1 });
  assert(tint.getY(5) < base[1] * .3 && tint.getX(5) > base[0] * .8);
  const style = { stubble: .87, maturity: .9, blush: .16, lipTint: .2 };
  apply(style);
  const values = tint.array.slice();
  assert(values.every(c => c >= 0 && c <= 1));
  for (const i of [7, 8, 9, 10]) {
    assert(rgb(tint, i).every((v, k) => Math.abs(v - base[k]) < 1e-6), 'internal and body vertices must not change');
  }
  if (existing) for (let i = 0; i < tint.count; i++) assert(Math.abs(tint.getW(i) - previous.getW(i)) < 1e-6);
  geometry.attributes.position.setXYZ(5, 0, 1, 0);
  assert.equal(apply(null), true);
  assert.equal(geometry.attributes.color, previous);
  assert.equal(material.vertexColors, existing);
  apply(style);
  assert.equal(geometry.attributes.color, tint);
  assert.deepEqual(tint.array, values, 'a sculpt must not move pigmentation to another vertex');
  assert.deepEqual(previous?.array, saved);
}
console.log('✓ 高精度肤质、胡茬、妆容、顶点色复位与形变跟随');
