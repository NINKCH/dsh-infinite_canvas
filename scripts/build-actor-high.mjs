// Dev only. Use three@0.181.2 and esbuild@0.28.2 installed locally or in the adjacent editor.
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = [root, process.env.DSH_IC_HUMANOIT_DIR, path.resolve(root, '../_refs/humanoit')]
  .find(d => d && ['esbuild','three'].every(pkg => existsSync(path.join(d,'node_modules',pkg,'package.json'))));
if (!dir) throw Error('Install three@0.181.2 and esbuild@0.28.2 to rebuild the viewer.');
const require = createRequire(path.join(dir, 'package.json'));
const { build } = require('esbuild');
if (require('three').REVISION !== '181') throw Error('Expected three r181');
await build({
  absWorkingDir: root, entryPoints: ['scripts/actor-high-source.js'], outfile: 'assets/actors/actor-high.js',
  nodePaths: [path.join(dir, 'node_modules')], bundle: true, minify: true, format: 'esm',
  platform: 'browser', target: 'es2022', legalComments: 'inline',
});
