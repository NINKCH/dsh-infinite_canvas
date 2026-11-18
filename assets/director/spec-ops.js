/**
 * 3D-BOX 文档差分编辑协议（纯函数，无依赖）。
 *
 * 目的：AI 改景不再返回整份 spec（一改就重写全场、失败只能整体回滚），
 * 而是返回一组原子操作：
 *   { section: 'characters', name: '男主', path: ['pos'], op: 'replace', value: [1,0,2] }
 *   { section: 'props', path: ['-'], op: 'add', value: { name: '桌子', preset: 'box', ... } }
 *   { section: 'cameras', index: 0, path: ['fov'], op: 'replace', value: 35 }
 *
 * 约束（与当前 spec 结构对齐）：
 *   - 只能改白名单 section；数组 section 用 index 或 name 定位；
 *   - path 支持对象键与数组下标，'-' 表示追加；
 *   - add 不得覆盖已有键，replace/remove 必须命中已有路径；
 *   - 任何一条非法整批不生效（调用方拿到异常后重试）；
 *   - 单次 100 条操作、500 KB 上限，防止模型灌爆文档。
 */

export const SPEC_SECTIONS = ['title', 'duration', 'env', 'style', 'models', 'characters', 'props', 'cameras', 'shots', 'shot', 'lights', 'fog', 'dof'];
const ARRAY_SECTIONS = new Set(['models', 'characters', 'props', 'cameras', 'shots']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OPS = 100;
const MAX_BYTES = 500000;

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function bytesOf(value) {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength; } catch { return Infinity; }
}

function guardKey(key) {
  const k = String(key);
  if (FORBIDDEN_KEYS.has(k)) throw new Error('路径不允许访问原型字段：' + k);
  return k;
}

function readAt(root, path) {
  let cur = root;
  for (const raw of path) {
    const key = guardKey(raw);
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, key)) {
      throw new Error('路径不存在：' + path.join('.'));
    }
    cur = cur[key];
  }
  return cur;
}

function applyPath(root, path, op, value) {
  if (!Array.isArray(path)) throw new Error('path 必须是数组');
  if (!path.length) {
    if (op !== 'replace') throw new Error('整段替换才允许空 path（op=replace）');
    if (root === null || typeof root !== 'object') throw new Error('空 path 只能替换对象');
    for (const key of Object.keys(root)) delete root[key];
    Object.assign(root, clone(value) || {});
    return;
  }
  const parentPath = path.slice(0, -1);
  const parent = readAt(root, parentPath);
  const rawKey = path[path.length - 1];
  const key = guardKey(rawKey);
  if (parent === null || typeof parent !== 'object') throw new Error('路径父级不是对象：' + parentPath.join('.'));

  if (Array.isArray(parent)) {
    let index;
    if (key === '-') {
      if (op !== 'add') throw new Error('"-" 只用于 add 追加');
      index = parent.length;
    } else {
      if (!/^(0|[1-9]\d*)$/.test(key)) throw new Error('数组下标非法：' + key);
      index = Number(key);
    }
    if (op === 'add') {
      if (index < 0 || index > parent.length) throw new Error('数组追加位置越界：' + [...parentPath, key].join('.'));
      parent.splice(index, 0, clone(value));
      return;
    }
    if (index < 0 || index >= parent.length) throw new Error('数组下标越界：' + [...parentPath, key].join('.'));
    if (op === 'remove') { parent.splice(index, 1); return; }
    if (op !== 'replace') throw new Error('未知操作：' + op);
    parent[index] = clone(value);
    return;
  }

  const exists = Object.prototype.hasOwnProperty.call(parent, key);
  if (op === 'add') {
    if (exists) throw new Error('字段已存在，请用 replace：' + [...parentPath, key].join('.'));
    parent[key] = clone(value);
    return;
  }
  if (!exists) throw new Error('字段不存在：' + [...parentPath, key].join('.'));
  if (op === 'remove') { delete parent[key]; return; }
  if (op !== 'replace') throw new Error('未知操作：' + op);
  parent[key] = clone(value);
}

