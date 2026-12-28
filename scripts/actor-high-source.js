// 高精度演员查看器（three.js 打包入口，MIT；见 NOTICE）。
// 只在浏览器运行；纯函数（风格调色 / ARKit morph 映射）可在 Node 测试。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSculptor, createDeformer, hfBodyDefaults } from './actor-high-sculpt.js';
import { buildWardrobe, tintWardrobe } from './actor-high-wardrobe.js';
import { buildHighHair } from './actor-high-hair.js';
import { createComplexion } from './actor-high-complexion.js';
import { prepareExpression } from './actor-high-expression.js';
import { inspectHighGlb, exportHighGlb } from './actor-high-export.js';
import { actorMorphGroups } from '../assets/actors/actor-kit.js';
export { BODY_SHAPE_DOMAIN } from '../actor-spec.js';
export { hfBodyDefaults, inspectHighGlb };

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

export const HF_EXPRESSION_GROUPS = actorMorphGroups(Object.keys(HF_MORPH_MAP));
/** 把 actorSpec.morphs（Vitruvian 命名）转换成 ARKit 目标权重（0..1） */
export function hfMorphWeights(weights) {
  const out = {};
  if (!weights || typeof weights !== 'object') return out;
  for (const [name, raw] of Object.entries(weights)) {
    const w = Math.max(0, Math.min(1, Number(raw) || 0));
    if (w <= 0) continue;
    const map = Object.hasOwn(HF_MORPH_MAP, name) ? HF_MORPH_MAP[name] : null;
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
function disposeTree(group) {
  const resources = new Set();
  group?.traverse(o => {
    if (!o.isMesh) return;
    resources.add(o.geometry);
    if (o.skeleton) resources.add(o.skeleton);
    for (const mat of [].concat(o.material)) {
      resources.add(mat);
      for (const value of Object.values(mat)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const item of resources) item?.dispose();
}

// Keep accessory rest positions in the same coordinates as the source meshes.
// The same non-accumulating sculptor updates their normals and tangents too.
function fitLayer(group, head) {
  const flat = new THREE.Group();
  group.updateMatrixWorld(true);
  const meshes = [];
  group.traverse(mesh => { if (mesh.isMesh) meshes.push(mesh); });
  const originals = new Set();
  for (const mesh of meshes) {
    originals.add(mesh.geometry);
    mesh.geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    mesh.position.set(0,0,0); mesh.quaternion.identity(); mesh.scale.setScalar(1);
    if (head || /crown|glasses|earring/i.test(mesh.name)) mesh.userData.bone = 'Head';
    flat.add(mesh);
  }
  for (const g of originals) g.dispose();
  return { group: flat, sculptor: createSculptor(THREE, flat) };
}

export async function createHighModel(buffer) {
  const { wrapperIndex } = inspectHighGlb(buffer);
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, '');
  const root = gltf.scene;
  // The viewer controls physical height separately from bind-space editing.
  if (wrapperIndex != null) root.children[0].scale.setScalar(1);
  root.updateMatrixWorld(true);
  const model = new THREE.Group();
  model.add(root);
  const sculptor = createSculptor(THREE, root);
  const meshes = [], channels = new Set(), layers = new Map(), complexions = new Map();
  const expressions = new Map(), geometries = new Set();
  const shared = new Set();
  root.traverse(o => {
    if (!o.isMesh) return;
    if (geometries.has(o.geometry)) shared.add(o.geometry);
    geometries.add(o.geometry);
  });
  let last = '', deform = createDeformer({});
  let naturalHeight = 1.688, scale = 1;
  root.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    meshes.push(o);
    if (o.morphTargetDictionary) for (const k of Object.keys(o.morphTargetDictionary)) channels.add(k);
    if (!shared.has(o.geometry)) expressions.set(o, prepareExpression(o));
    if (/character surface/i.test(o.material.name)) {
      complexions.set(o, { apply: createComplexion(THREE, o), original: o.material.color.clone() });
      // Measure the rest mesh only. The precomputed GLTF box includes morph extremes.
      const { min, max } = new THREE.Box3().setFromBufferAttribute(o.geometry.getAttribute('position'));
      if (max.y - min.y > .7) naturalHeight = max.y - min.y;
    }
  });
  function applyMorphs(weights) {
    const target = hfMorphWeights(weights);
    for (const o of meshes) {
      if (!o.morphTargetDictionary) continue;
      for (const [k,i] of Object.entries(o.morphTargetDictionary)) {
        o.morphTargetInfluences[i] = clamp01((target[k] || 0) + (Number(weights?.[k]) || 0));
      }
      expressions.get(o)?.();
    }
  }
  function updateLayer(id, key, build, spec) {
    let layer = layers.get(id);
    if (!layer || layer.key !== key) {
      const next = fitLayer(build(THREE, spec, root), id === 'hair');
      if (layer) { model.remove(layer.group); layer.sculptor.dispose(); disposeTree(layer.group); }
      layer = { ...next, key };
      layers.set(id, layer);
      model.add(layer.group);
    }
    layer.sculptor.apply(spec);
  }
  function setSpec(spec = {}) {
    const { colors = {}, body, face, outfit, accessories, hair, showHair } = spec;
    const key = JSON.stringify([colors,body,face,spec.skin,outfit,accessories,hair,showHair]);
    scale = Math.max(1, Math.min(2.2, Number(spec.height) || naturalHeight)) / naturalHeight;
    model.scale.setScalar(scale);
    if (key !== last) {
      deform = createDeformer(spec);
      sculptor.apply(spec);
      tintWardrobe(THREE, spec, root);
      for (const [m, complexion] of complexions) {
        complexion.apply(spec.skin);
        m.material.color.set(colors.skin || spec.skin?.tone || '#ffffff').lerp(new THREE.Color(1,1,1), .18)
          .multiply(complexion.original);
      }
      updateLayer('hair', JSON.stringify([hair,showHair,colors.hair]), buildHighHair, spec);
      updateLayer('clothes', JSON.stringify([outfit,accessories,colors.top,colors.bottom,colors.shoes,body?.preset]), buildWardrobe, spec);
      last = key;
    }
    applyMorphs(spec.morphs);
  }
  return {
    model, setSpec, applyMorphs, naturalHeight, channels: [...channels],
    point(x,y,z) { return new THREE.Vector3(...deform(x,y,z)).multiplyScalar(scale); },
    exportGlb(name) {
      return exportHighGlb(buffer, gltf, [...layers.values()].flatMap(l => l.group.children), scale, name);
    },
    dispose() {
      sculptor.dispose();
      for (const layer of layers.values()) layer.sculptor.dispose();
      layers.clear();
      disposeTree(model);
    },
  };
}

export function createHighActorRenderer(displayCanvas, opts = {}) {
  if (!displayCanvas || typeof displayCanvas.getContext !== 'function') throw new Error('缺少显示 canvas');
  let renderer = null, scene = null, camera = null, pivot = null, envTex = null, ready = false;
  let naturalHeight = 1.7, height = 1.7, style = 'live', rot = 0, zoom = 1, weights = {}, meta = {};
  let fitted = null, focus = 'body';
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
    const next = await createHighModel(buffer);
    if (pivot) { scene.remove(pivot); fitted.dispose(); }
    fitted = next;
    naturalHeight = fitted.naturalHeight;
    height = Number(meta.height) > 0.5 ? Number(meta.height) : naturalHeight;
    pivot = new THREE.Group();
    pivot.add(fitted.model);
    scene.add(pivot);
    ready = true;
    fitted.applyMorphs(weights);
    return { height: naturalHeight, channels: fitted.channels, meta };
  }

  function updateCamera() {
    const aspect = width / Math.max(1, heightPx);
    camera.aspect = aspect;
    camera.fov = focus === 'face' ? 21 : focus === 'portrait' ? 14 : 18;
    camera.updateProjectionMatrix();
    const vf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const [center, vertical, horizontal] = focus === 'face' ? [.926, .228, .19]
      : focus === 'portrait' ? [.843, .398, .29] : [.51, 1.17, .68];
    const dist = height * Math.max(vertical, horizontal / aspect) / (2 * vf * zoom);
    camera.position.set(0, height * center, dist);
    camera.lookAt(0, height * center, 0);
  }

  function draw(w, h) {
    if (!renderer) init();
    if (w && h) {
      width = Math.max(2, Math.round(w));
      heightPx = Math.max(2, Math.round(h));
    }
    if (displayCanvas.width !== width) displayCanvas.width = width;
    if (displayCanvas.height !== heightPx) displayCanvas.height = heightPx;
    if (glCanvas.width !== width || glCanvas.height !== heightPx) renderer.setSize(width, heightPx, false);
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
    fitted?.dispose(); fitted = null;
    try { envTex?.dispose?.(); } catch { /* ignore */ }
    try { renderer?.dispose?.(); } catch { /* ignore */ }
    try { renderer?.forceContextLoss?.(); } catch { /* ignore */ }
    renderer = null; scene = null; camera = null; pivot = null; ready = false;
  }

  return {
    load,
    setStyle(v) { style = hfNormalizeStyle(v); },
    getStyle() { return style; },
    setMorphs(w) { weights = w && typeof w === 'object' ? w : {}; if (ready) fitted.applyMorphs(weights); },
    setSpec(spec) {
      height = Number(spec.height) || naturalHeight;
      fitted.setSpec(spec);
    },
    setFocus(id) { focus = id; },
    project(x,y,z) {
      const v = fitted.point(x,y,z).applyMatrix4(pivot.matrixWorld).project(camera);
      return [(v.x+1)*50, (1-v.y)*50];
    },
    exportGlb(name) { return fitted.exportGlb(name); },
    setRotation(v) { rot = Number(v) || 0; },
    setZoom(v) { zoom = Math.max(0.45, Math.min(3, Number(v) || 1)); },
    setHeight(v) { const n = Number(v); if (Number.isFinite(n) && n > 0.5) { height = n; if (fitted) fitted.model.scale.setScalar(n / naturalHeight); } },
    draw,
    dispose,
    isReady() { return ready; },
  };
}
