/**
 * @ninkch/dsh-infinite-canvas —— ActorKit（0.22）：真实角色演员渲染管线
 *
 * 与 3D 导演台人偶（engine.js）完全独立：
 *   - 基底 = 带 UV/贴图/骨骼/morph 的真实角色 GLB（默认 assets/actors/vitruvian_*.glb，CC0）
 *   - 渲染 = 贴图 PBR-lite + 皮肤 SSS 近似 + morph targets（捏脸/表情）
 *   - 部件 = 身体/头/头发分开绘制（同坐标系），支持发型显示开关与颜色 tint
 *
 * 本模块零依赖、浏览器/Node 双端：
 *   - Node 端只用 parseActorGlb / applyMorphWeights / actorMorphGroups（纯函数，测试用）
 *   - 浏览器端额外提供 createActorRenderer（WebGL）
 */

// ---------- 资产清单 ----------
export const ACTOR_BASE_FILES = {
  body: 'assets/actors/vitruvian_body.glb',
  head: 'assets/actors/vitruvian_head.glb',
  hair: 'assets/actors/vitruvian_hair.glb',
};

export const ACTOR_TEXTURE_FILES = {
  face_bc: 'assets/actors/vit_face_bc.jpg',
  face_n: 'assets/actors/vit_face_n.jpg',
  face_rough: 'assets/actors/vit_face_rough.jpg',
  body_bc: 'assets/actors/vit_body_bc.jpg',
  body_n: 'assets/actors/vit_body_n.jpg',
  body_rough: 'assets/actors/vit_body_rough.jpg',
  fabric_n: 'assets/actors/vit_fabric_n.jpg',
  hair_diffuse: 'assets/actors/vit_hair_diffuse.jpg',
  hair_opacity: 'assets/actors/vit_hair_opacity.jpg',
  hair_normal: 'assets/actors/vit_hair_normal.jpg',
  hair_atlas: 'assets/actors/vit_hair_atlas.jpg',
  lash_atlas: 'assets/actors/vit_lash_atlas.jpg',
  iris: 'assets/actors/vit_iris.jpg',
  sclera: 'assets/actors/vit_sclera.jpg',
  mouth: 'assets/actors/vit_mouth.jpg',
};

/** 材质名 → 贴图键（GLB 里只存材质名，贴图外置） */
export const ACTOR_MATERIAL_TEXTURE = {
  VitSkin: 'face_bc',
  VitMouth: 'mouth',
  VitSclera: 'sclera',
  'VitSclera.001': 'sclera',
  VitIris: 'iris',
  'VitIris.001': 'iris',
  VitEyeBack: 'sclera',
  'VitEyeBack.001': 'sclera',
  VitCornea2: 'iris',
  'VitCornea2.001': 'iris',
  VitEyeshadow: 'face_bc',
  VitTearline: 'face_bc',
  VitCaruncle: 'face_bc',
  VitBody: 'body_bc',
  VitShirt: 'body_bc',
  VitPants: 'body_bc',
  VitShoes: 'body_bc',
  VitHairMat: 'hair_diffuse',
  VitBrowCardsMat: 'hair_atlas',
};

/** 材质名 → tint 颜色键（颜色来自 actorSpec.colors） */
export const ACTOR_MATERIAL_TINT = {
  VitSkin: 'skin', VitBody: 'skin',
  VitShirt: 'top', VitPants: 'bottom', VitShoes: 'shoes',
  VitHairMat: 'hair', VitBrowCardsMat: 'hair',
  VitMouth: 'skin',
};

/** 需要 alpha 的材质（发光片/发卡/睫毛） */
export const ACTOR_MATERIAL_ALPHA = new Set(['VitHairMat', 'VitBrowCardsMat', 'VitCornea2', 'VitCornea2.001']);

