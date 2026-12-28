#!/usr/bin/env node
// 正式回归：AI 演员工具契约（canvas_actor_render）——schema/返回值/文本锚点。
// 运行：node scripts/test-actor-tools.mjs；退出码 0=通过。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ic-actor-tools-'));
process.env.DSH_IC_PROJECTS_DIR = path.join(SANDBOX, 'projects');
process.env.DSH_IC_CONFIG_PATH = path.join(SANDBOX, 'config.json');

const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const tools = [];
const providers = [];
const fakeSkills = { registerProvider: (fn) => { providers.push(fn()); return () => {}; } };
const services = new Map([['skills', fakeSkills]]);
const fakeCtx = {
  effect(fn) { fn(); return () => {}; },
  get(name) { return services.get(name); },
  webServer: { register: () => () => {} },
  tools: { register: (def) => { tools.push(def); return () => {}; } },
};

const mod = await import(pathToFileURL(path.join(ROOT, 'index.js')).href);
try {
  mod.apply(fakeCtx);
} catch (e) {
  console.error('✘ apply(ctx) 执行失败：' + ((e && e.stack) || e));
  process.exit(1);
}

const byName = new Map(tools.map((t) => [t.name, t]));

// 使用临时项目的真实 PNG 走导入、资产读取、宿主附件与多模态消息链路。
// 模型和附件服务均为内存桩，测试不访问任何视觉服务。
async function checkVisionDraft(draft) {
  const I = mod._internals;
  const data = path.join(SANDBOX, 'vision');
  I.setDataRoot(data);
  const { projectId } = I.canvasCreateProject({ name: '试装' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const file = path.join(SANDBOX, 'reference.png');
  fs.writeFileSync(file, png);
  const { assetId } = await byName.get('canvas_import_asset').execute({ projectId, path: file }, {});
  const brief = '依照参考图设计一位穿夹克的成年女记者';
  const calls = [], attachments = [];
  services.set('attachments', {
    async saveImage(image) {
      attachments.push(image);
      return { id: 'ref-' + attachments.length };
    },
  });
  services.set('llm', {
    listProviders: () => [{ id: 'mock' }],
    listModels: () => [{ id: 'local-vision' }],
    async *stream(options) {
      calls.push(options);
      yield { type: 'text-delta', text: JSON.stringify({
        body: { preset: 'female_slim', h: 1.72, shape: { shoulder: 2, legLength: .2, armLength: -.11 } },
        face: { cheekFullness: .4, eyeTilt: -2, bogus: .8 }, skin: { maturity: .3, blush: 4 },
        hair: { style: 'long', color: '#3344AA', groom: { curl: .55, locks: [{ azimuth: 1, sweep: 2, tint: '#ACDEFF' }] } },
        outfit: { top: 'jacket', cut: { collar: 'lapel', sleeve: .9, roughness: -.6 } },
        accessories: [{ kind: 'necklace', length: .3, size: 2 }],
      }) };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  });
  try {
    const result = await draft.execute({ projectId, brief, assetIds: [assetId] }, {});
    ok(result.ok && calls.length === 1, '本地参考图应只调用一次视觉模型，实际 ' + result.text);
    ok(attachments.length === 1 && attachments[0].mediaType === 'image/png' && png.equals(attachments[0].data) && /\.png$/i.test(attachments[0].name),
      '附件应保留导入的 PNG 字节、扩展名和 MIME');
    const blocks = calls[0]?.messages.find(m => m.role === 'user')?.content || [];
    ok(blocks.some(b => b.type === 'text' && b.text.includes(brief))
      && blocks.some(b => b.type === 'image' && b.attachment.id === 'ref-1'), '模型应同时收到原始需求和对应图片附件');
    for (const key of ['legLength', 'cheekFullness', 'maturity', 'hair.groom', 'locks', 'outfit.cut', 'necklace']) {
      ok(calls[0]?.system?.includes(key), '造型师提示词遗漏高精度字段 ' + key);
    }
    const sp = result.spec;
    ok(sp?.body.h === 1.72 && sp.body.shape.shoulder === 1.4 && sp.body.shape.legLength === .2 && sp.body.shape.armLength === -.11,
      '多模态体型和身高应归一化');
    ok(sp?.face.cheekFullness === .4 && sp.face.eyeTilt === -1 && !('bogus' in sp.face) && sp.skin.maturity === .3 && sp.skin.blush === 1,
      '五官和皮肤应保留合法参数并过滤未知值');
    const lock = sp?.hair.groom?.locks?.[0];
    ok(lock?.sweep === 1 && lock.tint === '#acdeff' && sp.hair.groom.curl === .55 && sp.hair.color === '#3344aa', '发束、发绺与挑染色应归一化');
    ok(sp?.outfit.cut?.collar === 'lapel' && sp.outfit.cut.roughness === 0 && sp.accessories[0]?.length === .3 && sp.accessories[0].size === 1.6,
      '剪裁与首饰应归一化');
    const missing = await draft.execute({ projectId, brief, assetIds: ['missing'] }, {});
    const foreign = await draft.execute({ projectId: 'other_project', brief, assetIds: [assetId] }, {});
    ok(!missing.ok && missing.text.includes('missing') && !foreign.ok && calls.length === 1 && attachments.length === 1,
      '所有图片缺失或属于其他项目时应拒绝生成，不能静默改成纯文本请求');

    // SQLite 模式下再测没有 rel 的浏览器对象库资产，JSON 回退沿用导入文件。
    let ref = assetId;
    if (I.sqlActive()) {
      const sha = createHash('sha256').update(png).digest('hex');
      const abs = I.objectAbsFor(data, sha);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, png);
      ref = 'cas_reference';
      await I.dbAssetCreate({ id: ref, projectId, kind: 'image', mime: 'image/png', name: '对象库参考图', sha, size: png.length });
    }
    const partial = await draft.execute({ projectId, brief, assetIds: ['missing', ref] }, {});
    ok(partial.ok && partial.text.includes('missing') && calls.length === 2 && attachments.length === 2
      && png.equals(attachments[1].data), '部分参考图缺失应保留可读图片，并在结果中标明跳过的资产');
  } finally {
    services.delete('llm');
    services.delete('attachments');
    I.closeDb();
  }
}
const render = byName.get('canvas_actor_render');
ok(!!render, '缺 canvas_actor_render 工具（现有：' + [...byName.keys()].filter((k) => k.startsWith('canvas_actor')).join(', ') + '）');

if (render) {
  // schema：spec 必填、无多余参数
  ok(render.parameters && render.parameters.required && render.parameters.required.includes('spec'), 'schema：spec 应必填');
  ok(render.parameters && render.parameters.additionalProperties === false, 'schema：additionalProperties 应为 false');
  ok(render.parameters && render.parameters.properties && Object.keys(render.parameters.properties).length === 1, 'schema：应只有 spec 一个参数');
  // 正常 spec：ok + 文本含摘要与机位提示
  const good = await render.execute({
    spec: {
      body: { preset: 'female_standard' }, skin: { tone: '#c8956c', seed: 3 },
      hair: { style: 'ponytail', color: '#1a1a1a' },
      outfit: { top: 'jacket', bottom: 'jeans', shoes: 'boots', colorway: { top: '#202233', bottom: '#303445', shoes: '#554444' } },
    },
  }, {});
  ok(good && good.ok === true, '合法 spec 应 ok（实际：' + JSON.stringify(good && good.text).slice(0, 120) + '）');
  ok(good && typeof good.text === 'string' && good.text.includes('女性·标准'), '文本应含中文摘要（体型词）');
  ok(good && /马尾/.test(good.text || ''), '文本应含发型词');
  ok(good && /3 个机位/.test(good.text || ''), '文本应含机位数提示');
  ok(good?.text.includes('内置模型 high:dsh-cast-01'), '预检应告知 Agent 缺省基底对应的内置模型');
  const light = await render.execute({ spec: { base: 'low' } }, {});
  const imported = await render.execute({ spec: { base: 'high:file-h123' } }, {});
  ok(light?.text.includes('轻量 ActorKit') && !light.text.includes('high:petite'), '显式轻量模型不能误报内置高模');
  ok(imported?.text.includes('浏览器导入') && !imported.text.includes('high:petite'), '浏览器模型应保留来源');
  ok(good && good.spec && good.spec.hair.style === 'ponytail', '返回归一化 spec');
  // 非法 spec：ok:false + 错误文本
  const bad = await render.execute({ spec: { body: 'x' } }, {});
  ok(bad && bad.ok === false && typeof bad.text === 'string' && bad.text.includes('校验失败'), '非法 spec 应拒绝并带「校验失败」');
  const bad2 = await render.execute({ spec: null }, {});
  ok(bad2 && bad2.ok === false, 'null spec 应拒绝');
  // face/styles 提示：未设 face → note 提示
  const hint = await render.execute({ spec: { body: { preset: 'male_standard' } } }, {});
  ok(hint && hint.ok === true && /face/.test(hint.text || ''), '未设 face 应有提示');
}

// ---- canvas_actor_draft / canvas_actor_save / canvas_actor_list ----
{
  const draft = byName.get('canvas_actor_draft');
  const save = byName.get('canvas_actor_save');
  const list = byName.get('canvas_actor_list');
  ok(!!draft && !!save && !!list, '缺 draft/save/list 工具（现有 canvas_actor*：' + [...byName.keys()].filter((k) => k.startsWith('canvas_actor')).join(',') + '）');
  if (draft) {
    ok(draft.parameters && draft.parameters.required && draft.parameters.required.includes('brief'), 'draft schema：brief 应必填');
    ok(draft.timeoutMs >= 60000, 'draft timeoutMs 应 ≥60s（多模态生成耗时）');
    // assetIds >4 拒绝
    const tooMany = await draft.execute({ brief: '测试需求', assetIds: ['a', 'b', 'c', 'd', 'e'] }, {});
    ok(tooMany && tooMany.ok === false && /最多 4 张/.test(tooMany.text || ''), 'assetIds>4 应拒绝（实际：' + JSON.stringify(tooMany && tooMany.text) + '）');
    // 带参考图但宿主无 attachments → 如实报「不支持图片」（不静默丢图）
    const noAtt = await draft.execute({ brief: '测试需求', assetIds: ['a1'] }, {});
    ok(noAtt && noAtt.ok === false && /不支持图片输入/.test(noAtt.text || ''), '无 attachments + assetIds 应如实报不支持图片（实际：' + JSON.stringify(noAtt && noAtt.text) + '）');
    // 无参考图、无 llm 服务 → 如实报 llm 错误（不静默）
    const noLlm = await draft.execute({ brief: '测试需求' }, {});
    ok(noLlm && noLlm.ok === false && /生成失败|llm/.test(noLlm.text || ''), '无 llm 服务应如实报错（实际：' + JSON.stringify(noLlm && noLlm.text) + '）');
    // 空 brief 拒绝
    const noBrief = await draft.execute({ brief: ' ' }, {});
    ok(noBrief && noBrief.ok === false, '空 brief 应拒绝');
    await checkVisionDraft(draft);
  }
  if (save && list) {
    // save：合法入库 → list 读回
    const good = await save.execute({
      subject: {
        name: '测试演员甲', gender: 'female', age: 'youth',
        actor: { spec: { body: { preset: 'female_slim' }, skin: { tone: '#e3c39a', seed: 2 }, hair: { style: 'bob', color: '#c9ccd2' }, outfit: { top: 'jacket', bottom: 'pants', shoes: 'boots', colorway: { top: '#1d1f24', bottom: '#26282e', shoes: '#141519' } } }, styles: [{ id: 'urban', name: '都市', specOverride: { outfit: { top: 'blouse', colorway: { top: '#5a5e66' } } } }] },
      },
    }, {});
    ok(good && good.ok === true && typeof good.subjectId === 'string' && good.subjectId, 'save 应入库并返回 subjectId（实际：' + JSON.stringify(good && good.text) + '）');
    const bad = await save.execute({ subject: { actor: { spec: { body: 'x' } } } }, {});
    ok(bad && bad.ok === false && /name|校验失败/.test(bad.text || ''), '缺 name 或坏 spec 应拒绝（实际：' + JSON.stringify(bad && bad.text) + '）');
    const bad2 = await save.execute({ subject: { name: '乙' } }, {});
    ok(bad2 && bad2.ok === false && /spec/.test(bad2.text || ''), '缺 actor.spec 应拒绝');
    const lst = await list.execute({}, {});
    ok(lst && lst.ok === true && Array.isArray(lst.items) && lst.items.some((a) => a.id === (good && good.subjectId)), 'list 应能读回刚存的演员');
    ok(lst && lst.items.every((a) => typeof a.summary === 'string' && a.summary.length > 0), 'list 条目应含中文摘要');

    // ---- canvas_actor_style：add/rename/remove/apply ----
    const sty = byName.get('canvas_actor_style');
    ok(!!sty, '缺 canvas_actor_style 工具');
    if (sty && good && good.subjectId) {
      const sid = good.subjectId;
      const add1 = await sty.execute({ subjectId: sid, op: 'add', name: '冬装', specOverride: { outfit: { top: 'coat', colorway: { top: '#20222a' } } } }, {});
      ok(add1 && add1.ok === true, '造型 add 应成功（实际：' + JSON.stringify(add1 && add1.text) + '）');
      const add2 = await sty.execute({ subjectId: sid, op: 'add', name: '运动装', specOverride: { outfit: { top: 'tee', colorway: { top: '#c8d2dc' } } } }, {});
      ok(add2 && add2.ok === true, '第二个造型 add 应成功');
      const styleId2 = add2 && add2.styles ? add2.styles[add2.styles.length - 1].id : '';
      const ren = await sty.execute({ subjectId: sid, op: 'rename', styleId: styleId2, name: '运动装改' }, {});
      ok(ren && ren.ok === true, '造型 rename 应成功');
      const app = await sty.execute({ subjectId: sid, op: 'apply', styleId: (add1 && add1.styles ? add1.styles[add1.styles.length - 1].id : '') }, {});
      ok(app && app.ok === true && app.mergedSpec && app.mergedSpec.outfit.top === 'coat', 'apply 应返回深合并 spec（outfit.top=coat，实际：' + JSON.stringify(app && app.mergedSpec && app.mergedSpec.outfit && app.mergedSpec.outfit.top) + '）');
      ok(app.mergedSpec.hair.style === 'bob' && app.mergedSpec.outfit.bottom === 'pants' && app.mergedSpec.outfit.shoes === 'boots', '只换上衣不得重置发型/下装/鞋（评审 C#6）');
      ok(app.mergedSpec.outfit.colorway.bottom === '#26282e', '只换上衣配色不得重置下装配色');
      ok(app && app.summary && app.summary.length > 0, 'apply 应返回中文摘要');
      const bad = await sty.execute({ subjectId: sid, op: 'apply', styleId: 'nope' }, {});
      ok(bad && bad.ok === false && /不存在/.test(bad.text || ''), 'apply 不存在的 styleId 应拒绝');
      const badOp = await sty.execute({ subjectId: sid, op: 'destroy' }, {});
      ok(badOp && badOp.ok === false, '非法 op 应拒绝');
      // 上限 12：继续 add 到超限
      let capped = null;
      for (let i = 0; i < 12; i++) capped = await sty.execute({ subjectId: sid, op: 'add', name: '填充' + i, specOverride: {} }, {});
      ok(capped && capped.ok === false && /上限 12/.test(capped.text || ''), '第 13 套造型应被拒（实际：' + JSON.stringify(capped && capped.text) + '）');
      const rm = await sty.execute({ subjectId: sid, op: 'remove', styleId: styleId2 }, {});
      ok(rm && rm.ok === true, '造型 remove 应成功');
    }
  }
}

if (errs.length) {
  console.error('✘ actor-tools 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-tools 测试通过（多模态参考图、演员参数、资产隔离、入库与造型）');
