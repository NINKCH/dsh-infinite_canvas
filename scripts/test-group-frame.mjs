#!/usr/bin/env node
// 正式回归：分组框随成员自动伸缩（0.22 修复）——
//   ① 成员被拖出 → 组框扩张始终包含成员；成员收拢 → 组框收缩；
//   ② 拖组框整体 = 成员一起动（drag.nodeStarts 携带成员，组框相对成员位置锁定）；
//   ③ 推挤/尺寸变化后的组框同步同样生效。
// 静态接线 + 纯函数级验证（沙箱加载 client.js 的模式照抄 test-panel-layout）。
// 运行：node scripts/test-group-frame.mjs；退出码 0=通过。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => ok(String(a) === String(b), m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）');
const noop = () => {};
const fakeReact = { createElement: () => ({ __el: true }), useState: () => ['', noop], useEffect: () => {}, useRef: (v) => ({ current: v }) };
const elStub = () => ({
  style: {}, dataset: {}, children: [], textContent: '', id: '',
  appendChild: noop, removeChild: noop, remove: noop, setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
  addEventListener: noop, removeEventListener: noop, querySelector: () => null, querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
  getContext: () => new Proxy({}, { get: (t, p) => (p === 'measureText' ? () => ({ width: 10 }) : noop), set: () => true }),
  toDataURL: () => 'data:,', classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
});
const documentStub = {
  createElement: (tag) => { const el = elStub(); if (tag === 'canvas') el.captureStream = () => ({ addTrack: noop }); return el; },
  createTextNode: (t) => ({ nodeValue: String(t) }),
  head: elStub(), body: elStub(), documentElement: elStub(),
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  elementFromPoint: () => null, activeElement: null, addEventListener: noop, removeEventListener: noop,
};
const lsStore = new Map();
const lsStub = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k), clear: () => lsStore.clear(),
};
lsStore.set('dsh-ic:projects', JSON.stringify([{ id: 'p_g', name: 'P', createdAt: 1, updatedAt: 1 }]));
lsStore.set('dsh-ic:active', JSON.stringify('p_g'));
lsStore.set('dsh-ic:graph:p_g', JSON.stringify({ nodes: {}, edges: [], view: { x: 0, y: 0, scale: 1 } }));
const sandbox = {
  window: { devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, addEventListener: noop, removeEventListener: noop, AudioContext: undefined, webkitAudioContext: undefined, __DSH_IC_SMOKE__: true, localStorage: lsStub },
  document: documentStub, localStorage: lsStub,
  navigator: { userAgent: 'test-group-frame', clipboard: { writeText: async () => {} } },
  location: { href: 'http://127.0.0.1:1/', reload: noop },
  fetch: async () => ({ ok: true, status: 200, text: async () => '{"ok":true}', json: async () => ({ ok: true }) }),
  requestAnimationFrame: (fn) => { fn(); return 0; }, cancelAnimationFrame: noop,
  setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
  console, performance, Blob, URL, AbortController, AbortSignal, structuredClone, crypto,
  Image: class { constructor() { this.src = ''; } },
  Audio: class { constructor() { this.src = ''; } },
  FileReader: class { readAsDataURL() {} readAsArrayBuffer() {} readAsText() {} },
  CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
  Event: class { constructor(t) { this.type = t; } },
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  indexedDB: { open: () => { const req = {}; setTimeout(() => { try { req.onerror && req.onerror(); } catch { /* 忽略 */ } }, 0); return req; } },
  alert: noop, confirm: () => false, prompt: () => null,
};
sandbox.globalThis = sandbox;
const vm = (await import('node:vm')).default;
vm.createContext(sandbox);
let mod = null;
sandbox.window.__ModuleLoader__ = { load(def) { mod = def; } };
vm.runInContext(src, sandbox, { filename: 'client.js' });
if (!mod) { console.error('✘ client.js 加载执行失败'); process.exit(1); }
const plugin = mod.factory((name) => { if (name === 'react') return fakeReact; throw new Error('unexpected require: ' + name); });
try {
  plugin.apply({
    effect(fn) { fn(); }, locale: { register: noop, subscribe: () => () => {} },
    slots: { inject(n, cb) { cb(); }, register: () => () => {} },
    sidebarRightTabs: { register: () => () => {} },
  });
} catch { /* 缝隙在异步尾段 */ }
for (let i = 0; i < 20 && !sandbox.window.__DSH_IC_CANVAS__; i++) await new Promise((r) => setTimeout(r, 25));
const SEAM = sandbox.window.__DSH_IC_CANVAS__;
ok(!!SEAM && typeof SEAM.recomputeGroupFrames === 'function', '__DSH_IC_CANVAS__ 缺 recomputeGroupFrames（组框自适应）');

