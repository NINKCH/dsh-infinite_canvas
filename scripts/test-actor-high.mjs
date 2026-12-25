#!/usr/bin/env node
// 正式回归：高精度演员（Humanoit Game-ready GLB 本地外部资产包 + three.js 查看器）。
// 覆盖：打包产物的纯函数（风格归一/ARKit morph 映射/三风格后处理调色）、
//       Host 外部资产包读取与安全路由接线、Client 高精度基底接线、actor-spec 保留 base=high:*。
// 运行：node scripts/test-actor-high.mjs；退出码 0=通过。
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeActorSpec, describeActorSpec } from '../actor-spec.js';
import { hfNormalizeStyle, hfMorphWeights, hfGradeImageData, HF_MORPH_MAP, HF_STYLE_IDS } from '../assets/actors/actor-high.js';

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
  const n = normalizeActorSpec({ base: 'high:petite', height: 1.72, morphs: { Happy: 0.6 }, colors: { hair: '#6b4a33' } });
  eq(n.base, 'high:petite', 'normalizeActorSpec 应保留 high: 前缀基底');
  eq(n.height, 1.72, '高精度基底演员仍可调身高');
  ok(/身高/.test(describeActorSpec(n)), '高精度基底摘要仍可描述');
}

// ---- 4) Host / Client 接线 ----
{
  const host = readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  for (const s of ['actorHighPackRoots', 'actorHighPackRead', 'actorHighStatus', '/api/actor-high-asset', 'DSH_IC_ACTOR_HIGH_PACK', 'actorHighPackDir']) {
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
  for (const s of ['__default__', "n.base = 'low'", 'highActorFromId', 'actor-high-missing']) {
    ok(client.includes(s), '高精度默认/显式轻量回退接线缺失：' + s);
  }
  ok(/rawBase === 'vitruvian'/.test(client) && /!rawBase/.test(client), '旧演员（legacy/vitruvian）打开时应默认升级为高精度基底');
  ok(/if \(highActor\) \{[\s\S]{0,500}highAssetUrl\(highActor\.file\)/.test(client), '高精度模式导出 GLB 应下载原始 Game-ready PBR GLB');
  ok(/if \(highActor\) \{[\s\S]{0,500}actorHighShot\(highActor, sp/.test(client), '高精度模式参考帧应来自高精度 viewer');
}

// ---- 5) 本地资产包（存在才查，不强制 CI/他机存在） ----
{
  const packDirs = [
    process.env.DSH_IC_ACTOR_HIGH_PACK,
    'D:/HumanoitData/PluginPack/high-actors',
    path.join(process.env.HUMANOIT_PREVIEW_HOME || '', 'PluginPack', 'high-actors'),
  ].filter(Boolean);
  const found = packDirs.find((d) => existsSync(path.join(d, 'manifest.json')));
  if (found) {
    const m = JSON.parse(readFileSync(path.join(found, 'manifest.json'), 'utf8'));
    ok(m.version === 1 && Array.isArray(m.actors) && m.actors.length >= 1, '本地高精度资产包 manifest 非法');
    for (const a of m.actors) {
      const f = path.join(found, a.file);
      ok(existsSync(f) && statSync(f).size > 1024 * 1024, '本地高精度模型缺失或过小：' + a.file);
    }
    console.log('  · 已检测到本地高精度资产包：' + found + '（' + m.actors.length + ' 个模型）');
  } else {
    console.log('  · 未检测到本地高精度资产包（外部资产不随仓库分发；有包再启用高精度基底）');
  }
}

if (errs.length) {
  console.error('✘ actor-high 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-high（three.js 查看器纯函数 / ARKit 映射 / 三风格 / Host+Client 接线）通过');