/** morph 中文标签 + 分组（滑杆自动生成用） */
export const ACTOR_MORPH_LABELS = {
  Jaw_Lower: ['下颌开合', 'jaw'],
  Mouth_Large_Opened: ['张嘴', 'jaw'],
  Lips_Up_Funnel: ['嘴唇收紧', 'mouth'],
  Lips_Up_Corner_Wide_Left: ['嘴角外扩·左', 'mouth'],
  Lips_Up_Corner_Wide_Right: ['嘴角外扩·右', 'mouth'],
  Happy: ['微笑', 'exp'],
  Sad: ['难过', 'exp'],
  Angry: ['生气', 'exp'],
  Scared: ['惊恐', 'exp'],
  Disgusted: ['厌恶', 'exp'],
  Thinking: ['思考', 'exp'],
  Kiss: ['亲亲', 'exp'],
  Smile_Lips_Closed: ['抿嘴笑', 'exp'],
  Eyebrows_Raised_Left: ['挑眉·左', 'brow'],
  Eyebrows_Raised_Right: ['挑眉·右', 'brow'],
  Eyebrows_Frown_Left: ['皱眉·左', 'brow'],
  Eyebrows_Frown_Right: ['皱眉·右', 'brow'],
  Eyes_Closed_Max: ['闭眼', 'eye'],
  Eyes_Opened_Max_Left: ['睁大·左', 'eye'],
  Eyes_Opened_Max_Right: ['睁大·右', 'eye'],
  Eyes_Squint: ['眯眼', 'eye'],
  aa_02: ['口型 aa', 'viseme'],
  ow_08: ['口型 ow', 'viseme'],
  p_b_m_21: ['口型 p/b/m', 'viseme'],
  f_v_18: ['口型 f/v', 'viseme'],
  ey_eh_uh_04: ['口型 e/eh/uh', 'viseme'],
};

export const ACTOR_MORPH_GROUP_LABELS = {
  exp: '表情',
  jaw: '下颌',
  mouth: '嘴型',
  brow: '眉毛',
  eye: '眼睛',
  viseme: '口型（说话）',
};

const GROUPS = ['exp', 'jaw', 'mouth', 'brow', 'eye', 'viseme'];

/** morph 名单 → 分组滑杆结构 [{id, zh, items:[{name, zh}]}]（未知名字归入"其他"） */
export function actorMorphGroups(names) {
  const buckets = new Map();
  for (const name of names || []) {
    const meta = ACTOR_MORPH_LABELS[name];
    const id = meta ? meta[1] : 'other';
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id).push({ name, zh: meta ? meta[0] : name });
  }
  const order = GROUPS.concat(['other']);
  const out = [];
  for (const id of order) {
    const items = buckets.get(id);
    if (!items || !items.length) continue;
    out.push({ id, zh: ACTOR_MORPH_GROUP_LABELS[id] || '其他', items });
  }
  return out;
}

// ---------- GLB 解析 ----------
const COMPONENTS = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  if (!acc) return null;
  const [Ctor, bytes] = COMPONENTS[acc.componentType] || [];
  if (!Ctor) return null;
  const n = TYPE_SIZE[acc.type] || 1;
  const count = acc.count * n;
  let out;
  if (acc.bufferView === undefined) {
    out = new Ctor(count);
  } else {
    const bv = json.bufferViews[acc.bufferView];
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || n * bytes;
    out = new Ctor(count);
    if (stride === n * bytes) {
      const src = new Ctor(bin.buffer, bin.byteOffset + base, count);
      out.set(src);
    } else {
      for (let i = 0; i < acc.count; i++) {
        const off = base + i * stride;
        const src = new Ctor(bin.buffer, bin.byteOffset + off, n);
        for (let k = 0; k < n; k++) out[i * n + k] = src[k];
      }
    }
  }
  // sparse：morph target 常被导出器稀疏化——按 sparse.indices 覆盖对应顶点
  const sp = acc.sparse;
  if (sp && sp.count) {
    const idxAcc = sp.indices || {};
    const valAcc = sp.values || {};
    const [ICtor, iBytes] = COMPONENTS[idxAcc.componentType] || [];
    if (ICtor && valAcc.bufferView !== undefined) {
      const ibv = json.bufferViews[idxAcc.bufferView];
      const iOff = (ibv.byteOffset || 0) + (idxAcc.byteOffset || 0);
      const vbv = json.bufferViews[valAcc.bufferView];
      const vOff = (vbv.byteOffset || 0) + (valAcc.byteOffset || 0);
      const vals = new Ctor(bin.buffer, bin.byteOffset + vOff, sp.count * n);
      for (let s = 0; s < sp.count; s++) {
        const target = new ICtor(bin.buffer, bin.byteOffset + iOff + s * iBytes, 1)[0];
        for (let k = 0; k < n; k++) out[target * n + k] = vals[s * n + k];
      }
    }
  }
  return out;
}

function quatMat4(t, r, s) {
  const [x, y, z, w] = r || [0, 0, 0, 1];
  const sx = s ? s[0] : 1, sy = s ? s[1] : 1, sz = s ? s[2] : 1;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t ? t[0] : 0, t ? t[1] : 0, t ? t[2] : 0, 1,
  ];
}