function findIndexByName(list, name) {
  const target = String(name);
  return list.findIndex((item) => item && typeof item === 'object'
    && (String(item.name || '') === target || String(item.assetId || '') === target || String(item.title || '') === target));
}

function applyOne(draft, op) {
  if (!op || typeof op !== 'object') throw new Error('操作必须是对象');
  const section = String(op.section || '');
  if (!SPEC_SECTIONS.includes(section)) throw new Error('不支持的 section：' + section);
  const kind = String(op.op || '');
  if (!['add', 'replace', 'remove'].includes(kind)) throw new Error('不支持的操作：' + kind);
  if (kind !== 'remove' && !Object.prototype.hasOwnProperty.call(op, 'value')) throw new Error(kind + ' 缺少 value');
  const path = Array.isArray(op.path) ? op.path : [];
  const value = clone(op.value);

  if (ARRAY_SECTIONS.has(section)) {
    if (!Array.isArray(draft[section])) {
      if (kind !== 'add') throw new Error(section + ' 不是数组，无法编辑');
      draft[section] = [];
    }
    const list = draft[section];
    let index = -1;
    let rest = path;
    if (Number.isInteger(op.index)) {
      index = op.index;
    } else if (op.name !== undefined) {
      index = findIndexByName(list, op.name);
      if (index < 0) throw new Error(section + ' 中找不到：' + op.name);
    } else if (kind === 'add') {
      // 顶层追加：path 为空或 ['-']
      if (!path.length || (path.length === 1 && String(path[0]) === '-')) {
        index = list.length;
        rest = [];
      } else {
        throw new Error(section + ' 新增必须用 index/name，或 path ["-"] 追加');
      }
    } else {
      throw new Error(section + ' 编辑必须提供 index 或 name');
    }
    if (index < -1 || index > list.length) throw new Error(section + ' 下标越界：' + index);
    if (kind === 'add') {
      // 顶层新增：index 可在 0..length 之间插入；path 为空即整项插入
      if (!rest.length) { list.splice(index, 0, value); return; }
      if (index >= list.length) throw new Error(section + ' 下标越界：' + index);
      const item = list[index];
      if (!item || typeof item !== 'object') throw new Error(section + ' 目标不是对象');
      applyPath(item, rest, kind, value);
      return;
    }
    if (index < 0 || index >= list.length) throw new Error(section + ' 下标越界：' + index);
    if (!rest.length && kind === 'remove') { list.splice(index, 1); return; }
    const item = list[index];
    if (!item || typeof item !== 'object') throw new Error(section + ' 目标不是对象');
    applyPath(item, rest, kind, value);
    return;
  }

  if (kind === 'add' && !draft[section]) draft[section] = {};
  if (!draft[section] || typeof draft[section] !== 'object' || Array.isArray(draft[section])) {
    throw new Error(section + ' 不是对象，无法编辑');
  }
  applyPath(draft[section], path, kind, value);
}

const SECTION_LIMITS = { models: 80, characters: 40, props: 80, cameras: 24, shots: 60, lights: 24 };

