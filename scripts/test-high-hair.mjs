#!/usr/bin/env node
// Node-only. The generated hair uses the shipped three.js package, no private GLB.
import assert from 'node:assert/strict';
import { THREE } from '../assets/actors/actor-high.js';
import { HAIR_IDS, normalizeActorSpec } from '../actor-spec.js';
import { buildHighHair } from './actor-high-hair.js';

const group = (style, groom = {}, options = {}) => buildHighHair(THREE, {
  hair: { style, color: '#563221', groom }, ...options,
});
const attributes = (...args) => group(...args).children[0].geometry.attributes;
const same = (a, b) => a.count === b.count && a.array.every((v, i) => v === b.array[i]);
const bounds = {};
assert.equal(group('long', {}, { showHair: false }).children.length, 0);
for (const style of HAIR_IDS) {
  const obj = group(style);
  assert.equal(obj.children.length, 1, style);
  const { geometry, material } = obj.children[0];
  assert.ok(material.isMeshStandardMaterial && material.vertexColors && !material.transparent);
  assert.equal(material.side, THREE.DoubleSide);
  const { position: p, normal: n, color, uv } = geometry.attributes;
  assert.ok(p.count < 105000 && p.count > 24000, style + ' default tessellation');
  for (const attr of [p, n, color, uv]) {
    assert.equal(attr.count, p.count);
    assert.ok(attr.array.every(Number.isFinite));
  }
  assert.ok(color.array.every(c => c >= 0 && c <= 1));
  assert.equal(geometry.index.count % 3, 0);
  assert.ok(geometry.index.array.every(i => i < p.count));
  let eyeHits = 0;
  for (let i = 0; i < p.count; i++) {
    const length = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
    assert.ok(Math.abs(length - 1) < 1e-4);
    if (Math.abs(p.getX(i)) < .044 && p.getY(i) > 1.573 && p.getY(i) < 1.595 && p.getZ(i) > .070) eyeHits++;
  }
  assert.equal(eyeHits, 0, style + ' leaves eyes clear');
  const box = new THREE.Box3().setFromObject(obj);
  assert.ok(box.max.y >= 1.688 && box.max.y < 1.83 && box.min.y > 1, style + ' crown and tips');
  assert.ok(box.min.x < -.075 && box.max.x > .075 && box.min.z < -.075, style + ' scalp coverage');
  bounds[style] = box;
}
assert.ok(bounds.long.min.y < bounds.medium.min.y && bounds.medium.min.y < bounds.bob.min.y && bounds.bob.min.y < bounds.short.min.y);
assert.ok(bounds.bun.max.y > bounds.short.max.y && bounds.ponytail.min.z < -.12);

const first = attributes('medium', { seed: 181 });
const copy = attributes('medium', { seed: 181 });
assert.ok(same(first.position, copy.position) && same(first.color, copy.color), 'seeded restore');
for (const k of ['length', 'volume', 'density', 'part', 'curl', 'bangs', 'seed']) {
  const other = attributes('medium', { seed: 181, [k]: 1 });
  assert.ok(!same(first.position, other.position), k + ' changes the cut');
}
const tinted = attributes('medium', { seed: 181, streak: .84, highlight: '#ff00ff' });
assert.ok(same(first.position, tinted.position) && !same(first.color, tinted.color), 'streaks change only pigment');
assert.ok(!same(first.color, attributes('medium', { seed: 181 }, { colors: { hair: '#5577ff' } }).color));

const locks = [{ azimuth: -1.2, length: .94, curl: .3, sweep: .2, tint: '#5500ff' }];
const locked = attributes('short', { locks });
assert.ok(locked.position.count > attributes('short').position.count);
for (const k of ['azimuth', 'length', 'curl', 'sweep']) {
  assert.ok(!same(locked.position, attributes('short', { locks: [{ ...locks[0], [k]: 1 }] }).position), k);
}
const restored = normalizeActorSpec({ base: 'high:dsh-cast-01', hair: { style: 'short', color: '#563221', groom: { locks } } });
assert.equal(restored.base, 'high:dsh-cast-01');
assert.ok(same(locked.position, attributes('short', restored.hair.groom).position));
assert.ok(same(attributes('short', { locks: Array(12).fill(locks[0]) }).position,
  attributes('short', { locks: Array(14).fill(locks[0]) }).position));
console.log('✓ 高精度毛发 · 8 种剪裁、眼区留空、发束编辑、挑染、种子重建和 GLB 几何属性');