function mulMat4(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] + a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function transformPositions(positions, m) {
  if (!m || m.every((v, i) => v === [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1][i])) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

/**
 * 解析演员 GLB → { parts:[{name,material,positions,normals,uvs,indices,morphs:[{name,deltas}]}], morphNames, bounds }
 * 只取渲染所需属性（POSITION/NORMAL/TEXCOORD_0/indices/morph POSITION），不依赖引擎。
 */
export function parseActorGlb(arrayBuffer) {
  const buf = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error('不是有效的 GLB');
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jsonLen)));
  let bin = new Uint8Array(0);
  const binStart = 20 + jsonLen + 8;
  if (binStart <= buf.length) bin = buf.subarray(binStart);

  const morphNamesAll = [];
  const nodeMat = (idx) => {
    const n = json.nodes[idx] || {};
    return quatMat4(n.translation, n.rotation, n.scale);
  };
  const parts = [];
  const basis = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  for (const scene of json.scenes || []) {
    for (const root of scene.nodes || []) {
      const walk = (nodeIndex, parentMat) => {
        const node = json.nodes[nodeIndex];
        if (!node) return;
        const world = mulMat4(parentMat, nodeMat(nodeIndex));
        if (node.mesh !== undefined) {
          const mesh = json.meshes[node.mesh];
          for (const prim of mesh.primitives || []) {
            const attrs = prim.attributes || {};
            if (attrs.POSITION === undefined) continue;
            const positions = readAccessor(json, bin, attrs.POSITION);
            if (!positions) continue;
            const normals = attrs.NORMAL !== undefined ? readAccessor(json, bin, attrs.NORMAL) : new Float32Array(positions.length);
            const uvs = attrs.TEXCOORD_0 !== undefined ? readAccessor(json, bin, attrs.TEXCOORD_0) : new Float32Array(positions.length / 3 * 2);
            const indices = prim.indices !== undefined ? readAccessor(json, bin, prim.indices) : new Uint32Array(positions.length / 3).map((_, i) => i);
            const mat = prim.material !== undefined ? (json.materials[prim.material] || {}) : {};
            const targetNames = (prim.extras && prim.extras.targetNames) || (mesh.extras && mesh.extras.targetNames) || [];
            const morphs = [];
            for (let t = 0; t < (prim.targets || []).length; t++) {
              const target = prim.targets[t];
              if (target.POSITION === undefined) continue;
              const deltas = readAccessor(json, bin, target.POSITION);
              if (!deltas) continue;
              const name = targetNames[t] || ('target_' + t);
              if (!morphNamesAll.includes(name)) morphNamesAll.push(name);
              morphs.push({ name, deltas });
            }
            parts.push({
              name: mesh.name || node.name || 'part',
              material: mat.name || '',
              positions,
              normals,
              uvs,
              indices: indices instanceof Uint32Array ? indices : new Uint32Array(indices),
              morphs,
              matrix: world,
            });
          }
        }
        for (const child of node.children || []) walk(child, world);
      };
      walk(root, basis);
    }
  }

  // 应用节点变换到静态网格（带蒙皮的身体网格顶点已是绑定空间，节点通常为单位阵）
  for (const part of parts) {
    if (part.matrix && part.matrix !== basis) {
      part.positions = transformPositions(part.positions, part.matrix);
      part.matrix = basis;
    }
  }

  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const part of parts) {
    for (let i = 0; i < part.positions.length; i += 3) {
      const x = part.positions[i], y = part.positions[i + 1], z = part.positions[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  return {
    parts,
    morphNames: morphNamesAll,
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], height: Number.isFinite(maxY - minY) ? maxY - minY : 1.7 },
  };
}

/** 权重表（name → 0..1）应用到部件 → 新 positions（base + Σ w·delta） */
export function applyMorphWeights(part, weights) {
  const base = part.positions;
  if (!part.morphs || !part.morphs.length || !weights) return base;
  const active = part.morphs.filter((m) => Number(weights[m.name]) > 0);
  if (!active.length) return base;
  const out = new Float32Array(base);
  for (const m of active) {
    const w = Math.min(1, Math.max(0, Number(weights[m.name]) || 0));
    const d = m.deltas;
    for (let i = 0; i < out.length; i++) out[i] += d[i] * w;
  }
  return out;
}

/** 头部部件（含 morph） */
export function actorHeadPart(parsed) {
  return (parsed.parts || []).find((p) => p.morphs && p.morphs.length) || null;
}

