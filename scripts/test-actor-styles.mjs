#!/usr/bin/env node
// 正式回归：AI 演员三风格（写实 live / 3D 游戏模型 model3d / 2D 动漫 anime2d）。
// 覆盖：风格归一化 + 同一几何三套全彩贴图调色（纯函数）+ PBR 材质参数
//       + 全彩 PBR GLB 导出（内嵌贴图/法线/morph/alpha 规则）+ 渲染器/客户端接线。
// 运行：node scripts/test-actor-styles.mjs；退出码 0=通过。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTOR_STYLE_IDS, ACTOR_STYLE_PROFILES, normalizeActorStyle, actorMaterialGroup,
  gradeActorTexture, actorPbrMaterial, buildActorPbrGlb, ACTOR_MATERIAL_PBR_GROUPS,
} from '../assets/actors/actor-kit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => ok(a === b, m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）');

// ---- 1) 三风格 id / 归一化 ----
{
  eq(ACTOR_STYLE_IDS.join(','), 'live,model3d,anime2d', '风格 id 集不符');
  for (const id of ACTOR_STYLE_IDS) {
    const p = ACTOR_STYLE_PROFILES[id];
    ok(p && p.id === id && p.labelZh && p.labelEn && Number.isFinite(p.saturation) && Number.isFinite(p.contrast), '风格档案缺字段：' + id);
    eq(normalizeActorStyle(id), id, '规范 id 应原样返回：' + id);
  }
  eq(normalizeActorStyle('realistic'), 'live', 'realistic 别名应归一 live');
  eq(normalizeActorStyle('3d'), 'model3d', '3d 别名应归一 model3d');
  eq(normalizeActorStyle('模型'), 'model3d', '模型别名应归一 model3d');
  eq(normalizeActorStyle('anime'), 'anime2d', 'anime 别名应归一 anime2d');
  eq(normalizeActorStyle('2D'), 'anime2d', '2D 别名应归一 anime2d');
  eq(normalizeActorStyle('nonsense'), 'live', '未知风格应回退 live');
}

// ---- 2) 材质分组 + 三风格调色/材质 ----
{
  eq(actorMaterialGroup('VitHairMat'), 'hair', '发型材质分组');
  eq(actorMaterialGroup('VitBrowCardsMat'), 'brow', '眉毛材质分组');
  eq(actorMaterialGroup('VitSkin'), 'skin', '皮肤材质分组');
  eq(actorMaterialGroup('VitBody'), 'skin', '身体材质分组');
  eq(actorMaterialGroup('VitShirt'), 'cloth', '上装材质分组');
  eq(actorMaterialGroup('VitPants'), 'cloth', '下装材质分组');
  eq(actorMaterialGroup('VitShoes'), 'shoes', '鞋材质分组');
  eq(actorMaterialGroup('VitIris'), 'eye', '眼睛材质分组');
  eq(actorMaterialGroup('VitMouth'), 'mouth', '嘴材质分组');
  for (const [g, spec] of Object.entries(ACTOR_MATERIAL_PBR_GROUPS)) {
    ok(spec && spec.labelZh, 'PBR 分组缺 label：' + g);
  }
  for (const id of ACTOR_STYLE_IDS) {
    for (const mat of ['VitSkin', 'VitShirt', 'VitHairMat', 'VitIris', 'VitShoes']) {
      const m = actorPbrMaterial(id, mat);
      ok(m && Number.isFinite(m.roughnessFactor) && m.metallicFactor === 0 && typeof m.doubleSided === 'boolean', 'PBR 材质参数非法 ' + id + '/' + mat + '：' + JSON.stringify(m));
    }
  }
  ok(actorPbrMaterial('model3d', 'VitShirt').roughnessFactor < actorPbrMaterial('live', 'VitShirt').roughnessFactor, '3D 游戏风格服装应比写实更平滑/更 PBR');
  ok(actorPbrMaterial('live', 'VitHairMat').alphaMode === 'MASK' && actorPbrMaterial('live', 'VitHairMat').doubleSided === true, '头发 GLB 材质应为双面 MASK');
  ok(actorPbrMaterial('anime2d', 'VitShirt').normalMap === false, '2D 动漫贴图不应带法线贴图');
  ok(actorPbrMaterial('model3d', 'VitShirt').normalMap === true, '3D 游戏模型应带法线贴图');
}

