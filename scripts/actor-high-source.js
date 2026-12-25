// 高精度演员查看器（three.js 打包入口，MIT；见 NOTICE）。
// 只在浏览器运行；纯函数（风格调色 / ARKit morph 映射）可在 Node 测试。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export { THREE };

export const HF_STYLE_IDS = ['live', 'model3d', 'anime2d'];
export function hfNormalizeStyle(v) {
  const k = String(v == null ? '' : v).trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (['model3d', '3d', '3dmodel', 'game', 'pbr', '模型', '3d模型'].includes(k)) return 'model3d';
  if (['anime2d', 'anime', '2d', 'toon', 'cel', '动漫', '2d动漫'].includes(k)) return 'anime2d';
  return 'live';
}

/** ActorSpec 面部 FACS/morph 名 → Humanoit/ARKit 51 形态键（高精度 GLB 实际 target 名） */
export const HF_MORPH_MAP = {
  Jaw_Lower: { jawOpen: 1 },
  Mouth_Large_Opened: { jawOpen: 0.9, mouthFunnel: 0.35 },
  Lips_Up_Funnel: { mouthFunnel: 1, mouthPucker: 0.25 },
  Lips_Up_Corner_Wide_Left: { mouthStretchLeft: 0.9 },
  Lips_Up_Corner_Wide_Right: { mouthStretchRight: 0.9 },
  Happy: { mouthSmileLeft: 1, mouthSmileRight: 1, cheekSquintLeft: 0.7, cheekSquintRight: 0.7 },
  Sad: { mouthFrownLeft: 0.9, mouthFrownRight: 0.9, browInnerUp: 0.35 },
  Angry: { browDownLeft: 1, browDownRight: 1, noseSneerLeft: 0.35, noseSneerRight: 0.35 },
  Scared: { eyeWideLeft: 0.9, eyeWideRight: 0.9, jawOpen: 0.2, browInnerUp: 0.6 },
  Disgusted: { noseSneerLeft: 0.9, noseSneerRight: 0.9, mouthUpperUpLeft: 0.4, mouthUpperUpRight: 0.4 },
  Thinking: { browInnerUp: 0.7, mouthPucker: 0.25, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
  Kiss: { mouthPucker: 0.95, mouthFunnel: 0.25 },
  Smile_Lips_Closed: { mouthSmileLeft: 0.65, mouthSmileRight: 0.65, mouthPressLeft: 0.2, mouthPressRight: 0.2 },
  Eyebrows_Raised_Left: { browOuterUpLeft: 0.95, browInnerUp: 0.25 },
  Eyebrows_Raised_Right: { browOuterUpRight: 0.95, browInnerUp: 0.25 },
  Eyebrows_Frown_Left: { browDownLeft: 0.95 },
  Eyebrows_Frown_Right: { browDownRight: 0.95 },
  Eyes_Closed_Max: { eyeBlinkLeft: 1, eyeBlinkRight: 1 },
  Eyes_Opened_Max_Left: { eyeWideLeft: 0.95 },
  Eyes_Opened_Max_Right: { eyeWideRight: 0.95 },
  Eyes_Squint: { eyeSquintLeft: 0.85, eyeSquintRight: 0.85 },
  aa_02: { jawOpen: 0.65, mouthFunnel: 0.45 },
  ow_08: { jawOpen: 0.35, mouthFunnel: 0.8, mouthPucker: 0.35 },
  p_b_m_21: { mouthPressLeft: 0.75, mouthPressRight: 0.75, mouthRollLower: 0.35 },
  f_v_18: { mouthUpperUpLeft: 0.35, mouthUpperUpRight: 0.35, mouthLowerDownLeft: 0.25, mouthLowerDownRight: 0.25 },
  ey_eh_uh_04: { jawOpen: 0.28, mouthStretchLeft: 0.35, mouthStretchRight: 0.35 },
};

/** 把 actorSpec.morphs（Vitruvian 命名）转换成 ARKit 目标权重（0..1） */
export function hfMorphWeights(weights) {
  const out = {};
  if (!weights || typeof weights !== 'object') return out;
  for (const [name, raw] of Object.entries(weights)) {
    const w = Math.max(0, Math.min(1, Number(raw) || 0));
    if (w <= 0) continue;
    const map = HF_MORPH_MAP[name];
    if (!map) continue;
    for (const [target, mult] of Object.entries(map)) {
      out[target] = Math.max(0, Math.min(1, (out[target] || 0) + w * mult));
    }
  }
  return out;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * 同模型三风格的后处理调色（在 PBR 渲染结果上执行）：
 *  - live：原样（ACES 色调映射后的自然写实 PBR）
 *  - model3d：全彩 3D 游戏模型——饱和 +16%、对比 +9%、轻暖高光/冷暗部
 *  - anime2d：2D 动漫——高饱和、亮度色阶（3 档赛璐璐明暗）、Sobel 轮廓墨线
 * 纯函数：返回新 Uint8ClampedArray（live 返回原数组引用）；alpha 不变。
 */
export function hfGradeImageData(data, width, height, style) {
  const st = hfNormalizeStyle(style);
  if (st === 'live') return data;
  const n = width * height;
  const out = new Uint8ClampedArray(data.length);
  if (st === 'model3d') {
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 0) { out[i + 3] = 0; continue; }
      let r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const l = luma(r, g, b);
      r = l + (r - l) * 1.16; g = l + (g - l) * 1.16; b = l + (b - l) * 1.16;
      r = (r - 0.5) * 1.09 + 0.5 + 0.012; g = (g - 0.5) * 1.09 + 0.5 + 0.005; b = (b - 0.5) * 1.09 + 0.5 - 0.004;
      out[i] = Math.round(clamp01(r) * 255); out[i + 1] = Math.round(clamp01(g) * 255); out[i + 2] = Math.round(clamp01(b) * 255); out[i + 3] = a;
    }
    return out;
  }
  // anime2d：先算原图亮度（含背景=0），再色阶化 + 边缘
  const L = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = data[i + 3] <= 8 ? 0 : luma(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
  const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x, i = p * 4, a = data[i + 3];
      if (a === 0) { out[i + 3] = 0; continue; }
      let r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const l = luma(r, g, b);
      r = l + (r - l) * 1.28; g = l + (g - l) * 1.28; b = l + (b - l) * 1.28;
      r = (r - 0.5) * 1.12 + 0.5; g = (g - 0.5) * 1.12 + 0.5; b = (b - 0.5) * 1.12 + 0.5;
      // 三档赛璐璐明暗（硬边 + 窄过渡）
      const hi = smooth(0.58, 0.64, l), lo = 1 - smooth(0.28, 0.34, l);
      const band = 0.92 + 0.12 * hi - 0.18 * lo;
      r *= band; g *= band; b *= band;
      if (lo > 0) { r *= 0.95; g *= 0.97; b *= 1.04; }
      // Sobel 轮廓墨线（在亮度场上）
      if (x > 0 && y > 0 && x < width - 1 && y < height - 1) {
        const o = y * width + x;
        const gx = -L[o - width - 1] - 2 * L[o - 1] - L[o + width - 1] + L[o - width + 1] + 2 * L[o + 1] + L[o + width + 1];
        const gy = -L[o - width - 1] - 2 * L[o - width] - L[o - width + 1] + L[o + width - 1] + 2 * L[o + width] + L[o + width + 1];
        const edge = smooth(0.10, 0.34, Math.hypot(gx, gy) * 0.5);
        if (edge > 0) {
          r = r * (1 - 0.78 * edge) + 0.07 * 0.78 * edge;
          g = g * (1 - 0.78 * edge) + 0.06 * 0.78 * edge;
          b = b * (1 - 0.78 * edge) + 0.11 * 0.78 * edge;
        }
      }
      out[i] = Math.round(clamp01(r) * 255); out[i + 1] = Math.round(clamp01(g) * 255); out[i + 2] = Math.round(clamp01(b) * 255); out[i + 3] = a;
    }
  }
  return out;
}

