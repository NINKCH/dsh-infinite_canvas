// 正式回归：3D-BOX 场景文档项目级持久化（Host 落盘 / 读取 / 体积与结构守卫 / 客户端三方取最新）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ic-scenestore-'));
process.env.DSH_IC_PROJECTS_DIR = path.join(SANDBOX, 'projects');
process.env.DSH_IC_CONFIG_PATH = path.join(SANDBOX, 'config.json');

const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

const mod = await import(pathToFileURL(path.join(ROOT, 'index.js')).href);
const I = mod._internals;
mod.apply({ effect(fn) { fn(); return () => {}; }, get: () => undefined, webServer: { register: () => () => {} }, tools: { register: () => () => {} } });
I.setDataRoot(SANDBOX);
const rpc = () => I.rpcMethods();

const doc = { id: 'p_scene', name: '场景存储', createdAt: 1, updatedAt: 2, nodes: {}, edges: [] };
await rpc().projectsPut({ id: doc.id, name: doc.name, doc }, {});
const projectDir = path.join(SANDBOX, 'projects', '场景存储');

const scene = (n, extra = {}) => ({
  version: 2,
  objects: Array.from({ length: n }, (_, i) => ({ id: 'o' + i, kind: 'model', assetId: 'xbot', pos: { x: i, y: 0, z: 0 } })),
  cameras: [{ id: 'cam1', pos: { x: 0, y: 1.6, z: 4 }, target: { x: 0, y: 1, z: 0 } }],
  shots: [{ id: 'shot1', cameraId: 'cam1', start: 0, end: 4 }],
  lights: [{ id: 'sun', type: 'sun' }],
  env: { preset: 'studio' },
  updatedAt: 1000,
  ...extra,
});

// ① 保存 → 文件落项目目录 → 读取还原
{
  const r = await rpc().stageSceneSave({ projectId: doc.id, stageId: 'box_a', scene: scene(3) });
  ok(r && r.ok, '保存场景失败：' + JSON.stringify(r));
  const expect = path.join(projectDir, 'craft', '3dbox', 'scenes', 'box_a.json');
  ok(r.file === expect, '保存路径应为 craft/3dbox/scenes/box_a.json，实际 ' + r.file);
  ok(fs.existsSync(expect), '场景文件未落盘');
  const raw = JSON.parse(fs.readFileSync(expect, 'utf8'));
  ok(raw.version === 1 && raw.stageId === 'box_a', '文件头应带 version/stageId');
  ok(raw.scene && raw.scene.objects.length === 3, '文件内应保存完整 scene');
  ok(!fs.existsSync(expect + '.tmp'), '不应残留临时文件');
  const l = await rpc().stageSceneLoad({ projectId: doc.id, stageId: 'box_a' });
  ok(l && l.ok && l.found, '读取场景失败：' + JSON.stringify(l));
  ok(l.savedAt > 0 && l.scene.objects.length === 3, '读取内容不完整');
  ok(l.scene.cameras.length === 1 && l.scene.shots.length === 1, '机位/分镜应原样返回');
}

// ② 覆盖保存（真实编辑循环）
{
  const first = await rpc().stageSceneLoad({ projectId: doc.id, stageId: 'box_a' });
  await new Promise((r) => setTimeout(r, 5));
  const r = await rpc().stageSceneSave({ projectId: doc.id, stageId: 'box_a', scene: scene(5) });
  ok(r && r.ok, '覆盖保存失败');
  const l = await rpc().stageSceneLoad({ projectId: doc.id, stageId: 'box_a' });
  ok(l.scene.objects.length === 5, '覆盖后应读到 5 个对象');
  ok(l.savedAt > first.savedAt, '覆盖后 savedAt 应前进');
}

// ③ 无 stageId → craft/3dbox/scene.json（旧入口兼容）
{
  const r = await rpc().stageSceneSave({ projectId: doc.id, scene: scene(1) });
  ok(r && r.ok && r.file === path.join(projectDir, 'craft', '3dbox', 'scene.json'), '无 stageId 应写 scene.json，实际 ' + (r && r.file));
  const l = await rpc().stageSceneLoad({ projectId: doc.id });
  ok(l.ok && l.found && l.scene.objects.length === 1, '无 stageId 读取失败');
}