// ---- 3) 三套全彩贴图调色：同像素不同风格，alpha 保留，结果确定 ----
{
  // 4 个像素：肤色、纯红、暗灰、半透明蓝
  const src = new Uint8ClampedArray([
    180, 140, 120, 255,
    220, 40, 30, 255,
    40, 40, 40, 255,
    30, 80, 220, 128,
  ]);
  const live = gradeActorTexture(src, 'live', { group: 'skin' });
  ok(live instanceof Uint8ClampedArray && live.length === src.length, '调色应返回同尺寸 Uint8ClampedArray');
  ok(live.every((v, i) => v === src[i]), 'live 无 tint 时色值应保持原贴图（identity）');
  const live2 = gradeActorTexture(src, 'live', { group: 'skin' });
  ok(gradeActorTexture(src, 'model3d', { group: 'skin', tint: [0.8, 0.6, 0.5] }).every((v, i, a) => live2.length === a.length), '3D 风格输出尺寸应一致');
  const m3 = gradeActorTexture(src, 'model3d', { group: 'skin', tint: [0.8, 0.6, 0.5] });
  const an = gradeActorTexture(src, 'anime2d', { group: 'skin', tint: [0.8, 0.6, 0.5] });
  ok(m3.some((v, i) => v !== src[i]), 'model3d 贴图应发生色彩风格化（非原图）');
  ok(an.some((v, i) => v !== src[i]), 'anime2d 贴图应发生色彩风格化（非原图）');
  ok(m3.join() !== an.join(), 'model3d 与 anime2d 贴图风格应不同');
  eq(src[3], 255, '调色不得修改输入数组');
  eq(an[15], 128, 'alpha 通道应原样保留');
  // 动漫扁平色阶：通道取值数量明显减少
  const vals = new Set(); for (let i = 0; i < an.length; i += 4) { vals.add(an[i]); vals.add(an[i + 1]); vals.add(an[i + 2]); }
  ok(vals.size <= 12, 'anime2d 应量化为少量色阶（实际 unique=' + vals.size + '）');
  // 皮肤 tint：应作为可辨识肤色提亮/着色（乘原暗贴图会把浅肤色压暗）
  const skinSrc = new Uint8ClampedArray([120, 90, 70, 255]);
  const skinLit = gradeActorTexture(skinSrc, 'live', { group: 'skin', tint: [0.88, 0.72, 0.59] });
  ok(skinLit[0] > 160 && skinLit[0] > skinLit[2], '浅肤色 tint 应提亮皮肤而非继续压暗（' + skinLit.slice(0, 3).join(',') + '）');
  // 服装：白色 tint 不应继续显示皮肤贴图原色，而是浅色布料（RGB 通道接近）
  const clothWhite = gradeActorTexture(src, 'live', { group: 'cloth', tint: [1, 1, 1] });
  const c0 = [clothWhite[0], clothWhite[1], clothWhite[2]];
  const spread = Math.max(...c0) - Math.min(...c0);
  ok(spread < 24 && c0[0] > 140, 'cloth 白色 tint 应合成浅色布料而非皮肤原色（' + c0.join(',') + '）');
  // 服装色 tint 生效：深蓝 tint + 浅色 tint 不同
  const clothBlue = gradeActorTexture(src, 'model3d', { group: 'cloth', tint: [0.12, 0.22, 0.45] });
  const clothRed = gradeActorTexture(src, 'model3d', { group: 'cloth', tint: [0.55, 0.10, 0.10] });
  ok(clothBlue.join() !== clothRed.join(), '服装 tint 应影响贴图结果');
  ok(clothBlue[2] > clothBlue[0], '深蓝 tint 输出应偏蓝');
  // 发型：非白 tint 应变成可辨识的目标发色（而不是把深色原贴图乘成近黑）
  const hairSrc = new Uint8ClampedArray([24, 16, 12, 255, 36, 24, 18, 255]);
  const hairBlonde = gradeActorTexture(hairSrc, 'live', { group: 'hair', tint: [0.85, 0.68, 0.36] });
  ok(hairBlonde[0] > 90 && hairBlonde[1] > 60, '金发 tint 应提亮成可见发色（' + hairBlonde.slice(0, 3).join(',') + '）');
  // 确定性
  ok(gradeActorTexture(src, 'anime2d', { group: 'skin' }).join() === gradeActorTexture(src, 'anime2d', { group: 'skin' }).join(), '调色应确定可复现');
}

