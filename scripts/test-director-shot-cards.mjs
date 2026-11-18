// 正式回归：3D-BOX 分镜卡（重排保时长 / 缩略图与拖拽接线）
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = await import(pathToFileURL(path.join(ROOT, 'assets/director/engine.js')).href);
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

const makeScene = () => ({
  version: 2,
  objects: [],
  cameras: [{ id: 'ca', name: 'A' }, { id: 'cb', name: 'B' }, { id: 'cc', name: 'C' }],
  shots: [
    { id: 's1', cameraId: 'ca', start: 0, end: 2 },
    { id: 's2', cameraId: 'cb', start: 2, end: 5 },
    { id: 's3', cameraId: 'cc', start: 5, end: 10 },
  ],
  shot: { duration: 10 },
  env: {},
  lights: [],
});

// ① 向前重排：每段时长不变，时间从 0 连续铺开
{
  const sc = makeScene();
  ok(E.reorderShots(sc, 0, 2) === true, 'reorderShots 应返回 true');
  ok(sc.shots.map((s) => s.id).join(',') === 's2,s3,s1', '重排后顺序应为 s2,s3,s1，实际 ' + sc.shots.map((s) => s.id).join(','));
  const spans = sc.shots.map((s) => [s.start, s.end]);
  ok(spans[0][0] === 0 && spans[0][1] === 3, '第一段应为 0–3，实际 ' + JSON.stringify(spans[0]));
  ok(spans[1][0] === 3 && spans[1][1] === 8, '第二段应为 3–8，实际 ' + JSON.stringify(spans[1]));
  ok(spans[2][0] === 8 && spans[2][1] === 10, '第三段应为 8–10，实际 ' + JSON.stringify(spans[2]));
  ok(sc.shot.duration === 10, '总时长应保持 10，实际 ' + sc.shot.duration);
  for (let i = 1; i < sc.shots.length; i++) ok(sc.shots[i].start >= sc.shots[i - 1].end - 1e-9, '时间必须连续不重叠');
}

// ② 向后重排
{
  const sc = makeScene();
  ok(E.reorderShots(sc, 2, 0) === true, '向后重排应成功');
  ok(sc.shots.map((s) => s.id).join(',') === 's3,s1,s2', '顺序应为 s3,s1,s2');
  ok(sc.shots[0].start === 0 && Math.abs(sc.shots[0].end - 5) < 1e-9, 'C 时长应保持 5s');
  ok(Math.abs(sc.shot.duration - 10) < 1e-9, '总时长应保持 10');
}

// ③ 非法输入：不改场景
{
  const sc = makeScene();
  const before = JSON.stringify(sc);
  ok(E.reorderShots(sc, 0, 0) === false, '同位置应返回 false');
  ok(E.reorderShots(sc, -1, 1) === false, '负下标应返回 false');
  ok(E.reorderShots(sc, 0, 9) === false, '越界应返回 false');
  ok(E.reorderShots(sc, 0.5, 1) === false, '非整数应返回 false');
  ok(E.reorderShots(null, 0, 1) === false, '空场景应返回 false');
  ok(JSON.stringify(sc) === before, '失败时不应修改场景');
}

// ④ 缺 shot.duration 时补一个总时长
{
  const sc = makeScene();
  delete sc.shot;
  ok(E.reorderShots(sc, 1, 0) === true, '缺 shot 对象也应成功');
  ok(sc.shot && Math.abs(sc.shot.duration - 10) < 1e-9, '应补出总时长 10，实际 ' + (sc.shot && sc.shot.duration));
}

// ⑤ 客户端接线：分镜卡 / 缩略图 / 拖拽 / 点击跳转
{
  const cli = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
  ok(cli.includes("'data-role': 'dir-shot-cards'"), '缺少分镜卡容器');
  ok(cli.includes('dshic-dir-shotcard') && cli.includes('dshic-dir-shotthumb'), '缺少分镜卡/缩略图类');
  ok(cli.includes('shotThumbs') && cli.includes('createDirectorGlRenderer'), '缩略图未接入离屏渲染');
  ok(cli.includes('draggable: true') && cli.includes('shotDragRef') && cli.includes('E.reorderShots'), '分镜卡缺少拖拽重排');
  ok(cli.includes("setPlayT(start)") && cli.includes('activeCameraId: s2.cameraId'), '点击分镜卡应跳到起点并切机位');
  ok(cli.includes("'dirShotDragHint'") && cli.includes("'dirShotMoved'"), '缺少拖拽提示文案键');
  ok(cli.includes('width:128px') && cli.includes('aspect-ratio:16/9'), '分镜卡应是 16:9 缩略图卡');
}

if (errs.length) {
  console.error('✗ 3D-BOX 分镜卡测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 分镜卡测试通过（重排保时长 / 连续不重叠 / 非法输入 / 缩略图与拖拽接线）');
process.exit(0);
