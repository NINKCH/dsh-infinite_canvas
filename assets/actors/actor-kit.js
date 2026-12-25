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

// ============================================================
// 三风格（同一套几何 + 三套全彩贴图/材质）与全彩 PBR GLB 导出
//   live     写实真人：原贴图 + 柔和 PBR-lite 光照
//   model3d  3D 游戏模型：饱和/提亮的手绘感 PBR 贴图 + 清晰高光/边缘光（FK 游戏模型）
//   anime2d  2D 动漫：扁平色阶赛璐璐贴图 + 硬边色阶（模型/动作仍为完整 3D）
// 贴图风格不是写死的图片：导出的 GLB 用同一套几何 + 按风格烘好的 baseColor。
// ============================================================
export const ACTOR_STYLE_IDS = ['live', 'model3d', 'anime2d'];

const STYLE_ALIASES = {
  live: 'live', realistic: 'live', real: 'live', photo: 'live', liveaction: 'live', '写实': 'live', '真人写实': 'live',
  model3d: 'model3d', '3d': 'model3d', '3dmodel': 'model3d', game: 'model3d', pbr: 'model3d', '模型': 'model3d', '3d模型': 'model3d',
  anime2d: 'anime2d', anime: 'anime2d', '2d': 'anime2d', toon: 'anime2d', cel: 'anime2d', '动漫': 'anime2d', '2d动漫': 'anime2d',
};

/** 任意风格别名 → live / model3d / anime2d（未知回退 live） */
export function normalizeActorStyle(style) {
  const key = String(style == null ? '' : style).trim().toLowerCase().replace(/[\s_-]+/g, '');
  return STYLE_ALIASES[key] || 'live';
}

export const ACTOR_STYLE_PROFILES = {
  live: {
    id: 'live', labelZh: '真人写实', labelEn: 'Live Action', index: 0,
    saturation: 1.0, contrast: 1.0, posterize: 0, normalMap: true,
    clothRoughness: 0.82, skinRoughness: 0.62, hairRoughness: 0.5, browRoughness: 0.72,
    shoeRoughness: 0.58, eyeRoughness: 0.18, mouthRoughness: 0.46, otherRoughness: 0.72,
    rim: 0.08, spec: 0.22,
  },
  model3d: {
    id: 'model3d', labelZh: '3D 游戏模型', labelEn: '3D Game Model', index: 1,
    saturation: 1.2, contrast: 1.1, posterize: 24, normalMap: true,
    clothRoughness: 0.52, skinRoughness: 0.44, hairRoughness: 0.36, browRoughness: 0.6,
    shoeRoughness: 0.4, eyeRoughness: 0.12, mouthRoughness: 0.36, otherRoughness: 0.5,
    rim: 0.24, spec: 0.6,
  },
  anime2d: {
    id: 'anime2d', labelZh: '2D 动漫', labelEn: '2D Anime', index: 2,
    saturation: 1.28, contrast: 1.14, posterize: 7, normalMap: false,
    clothRoughness: 0.9, skinRoughness: 0.88, hairRoughness: 0.86, browRoughness: 0.9,
    shoeRoughness: 0.86, eyeRoughness: 0.5, mouthRoughness: 0.8, otherRoughness: 0.9,
    rim: 0.12, spec: 0.08,
  },
};

/** PBR 材质分组（测试/导出/着色器共用；未知材质归 other） */
export const ACTOR_MATERIAL_PBR_GROUPS = {
  skin: { labelZh: '皮肤/身体' }, hair: { labelZh: '头发' }, brow: { labelZh: '眉毛/睫毛' },
  cloth: { labelZh: '服装' }, shoes: { labelZh: '鞋' }, eye: { labelZh: '眼睛' }, mouth: { labelZh: '嘴' },
  metal: { labelZh: '金属首饰' }, gem: { labelZh: '宝石/宝石饰件' }, other: { labelZh: '其他' },
};

export function actorMaterialGroup(material) {
  const m = String(material || '');
  if (/^GenHair/.test(m)) return 'hair';
  if (/^GenFabric/.test(m)) return 'cloth';
  if (/^GenMetal/.test(m)) return 'metal';
  if (/^GenGem/.test(m)) return 'gem';
  if (/^VitHair/.test(m)) return 'hair';
  if (/^VitBrow/.test(m)) return 'brow';
  if (/^VitShirt|^VitPants/.test(m)) return 'cloth';
  if (/^VitShoes/.test(m)) return 'shoes';
  if (/^VitSkin|^VitBody|^VitTearline|^VitCaruncle|^VitEyeshadow/.test(m)) return 'skin';
  if (/^VitMouth/.test(m)) return 'mouth';
  if (/^VitIris|^VitSclera|^VitCornea|^VitEyeBack/.test(m)) return 'eye';
  return 'other';
}

/** 材质 → 乘色键（与 ACTOR_MATERIAL_TINT 同口径；未知返回 null） */
export function actorMaterialTintKey(material) {
  const m = String(material || '');
  if (!/^Vit/.test(m)) return null;
  const g = actorMaterialGroup(m);
  if (g === 'skin' || g === 'mouth') return 'skin';
  if (g === 'hair' || g === 'brow') return 'hair';
  if (m === 'VitShirt') return 'top';
  if (m === 'VitPants') return 'bottom';
  if (g === 'shoes') return 'shoes';
  return null;
}

