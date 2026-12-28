#!/usr/bin/env node
// 正式回归：高精度演员（内置 Game-ready GLB + three.js 查看器）。
// 覆盖：打包产物的纯函数（风格归一/ARKit morph 映射/三风格后处理调色）、
//       Host 内置资产包读取与安全路由接线、Client 高精度基底接线、actor-spec 保留 base=high:*。
// 运行：node scripts/test-actor-high.mjs；退出码 0=通过。
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeActorSpec, describeActorSpec } from '../actor-spec.js';
import { hfNormalizeStyle, hfMorphWeights, hfGradeImageData, HF_MORPH_MAP, HF_STYLE_IDS, inspectHighGlb } from '../assets/actors/actor-high.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => ok(String(a) === String(b), m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）');

// ---- 1) 打包产物存在 + 纯函数 ----
{
  ok(existsSync(path.join(ROOT, 'assets/actors/actor-high.js')), '缺打包后的高精度查看器 assets/actors/actor-high.js');
  ok(statSync(path.join(ROOT, 'assets/actors/actor-high.js')).size > 200000, '高精度查看器包过小（three.js 未打入）');
  eq(HF_STYLE_IDS.join(','), 'live,model3d,anime2d', '风格 id 集不符');
  eq(hfNormalizeStyle('3d'), 'model3d', '3d 风格别名');
  eq(hfNormalizeStyle('anime'), 'anime2d', 'anime 风格别名');
  eq(hfNormalizeStyle('xx'), 'live', '未知风格回退 live');
  const w = hfMorphWeights({ Happy: 1, Jaw_Lower: 0.5, Angry: 2, Unknown: 1, Eyes_Closed_Max: 0.4 });
  ok(Math.abs(w.mouthSmileLeft - 1) < 1e-6 && Math.abs(w.mouthSmileRight - 1) < 1e-6, 'Happy 应映射嘴角上扬左右');
  ok(Math.abs(w.jawOpen - 0.5) < 1e-6, 'Jaw_Lower 应映射 jawOpen=0.5，实际 ' + w.jawOpen);
  ok(Math.abs(w.browDownLeft - 1) < 1e-6 && Math.abs(w.eyeBlinkLeft - 0.4) < 1e-6, 'Angry/Eyes_Closed_Max 映射');
  ok(!('Unknown' in w), '未知 morph 不产生 ARKit 键');
  eq(Object.keys(HF_MORPH_MAP).length >= 20, true, 'HF_MORPH_MAP 应覆盖现有人脸 morph 集');
  ok(Object.values(HF_MORPH_MAP).every((m) => Object.values(m).every((v) => v > 0 && v <= 1.5)), 'HF_MORPH_MAP 权重范围非法');
}

// ---- 2) 三风格后处理（同模型 PBR 渲染结果 → live/model3d/anime2d） ----
{
  const W = 16, H = 16, src = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const inside = x >= 4 && x < 12 && y >= 3 && y < 13;
    if (!inside) { src[i] = src[i + 1] = src[i + 2] = 0; src[i + 3] = 0; continue; }
    const band = y < 6 ? 0.82 : y < 10 ? 0.55 : 0.3;
    src[i] = Math.round((0.85 * band + 0.08) * 255); src[i + 1] = Math.round((0.55 * band + 0.05) * 255); src[i + 2] = Math.round((0.38 * band + 0.03) * 255); src[i + 3] = 255;
  }
  const copy = Uint8ClampedArray.from(src);
  const live = hfGradeImageData(src, W, H, 'live');
  ok(live === src, 'live 风格应原样返回（不重复调色）');
  const m3 = hfGradeImageData(src, W, H, 'model3d');
  const an = hfGradeImageData(src, W, H, 'anime2d');
  eq(m3.length, src.length, 'model3d 输出长度');
  eq(an.length, src.length, 'anime2d 输出长度');
  ok(src.every((v, i) => v === copy[i]), '调色不得修改输入像素');
  ok(m3.join() !== src.join(), 'model3d 应产生风格化变化');
  ok(an.join() !== src.join() && an.join() !== m3.join(), 'anime2d 应不同于 live/model3d');
  eq(m3[4 * (5 * W + 8) + 3], 255, 'model3d 不透明像素 alpha 保留');
  eq(m3[3], 0, 'model3d 透明背景 alpha 保留 0');
  eq(an[3], 0, 'anime2d 透明背景 alpha 保留 0');
  // anime2d 轮廓：边界内侧像素应被墨线压暗
  const insideEdge = 4 * (8 * W + 4), far = 4 * (8 * W + 8);
  const lumaAt = (buf, i) => 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
  ok(lumaAt(an, insideEdge) < lumaAt(src, insideEdge) - 15, 'anime2d 轮廓边缘应被墨线压暗');
  ok(Math.abs(lumaAt(an, far) - lumaAt(src, far)) > 1, 'anime2d 内部色阶应重映射');
}

// ---- 3) actor-spec 保留 base=high:* ----
{
  const n = normalizeActorSpec({ base: 'high:dsh-cast-01', height: 1.72, morphs: { Happy: 0.6 }, colors: { hair: '#6b4a33' } });
  eq(n.base, 'high:dsh-cast-01', 'normalizeActorSpec 应保留 high: 前缀基底');
  eq(n.height, 1.72, '高精度基底演员仍可调身高');
  ok(/身高/.test(describeActorSpec(n)), '高精度基底摘要仍可描述');
}

