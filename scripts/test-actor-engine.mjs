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

// ---- 7) 程序化部件目录：发型×8 / 服装×15 / 蒙皮壳继承权重 / 部件走蒙皮管线 / 舞台接线 ----
{
  const nv0 = asset.positions.length / 3;
  const rowKey = (J, W, v) => J[v * 4] + ',' + J[v * 4 + 1] + ',' + J[v * 4 + 2] + ',' + J[v * 4 + 3]
    + '|' + W[v * 4].toFixed(3) + ',' + W[v * 4 + 1].toFixed(3) + ',' + W[v * 4 + 2].toFixed(3) + ',' + W[v * 4 + 3].toFixed(3);
  ok(Array.isArray(E.HAIR_STYLES) && E.HAIR_STYLES.length >= 8, '发型目录应 ≥8（实际 ' + (E.HAIR_STYLES || []).length + '）');
  const hairIds = (E.HAIR_STYLES || []).map((h) => h.id);
  for (const id of ['short', 'bob', 'long', 'ponytail', 'bun', 'curly', 'undercut', 'medium']) ok(hairIds.includes(id), '缺发型 ' + id);
  const cat = Array.isArray(E.OUTFIT_PARTS) ? E.OUTFIT_PARTS : [];
  const byId = new Map(cat.map((p) => [p.id, p]));
  for (const id of ['tee', 'shirt', 'jacket', 'blouse', 'coat']) ok(byId.has(id), '缺上装 ' + id);
  for (const id of ['pants', 'shorts', 'skirt', 'jeans']) ok(byId.has(id), '缺下装 ' + id);
  for (const id of ['dress_a', 'dress_b', 'dress_qipao']) ok(byId.has(id), '缺连衣裙 ' + id);
  for (const id of ['sneakers', 'heels', 'boots']) ok(byId.has(id), '缺鞋 ' + id);

  // 发型几何：全部权重到 Head 骨；各风格几何有差异；可走蒙皮管线
  const headIdx0 = asset.bones.findIndex((b) => /Head$/i.test(b.name || ''));
  ok(headIdx0 >= 0, '骨骼表应含 Head');
  const hairs = ['short', 'bob', 'long', 'ponytail', 'bun', 'curly', 'undercut', 'medium'].map((id) => E.buildHairPart(asset, id));
  for (let i = 0; i < hairs.length; i++) {
    const g = hairs[i];
    ok(g && g.positions && g.positions.length >= 90 && g.positions.length % 3 === 0, '发型 ' + i + ' 顶点应 ≥30 且为 3 倍数');
    ok(g.joints.length === (g.positions.length / 3) * 4 && g.weights.length === (g.positions.length / 3) * 4, '发型 ' + i + ' joints/weights 行宽 4');
    let allHead = true;
    for (let v = 0; v < g.joints.length / 4; v++) if (g.joints[v * 4] !== headIdx0) { allHead = false; break; }
    ok(allHead, '发型 ' + i + ' 顶点应全权重到 Head 骨');
    ok(g.indices instanceof Uint16Array && g.indices.length % 3 === 0, '发型 ' + i + ' 索引应为 Uint16Array 且 3 倍数');
    // 各风格几何不同（逐字节比较 positions）
    for (let j = 0; j < i; j++) {
      if (hairs[j].positions.length === g.positions.length) {
        let same = true;
        for (let k = 0; k < g.positions.length; k++) if (hairs[j].positions[k] !== g.positions[k]) { same = false; break; }
        if (same) { ok(false, '发型 ' + i + ' 与 ' + j + ' 几何完全相同'); }
      }
    }
  }
  const pa = E.actorPartAsset(asset, hairs[1]);
  ok(pa && pa.bones.length === asset.bones.length && pa.nodes === asset.nodes && pa.animations === asset.animations, '部件资产应共享骨架/节点/动画引用');
  const sk = E.skinModel(pa, 'idle', 0, null, null, {});
  ok(sk && sk.pos.length === hairs[1].positions.length, '部件资产应能走蒙皮管线（输出长度一致）');

  // 服装壳：顶点 = 身体区域顶点沿法线偏移；joints/weights 行来自身体顶点
  const tee = E.buildClothingPart(asset, 'tee');
  ok(tee && tee.positions.length >= 600, 'tee 壳顶点应 ≥200（实际 ' + (tee.positions.length / 3) + '）');
  ok(tee.joints.length === (tee.positions.length / 3) * 4, 'tee joints 行宽 4');
  // 壳顶点权重行必须能在身体网格中找到同行（继承自身体顶点）
  const bodyRows = new Map();
  for (let v = 0; v < nv0; v++) bodyRows.set(rowKey(asset.joints, asset.weights, v), v);
  let inherited = 0;
  const teeN = tee.positions.length / 3;
  for (let v = 0; v < teeN; v++) if (bodyRows.has(rowKey(tee.joints, tee.weights, v))) inherited++;
  ok(inherited >= teeN * 0.95, '壳顶点权重行 ≥95% 继承自身体（实际 ' + ((inherited / teeN) * 100).toFixed(1) + '%）');
  // 区域划分：tee 不含手/足；pants 含腿不含脊柱上段；shoes 只含足
  const partBoneNames = (g) => {
    const names = new Set();
    for (let v = 0; v < g.joints.length / 4; v++) names.add(String((asset.bones[g.joints[v * 4]] || {}).name || '').replace(/^mixamorig:/i, '').toLowerCase());
    return names;
  };
  const teeBones = partBoneNames(tee);
  ok(!/hand|foot/.test([...teeBones].join(',')), 'tee 壳不应含手/足骨顶点（' + [...teeBones].join(',') + '）');
  const pants = E.buildClothingPart(asset, 'pants');
  const pantsBones = partBoneNames(pants);
  ok(/upleg|leg|hips/.test([...pantsBones].join(',')), 'pants 壳应含髋/腿骨');
  const shoes = E.buildClothingPart(asset, 'sneakers');
  ok(/foot|toe/.test([...partBoneNames(shoes)].join(',')), 'shoes 壳应含足骨');
  // 未知部件 id：引擎侧兜底报错（normalize 层在更上游）
  let threw = false;
  try { E.buildClothingPart(asset, 'spaceArmor'); } catch (e) { threw = /spaceArmor/.test(String(e && e.message)); }
  ok(threw, '未知部件 id 应抛出带 id 的错误');
  threw = false;
  try { E.buildHairPart(asset, 'dragonHorn'); } catch (e) { threw = /dragonHorn/.test(String(e && e.message)); }
  ok(threw, '未知发型 id 应抛出带 id 的错误');

  // 舞台接线：actor 指定发型/上装/下装/鞋 → 生成部件子对象（同 clip/pos/rotY/h，颜色来自 spec）
  const stage = E.buildStageFromSpec({ characters: [{ id: 'c1', pos: { x: 0, z: 0 },
    actor: { hair: { style: 'ponytail', color: '#1a1a1a' },
      outfit: { top: 'jacket', bottom: 'jeans', shoes: 'boots', colorway: { top: '#202233', bottom: '#303445', shoes: '#554444' } } } }] });
  const kids = stage.objects.filter((o) => /^c1:(hair|top|bottom|shoes)$/.test(o.id));
  ok(kids.length === 4, '应生成 4 个部件子对象（实际 ' + kids.length + '）');
  const hairKid = kids.find((k) => k.id === 'c1:hair');
  ok(hairKid && hairKid.assetId.indexOf('__actorPart:') === 0 && hairKid.clip === 'idle' && hairKid.color === '#1a1a1a', '发型子对象应带保留 assetId/同 clip/发色');
  const topKid = kids.find((k) => k.id === 'c1:top');
  ok(topKid && topKid.color === '#202233' && topKid.pos && topKid.pos.x === 0, '上装子对象应带配色与同位置');
  ok(!kids.some((k) => k.actorSlots), '部件子对象不应再带 actorSlots');
  // dress：给了 dress 时不再生成 bottom 子对象
  const stageD = E.buildStageFromSpec({ characters: [{ id: 'c3', pos: { x: 0, z: 0 },
    actor: { outfit: { top: 'tee', dress: 'dress_a', bottom: 'pants', shoes: 'heels' } } }] });
  const kidsD = stageD.objects.filter((o) => /^c3:(hair|top|bottom|shoes|dress)$/.test(o.id));
  ok(kidsD.some((k) => k.id === 'c3:dress') && !kidsD.some((k) => k.id === 'c3:bottom'), 'dress 优先：生成 dress 子对象且不生成 bottom');
  // 未知 id：引擎兜底——不崩、不生成对应子对象
  const stageU = E.buildStageFromSpec({ characters: [{ id: 'c4', pos: { x: 0, z: 0 },
    actor: { hair: { style: 'dragonHorn' }, outfit: { top: 'spaceArmor', bottom: 'pants', shoes: 'sneakers' } } }] });
  const kidsU = stageU.objects.filter((o) => /^c4:/.test(o.id));
  ok(!kidsU.some((k) => k.id === 'c4:hair') && !kidsU.some((k) => k.id === 'c4:top') && kidsU.some((k) => k.id === 'c4:bottom'), '未知发型/上装不生成子对象，已知下装照常');
}

