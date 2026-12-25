#!/usr/bin/env node
// 正式回归：AI 演员“新建”能力——程序化发型/服装/首饰 + 规范持久化 + 客户端接线。
// 覆盖：deriveActorHairParts（8 发型）、buildActorGarmentParts（半裙/连衣裙）、
//       buildActorAccessoryParts（耳环/项链/眼镜/头冠）、actor-spec 配饰描述保留、
//       PBR 材质新分组、client 编辑器接线。
// 运行：node scripts/test-actor-creator.mjs；退出码 0=通过。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseActorGlb, ACTOR_BASE_FILES, ACTOR_HAIR_STYLES,
  deriveActorHairParts, buildActorGarmentParts, buildActorAccessoryParts,
  actorMaterialGroup, actorPbrMaterial,
} from '../assets/actors/actor-kit.js';
import { ACCESSORY_KINDS, normalizeActorSpec, sanitizeStyleOverride } from '../actor-spec.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => ok(String(a) === String(b), m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）');
const finite = (arr) => arr && arr.length > 0 && Array.from(arr).every(Number.isFinite);
const maxOf = (idx) => { let m = -1; for (let i = 0; i < idx.length; i++) if (idx[i] > m) m = idx[i]; return m; };
const validGeo = (part) => {
  if (!(finite(part.positions) && finite(part.normals) && finite(part.uvs) && part.normals.length === part.positions.length && part.uvs.length === (part.positions.length / 3) * 2 && part.indices.length % 3 === 0)) return false;
  return maxOf(part.indices) < part.positions.length / 3;
};