// ---------- 浏览器渲染器 ----------
const VS = `
attribute vec3 aPos;
attribute vec3 aNrm;
attribute vec2 aUv;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
uniform mat3 uNrmMat;
varying vec3 vN;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorld = wp.xyz;
  vN = normalize(uNrmMat * aNrm);
  vUv = aUv;
  gl_Position = uProj * uView * wp;
}`;

const FS = `
precision mediump float;
uniform sampler2D uTex;
uniform vec4 uTint;
uniform float uHasTex;
uniform float uAlphaTest;
uniform vec3 uKeyDir;
uniform vec3 uCamPos;
varying vec3 vN;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec4 tex = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(1.0);
  vec3 base = tex.rgb * uTint.rgb;
  float alpha = tex.a * uTint.a;
  if (alpha < uAlphaTest) discard;
  vec3 n = normalize(vN);
  vec3 l = normalize(-uKeyDir);
  float diff = max(dot(n, l), 0.0);
  vec3 v = normalize(uCamPos - vWorld);
  vec3 h = normalize(l + v);
  float spec = pow(max(dot(n, h), 0.0), 40.0) * 0.18;
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.2) * 0.12;
  float skin = 1.0 - smoothstep(0.0, 0.35, length(uTint.rgb - vec3(1.0)));
  vec3 col = base * (0.42 + 0.68 * diff) + vec3(0.28, 0.20, 0.16) * (spec * (1.0 + skin)) + vec3(1.0) * rim * (1.0 - skin * 0.45);
  gl_FragColor = vec4(col, alpha);
}`;

function mat4Perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ];
}

function mat4RotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

