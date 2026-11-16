#!/usr/bin/env node
// 正式回归：actorSpec schema 模块（actor-spec.js）—— AI 演员的数据底座。
// 覆盖：默认 spec 合法 / 数值 clamp / 未知部件 id 回退 / styles・accessories 上限 /
//       中文摘要 / 三风格出图模板契约 / 五官参数表定义。
// 运行：node scripts/test-actor-spec.mjs；退出码 0=通过。
import {
  EMPTY_ACTOR_SPEC, ACTOR_FACE_PARAMS,
  validateActorSpec, normalizeActorSpec, EXPORT_STYLE_PRESETS, describeActorSpec,
} from '../actor-spec.js';

const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => ok(String(a) === String(b), m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）');

// ---- 1) 默认 spec 合法 ----
{
  const r = validateActorSpec(EMPTY_ACTOR_SPEC);
  ok(r && r.ok === true, 'EMPTY_ACTOR_SPEC 应通过 validateActorSpec（' + JSON.stringify(r && r.errors) + '）');
  const bad = validateActorSpec(null);
  ok(bad && bad.ok === false && Array.isArray(bad.errors) && bad.errors.length, 'null spec 应拒绝并给 errors');
}

// ---- 2) 五官参数表：六键，min<0<max，def=0 ----
{
  const keys = Object.keys(ACTOR_FACE_PARAMS);
  eq(keys.sort().join(','), 'browBone,cheekbone,eyeSpacing,faceWidth,jawLine,noseBridge', 'ACTOR_FACE_PARAMS 键集不符');
  for (const k of keys) {
    const p = ACTOR_FACE_PARAMS[k];
    ok(p && p.min === -1 && p.max === 1 && p.def === 0, '五官参数 ' + k + ' 域应为 {min:-1,max:1,def:0}');
  }
}

// ---- 3) 归一化：clamp / 未知 id 回退 / 上限截断 ----
{
  const n = normalizeActorSpec({
    body: { preset: 'average', shape: { bust: 99, waist: -99 } },
    face: { faceWidth: 5, noseBridge: -9, unknownKey: 3 },
    hair: { style: 'dragonHorn', color: '#fff' },
    outfit: { top: 'spaceArmor', bottom: 'pants', shoes: 'sneakers' },
    accessories: Array.from({ length: 9 }, (_, i) => ({ partId: 'acc' + i, attach: { to: 'c1', bone: 'Head' } })),
    styles: Array.from({ length: 15 }, (_, i) => ({ id: 's' + i, name: '造型' + i, specOverride: { hair: { style: 'bob' } } })),
  });
  ok(n && n.face && n.face.faceWidth === 1 && n.face.noseBridge === -1, '五官超界应 clamp 到 ±1（' + JSON.stringify(n && n.face) + '）');
  ok(!('unknownKey' in (n.face || {})), '未知五官键应被丢弃');
  eq(n.hair.style, 'short', '未知发型 id 应回退 short');
  eq(n.outfit.top, 'tee', '未知上装 id 应回退 tee');
  ok(n.accessories.length === 6, '配饰应截断到 6（实际 ' + (n.accessories || []).length + '）');
  ok(n.styles.length === 12 && n.styles[0].id === 's0' && n.styles[11].id === 's11', '造型应截断到 12 且保序');
  // 非法 attach：缺 bone 回退默认挂头
  const n2 = normalizeActorSpec({ accessories: [{ partId: 'hat' }] });
  ok(n2.accessories[0].attach && n2.accessories[0].attach.bone === 'Head', '配饰缺 attach 应回退挂 Head');
  // 非数值回退默认（评审 #17：此前 'wide' → clamp 到下界 -1 极窄脸）
  const nWide = normalizeActorSpec({ face: { faceWidth: 'wide', noseBridge: NaN } });
  ok(nWide.face.faceWidth === 0 && nWide.face.noseBridge === 0, '非数值五官参数应回退 0（实际：' + JSON.stringify(nWide.face) + '）');
  const nShapeBad = normalizeActorSpec({ body: { shape: { bust: 'big' } } });
  ok(!('bust' in nShapeBad.body.shape) || nShapeBad.body.shape.bust === 0, '非数值体型参数应回退 0');
  // null 安全
  const n3 = normalizeActorSpec(null);
  ok(n3 && n3.hair && n3.outfit, 'normalizeActorSpec(null) 应返回默认 spec');
}

// ---- 4) validate 抓结构级坏值（归一化之前的守门） ----
{
  ok(validateActorSpec({ body: 'x' }).ok === false, 'body 非对象应拒绝');
  ok(validateActorSpec({ hair: 3 }).ok === false, 'hair 非对象应拒绝');
}

// ---- 5) describeActorSpec：中文摘要含体型/发型/服装关键词 ----
{
  const d = describeActorSpec(EMPTY_ACTOR_SPEC);
  ok(typeof d === 'string' && d.length >= 8, 'describeActorSpec 应返回非空中文串');
  ok(/短发|发型/.test(d), '摘要应含发型词（' + d + '）');
  ok(/上装|衣服|T恤|服装/.test(d), '摘要应含服装词（' + d + '）');
}

// ---- 6) 三风格出图模板契约 ----
{
  const ids = Object.keys(EXPORT_STYLE_PRESETS);
  eq(ids.sort().join(','), 'anime2d,live,model3d', '三风格键集不符');
  for (const id of ids) {
    const p = EXPORT_STYLE_PRESETS[id];
    ok(p && p.labelZh && p.labelEn && p.anchor, '风格 ' + id + ' 缺 label/anchor');
    ok(p.promptZh && p.promptZh.includes('{actorDesc}'), '风格 ' + id + ' promptZh 缺 {actorDesc} 占位');
    ok(p.promptEn && p.promptEn.includes('{actorDesc}'), '风格 ' + id + ' promptEn 缺 {actorDesc} 占位');
  }
  ok(EXPORT_STYLE_PRESETS.anime2d.labelZh.indexOf('2D') >= 0, 'anime2d 中文标签应含「2D」');
  ok(EXPORT_STYLE_PRESETS.model3d.labelZh.indexOf('3D') >= 0, 'model3d 中文标签应含「3D」');
  ok(EXPORT_STYLE_PRESETS.live.labelZh.indexOf('写实') >= 0, 'live 中文标签应含「写实」');
}

// ---- 6b) body.h：身高可调（外观编辑器滑杆），超界 clamp ----
{
  const n1 = normalizeActorSpec({ body: { preset: 'female_slim', h: 1.9 } });
  ok(n1.body.h === 1.9, 'body.h 应保留（实际 ' + n1.body.h + '）');
  const n2 = normalizeActorSpec({ body: { h: 9 } });
  ok(n2.body.h === 2.2, 'body.h 超界应 clamp 到 2.2（实际 ' + n2.body.h + '）');
  const n3 = normalizeActorSpec({ body: { h: 'x' } });
  ok(!('h' in n3.body) || n3.body.h === 1.0, 'body.h 非数值应回退（实际 ' + JSON.stringify(n3.body) + '）');
}

// ---- 6c) v2 真实角色字段：base/height/morphs/colors/showHair ----
{
  const v2 = normalizeActorSpec({ base: 'vitruvian', height: 9, showHair: false, morphs: { Happy: 0.5, Angry: 2, Bad: -1 }, colors: { skin: '#FF0000', hair: '#00ff00' } });
  ok(v2.base === 'vitruvian', 'v2 base 应保留');
  ok(v2.height === 2.1, 'v2 height 应 clamp 到 2.1（实际 ' + v2.height + '）');
  ok(v2.morphs.Happy === 0.5 && v2.morphs.Angry === 1, 'morph 权重应 clamp 0..1');
  ok(!('Bad' in v2.morphs), '≤0 的 morph 权重应丢弃');
  ok(v2.colors.skin === '#ff0000' && v2.colors.bottom === '#ffffff', 'colors 应保留显式键、其余回退白色');
  ok(v2.showHair === false, 'showHair=false 应保留');
  const desc = describeActorSpec(v2);
  ok(/身高/.test(desc) && /发色/.test(desc), 'v2 摘要应含身高/发色（' + desc + '）');
}

// ---- 7) 造型部分覆盖：sanitizeStyleOverride 只保留显式字段（评审 C#6） ----
{
  const spec2 = await import('../actor-spec.js');
  const ov = spec2.sanitizeStyleOverride({ outfit: { top: 'coat', colorway: { top: '#20222a' } }, bogus: 1 });
  ok(ov.outfit && ov.outfit.top === 'coat', 'override 应保留 top');
  ok(!ov.hair, '未覆盖的 hair 不得出现在 override 里（否则应用时重置 base）');
  ok(!ov.outfit.bottom && !ov.outfit.shoes, '未覆盖的 bottom/shoes 不得出现');
  ok(ov.outfit.colorway && ov.outfit.colorway.top === '#20222a' && !ov.outfit.colorway.bottom, 'colorway 只保留显式键');
  const ov2 = spec2.sanitizeStyleOverride({ hair: { style: 'dragonHorn', color: '#zzz' } });
  ok(!ov2.hair, '未知发型/非法色不得进入 override');
}

if (errs.length) {
  console.error('✘ actor-spec 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-spec 测试通过（默认/归一化/上限/摘要/三风格模板/五官参数表）');