// ---- 1) 发型：8 种真实几何变体（同一头发网格派生；不改输入） ----
{
  eq(ACTOR_HAIR_STYLES.join(','), 'short,bob,medium,long,ponytail,bun,curly,undercut', 'ACTOR_HAIR_STYLES 8 发型清单不符');
  const hair = parseActorGlb(readFileSync(path.join(ROOT, ACTOR_BASE_FILES.hair)));
  const hairPart = hair.parts.find((p) => p.material === 'VitHairMat');
  const browPart = hair.parts.find((p) => p.material === 'VitBrowCardsMat');
  const srcPos = Float32Array.from(hairPart.positions);
  const srcIdxLen = hairPart.indices.length;
  const derived = {};
  for (const st of ACTOR_HAIR_STYLES) derived[st] = deriveActorHairParts(hair.parts, st, { hair: '#8a5a2b' });
  const base = derived.medium;
  const mainOf = (parts) => parts.find((p) => /^VitHairMat/.test(p.material));
  const genOf = (parts) => parts.filter((p) => /^GenHair/.test(p.material));
  ok(base.length === 2 && genOf(base).length === 0, 'medium 应保持原头发+眉毛 2 个 part');
  for (const st of ACTOR_HAIR_STYLES) {
    const parts = derived[st];
    ok(parts.some((p) => p.material === 'VitBrowCardsMat'), '发型 ' + st + ' 不应丢掉眉毛');
    ok(parts.some((p) => p.material === 'VitHairMat' || /^GenHair/.test(p.material)), '发型 ' + st + ' 缺主发几何');
    for (const p of parts) if (/^VitHair|^GenHair/.test(p.material)) ok(validGeo(p), '发型 ' + st + ' 几何非法或下标越界：' + p.name);
  }
  const shortMain = mainOf(derived.short), mediumMain = mainOf(base);
  ok(shortMain.indices.length < mediumMain.indices.length, 'short 发型三角面应少于 medium（短）');
  const maxY = (p) => { let mx = -Infinity; for (let i = 1; i < p.positions.length; i += 3) mx = Math.max(mx, p.positions[i]); return mx; };
  const minY = (p) => { let mn = Infinity; for (let i = 1; i < p.positions.length; i += 3) mn = Math.min(mn, p.positions[i]); return mn; };
  ok(minY(mainOf(derived.long)) < minY(mediumMain) - 0.02, 'long 发尾应明显低于 medium（实际 ' + minY(mainOf(derived.long)).toFixed(3) + ' vs ' + minY(mediumMain).toFixed(3) + '）');
  ok(derived.ponytail.some((p) => /^GenHair/.test(p.material)), 'ponytail 应新增马尾几何（GenHair）');
  ok(derived.bun.some((p) => /^GenHair/.test(p.material)), 'bun 应新增丸子头发髻几何（GenHair）');
  ok(JSON.stringify(derived.ponytail.map((p) => Array.from(p.positions))) !== JSON.stringify(derived.bun.map((p) => Array.from(p.positions))), '马尾和丸子头几何不应相同');
  ok(minY(genOf(derived.ponytail)[0]) < 1.5, '马尾应垂到头部下方');
  let curlyDiff = 0; { const cp = mainOf(derived.curly).positions, mp = mediumMain.positions; for (let i = 0; i < Math.min(cp.length, mp.length); i++) curlyDiff = Math.max(curlyDiff, Math.abs(cp[i] - mp[i])); }
  ok(curlyDiff > 0.003, 'curly 应有卷曲形变（max delta=' + curlyDiff.toFixed(4) + '）');
  ok(mainOf(derived.undercut).indices.length < mediumMain.indices.length, 'undercut 应切掉侧后下部头发');
  ok(maxY(mainOf(derived.bun)) <= maxY(mediumMain) + 0.2 && maxY(derived.bun.find((p) => /^GenHair/.test(p.material))) > 1.6, '丸子头应在头顶后部');
  // GenHair 颜色：非白 tint 采用目标发色；白 tint 回退自然发色（不是纯白）
  const bunPart = derived.bun.find((p) => /^GenHair/.test(p.material));
  ok(Array.isArray(bunPart.color) && bunPart.color[0] > 0.4 && bunPart.color[2] < bunPart.color[0], 'bun 发髻应带目标发色（brown），实际 ' + JSON.stringify(bunPart.color));
  const whiteBun = deriveActorHairParts(hair.parts, 'bun', { hair: '#ffffff' }).find((p) => /^GenHair/.test(p.material));
  ok(whiteBun.color[0] < 0.6 && whiteBun.color[0] > 0.1, '白 tint 时发髻应回退自然发色而非纯白：' + JSON.stringify(whiteBun.color));
  // 输入未被修改
  let same = hairPart.positions.length === srcPos.length; for (let i = 0; same && i < srcPos.length; i++) if (hairPart.positions[i] !== srcPos[i]) same = false;
  ok(same && hairPart.indices.length === srcIdxLen, 'deriveActorHairParts 不得修改输入头发 part');
  ok(browPart && derived.short.find((p) => p.material === 'VitBrowCardsMat') === browPart, '眉毛 part 应原样复用');
  // 未知发型回退 medium
  ok(JSON.stringify(deriveActorHairParts(hair.parts, 'dragonHorn', {})[0].indices) === JSON.stringify(derived.medium[0].indices), '未知发型应回退 medium');
}