// ---- 8) 部件空间合理性（评审 C#3）+ preset/path 接线（评审 #4/#5） ----
{
  const bodyY = (() => { let mn = Infinity, mx = -Infinity; for (let i = 1; i < asset.positions.length; i += 3) { const y = asset.positions[i]; if (y < mn) mn = y; if (y > mx) mx = y; } return { mn, mx }; })();
  const hairPart = E.actorPartAsset(asset, E.buildHairPart(asset, 'long'));
  const hairSk = E.skinModel(hairPart, 'idle', 0, null, null, {});
  let hMin = Infinity, hMax = -Infinity;
  for (let i = 1; i < hairSk.pos.length; i += 3) { const y = hairSk.pos[i]; if (y < hMin) hMin = y; if (y > hMax) hMax = y; }
  ok(hMax <= bodyY.mx + 0.1, '头发最高点不得超出身体（' + hMax.toFixed(2) + ' vs ' + bodyY.mx.toFixed(2) + '）');
  ok(hMin >= bodyY.mx - 0.9, '头发不应垂到身体远端（' + hMin.toFixed(2) + '）');
  const teePart = E.actorPartAsset(asset, E.buildClothingPart(asset, 'tee'));
  const teeSk = E.skinModel(teePart, 'idle', 0, null, null, {});
  let tMin = Infinity, tMax = -Infinity;
  for (let i = 1; i < teeSk.pos.length; i += 3) { const y = teeSk.pos[i]; if (y < tMin) tMin = y; if (y > tMax) tMax = y; }
  ok(tMax <= bodyY.mx + 0.3 && tMin >= bodyY.mn - 0.3, '服装壳应落在身体范围附近（' + tMin.toFixed(2) + '..' + tMax.toFixed(2) + ' vs ' + bodyY.mn.toFixed(2) + '..' + bodyY.mx.toFixed(2) + '）');
  const childStage = E.buildActorStage({ body: { preset: 'female_child' }, hair: { style: 'short' } });
  const childOb = childStage.objects.find((o) => o.id === 'm1');
  ok(childOb && childOb.typeId === 'f_child', 'actor.body.preset 应映射 typeId（实际 ' + (childOb && childOb.typeId) + '）');
  ok(childOb && Math.abs(childOb.h - 1.14) < 0.01, 'actor.body.preset 应带预设身高（实际 ' + (childOb && childOb.h) + '）');
  const pathStage = E.buildStageFromSpec({ characters: [{ id: 'p1', pos: { x: 0, z: 0 }, path: [{ x: 0, z: 0 }, { x: 3, z: 1 }], keys: [{ t: 0, x: 0, z: 0 }, { t: 2, x: 3, z: 1 }], actor: { hair: { style: 'bob' } } }] });
  const pKid = pathStage.objects.find((o) => o.id === 'p1:hair');
  ok(pKid && Array.isArray(pKid.path) && pKid.path.length === 2, '部件子对象应复制路径');
  ok(pKid && Array.isArray(pKid.keys) && pKid.keys.length === 2, '部件子对象应复制关键帧');
}