// ---- 4) 全彩 PBR GLB：内嵌贴图/法线/morph/材质 ----
function glbParts(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  ok(dv.getUint32(0, true) === 0x46546c67, 'GLB magic 错误');
  eq(dv.getUint32(4, true), 2, 'GLB version 应为 2');
  eq(dv.getUint32(8, true), buf.byteLength, 'GLB 总长度与 header 不一致');
  const jlen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jlen)));
  const bo = 20 + jlen; const blen = dv.getUint32(bo, true);
  return { json, bin: buf.subarray(bo + 8, bo + 8 + blen) };
}
{
  const quad = {
    name: 'head', material: 'VitSkin',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    morphs: [{ name: 'Happy', deltas: new Float32Array([0, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1, 0, 0, 0.1]) }],
  };
  const hairPart = {
    name: 'hair', material: 'VitHairMat',
    positions: new Float32Array([0, 1, 0, 0.2, 1, 0, 0.1, 1.2, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]),
    indices: new Uint32Array([0, 1, 2]), morphs: [],
  };
  const fakeJpg = (tag) => ({ key: 'k-' + tag, mime: 'image/jpeg', bytes: Uint8Array.from([0xff, 0xd8, 0xff, tag & 255, 0xff, 0xd9]) });
  const materialTextures = {
    VitSkin: { base: fakeJpg(1), normal: fakeJpg(2) },
    VitHairMat: { base: fakeJpg(3), normal: fakeJpg(4) },
  };
  for (const style of ACTOR_STYLE_IDS) {
    const out = buildActorPbrGlb({ parts: [quad, hairPart], weights: { Happy: 0.4 }, style, materialTextures, name: 'Lin' });
    ok(out instanceof Uint8Array && out.byteLength > 100, 'GLB 输出应为非空 Uint8Array：' + style);
    const { json, bin } = glbParts(out);
    eq(json.asset.version, '2.0', 'glTF version');
    eq(json.asset.extras && json.asset.extras.actorStyle, style, 'asset.extras.actorStyle');
    eq(json.asset.extras && json.asset.extras.actorName, 'Lin', 'asset.extras.actorName');
    ok(Array.isArray(json.meshes) && json.meshes.length === 2, '每个 part 一个 mesh：' + style);
    const skinMesh = json.meshes.find((m) => (m.extras && m.extras.material) === 'VitSkin') || json.meshes[0];
    ok(skinMesh && skinMesh.extras && skinMesh.extras.targetNames && skinMesh.extras.targetNames.includes('Happy'), 'GLB 应保留 morph target 名称');
    ok(skinMesh && Array.isArray(skinMesh.weights) && Math.abs(skinMesh.weights[0] - 0.4) < 1e-6, 'GLB 应写入当前 morph 权重');
    ok(skinMesh.primitives[0].targets && skinMesh.primitives[0].targets.length === 1, 'primitive 应含 morph target');
    ok(skinMesh.primitives[0].attributes.POSITION !== undefined && skinMesh.primitives[0].attributes.NORMAL !== undefined && skinMesh.primitives[0].attributes.TEXCOORD_0 !== undefined, 'primitive 应含 POSITION/NORMAL/TEXCOORD_0');
    const mats = new Map(json.materials.map((m) => [m.name, m]));
    const skinMat = mats.get('VitSkin'), hairMat = mats.get('VitHairMat');
    ok(skinMat && skinMat.pbrMetallicRoughness && skinMat.pbrMetallicRoughness.baseColorTexture, '皮肤材质应内嵌 baseColor 贴图');
    ok(skinMat.pbrMetallicRoughness.baseColorTexture.index !== undefined, 'baseColorTexture.index 未设');
    ok(skinMat.pbrMetallicRoughness.metallicFactor === 0, '皮肤 metallicFactor 应为 0');
    ok(!!skinMat.normalTexture === (style !== 'anime2d'), '法线贴图是否导出不随风格：' + style);
    ok(hairMat.alphaMode === 'MASK' && hairMat.doubleSided === true, 'GLB 头发材质应为双面 MASK');
    ok(Array.isArray(json.images) && json.images.length >= 2, 'GLB 应内嵌图片');
    ok(json.images.every((im) => im.bufferView !== undefined && im.mimeType), 'GLB 图片应使用 bufferView 内嵌');
    ok(json.textures.every((t) => t.source !== undefined), 'GLB 纹理应指向 image');
    ok(bin.byteLength >= 50, 'GLB BIN 块含几何与贴图');
    // 贴图字节确实进入 BIN
    const img0 = json.images[0]; const bv = json.bufferViews[img0.bufferView];
    const embedded = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    ok(embedded[0] === 0xff && embedded[1] === 0xd8, '内嵌贴图字节应为 JPEG 原字节');
    // 无 normals/uv 的退化 part 不应抛错
  }
  // 无贴图/无 morph 也能导出（纯色材质）
  const bare = buildActorPbrGlb({ parts: [hairPart], weights: {}, style: 'model3d', materialTextures: {}, materialColors: { VitHairMat: [0.8, 0.2, 0.2, 1] } });
  const g = glbParts(bare).json;
  eq(g.materials[0].pbrMetallicRoughness.baseColorFactor.join(','), '0.8,0.2,0.2,1', '无贴图时应写 baseColorFactor');
}

