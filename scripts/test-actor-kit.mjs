#!/usr/bin/env node
// 正式回归：ActorKit（0.22）——真实角色 GLB 解析 / morph / 材质贴图映射 / 资产完整性。
// 运行：node scripts/test-actor-kit.mjs；退出码 0=通过。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseActorGlb, applyMorphWeights, actorHeadPart, actorMorphGroups,
  ACTOR_BASE_FILES, ACTOR_TEXTURE_FILES, ACTOR_MATERIAL_TEXTURE,
} from '../assets/actors/actor-kit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

// ---- 1) 资产完整性 ----
for (const [k, rel] of Object.entries(ACTOR_BASE_FILES)) ok(existsSync(path.join(ROOT, rel)), '缺基底资产 ' + k + '：' + rel);
for (const [k, rel] of Object.entries(ACTOR_TEXTURE_FILES)) ok(existsSync(path.join(ROOT, rel)), '缺贴图 ' + k + '：' + rel);

const head = parseActorGlb(readFileSync(path.join(ROOT, ACTOR_BASE_FILES.head)));
const body = parseActorGlb(readFileSync(path.join(ROOT, ACTOR_BASE_FILES.body)));
const hair = parseActorGlb(readFileSync(path.join(ROOT, ACTOR_BASE_FILES.hair)));

// ---- 2) 头部：26 个具名 morph + 可变形 ----
ok(head.morphNames.length >= 20, '头部 morph 数量不足（实际 ' + head.morphNames.length + '）');
for (const n of ['Jaw_Lower', 'Happy', 'Eyes_Closed_Max', 'aa_02']) ok(head.morphNames.includes(n), '缺 morph：' + n);
const hp = actorHeadPart(head);
ok(hp && hp.positions.length / 3 > 1000, '头部网格顶点数异常');
const moved = applyMorphWeights(hp, { Jaw_Lower: 1 });
let delta = 0;
for (let i = 0; i < moved.length; i++) delta = Math.max(delta, Math.abs(moved[i] - hp.positions[i]));
ok(delta > 0.001, 'Jaw_Lower 权重未产生顶点位移（' + delta + '）');
const moved0 = applyMorphWeights(hp, {});
ok(moved0 === hp.positions, '权重为空时应返回原始顶点引用');

// ---- 3) 身体/头发材质 ----
const bodyMats = new Set(body.parts.map((p) => p.material));
for (const m of ['VitBody', 'VitShirt', 'VitPants', 'VitShoes']) ok(bodyMats.has(m), '身体缺材质 ' + m);
ok(hair.parts.length >= 1 && hair.parts.every((p) => /hair|brow/i.test(p.material)), '头发部件材质异常');

// ---- 4) 材质贴图映射覆盖所有材质（含头部 13 个） ----
const allMats = new Set([...head.parts, ...body.parts, ...hair.parts].map((p) => p.material));
for (const m of allMats) ok(ACTOR_MATERIAL_TEXTURE[m] !== undefined, '材质未映射贴图：' + m);

// ---- 5) 身高/包围盒 ----
ok(body.bounds.height > 1.4 && body.bounds.height < 1.9, '身体高度异常（' + body.bounds.height.toFixed(2) + '）');

// ---- 6) morph 分组（自动滑杆） ----
const groups = actorMorphGroups(head.morphNames);
ok(groups.length >= 5, 'morph 分组不足（' + groups.length + '）');
const flat = groups.flatMap((g) => g.items.map((i) => i.name));
ok(flat.length === head.morphNames.length, '分组后 morph 数不一致（' + flat.length + ' vs ' + head.morphNames.length + '）');

if (errs.length) {
  console.error('✘ actor-kit 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-kit 测试通过（GLB 解析/morph 变形/材质贴图映射/身高/自动分组）');