// ④ 结构 / 体积守卫
{
  ok((await rpc().stageSceneSave({ projectId: doc.id })).ok === false, '缺少 scene 必须失败');
  ok((await rpc().stageSceneSave({ projectId: doc.id, scene: { objects: 'x' } })).ok === false, 'objects 非数组必须失败');
  ok((await rpc().stageSceneSave({ projectId: doc.id, scene: scene(801) })).ok === false, '对象超过 800 必须失败');
  ok((await rpc().stageSceneSave({ projectId: doc.id, scene: scene(1, { cameras: 'x' }) })).ok === false, 'cameras 非数组必须失败');
  ok((await rpc().stageSceneSave({ projectId: doc.id, scene: scene(1, { shots: Array.from({ length: 241 }, () => ({})) }) })).ok === false, '分镜超过 240 必须失败');
  const orphan = await rpc().stageSceneSave({ projectId: 'p_missing', scene: scene(1) });
  ok(orphan && orphan.ok && path.resolve(orphan.file).startsWith(path.resolve(SANDBOX, 'projects')), '未知项目也必须落在 projects 根内，不得写出数据根：' + JSON.stringify(orphan));
}

// ⑤ stageId 路径安全：../ 不得逃出 scenes 目录
{
  const r = await rpc().stageSceneSave({ projectId: doc.id, stageId: '../../evil', scene: scene(1) });
  ok(r && r.ok, '非法 stageId 应被清洗后保存');
  const resolved = path.resolve(r.file);
  ok(resolved.startsWith(path.resolve(projectDir, 'craft', '3dbox', 'scenes')), 'stageId 清洗后仍逃出了 scenes 目录：' + r.file);
  ok(!resolved.includes('..'), '路径不应包含 ..');
}

// ⑥ 损坏文件：读取明确失败，不抛进程级异常
{
  const bad = path.join(projectDir, 'craft', '3dbox', 'scenes', 'bad.json');
  fs.writeFileSync(bad, '{ not json', 'utf8');
  const l = await rpc().stageSceneLoad({ projectId: doc.id, stageId: 'bad' });
  ok(l && l.ok === false && l.found === false && /读取失败/.test(l.error || ''), '损坏文件应明确失败：' + JSON.stringify(l));
  const wrong = path.join(projectDir, 'craft', '3dbox', 'scenes', 'wrong.json');
  fs.writeFileSync(wrong, JSON.stringify({ savedAt: 1, scene: { objects: {} } }), 'utf8');
  const w = await rpc().stageSceneLoad({ projectId: doc.id, stageId: 'wrong' });
  ok(w && w.ok === false, '结构不合法的场景应拒绝读取');
}

// ⑦ 客户端接线：三方取最新 + 防抖落盘 + 加载前不保存
{
  const cli = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  ok(cli.includes("hostRpc('stageSceneLoad'"), '客户端未读取项目场景');
  ok(cli.includes("hostRpc('stageSceneSave'"), '客户端未保存项目场景');
  ok(cli.includes('sceneLoadedRef') && cli.includes('sceneSavingRef'), '客户端缺少加载/保存守卫 ref');
  ok(/sceneSavingRef\.current = setTimeout\(\(\) => \{[\s\S]{0,400}?\}, 800\)/.test(cli), '客户端保存防抖应为 800ms');
  ok(cli.includes("from: 'scene'") && cli.includes("from: 'spec'"), '客户端缺少场景/规格双来源选择');
  ok(/sceneLoadedRef\.current = false/.test(cli) && /sceneLoadedRef\.current = true/.test(cli), '客户端缺少加载完成门闩');
  const host = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  ok(host.includes('async stageSceneSave') && host.includes('async stageSceneLoad'), 'Host 缺少场景文档 RPC');
  ok(host.includes("'3dbox', 'scenes'") || host.includes("'3dbox', 'scene.json'"), 'Host 未使用项目 craft 目录');
}

try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch { /* Windows 偶发占用 */ }
if (errs.length) {
  console.error('✗ 3D-BOX 场景存储测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 场景存储测试通过（项目落盘 / 覆盖 / 无 stage 兼容 / 结构守卫 / 路径安全 / 损坏容错 / 客户端接线）');
process.exit(0);
