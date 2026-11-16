#!/usr/bin/env node
// 正式回归：3D-BOX 场景脚本（0.22 B1）——沙箱安全/确定性/白名单过滤/编译校验。
// 运行：node scripts/test-director-script.mjs；退出码 0=通过。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = await import(pathToFileURL(path.join(ROOT, 'assets/director/engine.js')).href);
E.registerGltfAsset('xbot', E.decodeModelPack(JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/director/models/xbot.json'), 'utf8'))));
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

const GOOD = `
stage.character('a', { pos: { x: 0, z: 0 }, clip: 'idle', preset: 'female_slim', h: 1.66, pose: 'walk_a' });
stage.character('b', { pos: { x: 2, z: 0 }, clip: 'walk' });
stage.move('b', [{ x: 2, z: 0 }, { x: 4, z: 2 }], { mode: 'curve' });
stage.prop('tree1', { assetId: 'xbot', pos: { x: -2, z: 1 } });
stage.camera({ id: 'cam1', pos: { x: 0, y: 1.9, z: 5.2 }, target: { x: 0, y: 1, z: 0 }, fov: 44 });
stage.duration(10);
`;

// ---- 1) 正常脚本编译出合法 spec；同 src 同 seed 逐字节确定 ----
{
  const r1 = E.runSceneScript(GOOD, { seed: 1 });
  ok(r1 && r1.ok === true && r1.spec, '正常脚本应编译成功（' + JSON.stringify(r1 && r1.errors) + '）');
  ok(r1.spec.characters.length === 2 && r1.spec.props.length === 1, 'spec 应含 2 角色 1 道具');
  ok(r1.spec.characters[0].preset === 'female_slim' && r1.spec.characters[0].h === 1.66 && r1.spec.characters[0].pose === 'walk_a', 'character 应透传 preset/h/pose（评审 #14）');
  ok(r1.spec.duration === 10, 'duration 应为 10');
  ok(r1.spec.characters[1].path && r1.spec.characters[1].path.length === 2 && r1.spec.characters[1].pathMode === 'curve', 'move 应写路径');
  ok(Array.isArray(r1.spec.cameras) && r1.spec.cameras[0].id === 'cam1', 'camera 应进 spec.cameras');
  const r2 = E.runSceneScript(GOOD, { seed: 1 });
  ok(JSON.stringify(r1.spec) === JSON.stringify(r2.spec), '同脚本两次编译输出必须逐字节一致（确定性）');
  // 产物可走现有编译管线（buildStageFromSpec 内部已跑过；这里显式再验）
  const scene = E.buildStageFromSpec(r1.spec);
  ok(scene && Array.isArray(scene.objects) && scene.objects.length >= 2, '编译产物可建舞台');
}

// ---- 2) 死循环模式直接拒绝（有限时间返回） ----
{
  const t0 = Date.now();
  const r = E.runSceneScript('while (true) { stage.character("x", {}); }', {});
  const dt = Date.now() - t0;
  ok(r && r.ok === false && /无界循环/.test(r.errors.join('')), 'while(true) 应被拒绝');
  ok(dt < 2000, '拒绝必须立即返回（' + dt + 'ms）');
  const r2 = E.runSceneScript('for (;;) { stage.prop("x", {}); }', {});
  ok(r2 && r2.ok === false && /无界循环/.test(r2.errors.join('')), 'for(;;) 应被拒绝');
}

// ---- 3) 沙箱逃逸拒绝：fetch/document/URL 黑名单；throw 被捕获 ----
{
  const r = E.runSceneScript('fetch("http://x");', {});
  ok(r && r.ok === false && /禁用标识符/.test(r.errors.join('')), 'fetch 必须在黑名单并报错');
  const r2 = E.runSceneScript('document.createElement("div");', {});
  ok(r2 && r2.ok === false && /禁用标识符/.test(r2.errors.join('')), 'document 必须在黑名单并报错');
  const r3 = E.runSceneScript('const u = new URL("http://x");', {});
  ok(r3 && r3.ok === false && /禁用标识符/.test(r3.errors.join('')), 'URL 必须在黑名单并报错');
  const r4 = E.runSceneScript('throw new Error("boom");', {});
  ok(r4 && r4.ok === false && /boom/.test(r4.errors.join('')), '运行时 throw 应被捕获并带回错误');
  const r5 = E.runSceneScript('// 注释里可以自由提到 fetch 而不触发黑名单\nstage.character("a", {});', {});
  ok(r5 && r5.ok === true, '注释中的黑名单词不应误伤');
}

// ---- 4) 超长脚本拒绝 ----
{
  const big = 'stage.character("a", {});'.repeat(4000);
  const r = E.runSceneScript(big, {});
  ok(r && r.ok === false && /64KB/.test(r.errors.join('')), '超长脚本应拒绝（64KB 上限）');
}

// ---- 5) 编造 assetId：白名单过滤 + 告警（与 edit 白名单同语义） ----
{
  const r = E.runSceneScript(`
    stage.character('a', { assetId: 'meshy_fake_char', pos: { x: 0, z: 0 } });
    stage.prop('p1', { assetId: 'meshy_fake_prop', pos: { x: 1, z: 1 } });
    stage.prop('p2', { assetId: 'xbot', pos: { x: 2, z: 1 } });
  `, {});
  ok(r && r.ok === true, '编造 assetId 不应整体失败');
  const fakeChar = r.spec.characters.find((c) => c.id === 'a');
  ok(fakeChar && fakeChar.assetId === 'xbot', '编造角色 assetId 应回退 xbot');
  ok(!r.spec.props.some((p) => p.id === 'p1'), '编造道具应被移除');
  ok(r.spec.props.some((p) => p.id === 'p2'), '已注册道具应保留');
  ok((r.warnings || []).length >= 2, '编造应产生告警（实际 ' + (r.warnings || []).length + '）');
}

// ---- 6) API 错误：收集后 ok:false，不产出 spec（错误不落盘） ----
{
  const r = E.runSceneScript(`
    stage.move('ghost', [{ x: 0, z: 0 }, { x: 1, z: 1 }]);
    stage.character('a', {});
    stage.move('a', [{ x: 0, z: 0 }]);
  `, {});
  ok(r && r.ok === false && r.spec === null, 'API 错误应 ok:false 且不产出 spec');
  ok(r.errors.length === 2, 'API 错误应收集（未知角色 + 缺路径，实际 ' + JSON.stringify(r && r.errors) + '）');
}

// ---- 7) keys 关键帧与 cameraMove 时序 ----
{
  const r = E.runSceneScript(`
    stage.character('a', { pos: { x: 0, z: 0 } });
    stage.move('a', null, { keys: [{ t: 0, x: 0, z: 0 }, { t: 3, x: 2, z: 0, rotY: 90 }] });
  `, {});
  ok(r && r.ok === true && Array.isArray(r.spec.characters[0].keys) && r.spec.characters[0].keys.length === 2, 'keys 关键帧应进 spec');
}

// ---- 8) B2：canvas_director_stage action=script 端到端（工具层） ----
{
  const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ic-ds2-'));
  fs.writeFileSync(path.join(sandboxRoot, 'config.json'), JSON.stringify({ dataRoot: sandboxRoot }));
  process.env.DSH_IC_PROJECTS_DIR = path.join(sandboxRoot, 'projects');
  process.env.DSH_IC_CONFIG_PATH = path.join(sandboxRoot, 'config.json');
  const tools2 = [];
  const ctx2 = {
    effect(fn) { fn(); return () => {}; },
    get(n) { return n === 'skills' ? { registerProvider: () => ({}) } : undefined; },
    webServer: { register: () => () => {} },
    tools: { register: (d) => { tools2.push(d); return () => {}; } },
  };
  const mod2 = await import(pathToFileURL(path.join(ROOT, 'index.js')).href);
  mod2.apply(ctx2);
  const ds = tools2.find((t) => t.name === 'canvas_director_stage');
  ok(!!ds, '缺 canvas_director_stage');
  if (ds) {
    ok(ds.parameters && ds.parameters.properties && ds.parameters.properties.script, 'schema 缺 script 参数');
    ok(ds.parameters.properties.seed, 'schema 缺 seed 参数');
    // 正常脚本端到端：编译 + 保存
    const pid = 'proj_script';
    const good = await ds.execute({ action: 'script', projectId: pid, seed: 1, script: `
stage.character('a', { pos: { x: 0, z: 0 }, clip: 'idle', preset: 'female_slim', h: 1.66, pose: 'walk_a' });
stage.character('b', { pos: { x: 2, z: 0 } });
stage.move('b', [{ x: 2, z: 0 }, { x: 4, z: 2 }]);
stage.duration(9);
    ` }, {});
    ok(good && good.ok === true && good.spec, 'script action 端到端应成功（实际：' + JSON.stringify(good && good.text).slice(0, 150) + '）');
    ok(good && good.spec && good.spec.characters.length === 2 && good.spec.duration === 9, '保存的 spec 应含 2 角色与 duration=9');
    ok(good && /已编译并写入舞台/.test(good.text || ''), '成功文案应含「已编译并写入舞台」');
    // 坏脚本：结构化错误返回
    const bad = await ds.execute({ action: 'script', projectId: pid, script: 'while (true) {}' }, {});
    ok(bad && bad.ok === false && Array.isArray(bad.errors) && /无界循环/.test(bad.errors.join('')), '坏脚本应返回 ok:false + errors');
    // 缺 script 参数
    const missing = await ds.execute({ action: 'script', projectId: pid }, {});
    ok(missing && missing.ok === false && /需要 script/.test(String(missing.text || missing.error || '')), '缺 script 应报错');
    // ---- 评审 C#2：Host node:vm 安全（引擎黑名单不是边界） ----
    const esc1 = await ds.execute({ action: 'script', projectId: pid, script: "stage.seed(global['pro'+'cess'].pid);" }, {});
    ok(esc1 && esc1.ok === false, 'global.process 逃逸必须被 vm 拒绝');
    const esc2 = await ds.execute({ action: 'script', projectId: pid, script: "({}).constructor.constructor('return this')();" }, {});
    ok(esc2 && esc2.ok === false, 'constructor.constructor 字符串代码生成必须被 vm 拒绝');
    const esc3 = await ds.execute({ action: 'script', projectId: pid, script: 'const g = \\u0067lobal; stage.seed(g);' }, {});
    ok(esc3 && esc3.ok === false, 'Unicode 转义 global 必须失败');
    const t0 = Date.now();
    const slow = await ds.execute({ action: 'script', projectId: pid, script: 'for (let i = 0; i < 1e12; i++) {}' }, {});
    ok(slow && slow.ok === false, '巨型同步循环必须被 vm 超时打断');
    ok(Date.now() - t0 < 8000, '超时必须在数秒内返回（实际 ' + (Date.now() - t0) + 'ms）');
    const many = 'stage.character("c", {});'.repeat(70);
    const cap = await ds.execute({ action: 'script', projectId: pid, script: many }, {});
    ok(cap && cap.ok === false && /上限/.test((cap.errors || []).join('')), '角色数超上限应拒绝');
    const noCam = await ds.execute({ action: 'script', projectId: pid, script: 'stage.character("solo", { pos: { x: 0, z: 0 } });' }, {});
    ok(noCam && noCam.ok === true && Array.isArray(noCam.spec.cameras) && noCam.spec.cameras.length >= 1, '无机位脚本应自动补默认机位');
    // help 文案提到 script

    const h = await ds.execute({ action: 'help' }, {});
    ok(h && h.ok === true, 'help 可用');

    // ---- 9) B3：导演 brief 参考图入口（assetIds ≤4；无 attachments 如实报错） ----
    ok(ds.parameters.properties.assetIds, 'schema 缺 assetIds 参数');
    const tooMany = await ds.execute({ action: 'brief', projectId: pid, brief: '夜间码头追逐', assetIds: ['a', 'b', 'c', 'd', 'e'] }, {});
    ok(tooMany && tooMany.ok === false && /最多 4 张/.test(tooMany.error || tooMany.text || ''), 'assetIds>4 应拒绝');
    const noAtt = await ds.execute({ action: 'brief', projectId: pid, brief: '夜间码头追逐', assetIds: ['a1'] }, {});
    ok(noAtt && noAtt.ok === false && /不支持图片输入/.test(noAtt.error || noAtt.text || ''), '无 attachments + assetIds 应如实报不支持图片（实际：' + JSON.stringify(noAtt && (noAtt.error || noAtt.text)) + '）');
  }
}

if (errs.length) {
  console.error('✘ director-script 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ director-script 测试通过（沙箱拒绝/确定性/白名单过滤/keys/编译校验）');