/** 结构校验（不依赖引擎）：范围 / 类型 / 数量。返回人类可读错误数组。 */
export function validateSpecDocument(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return ['spec 必须是对象'];
  const duration = Number(spec.duration);
  if (spec.duration !== undefined && (!Number.isFinite(duration) || duration < 0.5 || duration > 300)) errors.push('duration 必须在 0.5～300 秒');
  for (const key of ['models', 'characters', 'props', 'cameras', 'shots', 'lights']) {
    const value = spec[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) { errors.push(key + ' 必须是数组'); continue; }
    const limit = SECTION_LIMITS[key];
    if (limit && value.length > limit) errors.push(key + ' 最多 ' + limit + ' 项（当前 ' + value.length + '）');
    value.forEach((item, i) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) errors.push(key + '[' + i + '] 必须是对象');
    });
  }
  for (const key of ['env', 'style', 'shot', 'fog', 'dof']) {
    const value = spec[key];
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) errors.push(key + ' 必须是对象');
  }
  if (!Array.isArray(spec.cameras) || !spec.cameras.length) errors.push('至少需要一个机位（cameras）');
  if (!Array.isArray(spec.shots) || !spec.shots.length) errors.push('至少需要一个分镜（shots）');
  if (Array.isArray(spec.shots)) {
    const durationValue = Number.isFinite(duration) ? duration : 0;
    spec.shots.forEach((shot, i) => {
      if (!shot || typeof shot !== 'object') return;
      const start = Number(shot.start);
      const end = Number(shot.end);
      if (!Number.isFinite(start) || start < 0) errors.push('shots[' + i + '].start 必须 ≥ 0');
      if (!Number.isFinite(end) || end <= start) errors.push('shots[' + i + '].end 必须大于 start');
      if (Number.isFinite(end) && durationValue && end > durationValue + 1e-6) errors.push('shots[' + i + '].end 不能超过 duration');
    });
  }
  return errors;
}

/** 结构化摘要：给模型看“有什么”，不塞整份 JSON。 */
export function specSummary(spec) {
  const s = (spec && typeof spec === 'object') ? spec : {};
  const names = (list) => (Array.isArray(list) ? list.map((x) => String((x && (x.name || x.assetId || x.title)) || '')).filter(Boolean) : []);
  return {
    title: String(s.title || ''),
    duration: Number(s.duration) || 0,
    counts: {
      models: Array.isArray(s.models) ? s.models.length : 0,
      characters: Array.isArray(s.characters) ? s.characters.length : 0,
      props: Array.isArray(s.props) ? s.props.length : 0,
      cameras: Array.isArray(s.cameras) ? s.cameras.length : 0,
      shots: Array.isArray(s.shots) ? s.shots.length : 0,
    },
    names: {
      models: names(s.models),
      characters: names(s.characters),
      props: names(s.props),
      cameras: names(s.cameras),
    },
    shots: Array.isArray(s.shots)
      ? s.shots.map((x) => ({ camera: String((x && x.camera) || ''), start: Number(x && x.start) || 0, end: Number(x && x.end) || 0 }))
      : [],
  };
}

const SCHEMA_HINTS = {
  title: 'string',
  duration: 'number, seconds, 0.5–300',
  env: '{ preset?: "studio"|"daylight"|"night", bg?: "#rrggbb", ground?: "#rrggbb", grid?: boolean, tonemap?: "agx"|"linear"|"aces", exposure?: number, sky?: object, fog?: { color, near, far } }',
  style: 'string',
  models: '[{ assetId: string, name?: string, pos: [x,y,z], rotY?: number, h?: number, scale?: [x,y,z], color?: string }]',
  characters: '[{ name: string, pos: [x,y,z], rotY?: number, pose?: string, color?: string, path?: [[x,z],...], pathFace?: boolean, locomotion?: object, keys?: [{t,pos?,rotY?}], poseAnim?: [{t,pose}], poseKeys?: [{t,bonePose}], clips?: object[], loop?: boolean }]',
  props: '[{ name: string, preset?: string, pos: [x,y,z], scale?: [x,y,z], color?: string, rotY?: number, rx?: number, rz?: number, parts?: object[], array?: {count,offset,rotY?}, mirror?: "x"|"z"|"xz", scatter?: {count,radius,seed?}, attach?: {to,bone,offset,rotY?} }]',
  cameras: '[{ name: string, pos: [x,y,z], target: [x,y,z], fov: number, keys?: [{t,pos,target,fov,ease}] }]',
  shots: '[{ camera: string, start: number, end: number, label?: string }]',
  shot: '{ duration: number, cameraMove?: string }',
  lights: '[{ type: "ambient"|"directional"|"point"|"spot"|"hemisphere", color: string, intensity: number, position?: [x,y,z], target?: [x,y,z] }]',
  fog: '{ color?: string, near?: number, far?: number }',
  dof: '{ enabled?: boolean, focus?: number, aperture?: number }',
};
const MAX_READS = 12;
const MAX_READ_BYTES = 20000;
const labelOf = (x) => String((x && (x.name || x.assetId || x.label || x.id || x.title)) || '');