/** 材质对应的 PBR 参数（供 GLB 导出；不涉及贴图字节） */
export function actorPbrMaterial(style, material) {
  const st = normalizeActorStyle(style);
  const p = ACTOR_STYLE_PROFILES[st];
  const group = actorMaterialGroup(material || '');
  if (group === 'metal') {
    return { metallicFactor: 0.88, roughnessFactor: st === 'model3d' ? 0.22 : st === 'anime2d' ? 0.6 : 0.3, normalMap: false, alphaMode: 'OPAQUE', doubleSided: false };
  }
  if (group === 'gem') {
    return { metallicFactor: 0, roughnessFactor: st === 'anime2d' ? 0.45 : 0.08, normalMap: false, alphaMode: 'OPAQUE', doubleSided: false };
  }
  const rough = {
    skin: p.skinRoughness, mouth: p.mouthRoughness, hair: p.hairRoughness, brow: p.browRoughness,
    cloth: p.clothRoughness, shoes: p.shoeRoughness, eye: p.eyeRoughness, other: p.otherRoughness,
  }[group] ?? p.otherRoughness;
  const out = { metallicFactor: 0, roughnessFactor: rough, normalMap: p.normalMap, alphaMode: 'OPAQUE', doubleSided: false };
  if (group === 'hair' || group === 'brow') {
    out.alphaMode = 'MASK';
    out.alphaCutoff = 0.35;
    out.doubleSided = true;
  }
  if (group === 'eye' && /Cornea/.test(String(material || ''))) {
    out.alphaMode = 'BLEND';
    out.doubleSided = true;
    out.roughnessFactor = 0.08;
    out.defaultAlpha = 0.45;
  }
  return out;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const luma709 = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const normTint = (tint) => {
  if (!Array.isArray(tint) || tint.length < 3) return null;
  const t = [tint[0], tint[1], tint[2]].map((v) => (Number.isFinite(Number(v)) ? clamp01(Number(v)) : 1));
  return t.every((v) => Math.abs(v - 1) < 0.004) ? null : t;
};

/**
 * 贴图级调色（纯函数，幂等可测）：
 *  - 先按材质组把贴图转成该材质的“全彩基色”（服装/鞋合成为布料色、头发按目标发色重着色、皮肤乘色）
 *  - 再按风格做饱和度/对比度/色阶量化，产出三套不同的全彩 baseColor 贴图
 * rgba: Uint8ClampedArray/Uint8Array/Array（RGBA 交错），返回新 Uint8ClampedArray（不改输入）
 */
export function gradeActorTexture(rgba, style, opts = {}) {
  const st = normalizeActorStyle(style);
  const p = ACTOR_STYLE_PROFILES[st];
  const group = String(opts.group || 'other');
  const tint = normTint(opts.tint);
  const out = new Uint8ClampedArray(rgba.length);
  const whiteTint = tint || [1, 1, 1];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    let r = rgba[i] / 255, g = rgba[i + 1] / 255, b = rgba[i + 2] / 255;
    const isCloth = group === 'cloth' || group === 'shoes';
    if (isCloth) {
      // 布料/鞋：用原贴图亮度保留一点织物质感，但颜色完全由 tint 决定（白=浅灰白布料，不再是皮肤色）
      const l = luma709(r, g, b);
      const shade = clamp01(0.8 + (l - 0.5) * 0.42);
      r = whiteTint[0] * shade; g = whiteTint[1] * shade; b = whiteTint[2] * shade;
    } else if (group === 'hair' && tint) {
      // 头发：原贴图是深色发丝纹理，乘浅发色会变黑；改为亮度作发丝细节 × 目标发色
      const l = luma709(r, g, b);
      const detail = Math.max(0.55, Math.min(1.08, 0.72 + 3.2 * l));
      r = tint[0] * detail; g = tint[1] * detail; b = tint[2] * detail;
    } else if (group === 'skin' && tint) {
      // 皮肤：以原贴图亮度作皮肤细节 × 目标肤色（白色 tint 时保留原贴图，走下面分支前的 whiteTint）
      const l = luma709(r, g, b);
      const detail = Math.max(0.55, Math.min(1.12, 0.5 + 1.35 * l));
      r = tint[0] * detail; g = tint[1] * detail; b = tint[2] * detail;
    } else if (tint) {
      r *= tint[0]; g *= tint[1]; b *= tint[2];
    }
    // 风格化调色
    const l = luma709(r, g, b);
    r = l + (r - l) * p.saturation; g = l + (g - l) * p.saturation; b = l + (b - l) * p.saturation;
    r = (r - 0.5) * p.contrast + 0.5; g = (g - 0.5) * p.contrast + 0.5; b = (b - 0.5) * p.contrast + 0.5;
    if (p.posterize > 0) {
      const q = (v) => Math.round(clamp01(v) * p.posterize) / p.posterize;
      r = q(r); g = q(g); b = q(b);
    }
    out[i] = Math.round(clamp01(r) * 255); out[i + 1] = Math.round(clamp01(g) * 255); out[i + 2] = Math.round(clamp01(b) * 255);
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

const GLB_ALIGN = (n) => (n + 3) & ~3;

/**
 * 生成“全彩 PBR 游戏模型”GLB（glTF 2.0）：
 *  - 每个 part 一个 mesh/node，带 POSITION/NORMAL/TEXCOORD_0/indices；morph targets 保留并写入当前权重
 *  - 材质为 metallicRoughness PBR；baseColor（已按风格调色）与法线贴图内嵌为图片 bufferView
 *  - 发/眉 alphaMode=MASK 双面；角膜 BLEND 双面；anime2d 不带法线贴图
 * 入参：parts（parseActorGlb 的 parts）、weights、style、materialTextures（material → {base?,normal?}，
 *      其中贴图 = {key,mime,bytes}）、materialColors（可选 material → [r,g,b,a]）、name
 * 返回：Uint8Array（GLB 文件字节）。纯 JS，无浏览器依赖。
 */
export function buildActorPbrGlb({ parts = [], weights = {}, style = 'live', materialTextures = {}, materialColors = {}, name = 'actor' } = {}) {
  const st = normalizeActorStyle(style);
  const gltf = {
    asset: { version: '2.0', generator: 'ActorKit PBR (dsh-infinite-canvas)', extras: { actorName: String(name || 'actor'), actorStyle: st } },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [],
    images: [], textures: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
  };
  const chunks = []; let byteLen = 0;
  const addBytes = (bytes, target) => {
    let u8;
    if (bytes instanceof Uint8Array) u8 = bytes;
    else if (ArrayBuffer.isView(bytes)) u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    else if (bytes instanceof ArrayBuffer) u8 = new Uint8Array(bytes);
    else u8 = Uint8Array.from(bytes || []);
    const pad = (4 - (byteLen % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); byteLen += pad; }
    const offset = byteLen;
    const copy = new Uint8Array(u8.byteLength); copy.set(u8);
    chunks.push(copy); byteLen += copy.byteLength;
    const view = { buffer: 0, byteOffset: offset, byteLength: copy.byteLength };
    if (target) view.target = target;
    gltf.bufferViews.push(view);
    return gltf.bufferViews.length - 1;
  };
  const minMaxOf = (arr, stride) => {
    const min = new Array(stride).fill(Infinity), max = new Array(stride).fill(-Infinity);
    for (let i = 0; i < arr.length; i++) { const k = i % stride; const v = arr[i]; if (!Number.isFinite(v)) continue; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
    for (let k = 0; k < stride; k++) { if (!Number.isFinite(min[k])) min[k] = 0; if (!Number.isFinite(max[k])) max[k] = 0; }
    return { min, max };
  };
  const addVec3Accessor = (arr, withBounds) => {
    const data = arr instanceof Float32Array ? arr : Float32Array.from(arr || []);
    const bv = addBytes(data, 34962);
    const acc = { bufferView: bv, componentType: 5126, count: Math.floor(data.length / 3), type: 'VEC3' };
    if (withBounds) Object.assign(acc, minMaxOf(data, 3));
    gltf.accessors.push(acc); return gltf.accessors.length - 1;
  };
  const addVec2Accessor = (arr) => {
    const data = arr instanceof Float32Array ? arr : Float32Array.from(arr || []);
    const bv = addBytes(data, 34962);
    gltf.accessors.push({ bufferView: bv, componentType: 5126, count: Math.floor(data.length / 2), type: 'VEC2' });
    return gltf.accessors.length - 1;
  };
  const addIndexAccessor = (idx, vertexCount) => {
    const use16 = vertexCount <= 65535;
    const data = use16 ? Uint16Array.from(idx) : Uint32Array.from(idx);
    const bv = addBytes(data, 34963);
    gltf.accessors.push({ bufferView: bv, componentType: use16 ? 5123 : 5125, count: data.length, type: 'SCALAR' });
    return gltf.accessors.length - 1;
  };
  const imageIdx = new Map(), texIdx = new Map();
  const addTexture = (tex) => {
    if (!tex || !tex.bytes) return undefined;
    const key = String(tex.key || ('img' + imageIdx.size));
    if (texIdx.has(key)) return texIdx.get(key);
    const bv = addBytes(tex.bytes);
    gltf.images.push({ bufferView: bv, mimeType: tex.mime || 'image/jpeg', name: tex.name || key });
    const img = gltf.images.length - 1; imageIdx.set(key, img);
    gltf.textures.push({ source: img, sampler: 0 });
    const ti = gltf.textures.length - 1; texIdx.set(key, ti);
    return ti;
  };
  const matIdx = new Map();
  const getMaterial = (material) => {
    const matName = String(material || 'ActorMaterial');
    if (matIdx.has(matName)) return matIdx.get(matName);
    const prof = actorPbrMaterial(st, matName);
    const tex = materialTextures[matName] || {};
    const pbr = { metallicFactor: prof.metallicFactor, roughnessFactor: prof.roughnessFactor };
    const baseTex = addTexture(tex.base);
    if (baseTex !== undefined) pbr.baseColorTexture = { index: baseTex };
    const col = materialColors[matName];
    if (Array.isArray(col) && col.length >= 3) pbr.baseColorFactor = [clamp01(+col[0] || 0), clamp01(+col[1] || 0), clamp01(+col[2] || 0), col.length > 3 && Number.isFinite(+col[3]) ? clamp01(+col[3]) : 1];
    else if (prof.defaultAlpha !== undefined) pbr.baseColorFactor = [1, 1, 1, prof.defaultAlpha];
    const m = { name: matName, pbrMetallicRoughness: pbr, doubleSided: prof.doubleSided, extras: { group: actorMaterialGroup(matName), style: st } };
    if (prof.alphaMode !== 'OPAQUE') m.alphaMode = prof.alphaMode;
    if (prof.alphaCutoff !== undefined) m.alphaCutoff = prof.alphaCutoff;
    if (prof.normalMap) {
      const nTex = addTexture(tex.normal);
      if (nTex !== undefined) m.normalTexture = { index: nTex, scale: 1 };
    }
    gltf.materials.push(m); matIdx.set(matName, gltf.materials.length - 1); return gltf.materials.length - 1;
  };

  const childNodes = [];
  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi]; if (!part) continue;
    const positions = part.morphs && part.morphs.length ? applyMorphWeights(part, weights || {}) : part.positions;
    if (!positions || positions.length < 3) continue;
    const vcount = Math.floor(positions.length / 3);
    const normals = part.normals && part.normals.length === positions.length ? part.normals : new Float32Array(positions.length);
    const uvs = part.uvs && part.uvs.length === vcount * 2 ? part.uvs : new Float32Array(vcount * 2);
    const indices = part.indices && part.indices.length ? part.indices : Uint32Array.from({ length: vcount }, (_, i) => i);
    const attributes = {
      POSITION: addVec3Accessor(positions, true),
      NORMAL: addVec3Accessor(normals, false),
      TEXCOORD_0: addVec2Accessor(uvs),
    };
    const prim = { attributes, indices: addIndexAccessor(indices, vcount), material: getMaterial(part.material), mode: 4 };
    const mesh = { name: String(part.name || ('part' + pi)), primitives: [prim], extras: { material: part.material || '', part: String(part.name || '') } };
    const morphs = Array.isArray(part.morphs) ? part.morphs.filter((m) => m && m.deltas && m.deltas.length === positions.length) : [];
    if (morphs.length) {
      prim.targets = morphs.map((m) => ({ POSITION: addVec3Accessor(m.deltas, true) }));
      mesh.weights = morphs.map((m) => clamp01(Number(weights && weights[m.name]) || 0));
      mesh.extras.targetNames = morphs.map((m) => String(m.name));
    }
    gltf.meshes.push(mesh);
    const node = { name: String(part.material || part.name || ('node' + pi)) + '#' + pi, mesh: gltf.meshes.length - 1 };
    gltf.nodes.push(node); childNodes.push(gltf.nodes.length - 1);
  }
  const rootIdx = gltf.nodes.length;
  gltf.nodes.push({ name: String(name || 'Actor'), children: childNodes });
  gltf.scenes[0].nodes = [rootIdx];
  if (!gltf.materials.length) {
    gltf.materials.push({ name: 'ActorMaterial', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.7, baseColorFactor: [1, 1, 1, 1] } });
  }
  // 二进制块（补 0 对齐 4）
  const totalPad = (4 - (byteLen % 4)) % 4;
  const binLen = byteLen + totalPad;
  const bin = new Uint8Array(binLen); let off = 0;
  for (const c of chunks) { bin.set(c, off); off += c.byteLength; }
  gltf.buffers = [{ byteLength: binLen }];

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonLen = jsonBytes.byteLength + jsonPad;
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total); const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20); out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
  const bo = 20 + jsonLen;
  dv.setUint32(bo, binLen, true); dv.setUint32(bo + 4, 0x004e4942, true);
  out.set(bin, bo + 8);
  return out;
}

