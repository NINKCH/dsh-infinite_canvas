#!/usr/bin/env node
/**
 * Issue #12 回归：图片/视频供应商请求超时可配置（供应商级 timeoutMs）
 *  - providerTimeoutMs：空/非法回退默认 120000；范围夹取 10000–1800000
 *  - flattenImageModels / flattenVideoModels / resolve* 必须透传 timeoutMs
 *  - 图片（generations / edits / 优云 / 三宝）与视频（全部厂商 runner + OpenAI 降级链）的
 *    提交/生成请求都必须把配置值传给 Host 代理；空配置回退 120000
 *
 * 直接驱动 client.js 真实入口，fetch 桩只截 Host /api/fetch-proxy 请求体；不访问外网、不产生费用。
 * 运行：node scripts/test-provider-timeout.mjs；退出码 0=通过。
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => { if (a !== b) errs.push(m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）'); };
const noop = () => {};

function mkEl(type, props, ...kids) { return { __el: true, type, props: Object.assign({}, props || {}, { children: kids.length <= 1 ? kids[0] : kids }) }; }
const fakeReact = {
  createElement: mkEl,
  useState: (init) => [typeof init === 'function' ? init() : init, noop],
  useEffect: noop, useLayoutEffect: noop, useRef: (v) => ({ current: v }),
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

let proxyCalls = [];
let proxyResponder = null;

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
    const u = String(url);
    if (u.includes('/api/rpc')) return mkRes(200, 'application/json', JSON.stringify({ ok: true, result: {} }));
    if (u.includes('/api/fetch-proxy')) {
      const payload = JSON.parse(String((init && init.body) || '{}'));
      proxyCalls.push(payload);
      if (proxyResponder) return proxyResponder(payload);
      throw new Error('CAPTURED');
    }
    throw new Error('unexpected fetch: ' + u);
  },
  console, performance: { now: () => Date.now() }, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame: noop,
  TextEncoder, TextDecoder, URL, URLSearchParams, Promise, JSON, Math, Date, Number, String, Array, Object, Map, Set, Error, RegExp, parseInt, parseFloat, isNaN, isFinite, Buffer,
  Blob, FileReader: FileReaderStub, FormData, Response, crypto: globalThis.crypto,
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
  console.error('✗ client.js 初始化失败：' + (e && e.message));
  process.exit(1);
}

const TMO = sandbox.window.__DSH_IC_TIMEOUT__;
const P = sandbox.window.__DSH_IC_PROVIDERS__;
if (!TMO || typeof TMO.providerTimeoutMs !== 'function' || typeof TMO.apiImage !== 'function' || typeof TMO.apiVideo !== 'function') {
  console.error('✗ 缺少 __DSH_IC_TIMEOUT__ 测试缝隙（providerTimeoutMs / apiImage / apiVideo）');
  process.exit(1);
}
if (!P || typeof P.flattenImageModels !== 'function' || typeof P.flattenVideoModels !== 'function') {
  console.error('✗ 缺少 __DSH_IC_PROVIDERS__ flatten 函数');
  process.exit(1);
}

const CONFIGURED = '345000';
const CONFIGURED_NUM = 345000;
const png = () => new Blob([Buffer.from('89504e47', 'hex')], { type: 'image/png' });

// 0) 纯函数：默认 / 非法 / 范围夹取
eq(TMO.providerTimeoutMs({}), 120000, '空配置未回退默认 120000');
eq(TMO.providerTimeoutMs({ timeoutMs: '' }), 120000, '空字符串未回退默认 120000');
eq(TMO.providerTimeoutMs({ timeoutMs: 'abc' }), 120000, '非法字符串未回退默认 120000');
eq(TMO.providerTimeoutMs({ timeoutMs: '0' }), 120000, '非正数未回退默认 120000');
eq(TMO.providerTimeoutMs({ timeoutMs: CONFIGURED }), CONFIGURED_NUM, '合法 timeoutMs 未按配置生效');
eq(TMO.providerTimeoutMs({ timeoutMs: '5000' }), 10000, '过小 timeoutMs 未夹取到 10000');
eq(TMO.providerTimeoutMs({ timeoutMs: '9999999' }), 1800000, '过大 timeoutMs 未夹取到 1800000');

// 1) flatten / resolve 必须透传供应商级 timeoutMs
{
  const imgSettings = { imageProviders: [{ id: 'pi', name: '图片', baseUrl: 'https://i.example/v1', apiKey: 'k', timeoutMs: CONFIGURED, mode: 'generations', models: [{ id: 'mi', model: 'm1' }] }], imageStar: 'pi|mi' };
  const fi = P.flattenImageModels(imgSettings);
  eq(fi.length, 1, 'flattenImageModels 条目数不对');
  eq(fi[0] && fi[0].timeoutMs, CONFIGURED, 'flattenImageModels 丢失供应商级 timeoutMs');
  const ri = P.resolveImageModelCfg(imgSettings, '');
  eq(ri && ri.timeoutMs, CONFIGURED, 'resolveImageModelCfg 丢失 timeoutMs');

  const vidSettings = { videoProviders: [{ id: 'pv', name: '视频', url: 'https://v.example/v1/videos', apiKey: 'k', timeoutMs: CONFIGURED, models: [{ id: 'mv', model: 'm1' }] }], videoStar: 'pv|mv' };
  const fv = P.flattenVideoModels(vidSettings);
  eq(fv.length, 1, 'flattenVideoModels 条目数不对');
  eq(fv[0] && fv[0].timeoutMs, CONFIGURED, 'flattenVideoModels 丢失供应商级 timeoutMs');
  const rv = P.resolveVideoModelCfg(vidSettings, '');
  eq(rv && rv.timeoutMs, CONFIGURED, 'resolveVideoModelCfg 丢失 timeoutMs');
}

async function captureImage(name, cfg, refs, opts) {
  proxyCalls = [];
  proxyResponder = null;
  try { await TMO.apiImage('测试提示词', refs || [], { apiKey: 'sk-test', model: 'm1', ...cfg }, opts || {}); } catch (e) {
    if (!proxyCalls.length) errs.push(name + ' 未发请求：' + ((e && e.message) || e));
  }
  if (!proxyCalls.length) { errs.push(name + ' 未捕获代理请求'); return []; }
  return proxyCalls;
}
async function captureVideo(name, cfg, opts) {
  proxyCalls = [];
  proxyResponder = null;
  const o = opts || {};
  try { await TMO.apiVideo('测试提示词', o.frame || null, { apiKey: 'sk-test', extra: '', protocol: '', ...cfg }, { ...o, warn: noop }); } catch (e) {
    if (!proxyCalls.length) errs.push(name + ' 未发请求：' + ((e && e.message) || e));
  }
  if (!proxyCalls.length) { errs.push(name + ' 未捕获代理请求'); return []; }
  return proxyCalls;
}

// 2) 图片提交/生成请求：全部读取供应商 timeoutMs
{
  const baseImg = { baseUrl: 'https://img.example.com/v1', timeoutMs: CONFIGURED };
  let calls = await captureImage('图片 generations', { ...baseImg, mode: 'generations' }, [], {});
  eq(calls[0] && calls[0].timeoutMs, CONFIGURED_NUM, '图片 generations 未使用供应商 timeoutMs');

  calls = await captureImage('图片 edits', { ...baseImg, mode: 'edits' }, [{ blob: png() }], {});
  eq(calls[0] && calls[0].timeoutMs, CONFIGURED_NUM, '图片 edits 未使用供应商 timeoutMs');

  calls = await captureImage('优云图片任务', { baseUrl: 'https://cp.compshare.cn', timeoutMs: CONFIGURED, mode: 'compshare' }, [], {});
  eq(calls[0] && calls[0].timeoutMs, CONFIGURED_NUM, '优云图片任务提交未使用供应商 timeoutMs');

  calls = await captureImage('三宝图片任务', { baseUrl: 'https://sanbaobeauty.com', timeoutMs: CONFIGURED, mode: 'sanbao' }, [], {});
  eq(calls[0] && calls[0].timeoutMs, CONFIGURED_NUM, '三宝图片任务提交未使用供应商 timeoutMs');
}

// 3) 图片：空 / 非法 / 过小 / 过大 配置在真实请求上的回退与夹取
{
  const run = async (timeoutMs) => {
    proxyCalls = [];
    proxyResponder = null;
    try { await TMO.apiImage('测试', [], { baseUrl: 'https://img.example.com/v1', apiKey: 'sk', model: 'm1', mode: 'generations', timeoutMs }, {}); } catch { /* CAPTURED */ }
    return proxyCalls[0] && proxyCalls[0].timeoutMs;
  };
  eq(await run(''), 120000, '图片请求留空 timeoutMs 未回退 120000');
  eq(await run('abc'), 120000, '图片请求非法 timeoutMs 未回退 120000');
  eq(await run('5000'), 10000, '图片请求过小 timeoutMs 未夹取到 10000');
  eq(await run('9999999'), 1800000, '图片请求过大 timeoutMs 未夹取到 1800000');
}

