/**
 * @ninkch/dsh-infinite-canvas —— AI 演员 spec（参数化外观schema，0.22 开发线）
 *
 * AI 演员 = 着色写实向 3D 人（游戏演员模级别）。本模块是演员的数据底座：
 *   - actorSpec：体型（对齐 assets/director/engine.js 的 12 体型预设 + BODY_SHAPE_OF 参数域）
 *     + 肤色 + 五官形变参数 + 发型 + 服装（上装/下装/连衣裙/鞋 + 配色）+ 配饰（骨骼挂点）
 *   - 造型库：subject.styles[] = {id,name,specOverride}，同一演员换造型拍不同剧
 *   - 三风格出图模板：导出到角色时的 2D动画 / 3D建模 / 真人写实 prompt 模板（出片真实感
 *     由图像管线负责；3D 演员本体只保证一致性与预演）
 *
 * 纪律：本模块零依赖、纯函数；未知部件 id 一律回退默认（AI 编造不得渲染成神秘盒子）；
 * 数值一律 clamp 到参数域；上限截断（styles ≤12 / accessories ≤6）。
 */

/** 五官形变参数域（engine 侧 FACE_MORPHS 按同名键消费；-1..1，0=不动） */
export const ACTOR_FACE_PARAMS = {
  faceWidth: { min: -1, max: 1, def: 0 },   // 脸宽
  cheekbone: { min: -1, max: 1, def: 0 },   // 颧骨
  noseBridge: { min: -1, max: 1, def: 0 },  // 鼻梁
  eyeSpacing: { min: -1, max: 1, def: 0 },  // 眼距
  browBone: { min: -1, max: 1, def: 0 },    // 眉骨
  jawLine: { min: -1, max: 1, def: 0 },     // 下颌
};
// Director 的六个参数保持兼容。Petite 额外细分轮廓、眼鼻、口唇和耳廓。
export const HIGH_FACE_KEYS = [...Object.keys(ACTOR_FACE_PARAMS), 'faceLength', 'chin', 'chinWidth',
  'eyeSize', 'eyeTilt', 'noseWidth', 'noseLength', 'mouthWidth', 'lipFullness', 'forehead', 'earSize', 'cheekFullness'];

/** 体型预设 id（与 engine.js ACTOR_PRESETS 一一对应；此处只存 id，防跨模块耦合） */
export const ACTOR_PRESET_IDS = [
  'male_standard', 'female_standard', 'male_teen', 'female_teen',
  'male_child', 'female_child', 'male_slim', 'female_slim',
  'male_muscular', 'female_muscular', 'male_plump', 'female_plump',
];

/** 发型/服装部件 id 目录（engine 侧 Task A3 的程序化部件构建器按这些 id 提供） */
export const HAIR_IDS = ['short', 'bob', 'long', 'ponytail', 'bun', 'curly', 'undercut', 'medium'];
export const ACCESSORY_KINDS = ['earrings', 'necklace', 'glasses', 'crown'];
export const TOP_IDS = ['tee', 'shirt', 'jacket', 'blouse', 'coat'];
export const BOTTOM_IDS = ['pants', 'shorts', 'skirt', 'jeans'];
export const DRESS_IDS = ['dress_a', 'dress_b', 'dress_qipao'];
export const SHOES_IDS = ['sneakers', 'heels', 'boots'];

