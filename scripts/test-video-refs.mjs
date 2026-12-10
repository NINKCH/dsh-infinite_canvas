#!/usr/bin/env node
/**
 * P1 视频参考回归：
 *   ① 能力上限：Seedance / MiniMax H3 / Wan 3.0 的 video cap；Wan 的 audio cap
 *   ② 纯函数：Seedance / MiniMax / Wan 的 video_url 项组装；videoMediaNote
 *   ③ 采集：video 节点有 vref 端口；collectRefs 产出 videoBlobs / videoUrls
 *   ④ runner 接线：三家都读取 o.videoRefs，且首帧/参考素材互斥时降级
 *   ⑤ 通用链路：caps 告警包含 videoRefs；自定义 adapter 收到 videoRefs 元数据
 *
 * 运行：node scripts/test-video-refs.mjs
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const noop = () => {};

function mkEl(type, props, ...kids) { return { __el: true, type, props: Object.assign({}, props || {}, { children: kids.length <= 1 ? kids[0] : kids }) }; }
const fakeReact = {
  createElement: mkEl,
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {}, useLayoutEffect: () => {}, useRef: (v) => ({ current: v }),
  useCallback: (f) => f, useMemo: (f) => f(),
};
const lsStub = { _m: new Map(), getItem(k) { return this._m.has(k) ? this._m.get(k) : null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); }, clear() { this._m.clear(); } };
const sandbox = {
  window: { devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), localStorage: lsStub, location: { href: 'http://localhost/' }, AudioContext: undefined, webkitAudioContext: undefined, __DSH_IC_SMOKE__: true },
  document: { createElement: () => ({ style: {}, dataset: {}, children: [], appendChild: noop, remove: noop, setAttribute: noop, addEventListener: noop, removeEventListener: noop, getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }) }), addEventListener: noop, removeEventListener: noop, body: { appendChild: noop }, head: { appendChild: noop }, documentElement: { style: {} } },
  localStorage: lsStub, navigator: { language: 'zh-CN', userAgent: 'node' }, location: { href: 'http://localhost/' },
  setTimeout, clearTimeout, setInterval: (f) => setTimeout(f, 0), clearInterval: noop, queueMicrotask,
  fetch: () => Promise.reject(new Error('no-net')), console,
  performance: { now: () => Date.now() }, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: noop,
  TextEncoder, TextDecoder, URL, URLSearchParams, Promise, JSON, Math, Date, Number, String, Array, Object, Map, Set, Error, RegExp, parseInt, parseFloat, isNaN, isFinite, Buffer, Blob: class {},
};
sandbox.globalThis = sandbox;
sandbox.window.globalThis = sandbox.window;
vm.createContext(sandbox);
let mod = null;
sandbox.window.__ModuleLoader__ = { load(def) { mod = def; } };
try {
  vm.runInContext(src, sandbox, { filename: 'client.js' });
  const plugin = mod.factory((name) => { if (name === 'react') return fakeReact; throw new Error('意外 require: ' + name); });
  plugin.apply({ effect(fn) { fn(); }, locale: { register: noop, subscribe: () => () => {} }, slots: { inject(n, cb) { cb(); }, register: () => () => {} }, sidebarRightTabs: { register: () => () => {} } });
} catch (e) {
  console.error('✗ client.js 顶层执行失败：' + e.message);
  process.exit(1);
}
const V = sandbox.window.__DSH_IC_VENDOR__;
if (!V) {
  console.error('✗ 未暴露 window.__DSH_IC_VENDOR__');
  process.exit(1);
}

// ---------------- ① caps ----------------
ok(V.VIDEO_REF_CAPS.seedance && V.VIDEO_REF_CAPS.seedance.video === 3, 'Seedance 缺 video cap=3');
ok(V.VIDEO_REF_CAPS.minimaxv2 && V.VIDEO_REF_CAPS.minimaxv2.video === 3, 'MiniMax H3 缺 video cap=3');
ok(V.VIDEO_REF_CAPS.wan && V.VIDEO_REF_CAPS.wan.video === 5, 'Wan 3.0 缺 video cap=5');

// ---------------- ①b 模型级能力（P2） ----------------
const C = V.videoRefCapsFor;
ok(typeof C === 'function', '缺少 videoRefCapsFor');
if (typeof C === 'function') {
  ok(C('veo', 'veo-3.1-generate-preview').img === 3, 'Veo 3.1 应支持 3 张参考图');
  ok(C('veo', 'veo-3-fast-generate').img === 0, 'Veo 3（非 3.1）不应标记参考图');
  ok(C('vidu', 'viduq3').img === 7, 'Vidu viduq3 reference2video 应为 7');
  ok(C('vidu', 'viduq3-pro').img === 0, 'Vidu viduq3-pro（i2v）不应标记参考图');
  ok(C('runway', 'klingO3_4k').img === 7, 'Runway klingO3_4k references 应为 7');
  ok(C('runway', 'kling3.0_pro').img === 0, 'Runway kling3.0（非 O3）不应标记 references');
  ok(C('runway', 'hailuo3').img === 9 && C('runway', 'hailuo3').audio === 3, 'Runway hailuo3 应为 9 图 3 音频');
  ok(C('runway', 'gen4.5').img === 0, 'Runway gen4.5 不应标记参考图');
  ok(C('pixverse', 'v6').img === 7, 'PixVerse v6 fusion 应为 7');
  ok(C('pixverse', 'v4.5').img === 3, 'PixVerse v4.5 fusion 应为 3');
  ok(C('minimax', 'S2V-01').img === 1, 'MiniMax S2V-01 应支持 1 张主体参考');
  ok(C('minimax', 'MiniMax-Hailuo-02').img === 0, 'MiniMax Hailuo-02 不应标记实体参考图');
  ok(C('kling', 'kling-v2-6').img === 0, 'Kling 2.6 不应标记实体参考图');
  ok(C('luma', 'ray-2').img === 0, 'Luma 不应标记实体参考图');
}

// ---------------- ①c P2 runner 接线 ----------------
ok(/reference2video/.test(src) && /videoRefCapsFor\('vidu'/.test(src), 'Vidu 未接 reference2video');
ok(/referenceImages/.test(src) && /durationSeconds: useRefs \? 8/.test(src), 'Veo 未接 referenceImages（3.1 / 8s）');
ok(/fusion\/generate/.test(src) && /image_references/.test(src), 'PixVerse 未接 fusion/image_references');
ok(/subject_reference/.test(src), 'MiniMax V1 未接 subject_reference');
ok(/referenceAudio/.test(src), 'Runway Hailuo 3 未接 referenceAudio');

// ---------------- ② 纯函数 ----------------
for (const [name, make] of [
  ['seedanceVideoRefItems', 'video_url'],
  ['minimaxV2VideoRefItems', 'video_url'],
  ['wanVideoRefMedia', 'reference_video'],
]) {
  ok(typeof V[name] === 'function', '缺少纯函数 ' + name);
  if (typeof V[name] === 'function') {
    const items = V[name](['https://cdn.example.com/a.mp4', '', null]);
    ok(items.length === 1, name + ' 应过滤空值');
    ok(items[0] && items[0].type === make, name + ' type 应为 ' + make);
    ok(items[0] && (items[0].video_url ? items[0].video_url.url : items[0].url) === 'https://cdn.example.com/a.mp4', name + ' 应保留 URL');
    if (make === 'video_url') ok(items[0].role === 'reference_video', name + ' role 应为 reference_video');
  }
}
ok(typeof V.videoMediaNote === 'function', '缺少 videoMediaNote');
if (typeof V.videoMediaNote === 'function') {
  const note = V.videoMediaNote(['角色A', '角色B']);
  ok(note.includes('[视频1]') && note.includes('[视频2]'), 'videoMediaNote 应按序标注视频参考');
  ok(note.includes('角色A') && note.includes('角色B'), 'videoMediaNote 应带名称');
}

// ---------------- ③ 端口 / 采集 ----------------
ok(/id:\s*'vref',\s*kind:\s*'video'/.test(src), 'video 节点缺少 vref（视频参考）端口');
ok(/MULTI_INPUT_PORTS\s*=\s*new Set\(\[[^\]]*'vref'/.test(src), 'vref 未加入多输入端口（只能连 1 条）');
ok(/toPort === 'vref'/.test(src), 'collectRefs 未采集 vref 连线');
ok(/videoBlobs/.test(src) && /videoUrls/.test(src), 'collectRefs 未产出 videoBlobs / videoUrls');

// ---------------- ④ 三家 runner ----------------
function runnerBody(fnName) {
  const re = new RegExp('(?:async\\s+function\\s+|async\\s+)' + fnName + '\\s*\\(');
  const m = re.exec(src);
  if (!m) return '';
  const start = m.index;
  const next = [src.indexOf('\n      async ', start + 10), src.indexOf('\n    async function ', start + 10)]
    .filter((x) => x > 0);
  return src.slice(start, next.length ? Math.min.apply(null, next) : src.length);
}
for (const fnName of ['seedanceVideo', 'minimaxv2', 'wan']) {
  const body = runnerBody(fnName);
  ok(!!body, '未定位 ' + fnName);
  ok(/o\.videoRefs/.test(body), fnName + ' 未读取 o.videoRefs');
  ok(/(VideoRefItems|VideoRefMedia)\(/.test(body), fnName + ' 未使用视频参考纯函数');
}
// 首帧 + reference_* 互斥：三家都必须把 videoRefs 纳入降级条件
ok(/rawRefs\.length \|\| audioRefs\.length \|\| videoRefs\.length/.test(src), 'seedanceVideo 首帧降级条件缺 videoRefs');
ok(/refs\.length > 0 \|\| auds\.length > 0 \|\| vids\.length > 0/.test(src), 'minimaxv2 refMode 缺 videoRefs');
ok(/hasRefMedia\s*=\s*rawRefs\.length > 0 \|\| videoRefs\.length > 0/.test(src), 'wan 首帧降级条件缺 videoRefs');
ok(/Wan 不支持首帧与参考视频混用/.test(runnerBody('wan')), 'Wan 视频参考 + 首帧缺可见降级告警');
ok(/H3 不支持首帧与参考视频混用/.test(runnerBody('minimaxv2')), 'H3 视频参考 + 首帧缺可见降级告警');

// ---------------- ④b P3 逐厂商矩阵：字段 / 上限 / 互斥降级 ----------------
const MATRIX = [
  { name: 'vidu', field: 'images', anchor: /reference2video/, cap: /videoRefCapsFor\('vidu'/, excl: /首帧已降级为第 1 张参考图/, slot: /caps\.img - \(frameBlob \? 1 : 0\)/ },
  { name: 'runway', field: 'references', anchor: /references: restUrls/, cap: /videoRefCapsFor\('runway'/, excl: /参考图与首帧不可混用/, slot: /caps\.img - imgs\.length/ },
  { name: 'veo', field: 'referenceImages', anchor: /inst\.referenceImages/, cap: /videoRefCapsFor\('veo'/, excl: /Veo 参考图与首帧不可混用/, slot: /caps\.img - imgs\.length/ },
  { name: 'pixverse', field: 'image_references', anchor: /image_references: imageRefs/, cap: /videoRefCapsFor\('pixverse'/, excl: /首帧已降级为第 1 张参考图/, slot: /caps\.img - imgs\.length/ },
  { name: 'minimax', field: 'subject_reference', anchor: /body\.subject_reference/, cap: /videoRefCapsFor\('minimax'/, excl: /主体参考与首帧不可混用/, slot: /caps\.img > 0/ },
];
for (const v of MATRIX) {
  const body = runnerBody(v.name);
  ok(!!body, '未定位 runner ' + v.name);
  ok(v.anchor.test(body), v.name + ' 未发送官方参考字段（' + v.field + '）');
  ok(v.cap.test(body), v.name + ' 未使用 videoRefCapsFor 截断');
  ok(v.slot.test(body), v.name + ' 参考图上限未参与槽位计算（告警与实际发送可能不一致）');
  ok(v.excl.test(body), v.name + ' 缺少首帧/参考互斥时的可见降级说明');
}
// 明确不支持实体参考的厂商：不得偷偷发字段，且 caps 必须为 0
ok(/kling: \{ img: 0, video: 0 \}/.test(src), 'Kling caps 必须为 0（2.6 仅首尾帧）');
ok(/luma: \{ img: 0, video: 0 \}/.test(src), 'Luma caps 必须为 0（仅 keyframes）');
ok(!/image_references|referenceImages/.test(runnerBody('kling')), 'Kling runner 不应发送参考图字段');
ok(!/image_references|referenceImages/.test(runnerBody('luma')), 'Luma runner 不应发送参考图字段');

// ---------------- ⑤ 通用链路 ----------------
ok(/caps\.video/.test(src), 'apiVideo 告警未检查 video cap');
ok(/videoRefs:\s*videoBlobs\.map/.test(src) || /videoRefs:\s*videoRefs\.map/.test(src), '自定义 adapter 未收到 videoRefs 元数据');
ok(/videoRefUrls/.test(src), '缺少公网视频 URL 入口（Ark/Wan 需要 http(s) 视频 URL）');
ok(/videoRefCapsFor\(vendor, s\.model\)/.test(src) && /videoRefCapsFor\(vendor, p && p\.model\)/.test(src), '提交/预检未用同一份模型级 caps');

if (errs.length) {
  console.error('✗ 视频参考回归未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 视频参考回归通过（caps / 纯函数 / vref 采集 / P1 三家 / P2 矩阵 / 通用链路）');
