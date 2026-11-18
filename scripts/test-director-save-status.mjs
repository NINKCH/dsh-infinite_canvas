// 正式回归：3D-BOX 保存状态可见 + 机位关键帧缩略图
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = readFileSync(path.join(ROOT, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

// ① 保存状态：saving / saved / error 三态写回，顶栏优先展示同步状态
{
  ok(cli.includes("const [sceneSync, setSceneSync] = useState('')"), '缺少 sceneSync 状态');
  ok(cli.includes("setSceneSync('saving')"), '保存开始时未进入 saving');
  ok(/setSceneSync\(r && r\.ok \? 'saved' : 'error'\)/.test(cli), '保存结果未映射 saved/error');
  ok(/setSceneSync\('error'\)/.test(cli) && /\.catch\(\(\) => setSceneSync\('error'\)\)/.test(cli), '保存异常未进入 error');
  ok(/sceneSync === 'saving' \? T\('dirSaving'\) : sceneSync === 'error' \? T\('dirSaveFailed'\)/.test(cli), '顶栏未优先展示保存中/失败');
  ok(/sceneSavingRef\.current = setTimeout\([\s\S]{0,600}?\}, 800\)/.test(cli), '自动保存防抖不再是 800ms');
}

// ② 文案：中英各两套字典都要有
{
  const zhSaving = (cli.match(/'dirSaving': '保存中…'/g) || []).length;
  const zhFail = (cli.match(/'dirSaveFailed': '保存失败'/g) || []).length;
  const enSaving = (cli.match(/'dirSaving': 'Saving…'/g) || []).length;
  const enFail = (cli.match(/'dirSaveFailed': 'Save failed'/g) || []).length;
  ok(zhSaving >= 2 && zhFail >= 2, '中文保存状态文案缺失（应有 2 套字典）');
  ok(enSaving >= 2 && enFail >= 2, '英文保存状态文案缺失（应有 2 套字典）');
  ok((cli.match(/'dirCamKeys': '机位关键帧'/g) || []).length >= 2, '中文机位关键帧文案缺失');
  ok((cli.match(/'dirCamKeys': 'Camera keys'/g) || []).length >= 2, '英文机位关键帧文案缺失');
}

// ③ 机位关键帧：只渲染当前机位、排序、上限 12、可按时间跳转
{
  ok(cli.includes('camKeyThumbs') && cli.includes('setCamKeyThumbs'), '缺少机位关键帧缩略图状态');
  ok(/const keyCam = \(scene\.cameras \|\| \[\]\)\.find\(\(c\) => c\.id === scene\.activeCameraId\)/.test(cli), '未按当前机位取关键帧');
  ok(/\.slice\(0, 12\)/.test(cli), '机位关键帧缩略图应限制 12 张');
  ok(/sort\(\(a, b\) => \(Number\(a\.t\) \|\| 0\) - \(Number\(b\.t\) \|\| 0\)\)/.test(cli), '机位关键帧应按时间排序');
  ok(cli.includes("keyCam.id + ':' + t.toFixed(3)"), '缩略图缓存键应包含机位与时间');
  ok(/'data-role': 'dir-cam-keys'/.test(cli), '缺少机位关键帧条容器');
  ok(cli.includes('dshic-dir-camkey-card'), '缺少机位关键帧卡片类');
  ok(/onClick: \(e2\) => \{ e2\.stopPropagation\(\); S\.directorCamFollow = true; setPlayT\(t\); bumpView\(\); \}/.test(cli), '点击机位关键帧应跳到该时间');
  ok(/activeCamKeys = \(activeCam && Array\.isArray\(activeCam\.keys\)\)/.test(cli), '未从当前机位取 keys');
}

// ④ CSS：卡片/缩略图有定义，且使用主题 token（不写死深色）
{
  ok(/\.dshic-dir-camkeys\{[^}]*display:flex/.test(cli), '缺少机位关键帧条样式');
  ok(/\.dshic-dir-camkey-card\{[^}]*var\(--dsw-alias-border-l1\)/.test(cli), '关键帧卡未使用主题描边');
  ok(/\.dshic-dir-camkey-thumb\{[^}]*aspect-ratio:16\/9/.test(cli), '关键帧缩略图应为 16:9');
  const block = cli.slice(cli.indexOf('.dshic-dir-camkeys{'), cli.indexOf('.dshic-dir-camkeys{') + 1200);
  ok(!/#0e1116|#10141a|rgba\(255,255,255,\.0/.test(block), '关键帧样式不应写死深色');
}

if (errs.length) {
  console.error('✗ 3D-BOX 保存状态/关键帧卡测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 3D-BOX 保存状态/关键帧卡测试通过（三态状态 / 中英文案 / 当前机位 12 张 / 时间跳转 / 主题样式）');
process.exit(0);
