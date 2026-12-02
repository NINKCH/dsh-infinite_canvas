#!/usr/bin/env node
/**
 * 视频参考请求体回归（P3 行为级）：
 * 直接调用 client.js 的 apiVideo，用 fetch 桩抓真实请求体，
 * 逐厂商断言参考字段、上限截断与首帧互斥降级。不产生任何厂商费用。
 *
 * 运行：node scripts/test-video-payloads.mjs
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

class FileReaderStub {
  readAsDataURL(blob) {
    Promise.resolve().then(async () => {
      const buf = Buffer.from(await blob.arrayBuffer());
      this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + buf.toString('base64');
      if (this.onload) this.onload();
    }).catch((e) => { this.error = e; if (this.onerror) this.onerror(); });
  }
}

let capture = null;
let uploads = 0;
function mkRes(status, contentType, text) {
  const bytes = new TextEncoder().encode(text);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => contentType },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}
const sandbox = {
  window: {
    devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, addEventListener: noop, removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }), localStorage: lsStub,
    location: { href: 'http://localhost/' }, AudioContext: undefined, webkitAudioContext: undefined, __DSH_IC_SMOKE__: true,
  },
  document: {
    createElement: () => ({
      style: {}, dataset: {}, children: [], appendChild: noop, remove: noop, setAttribute: noop,
      addEventListener: noop, removeEventListener: noop,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
    }),
    addEventListener: noop, removeEventListener: noop, body: { appendChild: noop }, head: { appendChild: noop }, documentElement: { style: {} },
  },
  localStorage: lsStub, navigator: { language: 'zh-CN', userAgent: 'node' }, location: { href: 'http://localhost/' },
  setTimeout, clearTimeout, setInterval: (f) => setTimeout(f, 0), clearInterval: noop, queueMicrotask,
  fetch: async (url, init) => {
    // 插件启动时会异步刷新自定义供应商；不要把内部 RPC 当厂商请求抓进来
    if (String(url).includes('/api/rpc')) return mkRes(200, 'application/json', JSON.stringify({ ok: true, result: {} }));
    const payload = JSON.parse(String((init && init.body) || '{}'));
    const target = String(payload.url || url);
    if (/image\/upload/.test(target)) {
      uploads++;
      return mkRes(200, 'application/json', JSON.stringify({ ErrCode: 0, Resp: { img_id: 100 + uploads } }));
    }
    capture = { target, payload };
    throw new Error('CAPTURED');
  },
  console, performance: { now: () => Date.now() }, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: noop,
  TextEncoder, TextDecoder, URL, URLSearchParams, Promise, JSON, Math, Date, Number, String, Array, Object, Map, Set, Error, RegExp, parseInt, parseFloat, isNaN, isFinite, Buffer,
  Blob, FileReader: FileReaderStub, FormData, Response,
  btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
  atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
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
if (!V || typeof V.apiVideo !== 'function') {
  console.error('✗ 未暴露 apiVideo');
  process.exit(1);
}

const img = () => new Blob([Buffer.from('89504e47', 'hex')], { type: 'image/png' });
const vid = () => ({ assetId: '', blob: null, url: 'https://cdn.example.com/ref.mp4', name: '动作参考' });
const base = { apiKey: 'test-key', extra: '', protocol: '' };

async function call(name, cfg, opts) {
  capture = null;
  uploads = 0;
  const warns = [];
  try {
    await V.apiVideo('测试提示词', opts.frame || null, { ...base, ...cfg }, { ...opts, warn: (m) => warns.push(String(m)) });
  } catch (e) {
    if (!capture) errs.push(name + ' 未抓到请求：' + e.message);
  }
  return { cap: capture, warns };
}
const bodyOf = (r) => (r.cap && r.cap.payload && r.cap.payload.body) || {};
const has = (body, s) => JSON.stringify(body).includes(s);

// 1) Seedance：首帧 + 参考视频 → 首帧降级，video_url 仍发送
{
  const r = await call('seedance', { vendor: 'seedance', protocol: 'seedance', url: 'https://mock.local/api/v3/contents/generations/tasks', model: 'doubao-seedance-2-5' },
    { frame: img(), videoRefs: [vid()] });
  const b = bodyOf(r);
  ok(r.cap && /contents\/generations\/tasks/.test(r.cap.target), 'Seedance 端点不对');
  ok(has(b, '"type":"video_url"') && has(b, '"role":"reference_video"'), 'Seedance 未发送 video_url/reference_video');
  ok(has(b, '"role":"reference_image"') && !has(b, '"role":"first_frame"'), 'Seedance 首帧未降级为 reference_image');
  ok(r.warns.some((w) => w.includes('首帧')), 'Seedance 首帧降级无告警');
}

// 2) Wan：media.reference_video + 首帧降级
{
  const r = await call('wan', { vendor: 'wan', url: 'https://dashscope.aliyuncs.com', model: 'wan3.0-video' },
    { frame: img(), videoRefs: [vid()] });
  const b = bodyOf(r);
  ok(r.cap && /video-synthesis/.test(r.cap.target), 'Wan 端点不对');
  ok(Array.isArray(b.input && b.input.media) && b.input.media.some((m) => m.type === 'reference_video'), 'Wan 未发送 reference_video');
  ok(b.input.media.some((m) => m.type === 'reference_image') && !b.input.media.some((m) => m.type === 'first_frame'), 'Wan 首帧未降级');
  ok(r.warns.some((w) => w.includes('首帧')), 'Wan 首帧降级无告警');
}

// 3) MiniMax H3：参考视频（公网 URL）+ 首帧降级
{
  const r = await call('minimaxv2', { vendor: 'minimaxv2', url: 'https://api.minimax.io', model: 'MiniMax-H3' },
    { frame: img(), videoRefs: [vid()] });
  const b = bodyOf(r);
  ok(r.cap && /\/v2\/video_generation/.test(r.cap.target), 'H3 端点不对');
  ok((b.content || []).some((c) => c.type === 'video_url' && c.role === 'reference_video'), 'H3 未发送 video_url/reference_video');
  ok((b.content || []).some((c) => c.role === 'reference_image') && !(b.content || []).some((c) => c.role === 'first_frame'), 'H3 首帧未降级');
  ok(r.warns.some((w) => w.includes('首帧')), 'H3 首帧降级无告警');
}

// 4) Vidu：reference2video + 首帧并入 images + 上限 7
{
  const r = await call('vidu', { vendor: 'vidu', url: 'https://api.vidu.com', model: 'viduq3' },
    { frame: img(), refs: [img(), img()] });
  const b = bodyOf(r);
  ok(r.cap && /\/ent\/v2\/reference2video/.test(r.cap.target), 'Vidu 未走 reference2video');
  ok(Array.isArray(b.images) && b.images.length === 3, 'Vidu images 应为首帧+2参考图（3 张）');
  ok(!('first_frame_image' in b), 'Vidu 不应发送 first_frame_image');
  ok(r.warns.some((w) => w.includes('首帧')), 'Vidu 首帧降级无告警');
}

// 5) Runway Kling O3：references + promptImage
{
  const r = await call('runway', { vendor: 'runway', url: 'https://api.dev.runwayml.com', model: 'klingO3_4k' },
    { frame: img(), refs: [img()] });
  const b = bodyOf(r);
  ok(r.cap && /\/v1\/image_to_video/.test(r.cap.target), 'Runway 端点不对');
  ok(Array.isArray(b.references) && b.references.length === 1, 'Runway references 未发送');
  ok(typeof b.promptImage === 'string' && b.promptImage.startsWith('data:'), 'Runway promptImage 首帧未发送');
  ok(b.ratio === '3840:2160', 'Runway Kling O3 比例未映射到 4K 枚举');
}

// 6) Veo 3.1：referenceImages ≤3、8 秒、无首帧 image
{
  const r = await call('veo', { vendor: 'veo', url: 'https://generativelanguage.googleapis.com', model: 'veo-3.1-generate-preview' },
    { frame: img(), refs: [img(), img()] });
  const b = bodyOf(r);
  const inst = (b.instances || [])[0] || {};
  ok(Array.isArray(inst.referenceImages) && inst.referenceImages.length === 3, 'Veo referenceImages 应为首帧+2参考图（3 张）');
  ok(!inst.image, 'Veo 引用图模式不应再发送 image 首帧');
  ok(b.parameters && b.parameters.durationSeconds === 8, 'Veo 引用图模式必须 8 秒');
}

// 7) PixVerse Fusion：上传 → image_references
{
  const r = await call('pixverse', { vendor: 'pixverse', url: 'https://app-api.pixverse.ai', model: 'v6' },
    { frame: img(), refs: [img()] });
  const b = bodyOf(r);
  ok(Array.isArray(b.image_references) && b.image_references.length === 2, 'PixVerse image_references 应为首帧+1参考图（2 个）');
  ok(Array.isArray(b.image_references) && b.image_references.every((x) => Number.isInteger(x.img_id)), 'PixVerse image_references 缺少 img_id');
  ok(uploads === 2, 'PixVerse 应上传 2 张图，实际 ' + uploads);
}

// 8) MiniMax V1 S2V-01：subject_reference，首帧不发送
{
  const r = await call('minimax', { vendor: 'minimax', url: 'https://api.minimax.io', model: 'S2V-01' },
    { frame: img(), refs: [img()] });
  const b = bodyOf(r);
  ok(Array.isArray(b.subject_reference) && b.subject_reference.length === 1, 'MiniMax V1 未发送 subject_reference');
  ok(b.subject_reference[0].type === 'character' && Array.isArray(b.subject_reference[0].image), 'MiniMax V1 subject_reference 结构不对');
  ok(!('first_frame_image' in b), 'MiniMax V1 S2V 不应发送 first_frame_image');
  ok(r.warns.some((w) => w.includes('首帧')), 'MiniMax V1 首帧丢弃无告警');
}

// 9) Luma：参考图零上限 → 明确告警且请求体不含参考字段
{
  const r = await call('luma', { vendor: 'luma', url: 'https://api.lumalabs.ai', model: 'ray-2' },
    { refs: [img()] });
  const b = bodyOf(r);
  ok(r.warns.some((w) => w.includes('不支持实体参考图')), 'Luma 零上限无明确告警');
  ok(!has(b, 'reference') && !has(b, 'image_ref'), 'Luma 请求体不应含参考图字段');
}

if (errs.length) {
  console.error('✗ 本地请求体验证未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 视频参考请求体回归通过：Seedance / Wan / H3 / Vidu / Runway / Veo / PixVerse / MiniMax V1 / Luma');