/** 体型微调参数域（包住 BODY_SHAPE_OF 各预设观测值的宽容域） */
export const BODY_SHAPE_DOMAIN = {
  bust: [0, 1.2], belly: [-0.1, 0.8], muscle: [0, 1], shoulder: [0.7, 1.4],
  hip: [0.7, 1.5], waist: [0.5, 1.5], chestFlat: [0, 0.2], head: [0.8, 1.5],
  legLength: [-1, 1], armLength: [-1, 1], torsoLength: [-1, 1], neck: [-1, 1],
  thigh: [-1, 1], calf: [-1, 1], arm: [-1, 1],
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** 默认演员 spec（部件 id 与 A3 目录一一对应） */
export const EMPTY_ACTOR_SPEC = {
  body: { preset: 'female_standard', shape: {} },
  skin: { tone: '#c8956c', seed: 1 },
  face: {},
  hair: { style: 'short', color: '#2b2118' },
  outfit: {
    top: 'tee', bottom: 'pants', shoes: 'sneakers',
    colorway: { top: '#3a4a5a', bottom: '#22262b', shoes: '#d8d4c8' },
  },
  accessories: [],
};

const HAIR_ZH = { short: '短发', bob: '波波头', long: '长发', ponytail: '马尾', bun: '盘发', curly: '卷发', undercut: '铲青', medium: '中发' };
const TOP_ZH = { tee: 'T恤', shirt: '衬衫', jacket: '夹克', blouse: '罩衫', coat: '大衣' };
const BOTTOM_ZH = { pants: '长裤', shorts: '短裤', skirt: '半裙', jeans: '牛仔裤' };
const DRESS_ZH = { dress_a: '连衣裙', dress_b: '长裙', dress_qipao: '旗袍' };
const SHOES_ZH = { sneakers: '运动鞋', heels: '高跟鞋', boots: '靴子' };
const PRESET_ZH = {
  male_standard: '男性·标准', female_standard: '女性·标准', male_teen: '少年', female_teen: '少女',
  male_child: '男童', female_child: '女童', male_slim: '男性·瘦削', female_slim: '女性·纤瘦',
  male_muscular: '硬汉', female_muscular: '女性·健美', male_plump: '男性·丰腴', female_plump: '女性·丰腴',
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : (Number.isFinite(def) ? def : 0));
const hexOr = (v, fallback) => (typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim().toLowerCase() : fallback);

/** 旧安装包 / 旧数据的 high 基底映射到当前内置模型；新增内置模型时只改这张表。 */
const ACTOR_BASE_ALIASES = { 'high:petite': 'high:dsh-cast-01' };

/** 结构级校验（归一化之前的守门：类型错了直接拒，数值问题交给 normalize；段落允许缺省——草稿可部分填写） */
export function validateActorSpec(spec) {
  const errors = [];
  if (!isObj(spec)) { errors.push('spec 必须是对象'); return { ok: false, errors }; }
  for (const k of ['body', 'hair', 'outfit']) {
    if (spec[k] !== undefined && !isObj(spec[k])) errors.push('spec.' + k + ' 必须是对象');
  }
  for (const k of ['skin', 'face']) {
    if (spec[k] !== undefined && !isObj(spec[k])) errors.push('spec.' + k + ' 必须是对象');
  }
  if (spec.accessories !== undefined && !Array.isArray(spec.accessories)) errors.push('spec.accessories 必须是数组');
  if (spec.styles !== undefined && !Array.isArray(spec.styles)) errors.push('spec.styles 必须是数组');
  return errors.length ? { ok: false, errors } : { ok: true, spec };
}

const clampFace = (face) => {
  const out = {};
  for (const k of HIGH_FACE_KEYS) {
    if (face && face[k] !== undefined) out[k] = clamp(face[k], -1, 1, 0);
  }
  return out;
};

function unitFields(raw, names) {
  const out = {};
  for (const key of names) if (raw[key] != null && Number.isFinite(+raw[key])) out[key] = clamp(raw[key], 0, 1);
  return out;
}
const SKIN_FIELDS = ['maturity', 'stubble', 'blush', 'lipTint'];
const GROOM_FIELDS = ['length', 'volume', 'curl', 'part', 'bangs', 'density', 'streak'];
const CUT_FIELDS = ['length', 'flare', 'waist', 'pleats', 'sleeve', 'roughness'];
function groomFields(raw) {
  const g = unitFields(raw, GROOM_FIELDS);
  if (raw.seed != null) g.seed = Math.round(clamp(raw.seed, 1, 999, 1));
  if (hexOr(raw.highlight)) g.highlight = hexOr(raw.highlight);
  if (Array.isArray(raw.locks)) g.locks = raw.locks.slice(0, 12).filter(isObj).map((lock) => ({
    azimuth: clamp(lock.azimuth, -Math.PI, Math.PI), ...unitFields(lock, ['length', 'curl', 'sweep']),
    ...(hexOr(lock.tint) ? { tint: hexOr(lock.tint) } : {}),
  }));
  return g;
}
const cutFields = (raw) => ({
  ...unitFields(raw, CUT_FIELDS),
  ...(['lapel','bomber','sport'].includes(raw.collar) ? { collar: raw.collar } : {}),
});
// Omitted fields inherit the base look. A null value explicitly resets a slider.
function withResets(values, raw, keys) {
  for (const key of keys) if (raw[key] === null) values[key] = null;
  return values;
}

const normColorway = (cw, fallback) => ({
  top: hexOr(cw && cw.top, fallback.top),
  bottom: hexOr(cw && cw.bottom, fallback.bottom),
  shoes: hexOr(cw && cw.shoes, fallback.shoes),
});

/** 配饰：程序化首饰描述符 {kind,color,gem,size}；旧 {partId,attach:{to,bone,offset,rotY,scale}} 继续兼容。
 *  kind 非法 → 返回 null（由调用方丢弃，不落成挂错骨骼的神秘对象）。 */
const normAccessory = (a, i) => {
  if (a && typeof a === 'object' && a.kind !== undefined) {
    if (!ACCESSORY_KINDS.includes(a.kind)) return null;
    return {
      kind: a.kind,
      color: hexOr(a.color, '#e8c36a'),
      gem: hexOr(a.gem, '#6fd6ff'),
      size: Number.isFinite(+a.size) ? clamp(+a.size, 0.6, 1.6, 1) : 1,
      ...unitFields(a, ['length']),
    };
  }
  const at = isObj(a.attach) ? a.attach : {};
  const off = Array.isArray(at.offset) && at.offset.length === 3 && at.offset.every(Number.isFinite)
    ? at.offset.map(Number) : [0, 0, 0];
  return {
    partId: String(a.partId || ('acc' + i)),
    attach: {
      to: typeof at.to === 'string' && at.to ? at.to : 'c1',
      bone: typeof at.bone === 'string' && at.bone ? at.bone : 'Head',
      offset: off,
      rotY: Number.isFinite(+at.rotY) ? +at.rotY : 0,
      scale: Number.isFinite(+at.scale) && +at.scale > 0 ? +at.scale : 1,
    },
  };
};

/**
 * 造型覆盖（部分字段）：只做类型/域校验，绝不补默认值——应用时按字段浅合并 base，
 * 否则「只换上衣」会把发型/下装/鞋/配色一起重置成默认（评审 C#6）。
 */
export function sanitizeStyleOverride(ov) {
  const out = {};
  if (!isObj(ov)) return out;
  if (isObj(ov.face)) out.face = clampFace(ov.face);
  if (isObj(ov.skin)) out.skin = unitFields(ov.skin, SKIN_FIELDS);
  if (isObj(ov.body)) {
    const body = {};
    if (ACTOR_PRESET_IDS.includes(ov.body.preset)) body.preset = ov.body.preset;
    if (ov.body.shape === null) body.shape = null;
    if (isObj(ov.body.shape)) body.shape = withResets(normalizeActorSpec({ body: ov.body }).body.shape, ov.body.shape, Object.keys(BODY_SHAPE_DOMAIN));
    if (Object.keys(body).length) out.body = body;
  }
  if (isObj(ov.hair)) {
    const h = {};
    if (HAIR_IDS.includes(ov.hair.style)) h.style = ov.hair.style;
    if (ov.hair.groom === null) h.groom = null;
    if (isObj(ov.hair.groom)) h.groom = withResets(groomFields(ov.hair.groom), ov.hair.groom, [...GROOM_FIELDS, 'seed', 'highlight', 'locks']);
    if (typeof ov.hair.color === 'string' && HEX_RE.test(ov.hair.color.trim())) h.color = ov.hair.color.trim().toLowerCase();
    if (Object.keys(h).length) out.hair = h;
  }
  if (isObj(ov.outfit)) {
    const o = {};
    if (ov.outfit.cut === null) o.cut = null;
    if (isObj(ov.outfit.cut)) o.cut = withResets(cutFields(ov.outfit.cut), ov.outfit.cut, [...CUT_FIELDS, 'collar']);
    if (ov.outfit.dress === null) o.dress = null;
    for (const key of ['top', 'bottom', 'shoes']) if (ov.outfit[key] === 'original') o[key] = 'original';
    if (TOP_IDS.includes(ov.outfit.top)) o.top = ov.outfit.top;
    if (BOTTOM_IDS.includes(ov.outfit.bottom)) o.bottom = ov.outfit.bottom;
    if (DRESS_IDS.includes(ov.outfit.dress)) o.dress = ov.outfit.dress;
    if (SHOES_IDS.includes(ov.outfit.shoes)) o.shoes = ov.outfit.shoes;
    if (isObj(ov.outfit.colorway)) {
      const cw = {};
      for (const k of ['top', 'bottom', 'shoes']) if (typeof ov.outfit.colorway[k] === 'string' && HEX_RE.test(ov.outfit.colorway[k].trim())) cw[k] = ov.outfit.colorway[k].trim().toLowerCase();
      if (Object.keys(cw).length) o.colorway = cw;
    }
    if (Object.keys(o).length) out.outfit = o;
  }
  if (Array.isArray(ov.accessories)) out.accessories = ov.accessories.filter(isObj).slice(0, 6).map(normAccessory).filter(Boolean);
  // v2 造型覆盖（部分字段）
  if (typeof ov.base === 'string' && ov.base.trim()) {
    const base = ov.base.trim().slice(0, 40);
    out.base = ACTOR_BASE_ALIASES[base] || base;
  }
  if (Number.isFinite(+ov.height) && +ov.height > 0) out.height = clamp(ov.height, 1.2, 2.1, 1.78);
  if (typeof ov.showHair === 'boolean') out.showHair = ov.showHair;
  if (isObj(ov.morphs)) {
    const mo = {};
    for (const k of Object.keys(ov.morphs).slice(0, 128)) { const w = Number(ov.morphs[k]); if (Number.isFinite(w) && w >= 0) mo[k.slice(0, 64)] = Math.min(1, w); }
    if (Object.keys(mo).length) out.morphs = mo;
  }
  if (isObj(ov.colors)) {
    const co = {};
    for (const k of ['skin', 'hair', 'top', 'bottom', 'shoes']) if (ov.colors[k] && HEX_RE.test(String(ov.colors[k]).trim())) co[k] = String(ov.colors[k]).trim().toLowerCase();
    if (Object.keys(co).length) out.colors = co;
  }
  return out;
}
/** 造型条目：{id, name, specOverride(部分字段)} */
const normStyle = (s, i) => ({
  id: typeof s.id === 'string' && s.id ? s.id : ('style_' + (i + 1)),
  name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 60) : ('造型' + (i + 1)),
  specOverride: sanitizeStyleOverride(s.specOverride),
});

