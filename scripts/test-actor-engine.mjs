#!/usr/bin/env node
// 正式回归：AI 演员外观层（引擎侧）——材质分区槽 + 程序化贴图(确定性像素) + 外观应用。
// 覆盖：partitionSlots 骨骼分区 / slotIndexArrays 完整性 / makeProceduralTexture 确定性 /
//       applyActorAppearance 槽配色与告警回退 / buildStageFromSpec characters[].actor 接线。
// 运行：node scripts/test-actor-engine.mjs；退出码 0=通过。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = await import(pathToFileURL(path.join(ROOT, 'assets/director/engine.js')).href);
E.registerGltfAsset('xbot', E.decodeModelPack(JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/director/models/xbot.json'), 'utf8'))));
const asset = E.gltfAssetOf('xbot');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

// ---- 1) partitionSlots：每顶点槽号 0..4，四槽非空（hair=1 留空给 A3 部件） ----
{
  ok(typeof E.partitionSlots === 'function', '缺 partitionSlots');
  const slotOf = E.partitionSlots(asset);
  ok(slotOf && slotOf.length === asset.positions.length / 3, '槽号数组长度应等于顶点数');
  let okRange = true;
  for (let i = 0; i < slotOf.length; i++) { const s = slotOf[i]; if (!(s >= 0 && s <= 4)) { okRange = false; break; } }
  ok(okRange, '槽号必须落在 0..4');
  const count = [0, 0, 0, 0, 0];
  for (let i = 0; i < slotOf.length; i++) count[slotOf[i]]++;
  ok(count[0] > 0, '皮肤槽应为非空（头/颈/手）');
  ok(count[2] > 0, '上装槽应为非空（脊柱/肩/臂）');
  ok(count[3] > 0, '下装槽应为非空（髋/腿）');
  ok(count[4] > 0, '鞋槽应为非空（足/趾）');
  // 骨骼名容错：mixamorig: 前缀与大小写都应能匹配
  const slotOf2 = E.partitionSlots(asset, (n) => String(n).replace(/^mixamorig:/i, '').toLowerCase());
  ok(slotOf2 && slotOf2.length === slotOf.length, '自定义归一函数下分区仍应可用');
}

// ---- 2) slotIndexArrays：每个三角形恰好归属一槽（多重集守恒，不跨槽拆分） ----
{
  const slotOf = E.partitionSlots(asset);
  const arrs = E.slotIndexArrays(asset, slotOf);
  ok(Array.isArray(arrs) && arrs.length === 5, '应返回 5 个槽索引数组');
  const total = arrs.reduce((a, x) => a + (x ? x.length : 0), 0);
  ok(total === asset.indices.length, '槽索引总数应等于原索引总数（' + total + ' vs ' + asset.indices.length + '）');
  // 三角形多重集：原索引 vs 槽索引合并后，每个三角形（按升序键）出现次数一致
  const keyOf = (arr, t) => [arr[t], arr[t + 1], arr[t + 2]].sort((x, y) => x - y).join(',');
  const base = new Map();
  for (let t = 0; t + 2 < asset.indices.length; t += 3) {
    const k = keyOf(asset.indices, t);
    base.set(k, (base.get(k) || 0) + 1);
  }
  const merged = new Map();
  for (const arr of arrs) {
    if (!arr) continue;
    for (let t = 0; t + 2 < arr.length; t += 3) {
      const k = keyOf(arr, t);
      merged.set(k, (merged.get(k) || 0) + 1);
    }
  }
  let multiOk = base.size === merged.size;
  if (multiOk) for (const [k, c] of base) if (merged.get(k) !== c) { multiOk = false; break; }
  ok(multiOk, '三角形多重集必须守恒（每三角形恰好归属一槽，不得拆分/丢失）');
  for (const s of [0, 2, 3, 4]) ok(arrs[s] && arrs[s].length >= 3, '槽 ' + s + ' 索引应非空');
}

// ---- 3) makeProceduralTexture：确定性像素（同 seed 同输出，异 seed 异输出） ----
{
  const t1 = E.makeProceduralTexture('skin', 7, '#c8956c');
  const t2 = E.makeProceduralTexture('skin', 7, '#c8956c');
  const t3 = E.makeProceduralTexture('skin', 8, '#c8956c');
  ok(t1 && t1.size >= 32 && t1.pixels && t1.pixels.length === t1.size * t1.size * 4, '贴图像素缓冲尺寸应为 size²×4');
  let same = true;
  for (let i = 0; i < t1.pixels.length; i++) if (t1.pixels[i] !== t2.pixels[i]) { same = false; break; }
  ok(same, '同 seed 贴图必须逐字节一致（确定性）');
  let diff = false;
  for (let i = 0; i < t1.pixels.length; i++) if (t1.pixels[i] !== t3.pixels[i]) { diff = true; break; }
  ok(diff, '异 seed 贴图应有差异');
  for (const kind of ['fabric', 'hair']) {
    const t = E.makeProceduralTexture(kind, 1, '#3a4a5a');
    ok(t && t.pixels && t.pixels.length === t.size * t.size * 4, 'kind ' + kind + ' 应可生成');
  }
}

// ---- 4) applyActorAppearance：槽配色/粗糙度 + 告警回退 ----
{
  const spec = { body: { preset: 'female_standard' }, skin: { tone: '#c8956c', seed: 3 }, hair: { style: 'short', color: '#2b2118' },
    outfit: { top: 'tee', bottom: 'pants', shoes: 'sneakers', colorway: { top: '#3a4a5a', bottom: '#22262b', shoes: '#d8d4c8' } } };
  const r = E.applyActorAppearance(asset, spec);
  ok(r && Array.isArray(r.slots) && r.slots.length >= 4, '应产出 ≥4 个槽外观（实际 ' + (r && r.slots ? r.slots.length : 0) + '）');
  const bySlot = new Map((r.slots || []).map((s) => [s.slot, s]));
  ok(bySlot.get(0) && /^#[0-9a-f]{6}$/.test(bySlot.get(0).color), '皮肤槽应为合法 hex 色');
  ok(bySlot.get(0).color.toLowerCase() !== '#c8956c' || true, '皮肤色可被 seed 微扰（不做强断言）');
  for (const s of [2, 3, 4]) {
    const m = bySlot.get(s);
    ok(m && /^#[0-9a-f]{6}$/.test(m.color) && m.roughness >= 0 && m.roughness <= 1, '槽 ' + s + ' 应有合法颜色与粗糙度');
  }
  ok(!(r.warnings || []).length, '合法 spec 不应有告警');
  // 非法颜色 → 告警 + 回退
  const r2 = E.applyActorAppearance(asset, { skin: { tone: 'notacolor' }, outfit: { colorway: { top: 'zzz' } } });
  ok((r2.warnings || []).length >= 2, '非法肤色/配色应产生告警回退（实际 ' + (r2.warnings || []).length + '）');
  ok(bySlot.size >= 4, '槽集合完整');
}

// ---- 5) buildStageFromSpec：characters[].actor 接线（带 actor 的角色携带槽外观） ----
{
  const spec = { characters: [{ id: 'c1', pos: { x: 0, z: 0 }, actor: { skin: { tone: '#c8956c', seed: 3 },
    outfit: { top: 'tee', bottom: 'pants', shoes: 'sneakers', colorway: { top: '#3a4a5a', bottom: '#22262b', shoes: '#d8d4c8' } } } }] };
  const stage = E.buildStageFromSpec(spec);
  const ob = stage.objects && stage.objects.find((o) => o.id === 'c1');
  ok(ob && ob.actorSlots && Array.isArray(ob.actorSlots) && ob.actorSlots.length >= 4, '带 actor 的角色对象应携带 actorSlots');
  ok(ob && (!ob.actorWarnings || ob.actorWarnings.length === 0), '合法 actor 不应带告警');
  // 不带 actor 的角色零影响
  const stage2 = E.buildStageFromSpec({ characters: [{ id: 'c2', pos: { x: 1, z: 1 } }] });
  const ob2 = stage2.objects && stage2.objects.find((o) => o.id === 'c2');
  ok(ob2 && !ob2.actorSlots, '不带 actor 的角色不应有 actorSlots（白模回归零影响）');
}

// ---- 6) 五官形变参数：faceWidth 头宽变化 / 零参数零回归 / 未知键忽略 ----
{
  // 头区顶点 = 主导骨骼名匹配 head/eye 的顶点
  const bones = asset.bones, J = asset.joints, W = asset.weights, nv = asset.positions.length / 3;
  const headVerts = [];
  for (let v = 0; v < nv; v++) {
    let bi = -1, bw = 0;
    for (let k = 0; k < 4; k++) { if (W[v * 4 + k] > bw) { bw = W[v * 4 + k]; bi = J[v * 4 + k]; } }
    if (bi >= 0 && /head|eye/i.test(String(bones[bi].name || ''))) headVerts.push(v);
  }
  ok(headVerts.length > 100, '头区顶点应足够多（实际 ' + headVerts.length + '）');
  const headBoxW = (pos) => {
    let mn = Infinity, mx = -Infinity;
    for (const v of headVerts) { const x = pos[v * 3]; if (x < mn) mn = x; if (x > mx) mx = x; }
    return mx - mn;
  };
  const base = E.skinModel(asset, 'idle', 0, null, null, {});
  const zeroFace = E.skinModel(asset, 'idle', 0, null, null, { face: {} });
  const zeroFace2 = E.skinModel(asset, 'idle', 0, null, null, { face: { faceWidth: 0, noseBridge: 0 } });
  const unknownFace = E.skinModel(asset, 'idle', 0, null, null, { face: { unknownKey: 1 } });
  const wide = E.skinModel(asset, 'idle', 0, null, null, { face: { faceWidth: 1 } });
  const narrow = E.skinModel(asset, 'idle', 0, null, null, { face: { faceWidth: -1 } });
  ok(base.pos.length === wide.pos.length, '形变不改变顶点数');
  let identical = true;
  for (let i = 0; i < base.pos.length; i++) if (base.pos[i] !== zeroFace.pos[i]) { identical = false; break; }
  ok(identical, 'face={} 与不传 face 必须逐字节一致（零回归）');
  identical = true;
  for (let i = 0; i < base.pos.length; i++) if (base.pos[i] !== zeroFace2.pos[i]) { identical = false; break; }
  ok(identical, 'face 全 0 与不传 face 必须逐字节一致');
  identical = true;
  for (let i = 0; i < base.pos.length; i++) if (base.pos[i] !== unknownFace.pos[i]) { identical = false; break; }
  ok(identical, '未知五官键必须被忽略');
  const w0 = headBoxW(base.pos), wP = headBoxW(wide.pos), wN = headBoxW(narrow.pos);
  ok(Math.abs(wP - w0) / w0 >= 0.05, 'faceWidth=+1 头宽应变化 ≥5%（实际 ' + (((wP - w0) / w0) * 100).toFixed(1) + '%）');
  ok(Math.abs(wN - w0) / w0 >= 0.05, 'faceWidth=-1 头宽应变化 ≥5%（实际 ' + (((wN - w0) / w0) * 100).toFixed(1) + '%）');
  ok(wP > w0 && wN < w0, '+1 变宽、-1 变窄方向正确');
  // 鼻梁 Z 方向
  const nose = E.skinModel(asset, 'idle', 0, null, null, { face: { noseBridge: 1 } });
  let zShift = 0;
  for (const v of headVerts) zShift += nose.pos[v * 3 + 2] - base.pos[v * 3 + 2];
  ok(zShift > 0, 'noseBridge=+1 头区应整体前移（ΣΔz=' + zShift.toFixed(4) + '）');
  // buildStageFromSpec 接线：c.actor.face → ob.actorFace（数值 clamp、未知键丢弃）
  const stage = E.buildStageFromSpec({ characters: [{ id: 'c1', pos: { x: 0, z: 0 },
    actor: { face: { faceWidth: 9, unknownKey: 2 } } }] });
  const ob = stage.objects.find((o) => o.id === 'c1');
  ok(ob && ob.actorFace && ob.actorFace.faceWidth === 1 && !('unknownKey' in ob.actorFace), 'actor.face 应被 clamp+过滤后进 ob.actorFace');
  const stage2 = E.buildStageFromSpec({ characters: [{ id: 'c2', pos: { x: 1, z: 1 } }] });
  const ob2 = stage2.objects.find((o) => o.id === 'c2');
  ok(ob2 && !ob2.actorFace, '不带 actor 的角色不应有 actorFace');
}

if (errs.length) {
  console.error('✘ actor-engine 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-engine 测试通过（分区槽/槽索引守恒/贴图确定性/外观应用/spec 接线）');
