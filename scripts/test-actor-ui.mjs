#!/usr/bin/env node
// 正式回归：AI 演员 UI（0.22 A5）——normalizeSubject actor 透传/旧数据兼容、官方 6 演员带合法 spec、
// 三视图缩略组件、改名「AI演员」、造型数展示。行为级用 vm 沙箱（test-panel-layout 同款精简版）。
// 运行：node scripts/test-actor-ui.mjs；退出码 0=通过。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { validateActorSpec, normalizeActorSpec, sanitizeStyleOverride, mergeActorOverride, HIGH_FACE_KEYS, BODY_SHAPE_DOMAIN } from '../actor-spec.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const noop = () => {};
// 假 React（noop hooks）：只需要组件定义可调用，不需要渲染
const fakeReact = { createElement: () => ({ __el: true }), useState: () => ['', noop], useEffect: () => {}, useRef: (v) => ({ current: v }) };
const elStub = () => ({
  style: {}, dataset: {}, children: [], textContent: '', id: '',
  appendChild: noop, removeChild: noop, remove: noop, setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
  addEventListener: noop, removeEventListener: noop,
  querySelector: () => null, querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
  getContext: () => new Proxy({}, { get: (t, p) => (p === 'measureText' ? () => ({ width: 10 }) : noop), set: () => true }),
  toDataURL: () => 'data:,', classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
});
const documentStub = {
  createElement: (tag) => { const el = elStub(); if (tag === 'canvas') el.captureStream = () => ({ addTrack: noop, getAudioTracks: () => [], getVideoTracks: () => [] }); return el; },
  createTextNode: (t) => ({ nodeValue: String(t) }),
  head: elStub(), body: elStub(), documentElement: elStub(),
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  elementFromPoint: () => null, activeElement: null,
  addEventListener: noop, removeEventListener: noop,
};
const lsStore = new Map();
const lsStub = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
};
lsStore.set('dsh-ic:projects', JSON.stringify([{ id: 'p_a', name: '项目甲', createdAt: 1, updatedAt: 1 }]));
lsStore.set('dsh-ic:active', JSON.stringify('p_a'));
lsStore.set('dsh-ic:graph:p_a', JSON.stringify({ nodes: {}, edges: [], view: { x: 0, y: 0, scale: 1 } }));