/** 归一化：未知 id 回退默认、数值 clamp、未知键丢弃、上限截断——AI 编造在这里被拦截 */
export function normalizeActorSpec(spec) {
  const d = JSON.parse(JSON.stringify(EMPTY_ACTOR_SPEC));
  if (!isObj(spec)) return d;
  // ── v2：真实角色基底（ActorKit，0.22）──
  if (typeof spec.base === 'string' && spec.base.trim()) {
    const base = spec.base.trim().slice(0, 40);
    d.base = ACTOR_BASE_ALIASES[base] || base;
    d.height = Number.isFinite(+spec.height) && +spec.height > 0 ? clamp(spec.height, 1.2, 2.1, 1.78) : 1.78;
    d.showHair = spec.showHair !== false;
    d.morphs = {};
    if (isObj(spec.morphs)) {
      let n = 0;
      for (const k of Object.keys(spec.morphs)) {
        if (n >= 128) break;
        if (typeof k !== 'string' || !k) continue;
        const w = Number(spec.morphs[k]);
        if (!Number.isFinite(w) || w <= 0) continue;
        d.morphs[k.slice(0, 64)] = Math.min(1, w);
        n++;
      }
    }
    const cw = spec.outfit && spec.outfit.colorway;
    const CD = { skin: hexOr(spec.skin?.tone, '#ffffff'), hair: hexOr(spec.hair?.color, '#ffffff'),
      top: hexOr(cw?.top, '#ffffff'), bottom: hexOr(cw?.bottom, '#ffffff'), shoes: hexOr(cw?.shoes, '#ffffff') };
    d.colors = CD;
    if (isObj(spec.colors)) for (const k of Object.keys(CD)) d.colors[k] = hexOr(spec.colors[k], CD[k]);
  }
  // body（legacy）
  if (isObj(spec.body)) {
    if (typeof spec.body.preset === 'string' && ACTOR_PRESET_IDS.includes(spec.body.preset)) d.body.preset = spec.body.preset;
    if (Number.isFinite(+spec.body.h) && +spec.body.h > 0) d.body.h = clamp(spec.body.h, 1.0, 2.2, 0);
    if (isObj(spec.body.shape)) {
      for (const k of Object.keys(BODY_SHAPE_DOMAIN)) {
        if (spec.body.shape[k] != null && Number.isFinite(+spec.body.shape[k])) {
          const [lo, hi] = BODY_SHAPE_DOMAIN[k];
          d.body.shape[k] = Math.round(clamp(spec.body.shape[k], lo, hi, 0) * 1000) / 1000;
        }
      }
    }
  }
  // skin
  if (isObj(spec.skin)) {
    Object.assign(d.skin, unitFields(spec.skin, SKIN_FIELDS));
    d.skin.tone = hexOr(spec.skin.tone, d.skin.tone);
    d.skin.seed = Number.isFinite(+spec.skin.seed) && +spec.skin.seed >= 1 ? Math.floor(+spec.skin.seed) : 1;
  }
  // face
  if (isObj(spec.face)) d.face = clampFace(spec.face);
  // hair
  if (isObj(spec.hair)) {
    if (isObj(spec.hair.groom)) d.hair.groom = groomFields(spec.hair.groom);
    if (HAIR_IDS.includes(spec.hair.style)) d.hair.style = spec.hair.style;
    d.hair.color = hexOr(spec.hair.color, d.hair.color);
  }
  // outfit（dress 可选；给了 dress 时 bottom 保留但引擎侧渲染忽略 bottom）
  if (isObj(spec.outfit)) {
    if (isObj(spec.outfit.cut)) d.outfit.cut = cutFields(spec.outfit.cut);
    for (const key of ['top', 'bottom', 'shoes']) if (spec.outfit[key] === 'original') d.outfit[key] = 'original';
    if (TOP_IDS.includes(spec.outfit.top)) d.outfit.top = spec.outfit.top;
    if (BOTTOM_IDS.includes(spec.outfit.bottom)) d.outfit.bottom = spec.outfit.bottom;
    if (SHOES_IDS.includes(spec.outfit.shoes)) d.outfit.shoes = spec.outfit.shoes;
    if (DRESS_IDS.includes(spec.outfit.dress)) d.outfit.dress = spec.outfit.dress;
    d.outfit.colorway = normColorway(spec.outfit.colorway, d.outfit.colorway);
  }
  // accessories / styles（截断上限）
  if (Array.isArray(spec.accessories)) d.accessories = spec.accessories.filter(isObj).slice(0, 6).map(normAccessory).filter(Boolean);
  if (Array.isArray(spec.styles)) d.styles = spec.styles.filter(isObj).slice(0, 12).map(normStyle);
  return d;
}