// ============================================================
// 程序化“新建”几何：发型变体 / 服装叠层 / 首饰
//   纯函数、不改输入；与 ActorKit 渲染器、PBR GLB 导出共用同一套 part 结构。
//   Gen* 材质名带颜色后缀（GenMetal_e8c36a），保证 GLB 中不同颜色成为独立材质。
// ============================================================
export const ACTOR_HAIR_STYLES = ['short', 'bob', 'medium', 'long', 'ponytail', 'bun', 'curly', 'undercut'];
const HAIR_STYLE_SET = new Set(ACTOR_HAIR_STYLES);

function clampRange(v, lo, hi, def) { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; }
function actorHexToRgb(hex, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return fallback.slice();
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function rgbHex(rgb) {
  return rgb.map((v) => ('0' + Math.round(clamp01(v) * 255).toString(16)).slice(-2)).join('');
}
function actorHairRgb(colors) {
  const raw = colors && colors.hair ? actorHexToRgb(colors.hair, null) : null;
  if (!raw || (raw[0] > 0.985 && raw[1] > 0.985 && raw[2] > 0.985)) return [0.24, 0.17, 0.13];
  return raw;
}
function computeVertexNormals(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3, ib = indices[i + 1] * 3, ic = indices[i + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const e1x = positions[ib] - ax, e1y = positions[ib + 1] - ay, e1z = positions[ib + 2] - az;
    const e2x = positions[ic] - ax, e2y = positions[ic + 1] - ay, e2z = positions[ic + 2] - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    n[ia] += nx; n[ia + 1] += ny; n[ia + 2] += nz;
    n[ib] += nx; n[ib + 1] += ny; n[ib + 2] += nz;
    n[ic] += nx; n[ic + 1] += ny; n[ic + 2] += nz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]);
    if (l > 1e-9) { n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; } else { n[i] = 0; n[i + 1] = 1; n[i + 2] = 0; }
  }
  return n;
}
function createGeoBuilder() { return { pos: [], idx: [] }; }
function finishGeoPart(b, name, material, color) {
  const positions = Float32Array.from(b.pos);
  const indices = Uint32Array.from(b.idx);
  const normals = computeVertexNormals(positions, indices);
  const uvs = new Float32Array((positions.length / 3) * 2);
  return { name, material, positions, normals, uvs, indices, morphs: [], color: color ? color.slice(0, 3) : undefined };
}
/** 椭球（经纬网格，外法线绕序）；segU=经度段数，segV=纬度段数 */
function pushEllipsoid(b, center, radii, segU = 10, segV = 7) {
  const off = b.pos.length / 3, cols = segU + 1;
  for (let j = 0; j <= segV; j++) {
    const phi = Math.PI * j / segV, sy = Math.cos(phi), sr = Math.sin(phi);
    for (let i = 0; i <= segU; i++) {
      const th = 2 * Math.PI * i / segU;
      b.pos.push(center[0] + radii[0] * sr * Math.cos(th), center[1] + radii[1] * sy, center[2] + radii[2] * sr * Math.sin(th));
    }
  }
  for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
    const a = off + j * cols + i, bb = a + 1, c = a + cols, d = c + 1;
    b.idx.push(a, bb, c, bb, d, c);
  }
}
/** 环面：plane='xy'（法线 z）或 'xz'（法线 y，用于头冠/项圈） */
function pushTorus(b, center, R, r, opts = {}) {
  const segU = opts.segU || 28, segV = opts.segV || 8, arc = opts.arc ?? Math.PI * 2, start = opts.start ?? 0;
  const sx = opts.sx ?? 1, sy = opts.sy ?? 1, sz = opts.sz ?? 1, plane = opts.plane || 'xy';
  const off = b.pos.length / 3, cols = segU + 1;
  for (let j = 0; j <= segV; j++) {
    const v = 2 * Math.PI * j / segV, ring = R + r * Math.cos(v), h = r * Math.sin(v);
    for (let i = 0; i <= segU; i++) {
      const u = start + arc * i / segU;
      let x, y, z;
      if (plane === 'xz') { x = ring * Math.cos(u) * sx; z = ring * Math.sin(u) * sz; y = h * sy; }
      else { x = ring * Math.cos(u) * sx; y = ring * Math.sin(u) * sy; z = h * sz; }
      b.pos.push(center[0] + x, center[1] + y, center[2] + z);
    }
  }
  for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
    const a = off + j * cols + i, bb = a + 1, c = a + cols, d = c + 1;
    b.idx.push(a, bb, c, bb, d, c);
  }
}
/** 发束管：沿一串（自上而下）中心点放样的平滑管；用于马尾/发髻，避免多椭球重叠 Z-fighting */
function pushHairTube(b, pts, radii, sides = 12) {
  const off = b.pos.length / 3, cols = sides + 1;
  for (let k = 0; k < pts.length; k++) {
    const c = pts[k], r = radii[k];
    for (let i = 0; i <= sides; i++) {
      const a = 2 * Math.PI * i / sides;
      b.pos.push(c[0] + Math.cos(a) * r * 0.95, c[1], c[2] + Math.sin(a) * r * 1.05);
    }
  }
  for (let k = 0; k < pts.length - 1; k++) for (let i = 0; i < sides; i++) {
    const a = off + k * cols + i, bb = a + 1, c = a + cols, d = c + 1;
    b.idx.push(a, bb, c, bb, d, c);
  }
}
function scalePartAbout(part, anchor, k) {
  if (!part || Math.abs(k - 1) < 1e-6) return part;
  const pos = Float32Array.from(part.positions);
  for (let i = 0; i < pos.length; i += 3) { pos[i] = anchor[0] + (pos[i] - anchor[0]) * k; pos[i + 1] = anchor[1] + (pos[i + 1] - anchor[1]) * k; pos[i + 2] = anchor[2] + (pos[i + 2] - anchor[2]) * k; }
  return Object.assign({}, part, { positions: pos });
}
const filterTris = (part, positions, keep) => {
  const src = part.indices, out = [];
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    const cy = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1]) / 3;
    const cz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
    if (keep(cy, cz)) out.push(a, b, c);
  }
  return Uint32Array.from(out);
};