// ---- 2) 程序化服装：半裙 + 连衣裙（新增几何，非换色） ----
{
  const pants = buildActorGarmentParts({ bottom: 'pants', top: 'tee' }, { top: '#3a6a8a', bottom: '#22262b' });
  eq(pants.length, 0, '普通长裤不应生成叠层服装');
  const skirt = buildActorGarmentParts({ bottom: 'skirt', top: 'tee' }, { top: '#3a6a8a', bottom: '#7a2f38' });
  eq(skirt.length, 1, '半裙应生成 1 个服装 part');
  const sp = skirt[0];
  ok(/^GenFabric/.test(sp.material) && sp.name === 'GenSkirt', '半裙 part 名/材质不符：' + sp.name + '/' + sp.material);
  ok(validGeo(sp), '半裙几何非法');
  let sMinY = Infinity, sMaxY = -Infinity, sMaxX = -Infinity;
  for (let i = 0; i < sp.positions.length; i += 3) { const x = sp.positions[i], y = sp.positions[i + 1]; if (y < sMinY) sMinY = y; if (y > sMaxY) sMaxY = y; if (Math.abs(x) > sMaxX) sMaxX = Math.abs(x); }
  ok(sMinY > 0.35 && sMinY < 0.65 && sMaxY > 0.95 && sMaxY < 1.08, '半裙长度范围应覆盖腰到膝（' + sMinY.toFixed(2) + '..' + sMaxY.toFixed(2) + '）');
  ok(sMaxX > 0.25, '半裙下摆应呈 A 字展开（' + sMaxX.toFixed(2) + '）');
  ok(Array.isArray(sp.color) && sp.color[2] < sp.color[0], '半裙颜色应取 bottom tint（红系）实际 ' + JSON.stringify(sp.color));
  const dress = buildActorGarmentParts({ dress: 'dress_a', top: 'coat', bottom: 'pants' }, { top: '#2e6b4f', bottom: '#22262b' });
  eq(dress.length, 1, '连衣裙应生成 1 个服装 part');
  ok(/^GenFabric/.test(dress[0].material) && dress[0].name === 'GenDress', '连衣裙 part 名/材质不符');
  ok(validGeo(dress[0]), '连衣裙几何非法');
  let dMaxY = -Infinity, dMinY = Infinity;
  for (let i = 1; i < dress[0].positions.length; i += 3) { const y = dress[0].positions[i]; if (y > dMaxY) dMaxY = y; if (y < dMinY) dMinY = y; }
  ok(dMaxY > 1.32 && dMinY < 0.65, '连衣裙应从胸口覆盖到膝上（' + dMinY.toFixed(2) + '..' + dMaxY.toFixed(2) + '）');
  ok(dress[0].color[1] > dress[0].color[0] && dress[0].color[1] > dress[0].color[2], '连衣裙颜色应取 top tint（绿系）实际 ' + JSON.stringify(dress[0].color));
  ok(JSON.stringify(buildActorGarmentParts({ bottom: 'skirt' }, { bottom: '#7a2f38' })) === JSON.stringify(buildActorGarmentParts({ bottom: 'skirt' }, { bottom: '#7a2f38' })), '服装生成应确定可复现');
}

// ---- 3) 程序化首饰：耳环/项链/眼镜/头冠 ----
{
  eq(ACCESSORY_KINDS.join(','), 'earrings,necklace,glasses,crown', 'ACCESSORY_KINDS 清单不符');
  const all = buildActorAccessoryParts([
    { kind: 'earrings', color: '#f2d27a', gem: '#6fd6ff', size: 1 },
    { kind: 'necklace', color: '#e6e6ee', gem: '#ff6688', size: 1 },
    { kind: 'glasses', color: '#333333', gem: '#6fd6ff', size: 1 },
    { kind: 'crown', color: '#f2d27a', gem: '#6fd6ff', size: 1 },
  ]);
  ok(all.length >= 4, '四类首饰应生成多个几何 part（实际 ' + all.length + '）');
  for (const p of all) {
    ok(/^Gen(Metal|Gem)_/.test(p.material), '首饰材质应为唯一化 GenMetal_/GenGem_：' + p.material);
    ok(validGeo(p), '首饰几何非法：' + p.name);
    ok(Array.isArray(p.color) && p.color.length === 3 && p.color.every((v) => v >= 0 && v <= 1), '首饰 part 应带 0..1 颜色：' + p.name);
  }
  const names = all.map((p) => p.name);
  for (const key of ['earring', 'necklace', 'glasses', 'crown']) ok(names.some((n) => n.toLowerCase().includes(key)), '缺首饰几何：' + key);
  const ear = all.filter((p) => /earring/i.test(p.name));
  ok(ear.length >= 2 && Math.abs(ear[0].color[0] - 0.95) < 0.06, '耳环应有左右两件金属几何并带金色');
  const only = (kind, n = 1) => buildActorAccessoryParts(Array.from({ length: n }, () => ({ kind, color: '#f2d27a', gem: '#6fd6ff', size: 1 })));
  const oneEar = only('earrings'), twoEar = only('earrings', 2);
  ok(twoEar.length > oneEar.length, '两条耳环应比一条生成更多 part');
  ok(buildActorAccessoryParts([{ kind: 'hat' }]).length === 0, '未知首饰 kind 应忽略');
  ok(JSON.stringify(only('crown')) === JSON.stringify(only('crown')), '首饰生成应确定可复现');
  // 尺寸参数应影响几何体量
  const big = buildActorAccessoryParts([{ kind: 'necklace', color: '#f2d27a', size: 1.6 }]);
  const small = buildActorAccessoryParts([{ kind: 'necklace', color: '#f2d27a', size: 0.6 }]);
  const area = (ps) => { let mnx = 1e9, mxx = -1e9; for (const p of ps) for (let i = 0; i < p.positions.length; i += 3) { mnx = Math.min(mnx, p.positions[i]); mxx = Math.max(mxx, p.positions[i]); } return mxx - mnx; };
  ok(area(big) > area(small), '首饰 size 应影响尺寸');
  // 材质分组 / PBR
  eq(actorMaterialGroup('GenMetal_f2d27a'), 'metal', 'GenMetal 分组');
  eq(actorMaterialGroup('GenGem_6fd6ff'), 'gem', 'GenGem 分组');
  eq(actorMaterialGroup('GenHair_8a5a2b'), 'hair', 'GenHair 分组');
  eq(actorMaterialGroup('GenFabric_7a2f38'), 'cloth', 'GenFabric 分组');
  const m = actorPbrMaterial('model3d', 'GenMetal_f2d27a');
  ok(m.metallicFactor > 0.5 && m.roughnessFactor < 0.5, 'GenMetal 应为金属 PBR：' + JSON.stringify(m));
  ok(actorPbrMaterial('live', 'GenFabric_7a2f38').alphaMode === 'OPAQUE', 'GenFabric 应为不透明 PBR 布料');
}

