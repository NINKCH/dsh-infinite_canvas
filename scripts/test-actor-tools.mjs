#!/usr/bin/env node
// 正式回归：AI 演员工具契约（canvas_actor_render）——schema/返回值/文本锚点。
// 运行：node scripts/test-actor-tools.mjs；退出码 0=通过。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
const fakeCtx = {
  effect(fn) { fn(); return () => {}; },
  get(name) { return name === 'skills' ? fakeSkills : undefined; },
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

if (errs.length) {
  console.error('✘ actor-tools 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-tools 测试通过（canvas_actor_render 契约/schema/文本锚点）');
