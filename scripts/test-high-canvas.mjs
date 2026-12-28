#!/usr/bin/env node
// Exercise the real import dialog, shot queue, asset metadata, graph and undo.
// The WebGL boundary and the host are in memory. No GLB decoding or GPU needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const loader = "import(pluginAssetUrl('assets/actors/actor-high.js'))";
assert(source.includes(loader), 'update renderer test double');
const client = new vm.Script(source.replace(loader, 'window.mockHighModule'), { filename: 'client.js' });
const noop = () => {};
const tick = () => new Promise(resolve => setImmediate(resolve));
const png = 'data:image/png;base64,iVBORw0KGgo=';

async function setup({ target, onDraw, onUpload, failUpload, legacyBase } = {}) {
  const shots = [], assets = [], uploads = [], requests = [], writes = [];
  const nodes = target ? {
    dest: { id: 'dest', type: target, x: 80, y: 120, w: 360, h: 220, data: { prompt: '雨夜街道' } },
  } : {};
  const store = new Map([
    ['dsh-ic:projects', JSON.stringify([{ id: 'p_a', name: '甲', canvases: [{ id: 'other' }] }, { id: 'p_b', name: '乙' }])],
    ['dsh-ic:active', '"p_a"'],
    ['dsh-ic:graph:p_a', JSON.stringify({ nodes, edges: [] })],
  ]);
  const localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, v) => store.set(key, String(v)), removeItem: key => store.delete(key) };
  const element = () => ({ style: {}, appendChild: noop, remove: noop, toDataURL: () => png });
  const document = { createElement: element, head: element(), body: element(), documentElement: element(),
    addEventListener: noop, removeEventListener: noop, querySelector: () => null, getElementById: () => null };
  const window = { __DSH_IC_SMOKE__: true, __ModuleLoader__: { load(def) { window.ic = def; } },
    localStorage, addEventListener: noop, removeEventListener: noop };
  window.mockHighModule = {
    createHighActorRenderer() {
      const current = {};
      return {
        load: async file => { current.file = file; },
        setSpec: spec => { current.spec = spec; }, setStyle: style => { current.style = style; },
        setFocus: focus => { current.focus = focus; }, setZoom: noop, setRotation: noop, dispose: noop,
        draw(w, h) { shots.push(structuredClone({ ...current, w, h })); onDraw?.(window); },
      };
    },
  };
  async function fetch(url, opts) {
    if (url === png) return new Response(Buffer.from(png.split(',')[1], 'base64'), { headers: { 'Content-Type': 'image/png' } });
    if (url.startsWith('/infinite-canvas/api/asset?') && opts?.method === 'POST') {
      uploads.push({ url: decodeURIComponent(url), body: opts.body });
      onUpload?.(window);
      return failUpload ? new Response('disk full', { status: 507 }) : Response.json({ ok: true });
    }
    if (url !== '/infinite-canvas/api/rpc') return new Response('', { status: 404 });
    const { method, args } = JSON.parse(opts.body);
    requests.push(method);
    if (method === 'actorHighStatus') return Response.json({ ok: true, pack: { bundled: true,
      actors: [{ id: 'dsh-cast-01', label: 'DSH Cast 01 · 高精度', file: 'dsh-cast-01.glb' }] } });
    if (method === 'assetsGet') {
      const saved = [{ id: 'photo', kind: 'image' }, { id: 'voice', kind: 'audio' }];
      return Response.json({ items: saved.filter(rec => args.ids.includes(rec.id)) });
    }
    if (method === 'projectsPut') writes.push(args);
    if (method === 'assetCreate') { assets.push(args.asset); return Response.json({ asset: args.asset }); }
    return Response.json({ ok: true, projects: [], providers: [] });
  }
  client.runInNewContext({
    window, localStorage, document, fetch, console, Blob, URL, crypto, structuredClone, performance,
    setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, queueMicrotask,
    requestAnimationFrame: noop, cancelAnimationFrame: noop, navigator: { userAgent: 'test-high-canvas' },
  });
  // Keep the dialog's hook values across renders so the actual click callbacks
  // choose both a non-default look and a non-default style.
  const state = [];
  let hook, roles, effect, closed = false;
  const react = {
    createElement(type, props, ...children) {
      const role = props?.['data-role'];
      if (role) (roles[role] ??= []).push({ ...props, children });
      return { type, props, children };
    },
    useState(initial) {
      const i = hook++;
      if (!(i in state)) state[i] = initial;
      return [state[i], value => { state[i] = value; }];
    },
    useEffect(fn) { effect = fn; }, useRef: current => ({ current }),
  };
  window.ic.factory(name => { assert.equal(name, 'react'); return react; }).apply({
    effect: fn => fn(), locale: { register: noop, subscribe: () => noop, getLocale: () => 'zh' },
    slots: { inject: noop, register: noop }, sidebarRightTabs: { register: noop },
  });
  await tick();
  window.__DSH_IC_PERF__.setStoreForTest('sqlite');
  window.__DSH_IC_MIGRATE__.setDataRootForTest('mock');
  const { ActorImportDialog, OFFICIAL_SUBJECTS, EXPORT_STYLES } = window.__DSH_IC_SUBJECTS__;
  const template = OFFICIAL_SUBJECTS.find(t => t.id === 'off_mira');
  assert.equal(template.actor.spec.base, 'high:dsh-cast-01');
  const subject = { ...structuredClone(template), name: template.nameZh, desc: template.descZh };
  if (legacyBase !== undefined) {
    if (legacyBase === null) delete subject.actor.spec.base;
    else subject.actor.spec.base = legacyBase;
    // Keep the old base visible to the renderer when a saved look is selected.
    delete subject.actor.styles[0].specOverride.base;
  }
  const sync = window.__DSH_IC_SYNC__;
  assert.equal(sync.state().activeId, 'p_a');
  function render() {
    hook = 0;
    roles = {};
    ActorImportDialog({ subject, targetNodeId: target ? 'dest' : null, onClose: () => { closed = true; } });
    return roles;
  }
  render()['actor-import-look'][1].onClick();
  render()['actor-import-style'][Object.keys(EXPORT_STYLES).indexOf('model3d')].onClick();
  render();
  return {
    sync, subject, shots, assets, uploads, requests, writes, layout: window.__DSH_IC_LAYOUT__,
    preview: async () => { effect(); await tick(); },
    async apply() {
      const button = render()['actor-import-apply'][0];
      assert(!button.disabled);
      await button.onClick();
      return { closed, msg: render()['actor-import-msg'][0].children.join('') };
    },
  };
}