/**
 * 发型：从现有头发网格派生 8 种真实几何变体（short/bob/medium/long/ponytail/bun/curly/undercut）。
 * hairParts = parseActorGlb(hair).parts；colors = actorSpec.colors（用于新增发髻/马尾发色）。不改输入。
 */
export function deriveActorHairParts(hairParts, hairStyle, colors) {
  const list = Array.isArray(hairParts) ? hairParts : [];
  const style = HAIR_STYLE_SET.has(hairStyle) ? hairStyle : 'medium';
  const out = [];
  let src = null;
  for (const p of list) {
    if (!p) continue;
    if (p.material === 'VitHairMat') { if (!src) src = p; }
    else out.push(p);
  }
  if (!src) return out;
  if (style === 'medium') { out.push(src); return out; }
  const makeBase = (mutate, keep) => {
    const positions = Float32Array.from(src.positions);
    if (mutate) mutate(positions);
    const indices = keep ? filterTris(src, positions, keep) : src.indices;
    return Object.assign({}, src, { positions, indices, morphs: src.morphs || [] });
  };
  const hairColor = actorHairRgb(colors);
  const genPart = (name, fill) => { const b = createGeoBuilder(); fill(b); return finishGeoPart(b, name, 'GenHair_' + rgbHex(hairColor), hairColor); };
  let main, extra;
  if (style === 'short') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) if (p[i] < 1.6) {
        const t = clamp01((1.6 - p[i]) / 0.12);
        p[i] = 1.6 - t * 0.024; p[i - 1] *= 1 - 0.08 * t; p[i + 1] = -0.02 + (p[i + 1] + 0.02) * (1 - 0.08 * t);
      }
    }, (cy) => cy >= 1.594);
  } else if (style === 'bob') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) if (p[i] < 1.6) {
        const t = clamp01((1.6 - p[i]) / 0.12);
        p[i] = 1.6 - t * 0.055; p[i - 1] *= 1 + 0.07 * t; p[i + 1] = -0.02 + (p[i + 1] + 0.02) * (1 + 0.05 * t);
      }
    }, (cy) => cy >= 1.572);
  } else if (style === 'long') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) if (p[i] < 1.61) {
        const t = clamp01((1.61 - p[i]) / 0.13);
        p[i] -= t * 0.115; p[i - 1] *= 1 + 0.05 * t; p[i + 1] -= 0.012 * t;
      }
    });
  } else if (style === 'curly') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) {
        const y = p[i], x = p[i - 1], z = p[i + 1];
        const f = clamp01((1.69 - y) / 0.14) * clamp01((y - 1.46) / 0.03);
        p[i - 1] = x * (1 + 0.04 * f) + Math.sin(y * 58 + z * 32) * 0.014 * f;
        p[i + 1] = z * (1 + 0.035 * f) + Math.cos(y * 47 + x * 27) * 0.012 * f;
      }
    });
  } else if (style === 'undercut') {
    main = makeBase(null, (cy, cz) => (cz > 0.045 && cy >= 1.595) || cy >= 1.665);
  } else if (style === 'ponytail') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) if (p[i] < 1.64) {
        const t = clamp01((1.64 - p[i]) / 0.16);
        p[i] = 1.64 - t * 0.03; p[i - 1] *= 1 - 0.12 * t; p[i + 1] = -0.02 + (p[i + 1] + 0.02) * (1 - 0.10 * t);
      }
    }, (cy) => cy >= 1.622);
    extra = genPart('GenHairPonytail', (b) => {
      pushHairTube(b, [
        [0, 1.66, -0.075], [0, 1.645, -0.115], [0, 1.60, -0.155], [0, 1.54, -0.172],
        [0, 1.47, -0.158], [0, 1.41, -0.132], [0, 1.365, -0.105],
      ], [0.026, 0.042, 0.052, 0.054, 0.045, 0.032, 0.012], 14);
    });
  } else if (style === 'bun') {
    main = makeBase((p) => {
      for (let i = 1; i < p.length; i += 3) if (p[i] < 1.63) {
        const t = clamp01((1.63 - p[i]) / 0.15);
        p[i] = 1.63 - t * 0.028; p[i - 1] *= 1 - 0.14 * t; p[i + 1] = -0.02 + (p[i + 1] + 0.02) * (1 - 0.12 * t);
      }
    }, (cy) => cy >= 1.614);
    extra = genPart('GenHairBun', (b) => {
      pushEllipsoid(b, [0, 1.708, -0.142], [0.064, 0.058, 0.06], 16, 10);
      pushEllipsoid(b, [0, 1.69, -0.095], [0.05, 0.045, 0.042], 12, 8);
    });
  } else {
    main = src;
  }
  out.push(main);
  if (extra) out.push(extra);
  return out;
}