if (SEAM && typeof SEAM.recomputeGroupFrames === 'function') {
  // 构造图：组框 g1 + 两个成员 a/b
  const setState = SEAM.setStateForTest || null;
  ok(!!setState, '__DSH_IC_CANVAS__ 缺 setStateForTest（测试注入图状态）');
  if (setState) {
    setState({
      nodes: {
        g1: { id: 'g1', type: 'group', x: 100, y: 100, w: 1000, h: 900, z: 2, data: { members: ['a', 'b'], label: '分组', collapsed: false } },
        a: { id: 'a', type: 'text', x: 140, y: 160, w: 360, h: 360, z: 1, data: {} },
        b: { id: 'b', type: 'text', x: 620, y: 300, w: 360, h: 360, z: 1, data: {} },
      },
      edges: [], view: { x: 0, y: 0, scale: 1 },
    });
    // ① 成员拖出：b 移到组框外 → 重算后组框扩张包含 b
    SEAM.setStateForTest({
      nodes: {
        g1: { id: 'g1', type: 'group', x: 100, y: 100, w: 1000, h: 900, z: 2, data: { members: ['a', 'b'], label: '分组', collapsed: false } },
        a: { id: 'a', type: 'text', x: 140, y: 160, w: 360, h: 360, z: 1, data: {} },
        b: { id: 'b', type: 'text', x: 1400, y: 1600, w: 360, h: 360, z: 1, data: {} },
      },
      edges: [], view: { x: 0, y: 0, scale: 1 },
    });
    SEAM.recomputeGroupFrames(['b']);
    const st1 = SEAM.stateForTest();
    const g1 = st1.nodes.g1;
    eq(g1.x, 116, '扩张：minX = min(a.x,b.x) - pad');
    eq(g1.y, 136, '扩张：minY = min(a.y,b.y) - pad');
    eq(g1.w, 1400 + 360 + 24 - 116, '扩张：右边界应包住 b（x+w+pad - minX）');
    eq(g1.h, 1600 + 360 + 24 - 136, '扩张：下边界应包住 b');
    // ② 成员收拢：b 移回 a 旁 → 组框收缩
    SEAM.setStateForTest({
      nodes: {
        g1: { id: 'g1', type: 'group', x: 100, y: 100, w: 2000, h: 2000, z: 2, data: { members: ['a', 'b'], label: '分组', collapsed: false } },
        a: { id: 'a', type: 'text', x: 140, y: 160, w: 360, h: 360, z: 1, data: {} },
        b: { id: 'b', type: 'text', x: 560, y: 200, w: 360, h: 360, z: 1, data: {} },
      },
      edges: [], view: { x: 0, y: 0, scale: 1 },
    });
    SEAM.recomputeGroupFrames(['b']);
    const st2 = SEAM.stateForTest();
    const g2 = st2.nodes.g1;
    eq(g2.x, 116, '收缩：minX = min(a.x,b.x) - pad（b.x=560 > a.x=140 → a 决定）');
    eq(g2.w, 560 + 360 + 24 - 116, '收缩：右边界包住 b');
    // ③ 折叠组不参与重算
    SEAM.setStateForTest({
      nodes: {
        g1: { id: 'g1', type: 'group', x: 100, y: 100, w: 500, h: 36, z: 2, data: { members: ['a'], label: '分组', collapsed: true } },
        a: { id: 'a', type: 'text', x: 140, y: 160, w: 360, h: 360, z: 1, data: {} },
      },
      edges: [], view: { x: 0, y: 0, scale: 1 },
    });
    SEAM.recomputeGroupFrames(['a']);
    const st3 = SEAM.stateForTest();
    eq(st3.nodes.g1.w, 500, '折叠组框不参与重算');
  }
}

// 静态接线：拖动帧/推挤/尺寸变化后必须调用组框同步
ok(/syncGroupFramesAfterMove\(/.test(src), '缺 syncGroupFramesAfterMove（拖动/推挤/尺寸后组框同步入口）');
ok(/if \(!noPush\) resolvePushNow\(movedIds, drag\.snapCandidates\);\s*syncGroupFramesAfterMove\(movedIds\);/.test(src.replace(/\r\n/g, '\n')), '拖动帧末尾未调用组框同步');
ok(/syncGroupFramesAfterMove\(movers\); \/\/ 被推挤的成员同样触发组框自适应/.test(src.replace(/\r\n/g, '\n')), '碰撞推挤后未调用组框同步');
ok(/nd\.w = w; nd\.h = h;\s*syncGroupFramesAfterMove\(\[id\]\);/.test(src.replace(/\r\n/g, '\n')), '成员尺寸变化后未调用组框同步');
ok(/折叠组不参与重算|collapsed\s*===?\s*true.{0,80}return/.test(src.replace(/\r\n/g, '\n')) || /data\.collapsed\)\s*continue/.test(src), '折叠组应排除在重算外');

if (errs.length) {
  console.error('✘ group-frame 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ group-frame 测试通过（扩张/收缩/折叠排除/拖动帧接线/推挤接线）');
process.exit(0);