/** 局部造型覆盖，保留其余部位与配色。客户端的同名函数由回归测试比对。 */
export function mergeActorOverride(base, ov) {
  const out = JSON.parse(JSON.stringify(base || {}));
  const o = ov || {};
  for (const k of ['base', 'height', 'showHair', 'accessories']) if (o[k] !== undefined) out[k] = JSON.parse(JSON.stringify(o[k]));
  for (const k of ['body', 'skin', 'hair', 'outfit', 'face', 'morphs', 'colors']) {
    if (!o[k]) continue;
    const prev = out[k] || {};
    out[k] = { ...prev, ...o[k] };
    const changedPreset = k === 'body' && o.body.preset && o.body.preset !== prev.preset;
    if (changedPreset) out.body.shape = {};
    for (const key of ['shape', 'groom', 'cut', 'colorway']) {
      if (o[k][key] === null) { out[k][key] = {}; continue; }
      if (!o[k][key]) continue;
      const merged = { ...(key === 'shape' && changedPreset ? {} : prev[key]), ...o[k][key] };
      for (const field of Object.keys(merged)) if (merged[field] === null) delete merged[field];
      out[k][key] = merged;
    }
  }
  if (out.outfit?.dress === null) delete out.outfit.dress;
  if (out.colors) {
    if (o.hair?.color && !o.colors?.hair) out.colors.hair = o.hair.color;
    for (const k of ['top', 'bottom', 'shoes']) if (o.outfit?.colorway?.[k] && !o.colors?.[k]) out.colors[k] = o.outfit.colorway[k];
  }
  return out;
}

