#!/usr/bin/env node
// Local integration only. Run explicitly with node scripts/test-high-studio.mjs.
// The optional editor launch test needs a sibling Humanoit preview build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const studio = path.resolve(root, '../_refs/humanoit');
const hasStudio = existsSync(path.join(root, '.git')) && existsSync(path.join(studio, 'output/web/editor.html'));
const pack = path.join(root, 'builtin-actors');
const manifest = path.join(pack, 'manifest.json');
const temp = mkdtempSync(path.join(tmpdir(), 'dsh-actor-studio-'));
process.env.DSH_IC_CONFIG_PATH = path.join(temp, 'config.json');
process.env.DSH_IC_PROJECTS_DIR = path.join(temp, 'projects');
delete process.env.DSH_IC_HUMANOIT_DIR;
const routes = new Map(), cleanups = [];
const studioOrigin = 'http://127.0.0.1:5848';
const click = { host: '127.0.0.1:41230', origin: 'http://127.0.0.1:41230', 'sec-fetch-site': 'same-origin', 'x-ic-studio': 'open' };

// Exercise the actual handlers without exposing any plugin data on a socket.
async function request(endpoint, body, headers = {}, verb = body ? 'POST' : 'GET', remoteAddress = '127.0.0.1') {
  const url = '/infinite-canvas/api/' + endpoint;
  const handler = routes.get(url.split('?')[0]);
  assert.equal(typeof handler, 'function', url);
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method: verb, headers, url, socket: { remoteAddress } });
  const digest = createHash('sha256');
  let bytes = 0, text = '';
  const res = new Writable({
    write(chunk, _, done) {
      digest.update(chunk);
      bytes += chunk.length;
      if (body && bytes < 100000) text += chunk.toString('utf8');
      done();
    },
  });
  const fields = {};
  res.setHeader = (key, value) => { fields[key.toLowerCase()] = value; };
  res.statusCode = 200;
  await handler(req, res);
  await finished(res);
  return { status: res.statusCode, fields, bytes, digest: digest.digest('hex'), data: text ? JSON.parse(text) : null };
}
const rpc = (method, headers) => request('rpc', { method, args: {} }, headers);
const asset = rel => request('actor-high-asset?rel=' + encodeURIComponent(rel));

async function verifyPack() {
  const local = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
  const { status, data } = await rpc('actorHighStatus');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.studio, hasStudio);
  assert.equal(data.pack?.bundled, true);
  assert.equal(data.pack?.id, local.id);
  assert.ok(!('dir' in data.pack) && !('files' in data.pack));
  const source = local.actors.find(a => a.id === 'dsh-cast-01');
  assert.equal(source?.file, 'dsh-cast-01.glb');
  const actor = data.pack.actors.find(a => a.id === source.id);
  assert.equal(actor?.file, source.file);
  assert.equal(actor.label, 'DSH Cast 01 · 高精度');
  const glb = path.join(pack, source.file);
  const meta = statSync(glb);
  assert.equal(meta.size, source.bytes);
  assert.equal(actor.revision, Math.floor(meta.mtimeMs));
  assert.equal(actor.bytes, meta.size);
  const response = await asset(actor.file);
  assert.equal(response.status, 200);
  assert.equal(response.bytes, meta.size);
  assert.equal(Number(response.fields['content-length']), meta.size);
  const expected = createHash('sha256');
  for await (const chunk of createReadStream(glb)) expected.update(chunk);
  assert.equal(response.digest, expected.digest('hex'));
  assert.equal(response.digest, source.sha256);
  for (const rel of ['../test.glb', 'unlisted.glb', 'manifest.json', '']) {
    assert.equal((await asset(rel)).status, 400, rel);
  }
  assert.equal((await request('actor-high-asset', null, {}, 'POST')).status, 405);
  console.log('✓ builtin-actors ·', actor.file, response.bytes, 'bytes · SHA-256 + 文件白名单');
}

function verifyLinkedPack(readActorPackAt) {
  const fixture = path.join(temp, 'pack');
  const outside = path.join(temp, 'outside');
  mkdirSync(path.join(fixture, 'models'), { recursive: true });
  mkdirSync(outside);
  assert.deepEqual(readActorPackAt(outside), { ok: true, pack: null });
  writeFileSync(path.join(fixture, 'models', 'ok.glb'), Buffer.alloc(1024));
  writeFileSync(path.join(outside, 'private.glb'), Buffer.alloc(1024));
  writeFileSync(path.join(outside, 'private.png'), Buffer.alloc(1024));
  writeFileSync(path.join(outside, 'manifest.json'), JSON.stringify({ version: 1, actors: [
    { id: 'outside', file: 'private.glb' },
  ] }));
  let linked = false;
  try {
    symlinkSync(outside, path.join(fixture, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
  } catch (e) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(e.code)) throw e;
    console.log('SKIP · 当前环境禁止创建目录链接，仅验证嵌套文件与缺失路径');
  }
  if (linked) assert.deepEqual(readActorPackAt(path.join(fixture, 'link')), { ok: true, pack: null });
  writeFileSync(path.join(fixture, 'manifest.json'), JSON.stringify({ version: 1, actors: [
    { id: 'good', file: 'models/ok.glb', refs: { picture: 'link/private.png' } },
    { id: 'outside', file: 'link/private.glb' },
  ] }));
  const data = readActorPackAt(fixture);
  assert.equal(data.ok, true);
  assert.deepEqual(data.pack.actors.map(actor => actor.id), ['good']);
  assert.deepEqual(data.pack.actors[0].refs, {});
  assert.deepEqual(data.pack.files, ['models/ok.glb']);
  console.log(linked ? '✓ 高精度资产包接受嵌套文件并拒绝跨目录链接' : '✓ 高精度资产包接受嵌套文件并拒绝缺失路径');
}

