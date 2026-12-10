#!/usr/bin/env node
/**
 * 视频截帧回归：
 *  - 截帧对话框存在，时间轴可调，按 video.videoWidth/videoHeight 原生分辨率导出 PNG
 *  - 落盘为 image 资产并新建图片节点（写 assetW/assetH + normalizeMediaNodeSize）
 *  - 暂停后控件条与操作栏都有入口（角标动作区会被控件条隐藏）
 *
 * 运行：node scripts/test-frame-grab.mjs；退出码 0 = 通过。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = readFileSync(path.join(root, 'client.js'), 'utf8');
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

function grab(startNeedle, endNeedle) {
  const a = src.indexOf(startNeedle);
  if (a < 0) return '';
  const b = src.indexOf(endNeedle, a + startNeedle.length);
  return b < 0 ? src.slice(a) : src.slice(a, b);
}

const dlg = grab('function FrameGrabDialog(', 'function MediaNodeBodyInner(');
ok(!!dlg, '缺少 FrameGrabDialog（任意时间点截帧不可用）');
ok(/type: 'range', min: 0, max: Math\.max\(0\.01, dur\)/.test(dlg), '截帧时间轴未覆盖 0..duration');
ok(/cv\.width = v\.videoWidth/.test(dlg) && /cv\.height = v\.videoHeight/.test(dlg), '截帧画布未使用视频原生分辨率');
ok(/ctx\.drawImage\(v, 0, 0, cv\.width, cv\.height\)/.test(dlg), '截帧未按原生尺寸绘制');
ok(/cv\.toBlob\(res, 'image\/png'\)/.test(dlg), '截帧未导出 PNG');
ok(/saveAssetRecord\(S\.activeId, 'image', blob/.test(dlg), '截帧未落盘为 image 资产');
ok(/addNodeAt\('image'/.test(dlg), '截帧未新建图片节点');
ok(/assetW: cv\.width, assetH: cv\.height/.test(dlg), '截帧未写入真实像素尺寸');
ok(/normalizeMediaNodeSize\(g\)/.test(dlg), '截帧新节点未按真实比例校正外框');
ok(/category: 'general'/.test(dlg), '截帧资产分类应为 general（不是 image）');
ok(/nodeLabel: base/.test(dlg), '截帧资产未记录来源节点名');

// 入口：控件条 + 操作栏（暂停后角标动作区隐藏，控件条必须能开截帧）
ok(/onGrab\b/.test(src) && /data-role': 'ctl-grab'/.test(src), '视频控件条缺少截帧入口');
ok(/grabOpen && kind === 'video'/.test(src) && /FrameGrabDialog/.test(src), '截帧对话框未挂载到视频节点');
ok(/setGrabOpen\(true\)/.test(src), '截帧入口未接 setGrabOpen');
ok(/T\('frameGrab'\)/.test(src), '截帧入口缺少中英文案 key');

// 原生分辨率口径：不能拿节点显示尺寸代替
ok(!/canvas\.width\s*=\s*Number\(n\.w\)/.test(dlg), '截帧误用节点显示宽度');
ok(!/canvas\.width\s*=\s*Number\(n\.h\)/.test(dlg), '截帧误用节点显示高度');

if (errs.length) {
  console.error('✗ 视频截帧测试未通过（' + errs.length + ' 项）：');
  for (const e of errs) console.error('  - ' + e);
  process.exit(1);
}
console.log('✓ 视频截帧测试通过（任意时间点 / 原生分辨率 PNG / 落盘建点 / 暂停后入口可用）');
