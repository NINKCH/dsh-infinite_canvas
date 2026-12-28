#!/usr/bin/env node
// Optional real-browser test. Run node scripts/test-high-browser.mjs [--screenshots].
// The development dependencies can live in the adjacent Humanoit checkout.
// React runs the real plugin in a fresh Chrome context with a private loopback
// mock host. No signed-in profile, live Harness, provider or user store involved.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { inspectHighGlb } from './actor-high-export.js';

const root = fileURLToPath(new URL('../', import.meta.url));
function skip(why) { console.log('SKIP high-actor browser: ' + why); process.exit(0); }
const chrome = [
  process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(f => f && fs.existsSync(f));
if (!chrome) skip('Chrome not found');
const deps = [root, process.env.DSH_IC_HUMANOIT_DIR, path.resolve(root, '../_refs/humanoit')]
  .find(d => d && ['playwright-core', 'esbuild', 'react', 'react-dom'].every(pkg =>
    fs.existsSync(path.join(d, 'node_modules', pkg, 'package.json'))));
if (!deps) skip('needs playwright-core, esbuild, react and react-dom');
const require = createRequire(path.join(deps, 'package.json'));
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const high = path.join(root, 'builtin-actors');
const pack = JSON.parse(fs.readFileSync(path.join(high, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
const cast = pack.actors.find(a => a.id === 'dsh-cast-01' && a.file === 'dsh-cast-01.glb');
assert(cast, 'DSH Cast 01 manifest entry missing');
assert(fs.statSync(path.join(high, cast.file)).isFile(), 'Bundled DSH Cast 01 model missing');
const evidence = process.argv.includes('--screenshots')
  ? fs.mkdtempSync(path.join(process.env.DSH_IC_REVIEW_DIR || os.tmpdir(), 'ic-actors-')) : null;
if (evidence) console.log('Private screenshots: ' + evidence);

const react = await build({
  stdin: {
    contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; window.ui={React,createRoot};",
    resolveDir: deps,
  },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const html = `<!doctype html><meta charset="utf-8"><title>Actor Studio test</title>
<style>
html,body,#root{height:100%;margin:0;font:14px "Microsoft YaHei",sans-serif}
*{box-sizing:border-box}
:root{--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#f6f7fa;--dsw-alias-bg-layer-2:#eff1f5;
--dsw-alias-label-primary:#1b1c1f;--dsw-alias-label-secondary:#5b5f66;--dsw-alias-label-tertiary:#737881;
--dsw-alias-border-l1:#e4e5e9;--dsw-alias-border-l2:#d3d5da;--dsw-alias-brand-primary:#2b6dfd;
--dsw-alias-interactive-bg-hover:#f2f5fc;--dsw-alias-state-error-primary:#b60013}
</style>
<div id="root" class="dshic-page"></div>
<script>window.__DSH_IC_SMOKE__=true; window.__ModuleLoader__={load(def){window.ic=def;}};</script>
<script src="/react.js"></script><script src="/client.js"></script>
<script>
const noop=()=>{};
ic.factory(name => { if(name==='react') return ui.React; throw Error('unexpected dependency '+name); }).apply({
  effect:fn=>fn(), locale:{register:noop,subscribe:()=>noop,getLocale:()=>'zh'},
  slots:{inject:(slot,cb)=>cb(),register:()=>noop}, sidebarRightTabs:{register:()=>noop}
});
const {SubjectsTab, ActorEditor, OFFICIAL_SUBJECTS} = window.__DSH_IC_SUBJECTS__;
if(!ActorEditor || OFFICIAL_SUBJECTS.length<6) throw Error('actor editor or templates not registered');
ui.createRoot(document.querySelector('#root')).render(ui.React.createElement(SubjectsTab));
</script>`;

const token = randomUUID();
const api = '/infinite-canvas/api/';
const hits = { model: 0, status: 0 };
const server = http.createServer((req, res) => {
  const end = (data, type = 'application/json') => { res.setHeader('content-type', type); res.end(data); };
  if (req.headers['x-ic-test'] !== token) { res.writeHead(403).end(); return; }
  const { pathname: p, searchParams } = new URL(req.url, 'http://127.0.0.1');
  if (p === '/') return end(html, 'text/html;charset=utf-8');
  if (p === '/react.js') return end(react.outputFiles[0].contents, 'text/javascript');
  if (p === api + 'rpc' && req.method === 'POST') {
    let text = '';
    req.on('data', b => { text += b; });
    req.on('end', () => {
      const { method } = JSON.parse(text);
      if (method === 'actorHighStatus') {
        hits.status++;
        return end(JSON.stringify({ ok: true, studio: false,
          pack: { id: pack.id, title: pack.title, note: pack.note, bundled: true, actors: [cast] } }));
      }
      if (method === 'actorStoreRead') return end('[]');
      end('{"ok":true,"providers":[],"projects":[]}');
    });
    return;
  }
  const rel = searchParams.get('rel') || '';
  let file;
  if (p === '/client.js') file = path.join(root, 'client.js');
  if (p === api + 'plugin-asset' && /^assets\/actors\/[a-zA-Z0-9_-]+\.(?:js|jpg|glb)$/.test(rel)) file = path.join(root, rel);
  if (p === api + 'actor-high-asset' && rel === cast.file) {
    hits.model++;
    file = path.join(high, cast.file);
  }
  if (!file) return end('{}');
  if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.jpg') ? 'image/jpeg' : 'model/gltf-binary');
  res.setHeader('content-length', fs.statSync(file).size);
  const stream = fs.createReadStream(file);
  res.on('close', () => stream.destroy());
  stream.pipe(res);
});
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser, page;
const errors = [];
const shot = async name => {
  if (evidence && page && !page.isClosed()) await page.screenshot({ path: path.join(evidence, name + '.png') });
};
const canvas = '[data-high-preview] canvas';
const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const category = id => page.locator('[data-action="actor-cat-' + id + '"]').click();
async function pixels() {
  return page.locator(canvas).evaluate(cv => {
    const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let opaque = 0, lit = 0, hash = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      opaque++;
      if (data[i] + data[i+1] + data[i+2] > 80) lit++;
      hash = Math.imul(hash ^ (data[i] + (data[i+1] << 8) + (data[i+2] << 16) + i), 16777619);
    }
    return { width: cv.width, height: cv.height, opaque, lit, hash };
  });
}
async function openTemplate(id) {
  await page.locator('[data-subject="' + id + '"] [data-role="actor-edit"]').click();
  await page.locator(canvas).waitFor();
  await page.locator('[data-role="high-actor-loading"]').waitFor({ state: 'hidden' });
  const err = page.locator('[data-high-preview] .dshic-actor-preview-err');
  if (await err.count()) throw Error(await err.innerText());
  await page.waitForFunction(sel => document.querySelector(sel)?.width >= 320, canvas);
  const info = await pixels();
  assert(info.opaque > info.width * info.height * 0.02 && info.lit > 500, 'empty WebGL result ' + JSON.stringify(info));
  console.log(id, info);
  return info;
}

try {
  browser = await chromium.launch({
    executablePath: chrome, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: 'zh-CN',
    extraHTTPHeaders: { 'x-ic-test': token }, acceptDownloads: true,
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(90000);
  page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
  page.on('console', m => {
    if (m.type() === 'error') { errors.push(m.text()); console.error(m.text().slice(0, 1000)); }
  });
  await page.goto(origin);
  await page.locator('[data-subtab="official"]').click();
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('[data-subject]')];
    return cards.length >= 6 && cards.every(c => c.querySelector('img')?.naturalWidth > 100);
  });
  const unique = await page.locator('[data-subject] img').evaluateAll(imgs => new Set(imgs.map(i => i.src)).size);
  assert(unique >= 6, 'templates should be visually distinct');
  await shot('templates');
  const first = await openTemplate('off_linmo');
  await shot('linmo');
  await page.locator('.dshic-as-top button').last().click();
  await page.locator(canvas).waitFor({ state: 'detached' });
  const second = await openTemplate('off_mira');
  assert.notEqual(first.hash, second.hash);
  await shot('mira');
  await category('sculpt');
  await frames();
  const marker = page.locator('[data-handle="faceWidth"]');
  const faceWidth = page.locator('[data-param="face.faceWidth"]');
  const before = await faceWidth.inputValue();
  const { x, y, width, height } = await marker.boundingBox();
  await page.mouse.move(x + width/2, y + height/2);
  await page.mouse.down();
  await page.mouse.move(x + width/2 + 20, y + height/2);
  await page.mouse.up();
  await frames();
  const adjusted = await faceWidth.inputValue();
  assert(+adjusted > +before, 'dragging a face landmark must change the corresponding slider');
  await shot('sculpt');
  await page.locator('.dshic-as-top button').nth(0).click();
  assert.equal(await faceWidth.inputValue(), before);
  await page.locator('.dshic-as-top button').nth(1).click();
  assert.equal(await faceWidth.inputValue(), adjusted);
  await category('body');
  await page.locator('[data-choice="female_slim"]').click();
  assert.equal(await page.locator('[data-param^="shape."]').count(), 15);
  await category('hair');
  await frames();
  const hairBefore = (await pixels()).hash;
  await page.locator('[data-hair-style="long"]').click();
  await page.waitForFunction(() => document.querySelector('[data-hair-style="long"]')?.classList.contains('is-on'));
  await frames();
  assert.notEqual((await pixels()).hash, hairBefore, 'groom change missing from preview');
  await page.locator('[data-role="new-hair-lock"]').click();
  await page.locator('[data-param="lock.sweep"]').press('ArrowRight');
  await frames();
  await shot('hair');
  await category('outfit');
  await page.locator('[data-choice="dress_a"]').click();
  await page.locator('[data-param="cut.flare"]').press('ArrowRight');
  await frames();
  await shot('outfit');
  await category('access');
  await page.locator('[data-kind="glasses"]').click();
  await frames();
  await shot('jewelry');
  await category('looks');
  await page.locator('.dshic-as-style-save input').fill('Silver');
  await page.locator('[data-role="actor-style-save"]').click();
  const subjects = await page.evaluate(() => window.__DSH_IC_SUBJECTS__.loadSubjects());
  assert.equal(subjects.length, 1, 'saving a template creates one personal copy');
  assert.notEqual(subjects[0].id, 'off_mira');
  const ov = subjects[0].actor.styles.find(s => s.name === 'Silver').specOverride;
  assert.equal(+adjusted, ov.face.faceWidth);
  assert.equal(ov.body.preset, 'female_slim');
  assert.equal(ov.hair.groom.locks.length, 1);
  assert.equal(ov.outfit.dress, 'dress_a');
  assert(ov.accessories.some(a => a.kind === 'glasses'));
  const cards = page.locator('[data-role="actor-look-card"]');
  await cards.first().click();
  await frames();
  await cards.last().click();
  await frames();
  assert.equal(await page.locator('[data-role="actor-look-card"].is-on').innerText(), 'Silver');
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.locator('[data-role="actor-export-glb"]').click(),
  ]);
  assert.match(download.suggestedFilename(), /\.glb$/i);
  const glb = fs.readFileSync(await download.path());
  const { json, offset, icScale } = inspectHighGlb(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length));
  assert.equal(json.skins[0].joints.length, 52);
  assert.equal(json.meshes[0].primitives[0].targets.length, 51);
  const skin = json.meshes[0].primitives[0].attributes;
  assert(json.meshes[0].weights.some(v => v > 0), 'facial expression lost');
  assert.equal(json.accessors[skin.POSITION].count, json.accessors[skin.COLOR_0].count, 'skin detail lost');
  const original = fs.readFileSync(path.join(high, cast.file));
  const beforeModel = inspectHighGlb(original.buffer);
  const xyz = (buffer, doc, bin) => {
    const a = doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION];
    const pos = bin + doc.bufferViews[a.bufferView].byteOffset + (a.byteOffset || 0);
    return buffer.subarray(pos, pos + a.count * 12);
  };
  assert(!xyz(glb, json, offset).equals(xyz(original, beforeModel.json, beforeModel.offset)), 'export lost sculpted vertices');
  const pos = json.accessors[skin.POSITION];
  assert(Math.abs(icScale * (pos.max[1] - pos.min[1]) - 1.73) < .005, 'height lost');
  assert(json.meshes.some(m => /Groom/i.test(m.name)), 'missing new hair');
  assert(json.meshes.some(m => /^IC_/.test(m.name)), 'missing wardrobe');
  for (const n of json.nodes.filter(n => n.mesh != null && /^(IC_|.*Groom)/i.test(json.meshes[n.mesh].name))) {
    assert(Number.isInteger(n.skin), 'added mesh lost skin');
    const a = json.meshes[n.mesh].primitives[0].attributes;
    for (const key of ['JOINTS_0','WEIGHTS_0']) assert.equal(json.accessors[a[key]].count, json.accessors[a.POSITION].count);
  }
  assert(json.images.length >= 26, 'textures lost');
  console.log('GLB', { bytes: glb.length, meshes: json.meshes.length, textures: json.images.length });
  await page.locator('[data-role="actor-editor-save"]').click();
  await page.locator(canvas).waitFor({ state: 'detached' });
  const updated = await page.evaluate(() => window.__DSH_IC_SUBJECTS__.loadSubjects());
  assert.equal(updated.length, 1);
  assert.deepEqual(updated[0].actor.spec, subjects[0].actor.spec, 'saving an alternate look should preserve the base');
  assert.deepEqual(updated[0].actor.styles.at(-1).specOverride, ov);
  await openTemplate(updated[0].id);
  await category('look');
  await page.locator('[data-role="actor-options-look"] input[type=file]').setInputFiles(path.join(high, cast.file));
  await page.locator('[data-high-id^="file-"].is-on').waitFor();
  await page.locator('[data-role="high-actor-loading"]').waitFor({ state: 'hidden' });
  await frames();
  assert((await pixels()).lit > 500, 'imported local model missing');
  assert.equal(await page.locator('.dshic-actor-preview-err').count(), 0);
  const imported = await page.locator('[data-high-id^="file-"].is-on').getAttribute('data-high-id');
  await page.locator('[data-role="actor-options-look"] input[type=file]').setInputFiles(await download.path());
  await page.waitForFunction(old => {
    const active = document.querySelector('[data-high-id^="file-"].is-on');
    return active && active.dataset.highId !== old;
  }, imported);
  await page.locator('[data-role="high-actor-loading"]').waitFor({ state: 'hidden' });
  await frames();
  assert.equal(await page.locator('.dshic-actor-preview-err').count(), 0);
  assert((await pixels()).lit > 500, 'reloaded exported model missing');
  assert.equal(await page.locator('[data-param="height"]').inputValue(), '1.73');
  await shot('reloaded');
  assert(hits.model && hits.status, 'mock host did not receive high-pack requests');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('✓ 高精度演员浏览器回归通过');
} catch (err) {
  await shot('failed').catch(() => {});
  if (page) console.error((await page.locator('body').innerText({ timeout: 1000 }).catch(() => '')).slice(-1000));
  throw err;
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