/** 导出到角色时的三风格出图模板（成片真实感由图像管线负责，模板只管风格锚定） */
export const EXPORT_STYLE_PRESETS = {
  anime2d: {
    id: 'anime2d', labelZh: '2D 动画风格', labelEn: '2D Anime', anchor: '2D动画风格',
    promptZh: '以 2D 动画风格呈现角色：{actorDesc}。赛璐璐上色、干净线稿、动画截图质感、全身立绘、高一致性。',
    promptEn: 'Render the character in 2D anime style: {actorDesc}. Cel shading, clean lineart, anime screenshot quality, full-body, high consistency.',
  },
  model3d: {
    id: 'model3d', labelZh: '3D 建模风格', labelEn: '3D Model', anchor: '3D建模风格',
    promptZh: '以 3D 建模渲染风格呈现角色：{actorDesc}。PBR 材质、棚拍三点光、次时代游戏角色立绘质感、全身立绘。',
    promptEn: 'Render the character in 3D model style: {actorDesc}. PBR materials, studio three-point lighting, AAA game character render, full-body.',
  },
  live: {
    id: 'live', labelZh: '真人写实风格', labelEn: 'Live Action', anchor: '真人写实',
    promptZh: '以真人写实风格呈现角色：{actorDesc}。写实摄影质感、自然皮肤纹理、电影感打光、85mm 人像镜头、全身照。',
    promptEn: 'Render the character in photorealistic live-action style: {actorDesc}. Photographic realism, natural skin texture, cinematic lighting, 85mm portrait, full-body.',
  },
};