function mat4Scale(s) {
  return [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
}

function mat4Mul(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
  return sh;
}

/**
 * 演员渲染器（浏览器）：贴图 PBR-lite + SSS 近似 + 发卡 alpha + 转台。
 * setState({parts, textures, weights, tints, height, showHair, hairParts}) / setRotation / setZoom / draw / dispose
 */
export function createActorRenderer(canvas, opts) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false });
  if (!gl) return null;
  // WebGL1 需要扩展才能用 32 位索引（身体/头发网格顶点可能 >65535）
  try { gl.getExtension('OES_element_index_uint'); } catch { /* 忽略 */ }
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const loc = {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aNrm: gl.getAttribLocation(prog, 'aNrm'),
    aUv: gl.getAttribLocation(prog, 'aUv'),
    uProj: gl.getUniformLocation(prog, 'uProj'),
    uView: gl.getUniformLocation(prog, 'uView'),
    uModel: gl.getUniformLocation(prog, 'uModel'),
    uNrmMat: gl.getUniformLocation(prog, 'uNrmMat'),
    uTex: gl.getUniformLocation(prog, 'uTex'),
    uTint: gl.getUniformLocation(prog, 'uTint'),
    uHasTex: gl.getUniformLocation(prog, 'uHasTex'),
    uAlphaTest: gl.getUniformLocation(prog, 'uAlphaTest'),
    uKeyDir: gl.getUniformLocation(prog, 'uKeyDir'),
    uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
  };
  const texCache = new Map();
  const buffers = new WeakMap();
  let state = { parts: [], textures: {}, weights: {}, tints: {}, height: 1.7, showHair: true, hairParts: null };
  let rot = 0.6, zoom = 1;

  const loadTexture = (url) => {
    if (!url) return null;
    if (texCache.has(url)) return texCache.get(url);
    const entry = { tex: null, ready: false };
    texCache.set(url, entry);
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        entry.tex = t;
        entry.ready = true;
        try { if (opts && typeof opts.onTexture === 'function') opts.onTexture(); } catch { /* 忽略 */ }
      };
      img.src = url;
    } catch { /* 贴图缺失回退纯色 */ }
    return entry;
  };

  const getBuffers = (part) => {
    let rec = buffers.get(part);
    if (rec) return rec;
    const pos = part.morphs && part.morphs.length ? new Float32Array(applyMorphWeights(part, state.weights)) : part.positions;
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    const nbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
    gl.bufferData(gl.ARRAY_BUFFER, part.normals, gl.STATIC_DRAW);
    const ubo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ubo);
    gl.bufferData(gl.ARRAY_BUFFER, part.uvs, gl.STATIC_DRAW);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
    rec = { vbo, nbo, ubo, ibo, count: part.indices.length, morph: !!(part.morphs && part.morphs.length) };
    buffers.set(part, rec);
    return rec;
  };

  const refreshMorph = (part) => {
    if (!part.morphs || !part.morphs.length) return;
    const rec = buffers.get(part);
    if (!rec) return;
    const pos = applyMorphWeights(part, state.weights);
    gl.bindBuffer(gl.ARRAY_BUFFER, rec.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
  };

  const hex = (v, fallback) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(v || ''));
    if (!m) return fallback;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  };

  return {
    setState(next) {
      state = Object.assign({}, state, next);
      for (const part of state.parts || []) if (part.morphs && part.morphs.length) refreshMorph(part);
    },
    setMorphs(weights) {
      state.weights = weights || {};
      for (const part of state.parts || []) if (part.morphs && part.morphs.length) refreshMorph(part);
    },
    setRotation(v) { rot = v; },
    setZoom(v) { zoom = Math.max(0.5, Math.min(3, Number(v) || 1)); },
    getRotation() { return rot; },
    draw() {
      const w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      const aspect = w / Math.max(1, h);
      const hh = Number(state.height) > 0 ? Number(state.height) : 1.7;
      const eye = [0, hh * 0.56, hh * 1.55 * zoom];
      const proj = mat4Perspective((34 * Math.PI) / 180, aspect, 0.05, 50);
      const view = mat4LookAt(eye, [0, hh * 0.5, 0], [0, 1, 0]);
      const model = mat4Mul(mat4Scale(hh / 1.7), mat4RotY(rot));
      gl.useProgram(prog);
      gl.uniformMatrix4fv(loc.uProj, false, new Float32Array(proj));
      gl.uniformMatrix4fv(loc.uView, false, new Float32Array(view));
      gl.uniformMatrix4fv(loc.uModel, false, new Float32Array(model));
      gl.uniform3f(loc.uKeyDir, 0.45, 0.75, 0.55);
      gl.uniform3f(loc.uCamPos, eye[0], eye[1], eye[2]);
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const nrmMat = new Float32Array([cr, 0, -sr, 0, 1, 0, sr, 0, cr]);
      gl.uniformMatrix3fv(loc.uNrmMat, false, nrmMat);
      const parts = [];
      for (const p of state.parts || []) {
        if (!state.showHair && /hair|brow/i.test(p.material)) continue;
        parts.push(p);
      }
      parts.sort((a, b) => {
        const aa = /hair|brow|cornea/i.test(a.material) ? 1 : 0;
        const bb = /hair|brow|cornea/i.test(b.material) ? 1 : 0;
        return aa - bb;
      });
      for (const part of parts) {
        const rec = getBuffers(part);
        const texUrl = (state.textures || {})[part.material];
        const tex = texUrl ? loadTexture(texUrl) : null;
        if (tex && tex.ready) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex.tex);
          gl.uniform1i(loc.uTex, 0);
          gl.uniform1f(loc.uHasTex, 1);
        } else {
          gl.uniform1f(loc.uHasTex, 0);
        }
        const tintKey = /^VitSkin|^VitBody$|^VitShirt$|^VitPants$|^VitShoes$|^VitHair|^VitBrow|^VitMouth$/.test(part.material) ? (
          part.material === 'VitSkin' || part.material === 'VitBody' || part.material === 'VitMouth' ? 'skin'
            : part.material === 'VitShirt' ? 'top'
              : part.material === 'VitPants' ? 'bottom'
                : part.material === 'VitShoes' ? 'shoes'
                  : 'hair'
        ) : null;
        const c = (tintKey && state.tints && state.tints[tintKey]) ? hex(state.tints[tintKey], [1, 1, 1]) : [1, 1, 1];
        gl.uniform4f(loc.uTint, c[0], c[1], c[2], 1);
        const alpha = /hair|brow|cornea/i.test(part.material);
        gl.uniform1f(loc.uAlphaTest, alpha ? 0.35 : 0.02);
        if (alpha) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
        else { gl.disable(gl.BLEND); gl.depthMask(true); }
        gl.bindBuffer(gl.ARRAY_BUFFER, rec.vbo);
        gl.enableVertexAttribArray(loc.aPos);
        gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, rec.nbo);
        gl.enableVertexAttribArray(loc.aNrm);
        gl.vertexAttribPointer(loc.aNrm, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, rec.ubo);
        gl.enableVertexAttribArray(loc.aUv);
        gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rec.ibo);
        gl.drawElements(gl.TRIANGLES, rec.count, gl.UNSIGNED_INT, 0);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
    dispose() {
      for (const entry of texCache.values()) { try { if (entry.tex) gl.deleteTexture(entry.tex); } catch { /* 忽略 */ } }
      texCache.clear();
      try { gl.getExtension('WEBGL_lose_context') && gl.getExtension('WEBGL_lose_context').loseContext(); } catch { /* 忽略 */ }
    },
  };
}