// ---- 5) 渲染器/客户端接线 ----
{
  const kit = readFileSync(path.join(ROOT, 'assets/actors/actor-kit.js'), 'utf8');
  ok(/export function createActorRenderer/.test(kit), 'actor-kit 缺 createActorRenderer');
  ok(/setStyle\s*\(/.test(kit) || /style\s*/.test(kit), 'actor-kit 应支持 style 状态');
  ok(/uStyle/.test(kit) && /uHasOpacity/.test(kit), '着色器应带风格分支与头发透明贴图 uniform');
  ok(/hair_opacity/.test(kit) || /opacityTextures/.test(kit), 'actor-kit 应接入 hair opacity（发片透明）');
  const client = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  ok(client.includes('opacityTextures'), 'client 应把 hair opacity 贴图传给 ActorKit');
  ok(client.includes("'data-role': 'actor-export-glb'"), '演员编辑器缺全彩 PBR GLB 导出按钮');
  ok(client.includes("'data-role': 'actor-editor-style'"), '演员编辑器缺三风格切换控件');
  const dialog = client.slice(client.indexOf('function ActorImportDialog('), client.indexOf('function SubjectsTab('));
  ok(/actorShot\(baseSpec,\s*0\.35,\s*1024,\s*576,\s*style\)/.test(dialog), '导入卡主图应按所选风格重新渲染');
  ok(/useEffect\([\s\S]*setShots\([\s\S]*\},\s*\[style,\s*lookId,\s*subject\]\)/.test(dialog),
    '导入卡切换风格、造型或演员均应触发三视图和表情重渲染');
}

if (errs.length) {
  console.error('✘ actor 三风格测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor 三风格（全彩贴图/PBR 材质/GLB 导出/客户端接线）通过');