/** 服装叠层：半裙（bottom=skirt）或 A 字连衣裙（dress=dress_a）；普通裤装返回 [] */
export function buildActorGarmentParts(outfit, colors) {
  const o = outfit && typeof outfit === 'object' ? outfit : {};
  const mode = o.dress ? 'dress' : (o.bottom === 'skirt' ? 'skirt' : '');
  if (!mode) return [];
  const c = colors && typeof colors === 'object' ? colors : {};
  const color = mode === 'dress' ? actorHexToRgb(c.top, [0.24, 0.52, 0.42]) : actorHexToRgb(c.bottom, [0.48, 0.22, 0.3]);
  const rings = mode === 'dress' ? [
    { y: 1.43, rx: 0.168, rz: 0.122, pleat: 0.002, pleats: 20, cz: -0.025 },
    { y: 1.34, rx: 0.186, rz: 0.136, pleat: 0.003, pleats: 20, cz: -0.02 },
    { y: 1.16, rx: 0.176, rz: 0.132, pleat: 0.003, pleats: 18, cz: -0.02 },
    { y: 1.01, rx: 0.18, rz: 0.134, pleat: 0.003, pleats: 18, cz: -0.02 },
    { y: 0.86, rx: 0.238, rz: 0.172, pleat: 0.011, pleats: 18, cz: -0.018 },
    { y: 0.68, rx: 0.286, rz: 0.208, pleat: 0.016, pleats: 16, cz: -0.015 },
    { y: 0.55, rx: 0.318, rz: 0.232, pleat: 0.02, pleats: 16, cz: -0.012 },
  ] : [
    { y: 1.025, rx: 0.168, rz: 0.122, pleat: 0.003, pleats: 16, cz: -0.02 },
    { y: 0.95, rx: 0.206, rz: 0.15, pleat: 0.007, pleats: 16, cz: -0.02 },
    { y: 0.76, rx: 0.256, rz: 0.186, pleat: 0.013, pleats: 14, cz: -0.018 },
    { y: 0.53, rx: 0.314, rz: 0.232, pleat: 0.02, pleats: 14, cz: -0.015 },
  ];
  const segs = 64, b = createGeoBuilder();
  for (const ring of rings) for (let i = 0; i < segs; i++) {
    const a = 2 * Math.PI * i / segs, w = Math.sin(a * ring.pleats);
    const rx = ring.rx + ring.pleat * w, rz = ring.rz + ring.pleat * 0.65 * Math.cos(a * ring.pleats);
    b.pos.push(Math.cos(a) * rx, ring.y, (ring.cz || 0) + Math.sin(a) * rz);
  }
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    const a = k * segs + i, bb = k * segs + j, c = (k + 1) * segs + i, d = (k + 1) * segs + j;
    b.idx.push(a, c, bb, bb, c, d);
  }
  return [finishGeoPart(b, mode === 'dress' ? 'GenDress' : 'GenSkirt', 'GenFabric_' + rgbHex(color), color)];
}

