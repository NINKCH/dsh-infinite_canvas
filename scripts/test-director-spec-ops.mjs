// 正式回归：3D-BOX 文档差分编辑协议（原子操作 / 路径校验 / 整批回滚 / 摘要）
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPS = await import(pathToFileURL(path.join(ROOT, 'assets/director/spec-ops.js')).href);
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const throws = (fn, re, m) => {
  try { fn(); errs.push(m + '（未抛错）'); } catch (e) { if (re && !re.test(String((e && e.message) || e))) errs.push(m + '（错误信息不符：' + String((e && e.message) || e) + '）'); }
};

const base = () => ({
  title: '巷战',
  duration: 6,
  env: { preset: 'studio', bg: '#101418' },
  characters: [
    { name: '男主', pos: [0, 0, 0], rotY: 0, pose: 'fight', keys: [{ t: 0, pos: [0, 0, 0], rotY: 0 }] },
    { name: '反派', pos: [3, 0, 2], pose: 'crouch' },
  ],
  props: [{ name: '木箱', preset: 'box', pos: [1, 0, -1], scale: [1, 1, 1] }],
  cameras: [
    { name: 'A', pos: [0, 1.6, 4], target: [0, 1, 0], fov: 42 },
    { name: 'B', pos: [4, 1.6, 0], target: [0, 1, 0], fov: 35 },
  ],
  shots: [{ camera: 'A', start: 0, end: 3 }, { camera: 'B', start: 3, end: 6 }],
});

// ① 按 index / name 替换嵌套字段
{
  const src = base();
  const r1 = OPS.applySpecOperations(src, [{ section: 'characters', index: 0, path: ['pos'], op: 'replace', value: [1, 0, 2] }]);
  ok(r1.spec.characters[0].pos[0] === 1 && r1.spec.characters[0].pos[2] === 2, '按 index 替换角色坐标失败');
  ok(r1.applied === 1, 'applied 计数应为 1');
  const r2 = OPS.applySpecOperations(src, [{ section: 'characters', name: '反派', path: ['pose'], op: 'replace', value: 'punch' }]);
  ok(r2.spec.characters[1].pose === 'punch', '按 name 替换姿态失败');
  const r3 = OPS.applySpecOperations(src, [{ section: 'cameras', name: 'B', path: ['fov'], op: 'replace', value: 28 }]);
  ok(r3.spec.cameras[1].fov === 28, '按机位 name 替换 fov 失败');
}

// ② 追加 / 删除（数组项与嵌套数组）
{
  const src = base();
  const addProp = OPS.applySpecOperations(src, [{ section: 'props', path: ['-'], op: 'add', value: { name: '桌子', preset: 'box', pos: [0, 0, 0], scale: [1, 1, 1] } }]);
  ok(addProp.spec.props.length === 2 && addProp.spec.props[1].name === '桌子', 'path ["-"] 追加数组项失败');
  const insertCam = OPS.applySpecOperations(src, [{ section: 'cameras', index: 0, path: [], op: 'add', value: { name: 'C', pos: [0, 2, 4], target: [0, 1, 0], fov: 50 } }]);
  ok(insertCam.spec.cameras.length === 3 && insertCam.spec.cameras[0].name === 'C', 'index 插入数组项失败');
  const addKey = OPS.applySpecOperations(src, [{ section: 'characters', name: '男主', path: ['keys', '-'], op: 'add', value: { t: 1, pos: [1, 0, 0], rotY: 0.4 } }]);
  ok(addKey.spec.characters[0].keys.length === 2, '嵌套数组追加关键帧失败');
  const delProp = OPS.applySpecOperations(src, [{ section: 'props', index: 0, path: [], op: 'remove' }]);
  ok(delProp.spec.props.length === 0, '删除数组项失败');
  const delField = OPS.applySpecOperations(src, [{ section: 'characters', index: 0, path: ['keys'], op: 'remove' }]);
  ok(delField.spec.characters[0].keys === undefined, '删除嵌套字段失败');
}

// ③ 对象 section 的字段编辑
{
  const r = OPS.applySpecOperations(base(), [{ section: 'env', path: ['preset'], op: 'replace', value: 'night' }]);
  ok(r.spec.env.preset === 'night', 'env.preset 替换失败');
  const add = OPS.applySpecOperations(base(), [{ section: 'env', path: ['fog'], op: 'add', value: { near: 1, far: 30 } }]);
  ok(add.spec.env.fog && add.spec.env.fog.far === 30, 'env.fog 新增失败');
}

// ④ 整批原子性：第二条非法 → 第一条也不生效
{
  const src = base();
  const before = JSON.stringify(src);
  throws(() => OPS.applySpecOperations(src, [
    { section: 'env', path: ['preset'], op: 'replace', value: 'night' },
    { section: 'characters', index: 9, path: ['pose'], op: 'replace', value: 'punch' },
  ]), /下标越界/, '非法下标应整批失败');
  ok(JSON.stringify(src) === before, '失败后原 spec 不应被修改（原子性）');
  const r = OPS.applySpecOperations(src, [{ section: 'env', path: ['preset'], op: 'replace', value: 'night' }]);
  ok(r.spec !== src && src.env.preset === 'studio', '返回结果必须是深拷贝，不能改到入参');
  r.spec.env.preset = 'daylight';
  ok(src.env.preset === 'studio', '修改返回结果不应影响原 spec');
}