// Bind only while checking availability. Never contact or stop another service.
async function portAvailable() {
  const probe = createServer();
  return new Promise((resolve, reject) => {
    probe.once('error', e => e.code === 'EADDRINUSE' ? resolve(false) : reject(e));
    probe.listen(5848, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}
async function verifyLocalOnly() {
  for (const bad of [{ origin: '' }, { origin: 'null' }, { origin: 'ftp://127.0.0.1:41230' },
    { origin: 'http://localhost:41230' }, { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': '' }, { 'x-ic-studio': '' }, { 'x-ic-studio': 'other' }]) {
    assert.equal((await rpc('actorOpenStudio', { ...click, ...bad })).status, 403, JSON.stringify(bad));
  }
  assert.equal((await request('rpc', { method: 'actorOpenStudio' }, click, 'POST', '192.0.2.1')).status, 403);
  console.log('✓ actorOpenStudio 同源请求与显式打开标记检查');
}
async function verifyLaunch() {
  const [a, b] = await Promise.all([rpc('actorOpenStudio', click), rpc('actorOpenStudio', click)]);
  assert.equal(a.status, 200, a.data?.error);
  assert.deepEqual(a.data, { ok: true, url: studioOrigin + '/editor' });
  assert.deepEqual(b.data, a.data);
  const get = async endpoint => {
    const r = await fetch(studioOrigin + endpoint, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    assert.equal(r.status, 200, endpoint);
    return r;
  };
  const html = await (await get('/editor')).text();
  assert.equal(html, readFileSync(path.join(studio, 'output/web/editor.html'), 'utf8'));
  const { files } = await (await get('/character/manifest.json')).json();
  assert.ok(files['model.json'] && files['calibration.bin'] && files['pose.student']);
  let count = 0;
  for (const { bytes, sha256 } of Object.values(files)) {
    assert.match(sha256, /^[0-9a-f]{64}$/);
    const response = await get('/character/' + sha256);
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of response.body) { hash.update(chunk); size += chunk.length; }
    assert.equal(size, bytes);
    assert.equal(hash.digest('hex'), sha256);
    count++;
  }
  console.log('✓ Humanoit --preview /editor ·', count, '份本机运行时资源校验通过');
  const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .find(file => file && existsSync(file));
  if (!chrome) { console.log('SKIP · 未找到本机浏览器，跳过编辑器页面检查'); return; }
  const { chromium } = createRequire(path.join(studio, 'package.json'))('playwright-core');
  const browser = await chromium.launch({ executablePath: chrome, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 980 } });
    await page.route('**/*', route => {
      const req = route.request();
      return new URL(req.url()).origin === studioOrigin && ['GET', 'HEAD'].includes(req.method()) ? route.continue() : route.abort();
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(a.data.url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 75000 })
      .catch(async e => { throw Error([e.message, ...errors, (await page.locator('body').innerText()).slice(0, 250)].join('\n')); });
    assert.deepEqual(errors, []);
    assert.ok(await page.locator('canvas').count() > 0);
    console.log('✓ 独立临时浏览器上下文中 /editor 已进入 ready 状态');
  } finally { await browser.close(); }
}

let launched = false;
try {
  const { apply, _internals } = await import('../index.js');
  apply({
    effect(fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off); return () => {}; },
    get: () => undefined,
    tools: { register: () => () => {} },
    webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path); } },
  });
  await verifyPack();
  verifyLinkedPack(_internals.readActorPackAt);
  await verifyLocalOnly();
  if (!hasStudio) console.log('SKIP · 未找到相邻的 _refs/humanoit 本地构建，跳过编辑器启动检查');
  else if (await portAvailable()) {
    launched = true;
    await verifyLaunch();
  } else console.log('SKIP · 5848 已占用，保留原服务，跳过启动检查');
} finally {
  for (const off of cleanups.reverse()) await off();
  rmSync(temp, { recursive: true, force: true });
  assert.equal(routes.size, 0);
  if (launched) {
    for (let n = 0; n < 30 && !await portAvailable(); n++) await delay(100);
    assert.ok(await portAvailable(), '插件清理后 5848 仍在使用中');
    console.log('✓ ctx.effect 卸载路由并释放 5848');
  }
}