/** 中文一句话摘要（工具输出/日志用）：体型 + 发型 + 服装（dress 优先于 bottom） */
export function describeActorSpec(spec) {
  const n = normalizeActorSpec(spec);
  if (n.base) {
    const parts = [];
    parts.push((Number(n.height) > 0 ? Number(n.height).toFixed(2) + 'm' : '1.78m') + ' 身高');
    const tintZh = (h) => (String(h || '').toLowerCase() === '#ffffff' || !h ? '原色' : h);
    const cs = n.colors || {};
    parts.push('肤色 ' + tintZh(cs.skin));
    if (n.base.startsWith('high:')) {
      const { hair, outfit } = n;
      parts.push((PRESET_ZH[n.body.preset] || '标准') + '体型');
      if (n.showHair) parts.push(tintZh(cs.hair) + ' ' + HAIR_ZH[hair.style]);
      if (outfit.dress) parts.push(tintZh(cs.top) + ' ' + DRESS_ZH[outfit.dress]);
      else parts.push(tintZh(cs.top) + ' ' + (TOP_ZH[outfit.top] || '原款上装'), tintZh(cs.bottom) + ' ' + (BOTTOM_ZH[outfit.bottom] || '原款下装'));
      parts.push(tintZh(cs.shoes) + ' ' + (SHOES_ZH[outfit.shoes] || '原款鞋'));
      const jewelry = { earrings: '耳环', necklace: '项链', glasses: '眼镜', crown: '头冠' };
      for (const a of n.accessories) if (jewelry[a.kind]) parts.push(jewelry[a.kind]);
    } else {
      parts.push('发色 ' + tintZh(cs.hair) + (n.showHair === false ? '（隐藏发型）' : ''));
      parts.push('上装 ' + tintZh(cs.top));
    }
    const active = Object.keys(n.morphs || {}).filter((k) => Number(n.morphs[k]) > 0);
    if (active.length) parts.push('表情/五官 ' + active.slice(0, 3).join('/') + (active.length > 3 ? '…' : ''));
    return parts.join('，');
  }
  const parts = [];
  parts.push((PRESET_ZH[n.body.preset] || n.body.preset) + '体型');
  if (n.face && Object.keys(n.face).length) parts.push('五官微调');
  parts.push(HAIR_ZH[n.hair.style] || n.hair.style);
  if (n.outfit.dress) parts.push(DRESS_ZH[n.outfit.dress] || n.outfit.dress);
  else parts.push([TOP_ZH[n.outfit.top], BOTTOM_ZH[n.outfit.bottom]].filter(Boolean).join('+'));
  parts.push(SHOES_ZH[n.outfit.shoes] || n.outfit.shoes);
  if (n.accessories.length) parts.push(n.accessories.length + ' 件配饰');
  return parts.join('，');
}