const bundledModel = /actor-high-asset\?rel=dsh-cast-01\.glb$/;
for (const legacyBase of ['high:petite', 'vitruvian', 'low', 'light', null]) {
  const test = await setup({ legacyBase });
  await test.preview();
  assert.equal(test.shots.length, 10, 'missing preview for legacy base ' + legacyBase);
  for (const shot of test.shots) assert.match(shot.file, bundledModel, 'legacy base ' + legacyBase);
  const result = await test.apply();
  assert(result.closed, result.msg);
  assert.match(test.shots.at(-1).file, bundledModel);
}

for (const target of [null, 'image', 'video']) {
  const test = await setup({ target });
  const { sync, shots, assets, uploads, subject } = test;
  const initial = sync.graph();
  await test.preview();
  assert.equal(shots.length, 10, 'main, three views and six expression frames');
  assert.deepEqual(shots.map(s => s.focus), ['portrait', ...Array(3).fill('body'), ...Array(6).fill('face')]);
  assert(shots.every(s => s.style === 'model3d'));
  const result = await test.apply();
  assert(result.closed, result.msg);
  const shot = shots.at(-1);
  assert.match(shot.file, bundledModel);
  assert.equal(shot.focus, 'body');
  assert.equal(shot.style, 'model3d');
  const selected = subject.actor.styles[0].specOverride;
  assert.equal(shot.spec.hair.style, selected.hair.style);
  assert.equal(shot.spec.outfit.top, selected.outfit.top);
  assert.equal(shot.spec.face.cheekbone, subject.actor.spec.face.cheekbone);
  assert.notEqual(subject.actor.spec.hair.style, selected.hair.style, 'template must remain intact');
  assert.deepEqual(shot.spec, shots[0].spec, 'match the selected look in the preview');
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].body.type, 'image/png');
  assert.match(uploads[0].url, /projects\/p_a\/image\/.+\.png/);
  assert.equal(assets.length, 1);
  const [asset] = assets;
  assert.equal(asset.source, 'actor');
  assert.equal(asset.category, 'character');
  assert.equal(asset.projectId, 'p_a');
  assert.match(asset.prompt, /PBR/);
  assert(!test.requests.some(m => /generate|submit/i.test(m)), 'casting must not launch generation');
  const { nodes, edges } = sync.graph();
  const ref = Object.values(nodes).find(n => n.data.assetId === asset.id);
  assert.equal(ref?.type, 'image');
  assert.equal(ref.data.status, 'done');
  assert.equal(edges.length, target ? 1 : 0);
  if (target) {
    assert.equal(edges[0].fromNode, ref.id);
    assert.equal(edges[0].toNode, 'dest');
    assert.equal(edges[0].toPort, 'ref');
    assert.equal(nodes.dest.data.prompt, '雨夜街道 @' + subject.name + '@ ' + asset.prompt);
  }
  assert.equal(test.writes.at(-1)?.doc.nodes[ref.id].data.assetId, asset.id);
  assert.equal(shot.w / shot.h, 3 / 4);
  assert.equal(ref.data.ratio, '3:4');
  assert.equal(ref.data.assetW, shot.w);
  assert.equal(ref.data.assetH, shot.h);
  const size = test.layout.nodeSizeForRatio(ref.data.ratio, { hasFooter: true });
  assert.equal(ref.w, size.w);
  assert.equal(ref.h, size.h);
  sync.undo();
  assert.deepEqual(sync.graph().nodes, initial.nodes, 'one undo removes the entire cast operation');
  assert.equal(sync.graph().edges.length, 0);
  sync.redo();
  assert.deepEqual(sync.graph().nodes, nodes);
  assert.deepEqual(sync.graph().edges, edges);
}

