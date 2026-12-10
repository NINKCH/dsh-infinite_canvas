#!/usr/bin/env node
/**
 * 视频节点历史版本切换回归：
 *  - 共享 switchHistoryVersion：生成中拒绝 / 无操作 / 成功三态
 *  - 视频切换必须作废旧尾帧缓存（last / tailpick 不能跨版本串用）
 *  - 外框重算、撤销栈、立即落盘
 *  - 角标与「更多 → 历史版本」必须走同一实现
 *
 * 运行：node scripts/test-video-history.mjs；退出码 0 = 通过。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = readFileSync(path.join(root, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) errs.push(m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）'); };

const start = src.indexOf('function switchHistoryVersion(');
const end = src.indexOf('async function runWorkflow(', start);
if (start < 0 || end < 0) {
  console.error('✗ 未找到 switchHistoryVersion（历史切换实现缺失）');
  process.exit(1);
}
const fnSrc = src.slice(start, end);

function runCase(state, nodeId, assetId) {
  let pushed = 0;
  let flushed = 0;
  let normalized = 0;
  const S = { running: !!state.running, graph: { nodes: { ...(state.nodes || {}) } } };
  const update = (fn) => fn(S);
  const api = new Function('S', 'update', 'pushHistory', 'flushSave', 'normalizeMediaNodeSize',
    fnSrc + '\nreturn switchHistoryVersion;')(
    S, update, () => { pushed++; }, () => { flushed++; }, () => { normalized++; },
  );
  const ret = api(nodeId, assetId);
  return { ret, S, pushed, flushed, normalized };
}

// 1) 正常切到旧版本：指针/状态归一 + 尾帧作废 + 重算/撤销/落盘
{
  const node = {
    id: 'v1', type: 'video',
    data: {
      assetId: 'a2', status: 'done', history: [{ assetId: 'a2', ts: 2 }, { assetId: 'a1', ts: 1 }],
      lastAssetId: 'tail2', lastPickAssetId: 'tailpick2', lastAssetVideo: 'a2', tailPickMeta: { x: 1 },
    },
  };
  const r = runCase({ running: false, nodes: { v1: node } }, 'v1', 'a1');
  eq(r.ret, 1, '切换到第 2 条历史应返回下标 1');
  eq(r.S.graph.nodes.v1.data.assetId, 'a1', '切换后 assetId 未更新');
  eq(r.S.graph.nodes.v1.data.status, 'done', '切换后状态未归一为 done');
  eq(r.S.graph.nodes.v1.data.error, null, '切换后 error 未清空');
  eq(r.S.graph.nodes.v1.data.demo, false, '切换后 demo 未清空');
  eq(r.S.graph.nodes.v1.data.lastAssetId, null, '切换后旧尾帧 lastAssetId 未作废');
  eq(r.S.graph.nodes.v1.data.lastPickAssetId, null, '切换后旧尾帧 lastPickAssetId 未作废');
  eq(r.S.graph.nodes.v1.data.lastAssetVideo, 'a1', '切换后 lastAssetVideo 未指向新版本');
  eq(r.S.graph.nodes.v1.data.tailPickMeta, null, '切换后 tailPickMeta 未作废');
  eq([r.normalized, r.pushed, r.flushed], [1, 1, 1], '切换成功后必须重算外框 + 入撤销栈 + 立即落盘');
}

// 2) 当前版本 / 不存在 / 空值：-1 且零副作用
{
  const node = { id: 'v1', type: 'video', data: { assetId: 'a1', history: [{ assetId: 'a1', ts: 1 }] } };
  let r = runCase({ running: false, nodes: { v1: node } }, 'v1', 'a1');
  eq(r.ret, -1, '切到当前版本应返回 -1');
  eq([r.normalized, r.pushed, r.flushed], [0, 0, 0], '切到当前版本不得有副作用');
  r = runCase({ running: false, nodes: { v1: node } }, 'v1', 'nope');
  eq(r.ret, -1, '切到不存在的版本应返回 -1');
  r = runCase({ running: false, nodes: { v1: node } }, 'v1', '');
  eq(r.ret, -1, '空 assetId 应返回 -1');
}

// 3) 生成中：-2，且绝不改节点
{
  const node = { id: 'v1', type: 'video', data: { assetId: 'a2', status: 'running', history: [{ assetId: 'a2' }, { assetId: 'a1' }] } };
  const r = runCase({ running: true, nodes: { v1: node } }, 'v1', 'a1');
  eq(r.ret, -2, '生成中应返回 -2');
  eq(r.S.graph.nodes.v1.data.assetId, 'a2', '生成中拒绝时不得改 assetId');
  eq([r.normalized, r.pushed, r.flushed], [0, 0, 0], '生成中拒绝不得有副作用');
}

// 4) doc 里残留 running 但全局空闲：允许切换（重启后自愈）
{
  const node = { id: 'v1', type: 'video', data: { assetId: 'a2', status: 'running', history: [{ assetId: 'a2' }, { assetId: 'a1' }] } };
  const r = runCase({ running: false, nodes: { v1: node } }, 'v1', 'a1');
  eq(r.ret, 1, 'status 残留 running 但全局空闲时应允许切换');
  eq(r.S.graph.nodes.v1.data.status, 'done', '自愈切换后状态应归一为 done');
}

// 5) 图片节点：切历史也不写视频专属尾帧字段
{
  const node = { id: 'i1', type: 'image', data: { assetId: 'b2', history: [{ assetId: 'b2' }, { assetId: 'b1' }] } };
  const r = runCase({ running: false, nodes: { i1: node } }, 'i1', 'b1');
  eq(r.ret, 1, '图片节点切历史应返回下标');
  eq(r.S.graph.nodes.i1.data.lastAssetId, undefined, '图片节点不得写 lastAssetId');
  eq(r.S.graph.nodes.i1.data.lastAssetVideo, undefined, '图片节点不得写 lastAssetVideo');
}

// 6) 源码契约：两处入口共用；旧 setData 残留清零；角标样式为实底
ok(/switchHistoryVersion\(n\.id, hh\.assetId\)/.test(src), '「更多 → 历史版本」未走共享实现');
ok(/switchHistoryVersion\(n\.id, assetId\)/.test(src), '节点历史角标未走共享实现');
ok(!/setData\('assetId', hh\.assetId\)/.test(src), '仍残留旧的 setData(assetId) 切换路径');
ok(/\.dshic-hist-btn\{[^}]*background:var\(--dsw-alias-bg-layer-1\)/.test(src), '历史角标必须实底（UI-RULES #6）');
ok(!/\.dshic-hist-btn\{[^}]*background:rgba\(/.test(src), '历史角标不得用半透明 rgba 底色');

if (errs.length) {
  console.error('✗ 视频历史版本测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 视频历史版本测试通过（共享实现 / 三态门 / 尾帧作废 / 重算撤销落盘 / 两处入口同源）');