const sandbox = {
  window: { devicePixelRatio: 1, innerWidth: 1600, innerHeight: 900, addEventListener: noop, removeEventListener: noop, AudioContext: undefined, webkitAudioContext: undefined, __DSH_IC_SMOKE__: true, localStorage: lsStub },
  document: documentStub,
  localStorage: lsStub,
  navigator: { userAgent: 'test-actor-ui', clipboard: { writeText: async () => {} } },
  location: { href: 'http://127.0.0.1:1/', reload: noop },
  fetch: async () => ({ ok: true, status: 200, text: async () => '{"ok":true}', json: async () => ({ ok: true }) }),
  requestAnimationFrame: noop, cancelAnimationFrame: noop,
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
vm.createContext(sandbox);
let mod = null;
sandbox.window.__ModuleLoader__ = { load(def) { mod = def; } };
vm.runInContext(src, sandbox, { filename: 'client.js' });
if (!mod) { console.error('✘ client.js 加载执行失败'); process.exit(1); }
const plugin = mod.factory((name) => { if (name === 'react') return fakeReact; throw new Error('unexpected require: ' + name); });

(async () => {
  try {
    plugin.apply({
      effect(fn) { fn(); }, locale: { register: noop, subscribe: () => () => {} },
      slots: { inject(n, cb) { cb(); }, register: () => () => {} },
      sidebarRightTabs: { register: () => () => {} },
    });
  } catch (e) {
    // 宿主插槽缺失可容忍：只要 SEAM 挂上了就行；否则把错误打出来便于定位
    console.error('[apply threw] ' + ((e && e.message) || e));
  }
  // 部分缝隙在 apply 的异步尾段挂载：等几个 tick 再读
  for (let i = 0; i < 10 && !sandbox.window.__DSH_IC_SUBJECTS__; i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
  // ACTOR_PRESET_H_CLIENT 未定义回归（图1 报错）：旧 spec 推导身高必须可用
  try {
    ok(sandbox.window.__DSH_IC_SUBJECTS__ && sandbox.window.__DSH_IC_SUBJECTS__.actorRenderSpec && sandbox.window.__DSH_IC_SUBJECTS__.actorRenderSpec({ body: { preset: 'female_slim' } }).height === 1.68, 'actorRenderSpec 旧 spec 身高推导失败（female_slim 应为 1.68）');
    ok(sandbox.window.__DSH_IC_SUBJECTS__.actorRenderSpec({ body: { preset: 'female_child' } }).height === 1.14, 'actorRenderSpec 旧 spec 身高推导失败（female_child 应为 1.14）');
    ok(!!sandbox.window.__DSH_IC_SUBJECTS__.actorRenderSpec({ base: 'vitruvian', height: 1.9 }).base, 'actorRenderSpec 应直通 v2 spec');
    ok(typeof sandbox.window.__DSH_IC_SUBJECTS__.ActorImportDialog === 'function' && typeof sandbox.window.__DSH_IC_SUBJECTS__.actorShot === 'function', '缺导入资产卡/镜头渲染导出');
  } catch (e) { ok(false, 'actorRenderSpec 行为测试崩溃：' + String((e && e.message) || e)); }
  await runTests();
})();

async function runTests() {
  const SEAM = sandbox.window.__DSH_IC_SUBJECTS__;
const SubjectThumbFnProbe = function SubjectThumb() { return null; };
const ActorThumbFnProbe = function ActorThumb() { return null; };
ok(!!SEAM && typeof SEAM.normalizeSubject === 'function' && Array.isArray(SEAM.OFFICIAL_SUBJECTS), '__DSH_IC_SUBJECTS__ 缝隙缺失（normalizeSubject/OFFICIAL_SUBJECTS）');

// ---- 1) normalizeSubject：actor 透传 + 旧数据兼容 ----
if (SEAM && typeof SEAM.normalizeSubject === 'function') {
  const old1 = SEAM.normalizeSubject({ id: 's1', name: '旧角色', assetIds: ['a1'] });
  ok(old1 && old1.actor === null, '旧数据（无 actor）normalize 后 actor 应为 null（实际：' + JSON.stringify(old1 && old1.actor) + '）');
  const old2 = SEAM.normalizeSubject({ id: 's2', name: '更旧的', actor: 'notanobject' });
  ok(old2 && old2.actor === null, 'actor 非对象应归一为 null');
  const act = { spec: { body: { preset: 'female_slim' }, hair: { style: 'bob' } }, styles: [{ id: 'x', name: '变体', specOverride: {} }, 'junk', 42] };
  const nu = SEAM.normalizeSubject({ id: 's3', name: '新演员', actor: act });
  ok(nu && nu.actor && nu.actor.spec && nu.actor.spec.body.preset === 'female_slim', 'actor.spec 应透传');
  ok(nu.actor.styles.length === 1 && nu.actor.styles[0].id === 'x', 'styles 应过滤非对象并截断（实际 ' + JSON.stringify(nu.actor.styles) + '）');
}

// ---- 2) 官方 6 演员：每个带 actor.spec 且过 validateActorSpec；spec 部件 id 合法 ----
if (SEAM && Array.isArray(SEAM.OFFICIAL_SUBJECTS)) {
  const list = SEAM.OFFICIAL_SUBJECTS;
  ok(list.length >= 6, '官方演员应 ≥6（实际 ' + list.length + '）');
  const ids = ['off_linmo', 'off_mira', 'off_zhou', 'off_xiaoman', 'off_ethan', 'off_alan'];
  const profiles = list.filter(t => ids.includes(t.id));
  ok(new Set(profiles.map(t => t.id)).size === ids.length, '旧官方角色 id 应全部保留');
  for (const field of ['descZh', 'descEn']) {
    ok(profiles.every(t => t[field]?.trim()) && new Set(profiles.map(t => t[field])).size === ids.length,
      '每位角色都应拥有独立介绍 ' + field);
  }
  const specs = profiles.map(t => normalizeActorSpec(t.actor?.spec));
  for (const field of ['face', 'body', 'hair', 'outfit']) {
    ok(new Set(specs.map(s => JSON.stringify(s[field]))).size === ids.length, '六个模板的 ' + field + ' 参数应能区分，且归一化后保留');
  }
  for (const [i, sp] of specs.entries()) {
    const t = profiles[i];
    ok(sp.base?.startsWith('high:') && Object.keys(sp.face).length && Object.keys(sp.body.shape).length && sp.hair.groom,
      t.id + ' 缺高精度基底、五官、身材或发束参数');
    for (const look of t.actor?.styles || []) {
      const applied = SEAM.mergeActorOverride(sp, sanitizeStyleOverride(look.specOverride));
      ok(applied.base === sp.base && SEAM.diffActorOverride(sp, applied) !== null, t.id + ' 造型应改变外观并沿用高精度基底');
    }
  }
  const hairOk = ['short', 'bob', 'long', 'ponytail', 'bun', 'curly', 'undercut', 'medium'];
  const outfitOk = ['tee', 'shirt', 'jacket', 'blouse', 'coat', 'pants', 'shorts', 'skirt', 'jeans', 'dress_a', 'dress_b', 'dress_qipao', 'sneakers', 'heels', 'boots'];
  for (const t of list) {
    ok(t && t.actor && t.actor.spec && typeof t.actor.spec === 'object', t.id + ' 缺 actor.spec');
    if (!t.actor || !t.actor.spec) continue;
    const v = validateActorSpec(t.actor.spec);
    ok(v.ok === true, t.id + ' spec 校验失败：' + JSON.stringify(v.errors));
    ok(hairOk.includes(t.actor.spec.hair && t.actor.spec.hair.style), t.id + ' 发型 id 不在目录：' + (t.actor.spec.hair && t.actor.spec.hair.style));
    for (const k of ['top', 'bottom', 'shoes']) {
      ok(outfitOk.includes(t.actor.spec.outfit && t.actor.spec.outfit[k]), t.id + ' 服装 ' + k + ' id 不在目录');
    }
    if (Array.isArray(t.actor.styles)) {
      for (const st of t.actor.styles) ok(st && st.id && st.specOverride && typeof st.specOverride === 'object', t.id + ' 造型条目缺 id/specOverride');
      ok(Array.isArray(t.actor.styles) && t.actor.styles.length >= 1, t.id + ' 官方演员应至少 1 套造型');
    }
  }
}

// ---- 3) 源码级：缩略组件/卡片条件/改名/造型数 ----
ok(/const ACTOR_THUMB_CACHE = new Map\(\);/.test(src), '缺 ActorThumb 进程级缓存');
ok(/function ActorThumb\(\{ spec \}\)/.test(src), '缺 ActorThumb 组件');
ok(/actorThumbUrl\(spec && spec\.spec \? spec\.spec : spec\)/.test(src), 'ActorThumb 未走 ActorKit 缩略图（actorThumbUrl）');
ok(/s\.actor \? h\(ActorThumb, \{ spec: s\.actor \}\) : h\(SubjectThumb,/.test(src), '演员卡未按 s.actor 条件切换缩略');
ok(/subjStylesN'\)\.replace\('\{n\}', String\(s\.actor\.styles\.length\)\)/.test(src), '卡片缺造型数展示（subjStylesN）');
ok(src.includes("'subjTab': 'AI演员'") && src.includes("'subjOfficial': 'AI演员模板'"), 'zh 改名缺失（AI演员/AI演员模板）');
ok(src.includes("'subjTab': 'AI Actors'") && src.includes("'subjOfficial': 'AI actor templates'"), 'en 改名缺失（AI Actors/AI actor templates）');
ok(src.includes("'subjStylesN': 'AI 造型 ×{n}'") && src.includes("'subjStylesN': 'Styles ×{n}'"), '缺 subjStylesN 词条（zh/en）');

// ---- 4) A7 导出三风格：client 移植表与 actor-spec.js 深度一致 + 注入/选择器 ----
ok(/async function applySubjectToCanvas\(subject, targetNodeId, opts\)/.test(src), 'applySubjectToCanvas 应带 opts（style）参数');
ok(/const styleId = opts && opts\.style && ACTOR_EXPORT_STYLES\[opts\.style\] \? opts\.style : 'live';/.test(src), 'style 缺省应回退 live');
ok(/g\.data\.prompt = \(cur \? cur \+ ' ' : ''\) \+ mention \+ ' ' \+ styleText;/.test(src), '应把风格模板注入目标节点 prompt');
ok(/if \(!ids\.length && !sub\.actor\) \{ toast\(T\('subjNoAssets'\)\); return 0; \}/.test(src), '无参考图早退应放过 AI 演员（actor 允许纯提示词注入）');
ok(/applySubjectToCanvas\(subject, targetNodeId, \{ style, actorSpec: merged \}\)/.test(src), '导入弹窗应用未传风格与合并造型');
ok(!/'data-role': 'actor-export-style'/.test(src), '库工具栏不应再有全局风格下拉（风格只在导入资产卡）');
ok(/'data-role': 'actor-import-style-chips'/.test(src) && /'data-role': 'actor-import-style'/.test(src), '导入资产卡缺三风格选择（chips）');
ok(!/'data-role': 'actor-style-pick'/.test(src), '演员卡不应再有造型下拉框（应为卡片点击进编辑器）');
ok(/'data-role': 'actor-import-look'/.test(src), '导入资产卡缺造型 chips');
ok(/const baseSpec = look \? mergeActorOverride\(originalSpec, look\.specOverride\) : originalSpec;/.test(src)
  && /const merged = baseSpec;\s*const n = await applySubjectToCanvas/.test(src), '导入的参考帧与画布应用应使用同一份已合并造型');
ok(src.includes("'subjNeedTarget'") && src.includes("'subjStyleBase'"), '缺 subjNeedTarget/subjStyleBase 词条');
ok(/'data-role': 'actor-import'/.test(src) && /aspect-ratio:16\/9/.test(src), '缺 16:9 导入资产卡（data-role actor-import）');
ok(/dshic-actor-import-main[\s\S]{0,400}dshic-actor-import-views/.test(src), '导入资产卡缺 主图/三视图 结构');
ok(/'data-role': 'actor-import-exprs'/.test(src), '导入资产卡缺表情多视图');
ok(/loadBible\(S\.activeId\)[\s\S]{0,600}bibleChar/.test(src), '导入资产卡未插入设定集介绍');
ok(/function actorShot\(/.test(src) && /actorShot\(baseSpec, 0\.35, 1024, 576(?:, style)?\)/.test(src), '导入资产卡主图未用 actorShot 渲染');
ok(/s\.actor \? h\(ActorThumb/.test(src) && /setEditorFor\(s\)/.test(src), '演员卡缺点击进编辑器');
ok(src.includes("'subjStyleOnly'") && src.includes("'subjExportStyle'"), '缺 subjStyleOnly/subjExportStyle 词条（zh）');

// ---- 5) A8 造型库：编辑卡造型编辑器 + i18n ----
ok(/'data-role': 'actor-styles-editor'/.test(src), '缺造型编辑器（data-role actor-styles-editor）');
ok(/'data-role': 'actor-style-add'/.test(src), '缺添加造型按钮（data-role actor-style-add）');
ok(/length >= 12/.test(src), '造型添加应受 12 套上限约束');
ok(src.includes("'subjStyleAdd'") && src.includes("'subjStyleDel'") && src.includes("'subjStyleHint'"), '缺造型编辑 i18n 词条');
{
  const ported = SEAM && SEAM.EXPORT_STYLES;
  ok(!!ported && typeof ported === 'object', '__DSH_IC_SUBJECTS__.EXPORT_STYLES 缝隙缺失');
  const spec = await import('../actor-spec.js');
  const ref = spec.EXPORT_STYLE_PRESETS;
  for (const id of Object.keys(ref)) {
    const a = ported && ported[id], b = ref[id];
    ok(!!a, 'client 移植表缺 ' + id);
    if (!a) continue;
    ok(a.labelZh === b.labelZh && a.labelEn === b.labelEn && a.anchor === b.anchor, id + ' label/anchor 与 actor-spec.js 漂移');
    ok(a.promptZh === b.promptZh && a.promptEn === b.promptEn, id + ' prompt 模板与 actor-spec.js 漂移');
  }
}

// ---- 5b) 行为级钉子（React #130 回归）：卡片 thumb 分支的类型合法性 ----
{
  // 复刻卡片渲染表达式：s.actor ? h(ActorThumb, ...) : h(SubjectThumb, ...) 的返回值必须可直接作 h() 的 type
  // 此前写成 h(s.actor ? h(...) : h(...))——元素被当类型，正是 React #130。
  const pickThumbType = (subj, SubjectThumbFn, ActorThumbFn) => (subj.actor ? ActorThumbFn : SubjectThumbFn);
  ok(typeof pickThumbType({ actor: {} }, SubjectThumbFnProbe, ActorThumbFnProbe) === "function", "thumb 分支应返回组件函数而非元素");
  ok(typeof pickThumbType({}, SubjectThumbFnProbe, ActorThumbFnProbe) === "function", "无 actor 分支应返回组件函数");
}

// ---- 6) 摘要/造型合并（评审修复）：client 移植与 actor-spec 一致；部分覆盖不重置 base ----
{
  const spec = await import('../actor-spec.js');
  const fixtures = [
    spec.EMPTY_ACTOR_SPEC,
    ...SEAM.OFFICIAL_SUBJECTS.map(s => s.actor.spec),
    { body: { preset: 'female_child' }, skin: { tone: '#e8c49e', seed: 44 }, hair: { style: 'ponytail', color: '#2e2620' }, outfit: { top: 'tee', bottom: 'shorts', shoes: 'sneakers', colorway: { top: '#e0b53f', bottom: '#3e4a5a', shoes: '#d8d4c8' } } },
    { body: { preset: 'male_muscular' }, hair: { style: 'undercut', color: '#4a423a' }, outfit: { top: 'coat', bottom: 'jeans', shoes: 'boots', colorway: { top: '#5a4636', bottom: '#2e3440', shoes: '#3b2f26' } }, accessories: [{ partId: 'hat', attach: { to: 'c1', bone: 'Head' } }] },
  ];
  for (const fx of fixtures) {
    const a = SEAM.describeActorSpec(fx);
    const b = spec.describeActorSpec(fx);
    ok(a === b, 'client 摘要与 actor-spec.describeActorSpec 漂移（' + JSON.stringify(fx.body) + '：' + a + ' vs ' + b + '）');
  }
  const base = { base: 'vitruvian', height: 1.72, showHair: true, morphs: {}, colors: { skin: '#ffffff', hair: '#ffffff', top: '#ffffff', bottom: '#ffffff', shoes: '#ffffff' } };
  const merged = SEAM.mergeActorOverride(base, { colors: { top: '#20222a' }, height: 1.8, morphs: { Smile_Lips_Closed: 0.4 } });
  ok(merged.colors.top === '#20222a' && merged.height === 1.8 && merged.morphs.Smile_Lips_Closed === 0.4, '合并应生效覆盖字段');
  ok(merged.colors.hair === '#ffffff', '只换上衣不得重置发色');
  ok(merged.base === 'vitruvian', '合并不得丢 base');
  ok(merged.showHair !== false, '合并不得重置发型开关');
  ok(merged.colors.bottom === '#ffffff', '只换上衣配色不得重置下装配色');
}

// ---- 6b) 高精度造型经客户端差异、工具层过滤、写入演员库和重新读取后仍一致 ----
{
  const source = SEAM.OFFICIAL_SUBJECTS.find(t => t.id === 'off_mira').actor.spec;
  const base = normalizeActorSpec({ ...source, morphs: { Happy: .45 } });
  const snapshot = structuredClone(base);
  const same = (a, b) => isDeepStrictEqual(structuredClone(a), structuredClone(b));
  const roundTrip = (name, before, edited) => {
    const delta = SEAM.diffActorOverride(before, edited);
    ok(!!delta, name + ' 应能另存为造型');
    const draft = normalizeActorSpec({ ...before, styles: [{ id: 'look', name, specOverride: delta }] });
    const saved = SEAM.upsertSubject({ id: 'test_high', name: '试装', actor: { spec: before, styles: draft.styles } });
    const { spec, styles } = SEAM.loadSubjects().find(t => t.id === saved.id).actor;
    const client = SEAM.mergeActorOverride(spec, styles[0].specOverride);
    const host = mergeActorOverride(spec, styles[0].specOverride);
    ok(same(client, host), name + ' 的客户端与工具层合并结果不同');
    ok(same(normalizeActorSpec(client), normalizeActorSpec(edited)), name + ' 往返后丢失参数或保留了已移除的字段');
    ok(same(spec, before), name + ' 不应修改存储的基础造型');
    return styles[0].specOverride;
  };
  ok(HIGH_FACE_KEYS.length >= 18 && Object.keys(BODY_SHAPE_DOMAIN).length >= 15, '高精度捏脸和体型通道数不足');
  const face = Object.fromEntries(HIGH_FACE_KEYS.map((key, i) => [key, i % 2 ? .27 : -.17]));
  const shape = Object.fromEntries(Object.entries(BODY_SHAPE_DOMAIN).map(([key, [lo, hi]]) => [key, (lo + hi) / 2]));
  const look = structuredClone(base);
  look.face = face;
  look.skin = { ...base.skin, maturity: .62, stubble: .13, blush: .33, lipTint: .52 };
  look.body.shape = shape;
  look.morphs = { jawOpen: .21, mouthSmileLeft: .35 };
  look.hair.style = 'long';
  look.hair.groom = { ...base.hair.groom, length: .84, bangs: .45, volume: .77, density: .6, streak: .5,
    highlight: '#99bbee', locks: [{ azimuth: -1.5, length: .9, curl: .45, sweep: .2, tint: '#aa2266' }] };
  look.outfit.dress = 'dress_a';
  look.outfit.cut = { ...base.outfit.cut, length: .92, flare: .6, pleats: .8, waist: .53, sleeve: .33, collar: 'bomber' };
  look.accessories.push({ kind: 'necklace', length: .36, color: '#487ace', gem: '#ff0011', size: 1.15 });
  const delta = roundTrip('全身造型', base, look);
  ok(!delta.hair?.groom?.seed && !delta.outfit?.cut?.roughness && !delta.body?.preset,
    '只覆盖有改动的参数，保留原发束种子、面料和体型预设');
  ok(delta.morphs?.Happy === 0 && delta.morphs?.jawOpen === .21, '切换表情时应清除旧表情并保存新通道');
  const reset = structuredClone(look);
  reset.accessories = [];
  reset.hair.groom.locks = [];
  reset.outfit.top = 'original';
  delete reset.outfit.dress;
  reset.face.eyeTilt = 0;
  reset.body.shape = {};
  roundTrip('移除连衣裙、首饰和发绺，复位体型与眼角', look, reset);
  const partial = structuredClone(base);
  delete partial.body.shape.arm;
  delete partial.hair.groom.part;
  delete partial.outfit.cut.roughness;
  roundTrip('单独复位手臂、分缝与面料粗糙度', base, partial);
  const neutral = structuredClone(base);
  neutral.hair.groom = {};
  neutral.outfit.cut = {};
  roundTrip('清空发束和剪裁', base, neutral);
  const changed = structuredClone(base);
  changed.body = { preset: 'female_slim', shape: { hip: 1.04 } };
  roundTrip('切换体型预设', base, changed);
  const presetOnly = sanitizeStyleOverride({ body: { preset: 'female_standard' } });
  for (const merge of [SEAM.mergeActorOverride, mergeActorOverride]) {
    const switched = merge(base, presetOnly);
    ok(switched.body.preset === 'female_standard' && !Object.keys(switched.body.shape || {}).length,
      '只切换预设也要移除旧预设的局部微调');
    const legacy = merge(base, sanitizeStyleOverride({ hair: { color: '#111222' }, outfit: { colorway: { shoes: '#113355' } } }));
    ok(legacy.colors.hair === '#111222' && legacy.colors.shoes === '#113355' && legacy.colors.top === base.colors.top
      && same(legacy.hair.groom, base.hair.groom), '旧版造型只改发色和鞋色，不应重置发束参数或上衣');
  }
  ok(same(snapshot, base), '合并与保存造型不应污染基础参数');
  const bad = normalizeActorSpec({ face: { eyeTilt: 5, bogus: .5 }, body: { shape: { waist: 'bad', calf: -99 } },
    hair: { groom: { locks: Array(15).fill({ azimuth: 7, sweep: 2 }), seed: -2 } },
    outfit: { cut: { length: 10, bogus: .5 } }, accessories: [{ kind: 'glasses', length: -1 }] });
  ok(bad.face.eyeTilt === 1 && !('bogus' in bad.face) && bad.body.shape.calf === -1
    && (bad.body.shape.waist === undefined || bad.body.shape.waist >= BODY_SHAPE_DOMAIN.waist[0]), '超界或无效五官、体型参数应限制到有效范围或忽略');
  ok(bad.hair.groom.locks.length === 12 && bad.hair.groom.locks[0].azimuth === Math.PI && bad.hair.groom.locks[0].sweep === 1
    && bad.hair.groom.seed === 1, '发绺数量和参数应限制到有效范围');
  ok(bad.outfit.cut.length === 1 && !('bogus' in bad.outfit.cut) && bad.accessories[0].length === 0, '剪裁与首饰参数应限制到有效范围');
}

// ---- 7) 外观编辑器（0.22）：实时预览/换装/捏脸/造型 diff/参考帧 + 柱子修复 ----
{
  ok(/data-role': 'actor-studio'/.test(src), '缺全屏角色创建页（data-role actor-studio）');
  ok(/data-role': 'actor-studio-rail'/.test(src) && /'data-action': 'actor-cat-' \+ id/.test(src) && /'look', '外观'/.test(src) && /'looks', '造型'/.test(src), '缺左侧图标栏（5 分类）');
  ok(/data-role': 'actor-studio-options'/.test(src) && /data-role': 'actor-studio-detail'/.test(src), '缺选项列表/右侧详情栏');
  ok(/data-role': 'actor-studio-looks'/.test(src) && /data-role': 'actor-look-card'/.test(src), '缺底部造型卡');
  { const seg = src.slice(src.indexOf('function ActorEditor('), src.indexOf('function ActorImportDialog(')); ok(seg.length > 1000 && !/type: 'color'/.test(seg), '创建页不应再使用原生取色器（应为色板 swatch）'); }
  ok(/dshic-actor-studio\{position:fixed;top:var\(--dshic-host-top,40px\)/.test(src), '创建页应让出宿主顶栏（top: var(--dshic-host-top,40px)）');
  ok(!/dshic-actor-studio\{[^}]*inset:0/.test(src), '创建页不应再铺满整个视口（inset:0）');
  ok(/dshic-actor-import\{[^}]*max-height:calc\(100vh - var\(--dshic-host-top,40px\) - 24px\)/.test(src), '导入卡高度应扣掉宿主顶栏');
  // 主题跟随（Batch A）：演员两页不得硬编码深色/金色；色板、按钮、卡片统一 token 与焦点态
  {
    const a = src.indexOf('/* AI 演员角色创建页');
    const b = src.indexOf('.dshic-actor-import-msg');
    const css = (a >= 0 && b > a) ? src.slice(a, b) : '';
    ok(css.length > 2000, '缺演员两页 CSS 段（无法验证主题跟随）');
    ok(!/#0e1116|#10141a|#11151b|#20242b|#262a31|#23272e|#e8eaed|#cfd3d8|#d2a85a/.test(css), '演员两页仍硬编码固定深色/金色');
    ok(!/rgba\(255,255,255,\.0[0-9]|rgba\(232,234,237/.test(css), '演员两页仍用固定白色透明层');
    ok((css.match(/--dsw-alias-/g) || []).length >= 30, '演员两页主题 token 覆盖不足');
    ok(/dshic-actor-studio\{[^}]*background:var\(--dsw-alias-bg-base\)/.test(css), '创建页底色未跟随主题');
    ok(/dshic-actor-import\{[^}]*background:var\(--dsw-alias-bg-base\)/.test(css), '导入卡底色未跟随主题');
    ok((css.match(/:focus-visible/g) || []).length >= 2, '演员两页缺 focus-visible 焦点态');
    ok(/\.dshic-as-look-card:hover\{[^}]*transform:translateY\(-1px\)/.test(css), '造型卡缺 hover 抬升');
    ok(/\.dshic-as-swatch:hover\{[^}]*transform:scale/.test(css), '色板缺 hover 反馈');
  }
  ok(/function ActorPreview\(/.test(src) && /createActorRenderer\(cv/.test(src), '缺实时 3D 预览组件（ActorKit 渲染器）');
  ok(/'data-role': 'actor-edit'/.test(src), '演员卡缺「调造型」入口');
  ok(/'data-role': 'actor-export-frames'/.test(src) && /readPixels/.test(src), '缺参考帧导出（readPixels 渲染）');
  ok(/'data-role': 'actor-style-save'/.test(src) && /diffActorOverride\(base, draft\)/.test(src), '缺「另存为造型」diff 保存');
  // 柱子根因固定：缩略图渲染前必须加载 xbot
  ok(/function loadActorPack\(/.test(src) && /parseActorGlb/.test(src), '缺 ActorKit 资产包加载（parseActorGlb）');
  // diff：只换上衣 → override 只含 outfit.top，不得带 hair/body
  const base = { base: 'vitruvian', height: 1.72, showHair: true, morphs: { Happy: 0.2 }, colors: { skin: '#ffffff', hair: '#ffffff', top: '#ffffff', bottom: '#ffffff', shoes: '#ffffff' } };
  const next = JSON.parse(JSON.stringify(base));
  next.colors.top = '#334455';
  const ov = SEAM.diffActorOverride(base, next);
  ok(ov && ov.colors && ov.colors.top === '#334455', 'diff 应捕捉上装乘色变化');
  ok(ov && !ov.height && !ov.morphs && !ov.showHair, 'diff 不得带上未变化的身高/morph/发型开关');
  ok(SEAM.diffActorOverride(base, base) === null, '无变化时 diff 应返回 null');
  const ov2 = SEAM.diffActorOverride(base, Object.assign({}, base, { height: 1.9, morphs: { Happy: 0.2, Angry: 0.5 } }));
  ok(ov2 && ov2.height === 1.9 && ov2.morphs && ov2.morphs.Angry === 0.5 && !('Happy' in ov2.morphs), 'diff 应捕捉身高与新 morph（未变化的 Happy 不重复）');
  // EMPTY 与 actor-spec 权威一致
  const specMod = await import('../actor-spec.js');
  ok(SEAM.EMPTY_SPEC.base === 'vitruvian' && SEAM.EMPTY_SPEC.height === 1.78 && SEAM.EMPTY_SPEC.colors && SEAM.EMPTY_SPEC.colors.skin === '#ffffff', 'client EMPTY_SPEC v2 字段不完整');
  ok(specMod.EMPTY_ACTOR_SPEC.body && specMod.EMPTY_ACTOR_SPEC.hair, 'actor-spec 仍保留 legacy 默认字段（旧数据兼容）');
}

// ---- 8) ActorKit 真角色：morph 自动滑杆 / 预览 / 参考帧 ----
{
  ok(/actorMorphGroups\(pack\.morphNames\)/.test(src), '编辑器未从 GLB morph 名单自动分组');
  ok(/'data-role': 'actor-morph-group'/.test(src), '缺 morph 分组容器');
  ok(/createActorRenderer\(cv, \{ onTexture: draw \}\)/.test(src), '预览未接 ActorKit 渲染器（onTexture 重绘）');
  ok(/'data-role': 'actor-export-frames'/.test(src) && /toDataURL\('image\/png'\)/.test(src), '参考帧导出未接 ActorKit');
  ok(/actorRenderSpec\(/.test(src) && /height: sp\.height \|\| 1\.78/.test(src), '缺 v2 spec 推导/身高接线');
}
if (errs.length) {
  console.error('✘ actor-ui 测试未通过（' + errs.length + ' 项）');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ actor-ui 测试通过（旧数据兼容/6 个高精度模板/缩略组件/五官、体型、发绺、剪裁及首饰造型保存与重载）');
  process.exit(0); // vm 内常驻 timer（同步轮询等）会让事件循环挂着——测完显式退出
}
