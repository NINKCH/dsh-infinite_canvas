#!/usr/bin/env node
// Verify a trusted local npm pack archive without the checkout, network or Humanoit.
// Usage: node scripts/test-actor-install.mjs path/to/plugin.tgz
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { arrayBuffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';

assert(process.argv[2]?.endsWith('.tgz'), 'Usage: node scripts/test-actor-install.mjs path/to/plugin.tgz');
const archive = path.resolve(process.argv[2]);
const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8', windowsHide: true });
for (const name of tar('-tzf', archive).trimEnd().split(/\r?\n/)) {
  assert(name.startsWith('package/') && !/[\\:]/.test(name) && !name.split('/').includes('..'), '非法归档路径 ' + name);
}
for (const line of tar('-tvzf', archive).trimEnd().split(/\r?\n/)) {
  assert(/^[-d]/.test(line), '安装包只能包含普通文件和目录');
}

const cwd = process.cwd();
const temp = mkdtempSync(path.join(tmpdir(), 'ic-actor-install-'));
const root = path.join(temp, 'package');
const routes = new Map(), cleanups = [];
async function request(endpoint, body) {
  const url = '/infinite-canvas/api/' + endpoint;
  const handler = routes.get(url.split('?')[0]);
  assert.equal(typeof handler, 'function', url);
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
    { url, method: body ? 'POST' : 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } });
  const headers = {}, res = new PassThrough();
  res.statusCode = 200;
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
  await handler(req, res);
  return { status: res.statusCode, headers, bytes: await arrayBuffer(res) };
}
const asset = rel => request('actor-high-asset?rel=' + encodeURIComponent(rel));

try {
  tar('-xzf', archive, '-C', temp);
  process.chdir(temp);
  process.env.DSH_IC_CONFIG_PATH = path.join(temp, 'config.json');
  process.env.DSH_IC_PROJECTS_DIR = path.join(temp, 'projects');
  for (const key of ['DSH_IC_ACTOR_HIGH_PACK', 'DSH_IC_HUMANOIT_DIR', 'HUMANOIT_HOME', 'HUMANOIT_PREVIEW_HOME']) {
    process.env[key] = path.join(temp, 'absent');
  }
  const dir = path.join(root, 'builtin-actors');
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
  const expected = manifest.actors.find(a => a.id === 'dsh-cast-01');
  assert.equal(expected?.file, 'dsh-cast-01.glb');
  const file = path.join(dir, expected.file);
  // Distinguish the extracted copy from a developer's byte-identical original.
  utimesSync(file, 1609459200, 1609459200);
  const meta = statSync(file);
  assert.equal(meta.size, expected.bytes);
  const { apply } = await import(pathToFileURL(path.join(root, 'index.js')).href);
  apply({
    effect(fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off); },
    get: () => undefined,
    tools: { register: () => () => {} },
    webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path); } },
  });
  const status = await request('rpc', { method: 'actorHighStatus', args: {} });
  assert.equal(status.status, 200);
  const { ok, pack, studio } = JSON.parse(new TextDecoder().decode(status.bytes));
  assert.equal(studio, false);
  assert(ok && pack?.bundled && pack.id === manifest.id, '宿主未识别内置演员包');
  const actor = pack.actors.find(a => a.id === expected.id);
  assert.equal(actor.file, expected.file);
  assert.equal(actor.revision, Math.floor(meta.mtimeMs), '宿主未使用刚解压的模型');
  assert.equal(actor.bytes, meta.size);
  for (const spec of [{}, { base: 'high:dsh-cast-01' }, { base: 'high:petite' }]) {
    const render = await request('rpc', { method: 'actorRender', args: { spec } });
    assert.equal(render.status, 200);
    const data = JSON.parse(new TextDecoder().decode(render.bytes));
    assert.equal(data.ok, true);
    assert.match(data.note, /内置模型 high:dsh-cast-01/);
    if (spec.base) assert.equal(data.spec.base, 'high:dsh-cast-01');
  }
  const result = await asset(actor.file);
  assert.equal(result.status, 200);
  assert.equal(Number(result.headers['content-length']), meta.size);
  assert.equal(result.bytes.byteLength, meta.size);
  const digests = { sha256: createHash('sha256'), md5: createHash('md5') };
  for await (const chunk of createReadStream(file)) {
    for (const digest of Object.values(digests)) digest.update(chunk);
  }
  for (const [algorithm, digest] of Object.entries(digests)) {
    assert.equal(digest.digest('hex'), expected[algorithm], '解压文件 ' + algorithm);
    const served = createHash(algorithm).update(new Uint8Array(result.bytes)).digest('hex');
    assert.equal(served, expected[algorithm], '模型接口 ' + algorithm);
  }
  const { inspectHighGlb } = await import(pathToFileURL(path.join(root, 'assets/actors/actor-high.js')).href);
  const { json } = inspectHighGlb(result.bytes);
  const scene = json.scenes[json.scene ?? 0];
  assert.equal(scene.name, 'DSH Cast 01');
  assert.equal(json.nodes[scene.nodes[0]].name, 'DSH Cast 01');
  assert(json.buffers.length === 1 && json.buffers[0].uri == null);
  assert(json.images.every(i => i.uri == null && json.bufferViews[i.bufferView]?.buffer === 0));
  assert.equal(json.skins[0].joints.length, 52);
  assert(json.meshes.some(m => m.extras?.targetNames?.length === 51));
  assert.equal(json.images.length, 26);
  for (const rel of ['../package.json', 'manifest.json', 'unlisted.glb']) assert.equal((await asset(rel)).status, 400, rel);
  // Only modify the disposable copy. A damaged install must never silently use
  // a developer's original pack from outside the installation.
  const verify = () => execFileSync(process.execPath, ['builtin-actors/verify.mjs'], { cwd: root, stdio: 'pipe', windowsHide: true });
  verify();
  renameSync(file, file + '.missing');
  assert.throws(verify, /ENOENT|Missing/);
  const missing = await request('rpc', { method: 'actorHighStatus', args: {} });
  assert.equal(JSON.parse(new TextDecoder().decode(missing.bytes)).pack, null);
  assert.equal((await asset(actor.file)).status, 404);
  console.log('✓ 独立解压安装验证通过 ·', actor.file, meta.size, 'bytes · SHA-256', expected.sha256, '· MD5', expected.md5);
} finally {
  for (const off of cleanups.reverse()) await off();
  process.chdir(cwd);
  rmSync(temp, { recursive: true, force: true });
}