// ---- 4) actor-spec：首饰描述符保留 + 旧 attach 兼容 ----
{
  const n = normalizeActorSpec({ base: 'vitruvian', hair: { style: 'ponytail', color: '#8a5a2b' }, outfit: { top: 'coat', bottom: 'skirt' }, accessories: [
    { kind: 'earrings', color: '#F2D27A', gem: '#6fd6ff', size: 9 },
    { kind: 'bogus' },
    { partId: 'legacy', attach: { to: 'c1', bone: 'Head' } },
  ] });
  ok(n.accessories.length === 2, 'v2 spec 应保留合法首饰描述符并丢弃未知 kind（实际 ' + JSON.stringify(n.accessories) + '）');
  ok(n.accessories[0].kind === 'earrings' && n.accessories[0].color === '#f2d27a' && n.accessories[0].size === 1.6 && n.accessories[0].gem === '#6fd6ff', '首饰描述符应规范 hex/clamp size：' + JSON.stringify(n.accessories[0]));
  ok(n.accessories[1].attach && n.accessories[1].attach.bone === 'Head', '旧 attach 配饰应保持兼容');
  eq(n.hair.style, 'ponytail', 'v2 应保留 hair.style');
  eq(n.outfit.bottom, 'skirt', 'v2 应保留 outfit.bottom=skirt');
  const ov = sanitizeStyleOverride({ accessories: [{ kind: 'crown', color: '#ffffff', gem: '#abcdef', size: 1.2 }] });
  ok(ov.accessories.length === 1 && ov.accessories[0].kind === 'crown', '造型覆盖应保留首饰描述符');
}

// ---- 5) 客户端接线 ----
{
  const client = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  for (const s of ["'data-role': 'actor-hair-style'", "'data-role': 'actor-outfit-preset'", "'data-role': 'actor-accessory-preset'", "'data-role': 'actor-options-access'", 'deriveActorHairParts', 'buildActorGarmentParts', 'buildActorAccessoryParts', 'materialColors']) {
    ok(client.includes(s), 'client 缺接线：' + s);
  }
  ok(/function actorPartsForSpec\(/.test(client), 'client 缺 actorPartsForSpec（按 spec 派生发型/服装/首饰）');
  ok(/hairStyle/.test(client) && /outfit\.dress/.test(client), 'client 应处理发型与礼服隐藏规则');
}

if (errs.length) {
  console.error('✘ actor creator 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor creator（8 发型 / 半裙连衣裙 / 4 首饰 / spec 规范 / 客户端接线）通过');