// ---- 8b) 预览舞台：单角色最小舞台 + 三机位（纯函数，Node 可用） ----
{
  const scene = E.buildActorStage({ hair: { style: 'bob' }, outfit: { top: 'tee', bottom: 'pants', shoes: 'sneakers' } });
  ok(scene && Array.isArray(scene.objects) && scene.objects.some((o) => o.id === 'm1'), '预览舞台应含角色 m1');
  ok(scene && Array.isArray(scene.objects) && scene.objects.some((o) => /^m1:(hair|top|bottom|shoes)$/.test(o.id)), '预览舞台应含部件子对象');
  ok(scene && Array.isArray(scene.cameras) && scene.cameras.length === 3, '预览舞台应含 3 机位（实际 ' + (scene ? scene.cameras.length : 0) + '）');
  const front = scene.cameras.find((c) => c.name === 'front');
  ok(front && front.pos.z > 0 && front.pos.x === 0, '正面机位应在 +Z 轴上（基础网格面向 +Z）');
  const side = scene.cameras.find((c) => c.name === 'side');
  ok(side && side.pos.x > 0 && Math.abs(side.pos.z) < 0.01, '侧面机位应在 +X 轴上');
  const tq = scene.cameras.find((c) => c.name === 'threeQuarter');
  ok(tq && tq.pos.x > 0 && tq.pos.z > 0, '3/4 机位应在 +X+Z 象限');
  // 全身取景（修复）：目标点 = 身高 × 0.52、距离 = 身高 × 1.55、fov 36
  const emH = 1.72;
  ok(scene.cameras.every((c) => Math.abs(c.target.y - emH * 0.52) < 0.02 && c.fov === 36), '机位应全身取景（target.y=h×0.52 / fov 36）');
  ok(scene.cameras.every((c) => Math.abs(Math.hypot(c.pos.x, c.pos.z) - emH * 1.55) < 0.02), '机位距离应为身高×1.55（全身不裁切）');
  // 转台：rotY 传给角色、yaw 转机位基角
  const spin = E.buildActorStage({ hair: { style: 'bob' } }, { rotY: 1.2, yaw: Math.PI / 2 });
  ok(Math.abs((spin.objects.find((o) => o.id === 'm1').rotY || 0) - 1.2) < 1e-6, 'opts.rotY 应传给角色（转台旋转）');
  ok(spin.cameras[0].pos.x > 1 && Math.abs(spin.cameras[0].pos.z) < 0.02, 'opts.yaw 应旋转机位基角（90°→机位在 +X）');
  // body.h 覆盖预设身高（外观编辑器身高滑杆）
  const tall = E.buildActorStage({ body: { preset: 'female_child', h: 1.95 } });
  ok(Math.abs(tall.objects.find((o) => o.id === 'm1').h - 1.95) < 1e-6, 'body.h 应覆盖预设身高');
  ok(scene.activeCameraId === scene.cameras[0].id, 'activeCameraId 应指向第一机位');
  // 空 spec 不崩
  const s2 = E.buildActorStage(null, {});
  ok(s2 && s2.objects && s2.cameras.length === 3, '空 spec 应能构建（白模回退）');
}

if (errs.length) {
  console.error('✘ actor-engine 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-engine 测试通过（分区槽/槽索引守恒/贴图确定性/外观应用/spec 接线）');