// ⑤ 路径与协议守卫
{
  throws(() => OPS.applySpecOperations(base(), [{ section: '__proto__', path: ['x'], op: 'add', value: 1 }]), /不支持的 section/, '原型 section 必须拒绝');
  throws(() => OPS.applySpecOperations(base(), [{ section: 'env', path: ['__proto__', 'polluted'], op: 'add', value: 1 }]), /原型字段/, '原型路径必须拒绝');
  throws(() => OPS.applySpecOperations(base(), [{ section: 'env', path: ['preset'], op: 'add', value: 'night' }]), /已存在/, 'add 覆盖已有字段必须拒绝');
  throws(() => OPS.applySpecOperations(base(), [{ section: 'env', path: ['missing'], op: 'replace', value: 1 }]), /不存在/, 'replace 未命中必须拒绝');
  const removed = OPS.applySpecOperations(base(), [{ section: 'characters', index: 0, path: ['pose'], op: 'remove' }]);
  ok(removed.spec.characters[0].pose === undefined, 'remove 不需要 value，且应删掉字段');
  throws(() => OPS.applySpecOperations(base(), [{ section: 'characters', index: 0, path: ['pose'], op: 'rename', value: 1 }]), /不支持的操作/, '未知操作必须拒绝');
  throws(() => OPS.applySpecOperations(base(), [{ section: 'cameras', name: '不存在', path: ['fov'], op: 'replace', value: 30 }]), /找不到/, 'name 未命中必须拒绝');
  throws(() => OPS.applySpecOperations(base(), []), /不能为空/, '空 operations 必须拒绝');
  const many = Array.from({ length: 101 }, () => ({ section: 'env', path: ['preset'], op: 'replace', value: 'night' }));
  throws(() => OPS.applySpecOperations(base(), many), /最多/, '超过 100 条必须拒绝');
  const huge = [{ section: 'title', path: [], op: 'replace', value: 'x'.repeat(600000) }];
  throws(() => OPS.applySpecOperations(base(), huge), /500 KB|超过/, '超过 500KB 必须拒绝');
}

// ⑥ 结构校验（文档级）
{
  const noCam = base(); noCam.cameras = [];
  ok(OPS.validateSpecDocument(noCam).some((e) => e.includes('机位')), '缺少机位必须报错');
  const noShot = base(); noShot.shots = [];
  ok(OPS.validateSpecDocument(noShot).some((e) => e.includes('分镜')), '缺少分镜必须报错');
  const badShot = base(); badShot.shots = [{ camera: 'A', start: 3, end: 2 }];
  ok(OPS.validateSpecDocument(badShot).some((e) => e.includes('end')), 'end<=start 必须报错');
  const badDur = base(); badDur.duration = 0.1;
  ok(OPS.validateSpecDocument(badDur).some((e) => e.includes('duration')), 'duration 过小必须报错');
  const badType = base(); badType.characters = {};
  ok(OPS.validateSpecDocument(badType).some((e) => e.includes('characters')), 'characters 非数组必须报错');
  ok(OPS.validateSpecDocument(base()).length === 0, '合法 spec 不应报错');
}

// ⑦ 摘要：只给名字与计数
{
  const s = OPS.specSummary(base());
  ok(s.counts.characters === 2 && s.counts.cameras === 2 && s.counts.shots === 2, '摘要计数错误');
  ok(s.names.characters.join(',') === '男主,反派', '摘要角色名错误');
  ok(s.shots.length === 2 && s.shots[1].camera === 'B', '摘要分镜错误');
  ok(JSON.stringify(s).length < 800, '摘要不应接近整份文档');
}

// ⑧ Host 接线：改景必须先走差分，保留整份 spec 兜底
{
  const host = readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  ok(host.includes("from './assets/director/spec-ops.js'"), 'index.js 未引入差分编辑模块');
  ok(host.includes('applySpecOperations(currentSpec, parsed.operations)'), 'Host 未应用差分操作');
  ok(host.includes("mode: 'patch'") && host.includes("mode: 'full'"), 'Host 缺少差分/整份双模式返回');
  ok(host.includes('DIRECTOR_PATCH_SYSTEM') && host.includes('{"operations"'), 'Host 缺少差分编辑提示词');
  ok(host.includes('applied: edited.applied') && host.includes("mode: edited.mode"), 'Host RPC 未透出差分模式/修改数');
  const cli = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  ok(cli.includes("r.mode === 'patch'") && cli.includes('处修改'), '客户端未显示差分修改数');
}

if (errs.length) {
  console.error('✗ 3D-BOX 差分编辑测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 差分编辑测试通过（原子操作 / 路径守卫 / 整批回滚 / 结构校验 / 摘要 / Host 接线）');
process.exit(0);