const bound = await setup({ target: 'video' });
bound.subject.assetIds = ['photo', 'voice', 'missing'];
assert((await bound.apply()).closed);
const graph = bound.sync.graph();
const linked = graph.edges.map(e => graph.nodes[e.fromNode].data.assetId);
assert.deepEqual([...linked].sort(), ['photo', bound.assets[0].id].sort(), 'keep bound photos, skip voice and missing assets');
bound.sync.undo();
assert.equal(Object.keys(bound.sync.graph().nodes).length, 1, 'undo both references together');

const failed = await setup({ target: 'image', failUpload: true });
const failure = await failed.apply();
assert(!failure.closed);
assert.match(failure.msg, /disk full/);
assert.equal(failed.assets.length, 0);
assert.equal(failed.sync.graph().nodes.dest.data.prompt, '雨夜街道');
assert.equal(failed.sync.graph().edges.length, 0);

for (const change of [
  { onDraw: win => win.__DSH_IC_CANVAS__.switchProject('p_b') },
  { onDraw: win => win.__DSH_IC_CANVAS__.switchCanvas('other') },
  { onDraw: win => win.__DSH_IC_SYNC__.removeNodes(['dest']) },
  { onUpload: win => win.__DSH_IC_CANVAS__.switchCanvas('other') },
]) {
  const test = await setup({ target: 'video', ...change });
  await test.apply();
  assert.equal(test.uploads.length, change.onUpload ? 1 : 0, 'stale cast must not write new files');
  assert.equal(Object.keys(test.sync.graph().nodes).length, 0, 'do not write into a different canvas');
  assert.equal(test.sync.graph().edges.length, 0);
}
console.log('✓ 高精度演员入画布通过，覆盖旧演员基底兼容、模板造型、图片与视频引用、独立资产、撤销、失败及切换画布');