const ACCESSORY_KIND_SET = new Set(['earrings', 'necklace', 'glasses', 'crown']);

/** 程序化首饰：耳环/项链/眼镜/头冠 → GenMetal_/GenGem_ 几何 part 数组 */
export function buildActorAccessoryParts(accessories) {
  const list = Array.isArray(accessories) ? accessories.slice(0, 6) : [];
  const out = [];
  list.forEach((acc, idx) => {
    if (!acc || !ACCESSORY_KIND_SET.has(acc.kind)) return;
    const metal = actorHexToRgb(acc.color, [0.92, 0.77, 0.42]);
    const gem = actorHexToRgb(acc.gem, [0.44, 0.84, 1.0]);
    const size = clampRange(acc.size, 0.6, 1.6, 1);
    const metalMat = 'GenMetal_' + rgbHex(metal), gemMat = 'GenGem_' + rgbHex(gem);
    const finish = (b, name, mat, rgb, anchor) => scalePartAbout(finishGeoPart(b, name, mat, rgb), anchor, size);
    if (acc.kind === 'earrings') {
      for (const side of [-1, 1]) {
        const x = 0.094 * side, anchor = [x, 1.585, 0.03], tag = side < 0 ? 'L' : 'R';
        const bm = createGeoBuilder();
        pushEllipsoid(bm, [x, 1.598, 0.032], [0.006, 0.006, 0.005], 8, 6);
        pushTorus(bm, [x, 1.556, 0.032], 0.022, 0.0031, { plane: 'xy', sx: 0.82, sy: 1.0, segU: 22, segV: 6 });
        out.push(finish(bm, 'Earring' + tag + '_' + idx, metalMat, metal, anchor));
        const bg = createGeoBuilder();
        pushEllipsoid(bg, [x, 1.532, 0.034], [0.007, 0.009, 0.006], 10, 7);
        out.push(finish(bg, 'EarringGem' + tag + '_' + idx, gemMat, gem, anchor));
      }
    } else if (acc.kind === 'necklace') {
      const anchor = [0, 1.46, 0.09], bm = createGeoBuilder();
      const N = 23;
      for (let i = 0; i <= N; i++) {
        const u = i / N * 2 - 1;
        const x = 0.074 * u, y = 1.508 - 0.062 * (1 - u * u), z = 0.046 + 0.058 * (1 - u * u);
        pushEllipsoid(bm, [x, y, z], [0.0044, 0.0044, 0.0044], 6, 4);
      }
      // 吊坠连接环 + 宝石
      pushEllipsoid(bm, [0, 1.444, 0.104], [0.006, 0.008, 0.005], 8, 6);
      out.push(finish(bm, 'NecklaceChain_' + idx, metalMat, metal, anchor));
      const bg = createGeoBuilder();
      pushEllipsoid(bg, [0, 1.425, 0.108], [0.012, 0.018, 0.007], 10, 7);
      out.push(finish(bg, 'NecklaceGem_' + idx, gemMat, gem, anchor));
    } else if (acc.kind === 'glasses') {
      const anchor = [0, 1.635, 0.078], bm = createGeoBuilder();
      for (const side of [-1, 1]) {
        const x = 0.036 * side;
        pushTorus(bm, [x, 1.635, 0.08], 0.019, 0.0026, { plane: 'xy', sx: 1.18, sy: 0.92, segU: 26, segV: 6 });
        pushEllipsoid(bm, [0.077 * side, 1.637, 0.071], [0.011, 0.0024, 0.0026], 7, 5);
        pushEllipsoid(bm, [0.079 * side, 1.639, 0.043], [0.0024, 0.0024, 0.03], 7, 5);
      }
      pushEllipsoid(bm, [0, 1.638, 0.081], [0.017, 0.0024, 0.0026], 8, 5);
      out.push(finish(bm, 'GlassesFrame_' + idx, metalMat, metal, anchor));
    } else if (acc.kind === 'crown') {
      const anchor = [0, 1.7, -0.015], bm = createGeoBuilder();
      pushTorus(bm, [0, 1.712, -0.015], 0.083, 0.0037, { plane: 'xz', sx: 1.02, sz: 1.18, segU: 30, segV: 6 });
      const spikes = [[-0.06, 0.044, 1.742, 0.02], [-0.03, 0.062, 1.756, 0.026], [0, 0.07, 1.764, 0.032], [0.03, 0.062, 1.756, 0.026], [0.06, 0.044, 1.742, 0.02]];
      for (const [sx, sz, sy, hh] of spikes) {
        const rad = Math.sqrt(Math.max(0.003, 0.083 * 0.083 - (sx / 1.02) * (sx / 1.02)));
        pushEllipsoid(bm, [sx, sy - hh / 2, -0.015 + Math.sqrt(Math.max(0.001, 1 - (sx * sx) / (0.083 * 1.02) ** 2)) * 0.083 * 1.18 * 0.98], [0.0075, hh / 2, 0.0085], 8, 6);
      }
      out.push(finish(bm, 'CrownBand_' + idx, metalMat, metal, anchor));
      const bg = createGeoBuilder();
      for (const sx of [-0.045, 0, 0.045]) {
        const zz = -0.015 + Math.sqrt(Math.max(0.001, 1 - (sx / (0.083 * 1.02)) ** 2)) * 0.083 * 1.18;
        pushEllipsoid(bg, [sx, 1.736, zz], [0.007, 0.009, 0.006], 9, 6);
      }
      out.push(finish(bg, 'CrownGem_' + idx, gemMat, gem, anchor));
    }
  });
  return out;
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
uniform sampler2D uOpacity;
uniform vec4 uTint;
uniform float uHasTex;
uniform float uHasOpacity;
uniform float uAlphaTest;
uniform float uIsHair;
uniform float uIsCloth;
uniform float uIsSkin;
uniform float uStyle;
uniform vec3 uKeyDir;
uniform vec3 uCamPos;
varying vec3 vN;
varying vec2 vUv;
varying vec3 vWorld;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 tex = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(1.0, 1.0, 1.0, 1.0);
  float alpha = tex.a;
  if (uHasOpacity > 0.5) alpha = min(alpha, texture2D(uOpacity, vUv).r);
  alpha *= uTint.a;
  if (alpha < uAlphaTest) discard;
  vec3 tint = uTint.rgb;
  float tl = luma(tint);
  float tintWhite = step(0.985, tl);
  float l = luma(tex.rgb);
  vec3 base = tex.rgb;
  // 材质基色规则与 gradeActorTexture 同口径（导出 GLB 时按同一规则烘贴图）：
  //   服装/鞋：tint 合成布料色 + 原贴图亮度质感；头发：目标发色×发丝细节（白色=保留原贴图）；其余：乘色
  if (uIsCloth > 0.5) {
    base = tint * clamp(0.8 + (l - 0.5) * 0.42, 0.0, 1.0);
  } else if (uIsHair > 0.5) {
    float detail = clamp(0.72 + 3.2 * l, 0.55, 1.08);
    base = mix(tint * detail, tex.rgb, tintWhite);
  } else if (uIsSkin > 0.5) {
    float detail = clamp(0.5 + 1.35 * l, 0.55, 1.12);
    base = mix(tint * detail, tex.rgb, tintWhite);
  } else {
    base = tex.rgb * tint;
  }
  // 三风格贴图调色（与烘焙贴图同参数；着色器不量化色阶以免和光照叠加产生硬条带）
  if (uStyle > 0.5) {
    float sat = uStyle > 1.5 ? 1.28 : 1.2;
    float con = uStyle > 1.5 ? 1.14 : 1.1;
    float ml = luma(base);
    base = mix(vec3(ml), base, sat);
    base = (base - 0.5) * con + 0.5;
    base = clamp(base, 0.0, 1.0);
  }
  vec3 n = normalize(vN);
  vec3 ldir = normalize(-uKeyDir);
  vec3 v = normalize(uCamPos - vWorld);
  vec3 h = normalize(ldir + v);
  float ndl = dot(n, ldir);
  float ndv = max(dot(n, v), 0.0);
  float ndh = max(dot(n, h), 0.0);
  vec3 col;
  if (uStyle < 0.5) {
    // live：真人写实——柔和漫反射 + 暖色高光 + 轻边缘光
    float wrap = clamp((ndl + 0.35) / 1.35, 0.0, 1.0);
    float spec = pow(ndh, 36.0) * 0.16;
    float rim = pow(1.0 - ndv, 2.2) * 0.1;
    col = base * (0.42 + 0.64 * wrap)
      + vec3(0.95, 0.82, 0.72) * spec * (1.0 - 0.6 * uIsHair)
      + vec3(1.0) * rim * (1.0 - 0.35 * uIsCloth);
  } else if (uStyle < 1.5) {
    // model3d：全彩 PBR 游戏模型——清晰的三段明暗 + 硬高光 + 冷色边缘光
    float bandLow = smoothstep(0.02, 0.12, ndl);
    float bandHigh = smoothstep(0.58, 0.66, ndl);
    float shade = 0.5 + 0.28 * bandLow + 0.32 * bandHigh;
    float spec = pow(ndh, 48.0) * 0.55;
    float rim = pow(1.0 - ndv, 2.6) * (0.2 + 0.1 * bandLow);
    col = base * shade + vec3(1.0, 0.97, 0.92) * spec * (1.0 - 0.65 * uIsHair)
      + vec3(0.62, 0.74, 1.0) * rim * (1.0 - 0.3 * uIsCloth);
    col = col * 1.04 + 0.015;
  } else {
    // anime2d：赛璐璐硬色阶 + 冷阴影 + 硬高光 + 轮廓墨线（仍是同一 3D 几何）
    float band = ndl > 0.5 ? 1.06 : (ndl > 0.02 ? 0.9 : 0.7);
    vec3 lit = base * band;
    if (ndl <= 0.02) lit *= vec3(0.82, 0.86, 1.0);
    float spec = smoothstep(0.92, 0.96, ndh) * 0.35;
    float ink = smoothstep(0.62, 0.82, 1.0 - ndv);
    col = lit + vec3(1.0, 0.98, 0.92) * spec * (1.0 - 0.8 * uIsHair);
    col *= (1.0 - ink * 0.55);
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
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
    uOpacity: gl.getUniformLocation(prog, 'uOpacity'),
    uHasOpacity: gl.getUniformLocation(prog, 'uHasOpacity'),
    uIsHair: gl.getUniformLocation(prog, 'uIsHair'),
    uIsCloth: gl.getUniformLocation(prog, 'uIsCloth'),
    uIsSkin: gl.getUniformLocation(prog, 'uIsSkin'),
    uStyle: gl.getUniformLocation(prog, 'uStyle'),
  };
  const texCache = new Map();
  const buffers = new WeakMap();
  let state = { parts: [], textures: {}, opacityTextures: {}, weights: {}, tints: {}, height: 1.7, showHair: true, hairParts: null, style: 'live' };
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
      if (next && next.style !== undefined) state.style = normalizeActorStyle(next.style);
      for (const part of state.parts || []) if (part.morphs && part.morphs.length) refreshMorph(part);
    },
    setStyle(v) { state.style = normalizeActorStyle(v); },
    getStyle() { return normalizeActorStyle(state.style); },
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
      const eye = [0, hh * 0.56, hh * 1.95 * zoom];
      const proj = mat4Perspective((34 * Math.PI) / 180, aspect, 0.05, 50);
      const view = mat4LookAt(eye, [0, hh * 0.5, 0], [0, 1, 0]);
      const model = mat4Mul(mat4Scale(hh / 1.7), mat4RotY(rot));
      gl.useProgram(prog);
      gl.uniformMatrix4fv(loc.uProj, false, new Float32Array(proj));
      gl.uniformMatrix4fv(loc.uView, false, new Float32Array(view));
      gl.uniformMatrix4fv(loc.uModel, false, new Float32Array(model));
      gl.uniform3f(loc.uKeyDir, 0.45, 0.75, 0.55);
      gl.uniform3f(loc.uCamPos, eye[0], eye[1], eye[2]);
      gl.uniform1f(loc.uStyle, (ACTOR_STYLE_PROFILES[normalizeActorStyle(state.style)] || ACTOR_STYLE_PROFILES.live).index);
      gl.uniform1i(loc.uTex, 0);
      gl.uniform1i(loc.uOpacity, 1);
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
        gl.activeTexture(gl.TEXTURE0);
        if (tex && tex.ready) {
          gl.bindTexture(gl.TEXTURE_2D, tex.tex);
          gl.uniform1f(loc.uHasTex, 1);
        } else {
          gl.uniform1f(loc.uHasTex, 0);
        }
        // 头发/发卡透明贴图：vit_hair_opacity.jpg（单贴图 JPG 无 alpha，必须第二张遮罩）
        const opUrl = (state.opacityTextures || {})[part.material];
        const opTex = opUrl ? loadTexture(opUrl) : null;
        if (opTex && opTex.ready) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, opTex.tex);
          gl.uniform1f(loc.uHasOpacity, 1);
          gl.activeTexture(gl.TEXTURE0);
        } else {
          gl.uniform1f(loc.uHasOpacity, 0);
        }
        const group = actorMaterialGroup(part.material);
        const tintKey = actorMaterialTintKey(part.material);
        // 程序化新几何（发髻/马尾/半裙/连衣裙/首饰）自带颜色；旧材质继续走 actorSpec.colors 乘色
        const c = (Array.isArray(part.color) && part.color.length >= 3 && part.color.slice(0, 3).every((v) => Number.isFinite(Number(v))))
          ? part.color.slice(0, 3).map((v) => clamp01(Number(v)))
          : ((tintKey && state.tints && state.tints[tintKey]) ? hex(state.tints[tintKey], [1, 1, 1]) : [1, 1, 1]);
        gl.uniform4f(loc.uTint, c[0], c[1], c[2], 1);
        gl.uniform1f(loc.uIsHair, group === 'hair' || group === 'brow' ? 1 : 0);
        gl.uniform1f(loc.uIsCloth, group === 'cloth' || group === 'shoes' ? 1 : 0);
        gl.uniform1f(loc.uIsSkin, group === 'skin' ? 1 : 0);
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
