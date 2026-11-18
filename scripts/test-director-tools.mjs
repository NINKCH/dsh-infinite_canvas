// 正式回归：3D-BOX 原生对话工具（局部读 / 原子改 / 整批回滚 / skill 登记）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ic-dirtools-'));
process.env.DSH_IC_PROJECTS_DIR = path.join(SANDBOX, 'projects');
process.env.DSH_IC_CONFIG_PATH = path.join(SANDBOX, 'config.json');

const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const tools = [];
const disposers = [];
const ctx = {
  effect(fn) { const off = fn(); if (typeof off === 'function') disposers.push(off); return () => {}; },
  get: () => undefined,
  tools: { register(def) { tools.push(def); return () => {}; } },
  webServer: { register() { return () => {}; } },
};
const mod = await import(pathToFileURL(path.join(ROOT, 'index.js')).href);
mod.apply(ctx);
mod._internals.setDataRoot(SANDBOX);
const rpc = () => mod._internals.rpcMethods();

const doc = { id: 'p_tools', name: '工具项目', createdAt: 1, updatedAt: 2, nodes: {}, edges: [] };
await rpc().projectsPut({ id: doc.id, name: doc.name, doc }, {});
const spec = {
  title: '工具测试',
  duration: 6,
  env: { preset: 'studio' },
  characters: [
    { name: '男主', pos: [0, 0, 0], pose: 'fight' },
    { name: '反派', pos: [3, 0, 2], pose: 'crouch' },
  ],
  props: [{ name: '木箱', preset: 'box', pos: [1, 0, -1], scale: [1, 1, 1] }],
  cameras: [{ name: 'cam1', pos: [0, 1.6, 4], target: [0, 1, 0], fov: 42 }],
  shots: [{ camera: 'cam1', start: 0, end: 6 }],
};
await rpc().directorStageSave({ projectId: doc.id, spec });

const tool = (name) => tools.find((t) => t && t.name === name);

// ① 注册与 skill 登记
{
  ok(!!tool('canvas_director_doc_read'), '缺少 canvas_director_doc_read');
  ok(!!tool('canvas_director_doc_edit'), '缺少 canvas_director_doc_edit');
  ok(tool('canvas_director_doc_read').description.includes('局部'), 'read 工具描述未说明局部读取');
  ok(tool('canvas_director_doc_edit').description.includes('原子'), 'edit 工具描述未说明原子编辑');
  const skill = fs.readFileSync(path.join(ROOT, 'assets/canvas-studio/SKILL.md'), 'utf8');
  ok(skill.includes('canvas_director_doc_read') && skill.includes('canvas_director_doc_edit'), 'canvas-studio 技能未登记新工具');
}

// ② 局部读：目录 / 精确字段 / schema
{
  const r = await tool('canvas_director_doc_read').execute({
    projectId: doc.id,
    reads: [
      { section: 'characters' },
      { section: 'characters', name: '男主', path: ['pose'] },
      { schema: 'cameras' },
    ],
  }, {});
  ok(r && r.ok, '读取工具失败：' + JSON.stringify(r));
  ok(Array.isArray(r.results) && r.results.length === 3, '读取结果数量不对');
  ok(r.results[0].value.count === 2 && r.results[0].value.names.join(',') === '男主,反派', '目录读取错误');
  ok(r.results[1].value === 'fight', '精确字段读取错误');
  ok(typeof r.results[2].value === 'string' && /fov/.test(r.results[2].value), 'schema 读取错误');
  ok(typeof r.text === 'string' && r.text.includes('3D-BOX 文档读取'), '读取工具缺少可读文本');
  ok(r.summary && r.summary.counts.characters === 2, '读取工具缺少摘要');
}

// ③ 原子改：单条替换真正落盘
{
  const r = await tool('canvas_director_doc_edit').execute({
    projectId: doc.id,
    operations: [{ section: 'characters', name: '男主', path: ['pose'], op: 'replace', value: 'punch' }],
  }, {});
  ok(r && r.ok && r.applied === 1, '原子编辑失败：' + JSON.stringify(r));
  const cur = await rpc().directorStageLoad({ projectId: doc.id });
  ok(cur.found && cur.spec.characters[0].pose === 'punch', '编辑未写入项目文件');
}

// ④ 整批回滚：第二条非法 → 第一条也不生效
{
  const r = await tool('canvas_director_doc_edit').execute({
    projectId: doc.id,
    operations: [
      { section: 'characters', name: '男主', path: ['pose'], op: 'replace', value: 'kick' },
      { section: 'characters', index: 9, path: ['pose'], op: 'replace', value: 'fall' },
    ],
  }, {});
  ok(r && r.ok === false && /回滚/.test(r.text || ''), '非法批应返回失败并说明回滚');
  const cur = await rpc().directorStageLoad({ projectId: doc.id });
  ok(cur.spec.characters[0].pose === 'punch', '非法批不应部分生效（应仍为 punch）');
}

// ⑤ 追加道具 + 读工具能看见
{
  const r = await tool('canvas_director_doc_edit').execute({
    projectId: doc.id,
    operations: [{ section: 'props', path: ['-'], op: 'add', value: { name: '桌子', preset: 'box', pos: [0, 0, 0], scale: [1, 1, 1] } }],
  }, {});
  ok(r && r.ok, '追加道具失败：' + JSON.stringify(r));
  const read = await tool('canvas_director_doc_read').execute({ projectId: doc.id, reads: [{ section: 'props' }] }, {});
  ok(read.results[0].value.count === 2 && read.results[0].value.names.includes('桌子'), '追加后读取不到新道具');
}

// ⑥ 无规格 / 非法读取的明确反馈
{
  const r = await tool('canvas_director_doc_read').execute({ projectId: 'p_empty', reads: [{ section: 'characters' }] }, {});
  ok(r && r.ok === false && /还没有 3D-BOX 规格/.test(r.text || ''), '无规格时应明确提示');
  const bad = await tool('canvas_director_doc_read').execute({ projectId: doc.id, reads: [{ section: 'nope' }] }, {});
  ok(bad && bad.ok === true && bad.results[0].ok === false, '非法 section 应作为单项错误返回，不拖垮整轮');
}

for (const off of disposers.reverse()) { try { off(); } catch { /* 忽略 */ } }
try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch { /* Windows 偶发占用 */ }
if (errs.length) {
  console.error('✗ 3D-BOX 原生工具测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 原生工具测试通过（注册 / 局部读 / schema / 原子编辑落盘 / 整批回滚 / 追加 / 无规格提示）');
process.exit(0);
