// npm pack silently skips missing entries in "files". Verify the actual model
// before creating the archive, including when repacking an installed copy.
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync } from 'node:fs';

const dir = new URL('./', import.meta.url);
const manifest = new URL('manifest.json', dir);
if (!lstatSync(dir).isDirectory() || !lstatSync(manifest).isFile()) {
  throw new Error('builtin-actors must contain a local manifest.json');
}
const pack = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
if (process.argv.includes('--publish') && /not for redistribution/i.test(pack.note)) {
  throw new Error('Petite is marked for local personal research only. Use npm pack for a local installation.');
}
const actor = pack.actors?.find(a => a.id === 'dsh-cast-01');
if (pack.version !== 1 || actor?.file !== 'dsh-cast-01.glb') {
  throw new Error('Missing built-in high:dsh-cast-01 model in builtin-actors/manifest.json');
}
const pkg = JSON.parse(readFileSync(new URL('../package.json', dir), 'utf8'));
for (const name of ['manifest.json', actor.file, 'verify.mjs']) {
  if (!pkg.files.includes('builtin-actors/' + name)) throw new Error('Missing package.json files entry for ' + name);
}
const model = new URL(actor.file, dir);
const stat = lstatSync(model);
if (!stat.isFile() || stat.size !== actor.bytes || stat.size < 1024) {
  throw new Error('Missing or truncated built-in model: ' + actor.file);
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(model)) hash.update(chunk);
if (hash.digest('hex') !== actor.sha256) throw new Error('SHA-256 mismatch: ' + actor.file);