// ---- 4) Host / Client 接线 ----
{
  const host = readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  for (const s of ['builtin-actors', 'readActorPackAt', 'actorHighStatus', '/api/actor-high-asset']) {
    ok(host.includes(s), 'Host 缺高精度资产接线：' + s);
  }
  ok(/pack\.pack\.files\.includes\(rel\)/.test(host), 'Host 高精度路由必须只允许 manifest 声明文件');
  ok(/rel\.includes\('\.\.'\)/.test(host) || /actorHighSafeRel/.test(host), 'Host 高精度路由应有路径穿越防护');
  ok(!/actorHighStatus[\s\S]{0,400}\bdir\b\s*:/.test(host), 'actorHighStatus 不应向客户端暴露本地目录路径');
  const client = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  for (const s of ['HighActorPreview', 'actorHighShot', 'actorHighIdOf', 'loadHighActorPack', 'actor-high.js', 'actor-high-asset?rel=', "'data-role': 'actor-high-base'", 'actorHighStatus', "base: 'high:'", '高精度模型加载中']) {
    ok(client.includes(s), 'Client 缺高精度接线：' + s);
  }
  ok(/highActor\s*\?\s*h\(HighActorPreview/.test(client), 'ActorEditor 在高精度基底时应渲染 HighActorPreview');
  for (const s of ['dsh-cast-01', 'highActorFromId', 'actor-high-missing']) {
    ok(client.includes(s), '内置高精度模型接线缺失：' + s);
  }
  ok(!client.includes('actor-low-base'), '编辑器不应显示已移除的轻量基底按钮');
  const highExport = client.slice(client.indexOf('const exportPbrGlb ='), client.indexOf('const pack = await loadActorPack()', client.indexOf('const exportPbrGlb =')));
  ok(/viewer\.current\.setSpec\(actorRenderSpec\(draft\)\)[\s\S]*await viewer\.current\.exportGlb\(nm\)/.test(highExport),
    '高精度导出前必须将当前编辑草稿送给渲染器，并调用它的 GLB 导出函数');
  ok(!/highAssetUrl\(highActor\.file\)/.test(highExport), '高精度导出不能回退到下载未编辑的原始 GLB');
  ok(/if \(highActor\) \{[\s\S]{0,500}actorHighShot\(highActor, sp/.test(client), '高精度模式参考帧应来自高精度 viewer');
}

// ---- 5) 插件必须随附真实的高精度模型和清单 ----
{
  const dir = path.join(ROOT, 'builtin-actors');
  const manifest = path.join(dir, 'manifest.json');
  ok(lstatSync(dir).isDirectory() && lstatSync(manifest).isFile(), '内置演员目录与清单不能是链接');
  const m = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
  ok(m.version === 1 && Array.isArray(m.actors) && m.actors.length >= 1, '内置高精度资产包 manifest 非法');
  ok(m.actors.some(a => a.id === 'dsh-cast-01' && a.file === 'dsh-cast-01.glb'), '内置清单缺少 DSH Cast 01 模型');
  for (const a of m.actors) {
    const f = path.join(dir, a.file);
    const st = lstatSync(f);
    ok(st.isFile() && st.size > 1024 * 1024, '内置高精度模型必须是完整文件：' + a.file);
    if (a.id !== 'dsh-cast-01' || a.file !== 'dsh-cast-01.glb' || !st.isFile()) continue;
    eq(a.label, 'DSH Cast 01 · 高精度', '内置模型标签不符');
    const bytes = readFileSync(f);
    eq(bytes.length, a.bytes, '模型大小与清单不一致');
    for (const algorithm of ['sha256', 'md5']) {
      eq(createHash(algorithm).update(bytes).digest('hex'), a[algorithm], algorithm + ' 与清单不一致');
    }
    const { json } = inspectHighGlb(bytes.buffer);
    const scene = json.scenes[json.scene ?? 0];
    eq(scene.name, 'DSH Cast 01', '内置模型场景名不符');
    ok(scene.nodes.some(i => json.nodes[i]?.name === 'DSH Cast 01'), '内置模型根节点名不符');
    const surface = json.meshes.find(m => m.primitives.some(p => /Character surface/.test(json.materials[p.material]?.name || '')));
    const targets = surface?.extras?.targetNames || [];
    eq(targets.length, a.shapes, 'DSH Cast 01 实际形态键数与清单不一致');
    eq(json.skins[0].joints.length, a.bones, 'DSH Cast 01 实际骨骼数与清单不一致');
    eq(json.images.length, a.textures, 'DSH Cast 01 内嵌贴图数与清单不一致');
    ok([...json.images, ...json.buffers].every(item => !item.uri || item.uri.startsWith('data:')), 'DSH Cast 01 模型不能依赖外部贴图或缓冲区');
    const mapped = Object.values(HF_MORPH_MAP).flatMap(Object.keys);
    ok(mapped.every(k => targets.includes(k)), '预设表情引用了 DSH Cast 01 缺失的形态键');
    const morphs = Object.fromEntries([...targets, ...Object.keys(HF_MORPH_MAP)].map(k => [k, .5]));
    eq(Object.keys(normalizeActorSpec({ base: 'high:dsh-cast-01', morphs }).morphs).length, Object.keys(morphs).length,
      '保存时不能截断已有表情与 ARKit 混合通道');
  }
  console.log('  · 已检查 builtin-actors 内置高精度演员（' + m.actors.length + ' 个模型）');
}

if (errs.length) {
  console.error('✘ actor-high 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-high（three.js 查看器纯函数 / ARKit 映射 / 三风格 / Host+Client 接线）通过');
