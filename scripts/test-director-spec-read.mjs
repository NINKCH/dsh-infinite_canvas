// 正式回归：3D-BOX 差分读取（局部读 / schema / 守卫 / 读取-编辑循环接线）
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPS = await import(pathToFileURL(path.join(ROOT, 'assets/director/spec-ops.js')).href);
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

const makeSpec = () => ({
  title: '巷战',
  duration: 6,
  env: { preset: 'studio', bg: '#101418' },
  characters: [
    { name: '男主', pos: [0, 0, 0], pose: 'fight', keys: [{ t: 0, pos: [0, 0, 0] }] },
    { name: '反派', pos: [3, 0, 2], pose: 'crouch' },
  ],
  props: [{ name: '木箱', preset: 'box', pos: [1, 0, -1] }],
  cameras: [{ name: 'cam1', pos: [0, 1.6, 4], target: [0, 1, 0], fov: 42 }],
  shots: [{ camera: 'cam1', start: 0, end: 6 }],
});

// ① 只给名字与计数（发现目标，不塞整段）
{
  const r = OPS.readSpecSlices(makeSpec(), [{ section: 'characters' }, { section: 'props' }]);
  ok(r.results.length === 2 && r.results[0].ok && r.results[1].ok, '数组 section 摘要读取失败');
  ok(r.results[0].value.count === 2 && r.results[0].value.names.join(',') === '男主,反派', '角色名/数量错误');
  ok(r.results[0].value.names && !r.results[0].value.items, '摘要不应返回完整对象');
}

// ② 按 index / name / path 读局部
{
  const r = OPS.readSpecSlices(makeSpec(), [
    { section: 'characters', index: 0, path: ['pose'] },
    { section: 'characters', name: '反派', path: ['pos'] },
    { section: 'characters', name: '男主', path: ['keys', 0, 't'] },
    { section: 'cameras', index: 0, path: ['fov'] },
    { section: 'env', path: ['preset'] },
    { section: 'duration' },
  ]);
  ok(r.results[0].value === 'fight', 'index+path 读取失败');
  ok(Array.isArray(r.results[1].value) && r.results[1].value[0] === 3, 'name+path 读取失败');
  ok(r.results[2].value === 0, '嵌套数组下标读取失败');
  ok(r.results[3].value === 42, '机位字段读取失败');
  ok(r.results[4].value === 'studio', '对象 section 字段读取失败');
  ok(r.results[5].value === 6, '顶层字段读取失败');
}

// ③ schema 查询
{
  const r = OPS.readSpecSlices(makeSpec(), [{ schema: 'cameras' }, { schema: 'characters' }, { schema: 'shots' }]);
  ok(r.results.every((x) => x.ok && typeof x.value === 'string' && x.value.length > 10), 'schema 提示应为非空字符串');
  ok(/fov/.test(r.results[0].value) && /keys/.test(r.results[0].value), 'cameras schema 缺少字段');
  ok(/poseAnim/.test(r.results[1].value) && /path/.test(r.results[1].value), 'characters schema 缺少字段');
  let threw = false;
  try { OPS.specSchemaHint('__proto__'); } catch { threw = true; }
  ok(threw, '未知 schema 必须抛错');
}

// ④ 单项失败不影响整轮；错误可读
{
  const r = OPS.readSpecSlices(makeSpec(), [
    { section: 'characters', name: '不存在', path: ['pose'] },
    { section: 'characters', index: 0, path: ['nope'] },
    { section: 'characters' },
    { section: 'bad' },
    { section: 'characters', index: 0, path: ['__proto__'] },
  ]);
  ok(r.results[0].ok === false && /找不到/.test(r.results[0].error), 'name 未命中应报错');
  ok(r.results[1].ok === false && /路径不存在/.test(r.results[1].error), 'path 未命中应报错');
  ok(r.results[2].ok === true, '同轮其它读取不应被前两项拖死');
  ok(r.results[3].ok === false && /不支持的 section/.test(r.results[3].error), '未知 section 应报错');
  ok(r.results[4].ok === false && /原型/.test(r.results[4].error), '原型路径应拒绝');
}

// ⑤ 上限：单轮 12 项 / 20 KB
{
  const many = Array.from({ length: 13 }, () => ({ section: 'env', path: ['preset'] }));
  const r = OPS.readSpecSlices(makeSpec(), many);
  ok(r.results.length === 1 && r.results[0].ok === false && /最多/.test(r.results[0].error), '超过 12 项应拒绝整轮');
  const big = makeSpec();
  big.env.note = 'x'.repeat(25000);
  const r2 = OPS.readSpecSlices(big, [{ section: 'env', path: ['note'] }]);
  ok(r2.results[0].ok === false && /20 KB/.test(r2.results[0].error), '超过 20KB 应拒绝单项');
}

// ⑥ 只读：不改原 spec
{
  const spec = makeSpec();
  const before = JSON.stringify(spec);
  OPS.readSpecSlices(spec, [{ section: 'characters', index: 0, path: ['pos'] }]);
  ok(JSON.stringify(spec) === before, '读取不应修改 spec');
}

// ⑦ Host 接线：摘要 + 读取回填 + 最多 4 轮；首轮不再塞整份 spec
{
  const host = readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  ok(host.includes('readSpecSlices'), 'Host 未引入 readSpecSlices');
  ok(host.includes('HOST READ RESULT #'), 'Host 未把读取结果回填给模型');
  ok(/attempt < 4/.test(host), '读取-编辑循环应允许 4 轮');
  ok(/readRounds >= 3/.test(host), '读取轮次上限缺失');
  ok(/"read":\[/.test(host) || host.includes('{"read"'), '提示词缺少 read 协议');
  const patchBlock = host.slice(host.indexOf('for (let attempt = 0; attempt < 4; attempt++)'), host.indexOf('// ② 兜底'));
  ok(!patchBlock.includes('CURRENT SPEC JSON'), '差分首轮不应再塞整份 spec');
  ok(patchBlock.includes('CURRENT SPEC SUMMARY:'), '差分首轮缺少摘要');
}

if (errs.length) {
  console.error('✗ 3D-BOX 差分读取测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 差分读取测试通过（局部读 / schema / 失败隔离 / 12 项与 20KB 上限 / 只读 / 读取-编辑循环接线）');
process.exit(0);