// 4) 视频：全部厂商 runner 提交请求都读取供应商 timeoutMs
{
  const baseVid = { timeoutMs: CONFIGURED };
  const cases = [
    ['Seedance 原生', { vendor: 'seedance', protocol: 'seedance', url: 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks', model: 'doubao-seedance-2-0-260128' }, {}],
    ['Seedance 网关 content 兜底', { vendor: 'seedance', protocol: 'seedance', url: 'https://gw.example.com/v1', model: 'doubao-seedance-2-0-260128' }, {}],
    ['Kling', { vendor: 'kling', url: 'https://api.klingai.com', apiKey: 'ak:sk', model: 'kling-v2-6' }, {}],
    ['Wan', { vendor: 'wan', url: 'https://dashscope.aliyuncs.com', model: 'wan3.0-video' }, {}],
    ['Sanbao 视频', { vendor: 'sanbao', url: 'https://sanbaobeauty.com', model: 'hailuo-02' }, {}],
    ['6789', { vendor: 'api6789', url: 'https://api6789.example.com', model: 'seedance2.0fast' }, {}],
    ['MiniMax V1', { vendor: 'minimax', url: 'https://api.minimax.io', model: 'MiniMax-Hailuo-02' }, {}],
    ['MiniMax H3', { vendor: 'minimaxv2', url: 'https://api.minimax.io', model: 'MiniMax-H3' }, {}],
    ['Vidu', { vendor: 'vidu', url: 'https://api.vidu.com', model: 'viduq3-pro' }, {}],
    ['Runway', { vendor: 'runway', url: 'https://api.dev.runwayml.com', model: 'gen4.5' }, {}],
    ['Veo', { vendor: 'veo', url: 'https://generativelanguage.googleapis.com', model: 'veo-3.1-generate-preview' }, {}],
    ['Luma', { vendor: 'luma', url: 'https://api.lumalabs.ai', model: 'ray-2' }, {}],
    ['PixVerse', { vendor: 'pixverse', url: 'https://app-api.pixverse.ai', apiKey: 'k', model: 'v6' }, {}],
    ['Stability', { vendor: 'stability', url: 'https://api.stability.ai', apiKey: 'k', model: 'svd' }, { frame: png() }],
    ['OpenAI 兼容主提交', { vendor: 'openai', url: 'https://mock.local/v1/videos', model: 'sora-2' }, {}],
  ];
  for (const [name, cfg, opts] of cases) {
    const calls = await captureVideo(name, { ...baseVid, ...cfg }, opts);
    eq(calls[0] && calls[0].timeoutMs, CONFIGURED_NUM, name + ' 提交请求未使用供应商 timeoutMs');
  }

  // OpenAI 兼容链：标准提交失败后的 content fallback、/v1/videos fallback 同样必须带配置超时
  proxyCalls = [];
  proxyResponder = () => mkRes(503, 'application/json', JSON.stringify({ error: 'down' }));
  let threw = false;
  try {
    await TMO.apiVideo('测试提示词', null, { apiKey: 'sk-test', extra: '', protocol: '', vendor: 'openai', url: 'https://mock.local/v1/videos', model: 'sora-2', timeoutMs: CONFIGURED }, { warn: noop });
  } catch { threw = true; }
  ok(threw, 'OpenAI 兼容降级链全失败时应抛出错误');
  ok(proxyCalls.length >= 3, 'OpenAI 兼容降级链应至少尝试 3 次提交（标准 / content / /v1/videos），实际 ' + proxyCalls.length);
  ok(proxyCalls.every((p) => p.timeoutMs === CONFIGURED_NUM), 'OpenAI 兼容降级链存在未使用供应商 timeoutMs 的提交：' + JSON.stringify(proxyCalls.map((p) => p.timeoutMs)));
}

// 5) 视频空配置回退默认 120000
{
  const calls = await captureVideo('视频默认超时', { vendor: 'wan', url: 'https://dashscope.aliyuncs.com', model: 'wan3.0-video', timeoutMs: '' }, {});
  eq(calls[0] && calls[0].timeoutMs, 120000, '视频留空 timeoutMs 未回退 120000');
}

// 6) TTS 也走同一超时归一（空回退默认 / 范围夹取）
{
  const TTS = sandbox.window.__DSH_IC_TTS__;
  ok(TTS && typeof TTS.ttsSynthesize === 'function', '缺少 __DSH_IC_TTS__.ttsSynthesize');
  if (TTS && typeof TTS.ttsSynthesize === 'function') {
    proxyCalls = [];
    proxyResponder = null;
    try { await TTS.ttsSynthesize({ baseUrl: 'https://tts.example.com/v1', apiKey: 'sk', model: 'tts-1', voice: 'alloy', timeoutMs: '5000' }, '测试', {}); } catch { /* CAPTURED */ }
    eq(proxyCalls[0] && proxyCalls[0].timeoutMs, 10000, 'TTS 请求超时未走统一夹取（5000→10000）');
    proxyCalls = [];
    proxyResponder = null;
    try { await TTS.ttsSynthesize({ baseUrl: 'https://tts.example.com/v1', apiKey: 'sk', model: 'tts-1', voice: 'alloy', timeoutMs: '' }, '测试', {}); } catch { /* CAPTURED */ }
    eq(proxyCalls[0] && proxyCalls[0].timeoutMs, 120000, 'TTS 留空 timeoutMs 未回退 120000');
  }
}

if (errs.length) {
  console.error('✗ 供应商超时配置回归未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 供应商超时配置回归通过（helper / flatten 透传 / 图片 4 路径 / 视频 15+ 路径 / 降级链 / 默认与范围）');
process.exit(0);