/**
 * 高精度 GLB 查看器（浏览器）：three.js PBR + 皮肤/服装内嵌贴图 + ARKit morph + 三风格后处理。
 * 显示在传入的 2D canvas 上（内部离屏 WebGL canvas 渲染后拷贝 + 像素风格处理）。
 * 方法：load(url/ArrayBuffer, meta?) / setStyle / setMorphs / setRotation / setZoom / setHeight / draw(w,h) / dispose
 */
export function createHighActorRenderer(displayCanvas, opts = {}) {
  if (!displayCanvas || typeof displayCanvas.getContext !== 'function') throw new Error('缺少显示 canvas');
  let renderer = null, scene = null, camera = null, pivot = null, envTex = null, ready = false;
  let naturalHeight = 1.7, height = 1.7, style = 'live', rot = 0, zoom = 1, weights = {}, meta = {};
  let meshes = [];
  let width = Math.max(2, displayCanvas.width || 600), heightPx = Math.max(2, displayCanvas.height || 800);
  let glCanvas = null;

  function init() {
    if (renderer) return;
    glCanvas = document.createElement('canvas');
    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    envTex = pmrem.fromScene(envScene, 0.04).texture;
    try { envScene.dispose?.(); } catch { /* ignore */ }
    pmrem.dispose();
    scene.environment = envTex;
    scene.environmentIntensity = 0.62;
    const key = new THREE.DirectionalLight(0xfff1e2, 2.5); key.position.set(2.2, 3.2, 3.6); scene.add(key);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.65); fill.position.set(-3, 1.2, 1.6); scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.25); rim.position.set(0.5, 2.4, -3); scene.add(rim);
    camera = new THREE.PerspectiveCamera(30, width / heightPx, 0.01, 100);
  }

  async function load(src, info) {
    init();
    meta = info && typeof info === 'object' ? info : {};
    let buffer;
    if (typeof src === 'string') {
      const r = await fetch(src);
      if (!r || !r.ok) throw new Error('高精度模型加载失败：HTTP ' + (r && r.status));
      buffer = await r.arrayBuffer();
    } else if (src instanceof ArrayBuffer) buffer = src;
    else throw new Error('load 需要 URL 或 ArrayBuffer');
    const gltf = await new GLTFLoader().parseAsync(buffer, '');
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    naturalHeight = size.y > 0.1 ? size.y : 1.7;
    height = Number(meta.height) > 0.5 ? Number(meta.height) : naturalHeight;
    root.position.x -= center.x; root.position.z -= center.z; root.position.y -= box.min.y;
    pivot = new THREE.Group();
    pivot.add(root);
    scene.add(pivot);
    meshes = [];
    root.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.frustumCulled = false;
        meshes.push(o);
        if (o.isSkinnedMesh && o.skeleton && typeof o.skeleton.pose === 'function') o.skeleton.pose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { if (!m) continue; if (m.map) m.map.colorSpace = THREE.SRGBColorSpace; if (m.alphaTest == null && /lash|brow|hair/i.test(m.name || '') && m.transparent) m.depthWrite = false; }
      }
    });
    if (gltf.scene) gltf.scene.updateMatrixWorld(true);
    ready = true;
    applyMorphs();
    return { height: naturalHeight, meshes: meshes.length, meta };
  }

  function applyMorphs() {
    const target = hfMorphWeights(weights || {});
    for (const o of meshes) {
      const dict = o.morphTargetDictionary, inf = o.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const k of Object.keys(dict)) {
        const idx = dict[k];
        if (idx !== undefined) inf[idx] = target[k] || 0;
      }
    }
  }

  function updateCamera() {
    const aspect = width / Math.max(1, heightPx);
    camera.aspect = aspect;
    camera.fov = 30;
    camera.updateProjectionMatrix();
    const vf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distV = height * 1.86;
    const distH = (height * 1.02) / (2 * vf * aspect);
    const dist = Math.max(distV, distH) / Math.max(0.4, zoom);
    camera.position.set(0, height * 0.54, dist);
    camera.lookAt(0, height * 0.5, 0);
    if (pivot) pivot.scale.setScalar(height / naturalHeight);
  }

  function draw(w, h) {
    if (!renderer) init();
    if (w && h) {
      width = Math.max(2, Math.round(w));
      heightPx = Math.max(2, Math.round(h));
    }
    if (displayCanvas.width !== width) displayCanvas.width = width;
    if (displayCanvas.height !== heightPx) displayCanvas.height = heightPx;
    if (glCanvas.width !== width) glCanvas.width = width;
    if (glCanvas.height !== heightPx) glCanvas.height = heightPx;
    renderer.setSize(width, heightPx, false);
    renderer.setViewport(0, 0, width, heightPx);
    updateCamera();
    if (pivot) pivot.rotation.y = rot;
    renderer.render(scene, camera);
    const ctx = displayCanvas.getContext('2d', { willReadFrequently: style !== 'live' });
    ctx.clearRect(0, 0, width, heightPx);
    ctx.drawImage(glCanvas, 0, 0, width, heightPx);
    if (style !== 'live') {
      const img = ctx.getImageData(0, 0, width, heightPx);
      const out = hfGradeImageData(img.data, width, heightPx, style);
      ctx.putImageData(new ImageData(out, width, heightPx), 0, 0);
    }
  }

  function dispose() {
    try { if (scene) scene.traverse((o) => { if (o.isMesh) { o.geometry?.dispose?.(); const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) { if (!m) continue; for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap']) { try { m[k]?.dispose?.(); } catch { /* ignore */ } } try { m.dispose?.(); } catch { /* ignore */ } } } }); } catch { /* ignore */ }
    try { envTex?.dispose?.(); } catch { /* ignore */ }
    try { renderer?.dispose?.(); } catch { /* ignore */ }
    try { renderer?.forceContextLoss?.(); } catch { /* ignore */ }
    renderer = null; scene = null; camera = null; pivot = null; meshes = []; ready = false;
  }

  return {
    load,
    setStyle(v) { style = hfNormalizeStyle(v); },
    getStyle() { return style; },
    setMorphs(w) { weights = w && typeof w === 'object' ? w : {}; if (ready) applyMorphs(); },
    setRotation(v) { rot = Number(v) || 0; },
    setZoom(v) { zoom = Math.max(0.45, Math.min(3, Number(v) || 1)); },
    setHeight(v) { const n = Number(v); if (Number.isFinite(n) && n > 0.5) height = n; },
    draw,
    dispose,
    isReady() { return ready; },
  };
}
