#!/usr/bin/env node
/**
 * NewAPI / OpenAI 图片参考回归：
 *  - edits 分支必须把清晰度档位（1K/2K/4K）换算成像素 size，不能把 2K 直接发给 /images/edits
 *  - 供应商级 size 只有合法 WxH / auto 才优先
 *  - gpt-image / dall-e-2 带参考图时，即使 provider 选了 generations，也必须改走 /images/edits
 *  - 非 OpenAI 图像模型（如 gemini-3-pro-image-preview）保留 generations 的参考图数组
 *
 * 运行：node scripts/test-image-edit-size.mjs；退出码 0=通过。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = readFileSync(path.join(root, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) errs.push(m + '（实际：' + JSON.stringify(a) + '，期望：' + JSON.stringify(b) + '）'); };

function grabFunction(name, nextNeedle) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) return '';
  const end = src.indexOf(nextNeedle, start);
  return end < 0 ? src.slice(start) : src.slice(start, end);
}
const dimsSrc = grabFunction('dimsFromRatio', 'function imageDimsFor(');
const imageDimsSrc = grabFunction('imageDimsFor', 'function isOpenAiImageEditModel(');
const editHelpersSrc = grabFunction('isOpenAiImageEditModel', 'function imageRequestSize(') + grabFunction('imageRequestSize', 'function videoDimsFor(');
const timeoutStart = src.indexOf('const API_TIMEOUT_DEFAULT_MS');
const timeoutEnd = src.indexOf('async function fetchViaProxy(', timeoutStart);
const timeoutSrc = timeoutStart >= 0 && timeoutEnd > timeoutStart ? src.slice(timeoutStart, timeoutEnd) : '';
const apiStart = src.indexOf('async function apiImage(');
const apiEnd = src.indexOf('// —— 优云智算', apiStart);
if (apiStart < 0 || apiEnd < 0) {
  console.error('✗ 未找到 apiImage（client.js 结构被改动？）');
  process.exit(1);
}
const apiSrc = src.slice(apiStart, apiEnd);

const arrayBufferToBase64 = (buf) => Buffer.from(buf).toString('base64');
const base64ToBlob = (b64, mime) => new Blob([Buffer.from(b64, 'base64')], { type: mime });
const blobToDataUrlScaled = async (b) => 'data:' + (b.type || 'image/png') + ';base64,' + Buffer.from(await b.arrayBuffer()).toString('base64');
const parseExtraParams = () => null;
const noop = () => {};

const calls = [];
const forms = [];
const bodies = [];
async function fetchViaProxy(url, opts) {
  calls.push({ url, opts });
  if (opts && opts.bodyRaw != null) {
    const buf = Buffer.from(String(opts.bodyRaw), 'base64');
    const req = new Request('http://local.test/', {
      method: 'POST',
      headers: { 'content-type': opts.bodyContentType || 'application/octet-stream' },
      body: buf,
    });
    forms.push({ url, form: await req.formData() });
  } else if (opts && opts.body) {
    bodies.push({ url, body: opts.body });
  }
  return {
    ok: true,
    status: 200,
    text: JSON.stringify({ data: [{ b64_json: Buffer.from('ok').toString('base64') }] }),
    blob: new Blob(['ok'], { type: 'image/png' }),
  };
}

const factory = new Function(
  'fetchViaProxy', 'arrayBufferToBase64', 'base64ToBlob', 'blobToDataUrlScaled', 'parseExtraParams',
  'compshareImageTask', 'sanbaoImageTask', 'imageDimsFor', 'genAborted', 'sleep', 'retryableDownloadError',
  'unsupportedFieldName', 'T',
  timeoutSrc + '\n' + dimsSrc + '\n' + imageDimsSrc + '\n' + editHelpersSrc + '\n' + apiSrc + '\nreturn apiImage;',
);
const apiImage = factory(
  fetchViaProxy, arrayBufferToBase64, base64ToBlob, blobToDataUrlScaled, parseExtraParams,
  async () => { throw new Error('unexpected compshare'); },
  async () => { throw new Error('unexpected sanbao'); },
  new Function(dimsSrc + '\n' + imageDimsSrc + '\nreturn imageDimsFor;')(),
  () => false, noop, () => false, () => null, (k) => k,
);

const ref = () => new Blob(['fake-image'], { type: 'image/png' });

async function runEdits({ model = 'gpt-image-2.6-flare', mode = 'edits', size = '2K', ratio = '9:16', providerSize = '' } = {}) {
  calls.length = 0; forms.length = 0; bodies.length = 0;
  await apiImage('test prompt', [{ blob: ref() }], {
    baseUrl: 'https://relay.example.com/v1', apiKey: 'sk-test', model, mode, size: providerSize,
  }, { size, ratio });
  return { call: calls[0], form: forms[0] && forms[0].form, body: bodies[0] && bodies[0].body };
}

// 1) edits：清晰度档位 → 像素尺寸
for (const [ratio, want] of [['9:16', '1152x2048'], ['16:9', '2048x1152'], ['3:4', '1536x2048'], ['1:1', '2048x2048']]) {
  const r = await runEdits({ ratio });
  ok(!!r.form, 'edits ' + ratio + ' 没有走 multipart');
  if (r.form) {
    eq(r.form.get('size'), want, 'edits ' + ratio + ' size 必须是像素尺寸');
    ok(r.form.get('size') !== '2K', 'edits ' + ratio + ' 仍把 2K 当 size 发送');
    eq(r.form.getAll('image[]').length, 1, 'edits ' + ratio + ' 参考图数量不对');
  }
}

// 2) 供应商级 size：合法 WxH / auto 优先；2K 仍然按比例换算
{
  let r = await runEdits({ ratio: '9:16', providerSize: '1024x1536' });
  eq(r.form && r.form.get('size'), '1024x1536', '供应商合法 size 应优先');
  r = await runEdits({ ratio: '9:16', providerSize: 'auto' });
  eq(r.form && r.form.get('size'), 'auto', '供应商 auto 应优先');
  r = await runEdits({ ratio: '9:16', providerSize: '2K' });
  eq(r.form && r.form.get('size'), '1152x2048', '供应商 size=2K 也必须换算，不能原样发送');
}

// 3) gpt-image + generations + 参考图 → 自动改走 edits
{
  const r = await runEdits({ mode: 'generations', model: 'gpt-image-2.6-flare', ratio: '9:16' });
  ok(/\/images\/edits$/.test(String(r.call && r.call.url)), 'gpt-image generations + 参考图没有改走 /images/edits');
  eq(r.form && r.form.get('size'), '1152x2048', '自动改道 edits 后 size 仍是像素尺寸');
  eq(r.form && r.form.getAll('image[]').length, 1, '自动改道 edits 后参考图丢失');
}

// 4) 非 OpenAI 图像模型保持 generations，参考图数组照旧
{
  calls.length = 0; forms.length = 0; bodies.length = 0;
  await apiImage('test prompt', [{ blob: ref() }], {
    baseUrl: 'https://relay.example.com/v1', apiKey: 'sk-test', model: 'gemini-3-pro-image-preview', mode: 'generations',
  }, { size: '2K', ratio: '9:16' });
  ok(/\/images\/generations$/.test(String(calls[0] && calls[0].url)), 'gemini 图像模型不应被改道 edits');
  const body = bodies[0] && bodies[0].body;
  eq(body && body.size, '1152x2048', 'gemini generations 的 size 也必须是像素尺寸');
  eq(body && Array.isArray(body.image) && body.image.length, 1, 'gemini generations 的参考图数组丢失');
}

if (errs.length) {
  console.error('✗ 图片 edits 尺寸/路由回归未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 图片 edits 尺寸/路由回归通过（2K→像素 / 供应商 size / gpt-image 自动 edits / gemini 保留 generations）');