export function specSchemaHint(section) {
  const key = String(section || '');
  if (!SPEC_SECTIONS.includes(key)) throw new Error('不支持 schema：' + key);
  return SCHEMA_HINTS[key] || 'object';
}

/**
 * 差分读取：模型先按 section/index|name/path 取局部值，再决定怎么改。
 * 单轮最多 12 项 / 20 KB；每项失败只影响自己，不抛整轮异常。
 * @returns {{ results: Array<{ok:boolean, section?:string, index?:number, value?:any, error?:string}> }}
 */
export function readSpecSlices(spec, reads) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { results: [{ ok: false, error: '当前 spec 不可读' }] };
  if (!Array.isArray(reads)) return { results: [{ ok: false, error: 'read 必须是数组' }] };
  if (!reads.length) return { results: [] };
  if (reads.length > MAX_READS) return { results: [{ ok: false, error: '单轮最多 ' + MAX_READS + ' 项读取' }] };
  const results = [];
  let total = 0;
  const push = (item) => {
    const size = bytesOf(item);
    if (total + size > MAX_READ_BYTES) {
      results.push({ ok: false, section: item.section || null, error: '本轮读取超过 20 KB，请缩小 path 或分轮读取' });
      total = MAX_READ_BYTES + 1;
      return;
    }
    total += size;
    results.push(item);
  };
  for (const req of reads) {
    try {
      if (!req || typeof req !== 'object' || Array.isArray(req)) throw new Error('读取项必须是对象');
      if (req.schema !== undefined) {
        const section = String(req.schema);
        push({ ok: true, schema: section, value: specSchemaHint(section) });
        continue;
      }
      const section = String(req.section || '');
      if (!SPEC_SECTIONS.includes(section)) throw new Error('不支持的 section：' + section);
      const value = spec[section];
      if (ARRAY_SECTIONS.has(section)) {
        if (!Array.isArray(value)) throw new Error(section + ' 不是数组');
        if (Number.isInteger(req.index) || req.name !== undefined) {
          const index = Number.isInteger(req.index) ? req.index : findIndexByName(value, req.name);
          if (index < 0 || index >= value.length) throw new Error(section + ' 找不到目标' + (req.name !== undefined ? '：' + req.name : '：' + req.index));
          const item = Array.isArray(req.path) ? readAt(value[index], req.path) : value[index];
          push({ ok: true, section, index, value: item });
        } else {
          push({ ok: true, section, value: { count: value.length, names: value.map(labelOf).filter(Boolean) } });
        }
      } else {
        const item = Array.isArray(req.path) ? readAt(value, req.path) : value;
        push({ ok: true, section, value: item === undefined ? null : item });
      }
    } catch (e) {
      results.push({ ok: false, error: String((e && e.message) || e) });
    }
  }
  return { results };
}

/**
 * 原子应用一组操作：全部成功才返回新 spec；任何一条失败抛错（原 spec 不被修改）。
 * @returns {{ spec: object, applied: number, summary: object }}
 */
export function applySpecOperations(spec, operations) {
  if (!Array.isArray(operations)) throw new Error('operations 必须是数组');
  if (!operations.length) throw new Error('operations 不能为空');
  if (operations.length > MAX_OPS) throw new Error('单次最多 ' + MAX_OPS + ' 条操作');
  if (bytesOf(operations) > MAX_BYTES) throw new Error('操作参数超过 500 KB，请精简');
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('当前 spec 不可编辑');
  const draft = clone(spec);
  operations.forEach((op) => applyOne(draft, op));
  if (bytesOf(draft) > MAX_BYTES) throw new Error('编辑后的文档超过 500 KB，请精简');
  const errors = validateSpecDocument(draft);
  if (errors.length) throw new Error(errors.slice(0, 8).join('\n'));
  return { spec: draft, applied: operations.length, summary: specSummary(draft) };
}
