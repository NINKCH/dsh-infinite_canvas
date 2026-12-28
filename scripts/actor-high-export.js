// Preserve the game rig, sparse ARKit targets, UV transforms and the original
// compressed images. Re-encoding every morph as dense floats is costly for Petite.
import { restAttributes } from './actor-high-expression.js';
const aligned = n => Math.ceil(n / 4) * 4;
const asU8 = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
export function inspectHighGlb(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 32 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== buffer.byteLength || view.getUint32(16, true) !== 0x4e4f534a) throw Error('需要完整的 glTF 2.0 二进制文件');
  const end = 20 + view.getUint32(12, true);
  if (end + 8 > buffer.byteLength || view.getUint32(end + 4, true) !== 0x004e4942) throw Error('GLB 缺少内嵌资源');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, end - 20)));
  const binLength = view.getUint32(end, true);
  if (binLength !== buffer.byteLength - end - 8 || json.buffers?.length !== 1 ||
      !Number.isSafeInteger(json.buffers[0]?.byteLength) || json.buffers[0].byteLength <= 0 ||
      json.buffers[0].uri != null || json.buffers[0].byteLength > binLength ||
      json.images?.some(i => i.uri != null || i.bufferView == null)) throw Error('仅支持模型和贴图全部内嵌的 GLB');
  const roots = json.scenes?.[json.scene || 0]?.nodes;
  const wrapper = roots?.length === 1 && json.nodes?.[roots[0]];
  const scale = wrapper?.scale?.[1];
  const scaled = wrapper?.extras?.icHeight === true && scale > .4 && scale < 2 && wrapper.scale.every(v => v === scale);
  return { json, offset: end + 8, icScale: scaled ? scale : 1, wrapperIndex: scaled ? roots[0] : null };
}
function bounds(array, n) {
  const min = Array(n).fill(Infinity), max = Array(n).fill(-Infinity);
  for (let i = 0; i < array.length; i++) {
    const k = i % n;
    min[k] = Math.min(min[k], array[i]);
    max[k] = Math.max(max[k], array[i]);
  }
  return { min, max };
}

// Transfer the nearest body weights to newly fitted garments. Head pieces stay
// rigid in the head frame. Sampling cells are built once per export, in metres.
function weightTransfer(body) {
  if (!body?.skeleton || !body.geometry.attributes.skinWeight) return null;
  const { position: p, skinIndex: joints, skinWeight: weights } = restAttributes(body);
  const head = body.skeleton.bones.findIndex(b => /head$/i.test(b.name));
  const grid = new Map(), cell = 0.035;
  const key = (x, y, z) => (Math.floor(x / cell) * 1024 + Math.floor(y / cell)) * 1024 + Math.floor(z / cell);
  for (let i = 0; i < p.count; i++) {
    const k = key(p.getX(i), p.getY(i), p.getZ(i));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  return (attr, rigid) => {
    const ids = new Uint16Array(attr.count * 4), ws = new Float32Array(ids.length);
    for (let i = 0; i < attr.count; i++) {
      const o = 4 * i;
      if (rigid && head >= 0) { ids[o] = head; ws[o] = 1; continue; }
      const x = attr.getX(i), y = attr.getY(i), z = attr.getZ(i);
      const center = key(x, y, z);
      let best = -1, distance = Infinity;
      for (let radius = 1; radius <= 6; radius++) {
        for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) for (let dz = -radius; dz <= radius; dz++) {
          if (radius > 1 && Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== radius) continue;
          const list = grid.get(center + dx * 1048576 + dy * 1024 + dz);
          if (!list) continue;
          for (const j of list) {
            const d = (p.getX(j) - x) ** 2 + (p.getY(j) - y) ** 2 + (p.getZ(j) - z) ** 2;
            if (d < distance) { best = j; distance = d; }
          }
        }
        if (distance < (radius * cell) ** 2) break;
      }
      if (best < 0) { ws[o] = 1; continue; }
      for (let c = 0; c < 4; c++) {
        ids[o+c] = joints.getComponent(best, c);
        ws[o+c] = weights.getComponent(best, c);
      }
    }
    return { ids, ws };
  };
}

export async function exportHighGlb(buffer, gltf, additions, scale, name) {
  const { json: doc, offset, wrapperIndex } = inspectHighGlb(buffer);
  const scene = doc.scenes[doc.scene || 0], chunks = [];
  // Reuse our own height transform when opening and re-exporting a baked GLB.
  if (wrapperIndex != null) scene.nodes = doc.nodes[wrapperIndex].children.slice();
  let length = 0;
  function append(array) {
    chunks.push([length, asU8(array)]);
    length += aligned(array.byteLength);
  }
  append(new Uint8Array(buffer, offset, doc.buffers[0].byteLength));
  function view(array) {
    doc.bufferViews.push({ buffer: 0, byteLength: array.byteLength, byteOffset: length });
    append(array);
    return doc.bufferViews.length - 1;
  }
  function store(array, n, position = false, reuse) {
    const componentType = array instanceof Float32Array ? 5126 : array instanceof Uint32Array ? 5125 : array instanceof Uint16Array ? 5123 : 5121;
    const a = { bufferView: view(array), componentType, type: n === 16 ? 'MAT4' : n === 1 ? 'SCALAR' : 'VEC' + n, count: array.length / n };
    if (position) Object.assign(a, bounds(array, n));
    const i = reuse ?? doc.accessors.length;
    doc.accessors[i] = a;
    return i;
  }
  const done = new Set(), rigs = new Set();
  let body, skin;
  gltf.scene.traverse(o => {
    const ref = gltf.parser.associations.get(o);
    if (!ref) return;
    if (o.isBone && ref.nodes != null) {
      const node = doc.nodes[ref.nodes];
      if (node.matrix) node.matrix = o.matrix.toArray();
      else node.translation = o.position.toArray();
    }
    if (!o.isMesh || ref.meshes == null) return;
    const mesh = doc.meshes[ref.meshes], prim = mesh.primitives[ref.primitives || 0];
    const g = restAttributes(o), color = o.geometry.attributes.color;
    if (color && /character surface/i.test(o.material.name)) {
      const index = store(color.array, color.itemSize, false, prim.attributes.COLOR_0);
      if (color.normalized) doc.accessors[index].normalized = true;
      prim.attributes.COLOR_0 = index;
    }
    for (const [semantic, attr] of [['POSITION', g.position], ['NORMAL', g.normal], ['TANGENT', g.tangent]]) {
      const idx = prim.attributes[semantic];
      if (!attr || idx == null || done.has(idx)) continue;
      done.add(idx);
      store(attr.array, attr.itemSize, semantic === 'POSITION', idx);
    }
    if (o.morphTargetInfluences?.length) mesh.weights = [...o.morphTargetInfluences];
    const node = doc.nodes.find(n => n.mesh === ref.meshes);
    if (node?.weights && mesh.weights) node.weights = mesh.weights;
    if (node?.skin != null && o.skeleton && !rigs.has(node.skin)) {
      if (!body || /character surface/i.test(o.material.name)) { body = o; skin = node.skin; }
      rigs.add(node.skin);
      const mats = o.skeleton.boneInverses;
      const data = new Float32Array(mats.length * 16);
      mats.forEach((m, i) => m.toArray(data, i * 16));
      const rig = doc.skins[node.skin];
      rig.inverseBindMatrices = store(data, 16, false, rig.inverseBindMatrices);
    }
    if (prim.material != null && o.material.color) {
      const m = doc.materials[prim.material], pbr = m.pbrMetallicRoughness ||= {};
      pbr.baseColorFactor = [...o.material.color.toArray().map(c => Math.min(1, Math.max(0, c))), o.material.opacity];
      if (o.material.roughness != null) pbr.roughnessFactor = o.material.roughness;
    }
  });
  const transfer = additions.length && weightTransfer(body);
  const textures = new Map(), materials = new Map();
  function bakeMap(tex) {
    if (textures.has(tex)) return textures.get(tex);
    const { data, width, height } = tex.image;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    // The tiny procedural weave maps are the only images to encode. Keep this
    // pass synchronous so the viewport cannot mutate the mesh during export.
    const png = atob(canvas.toDataURL('image/png').split(',')[1]);
    const bytes = Uint8Array.from(png, c => c.charCodeAt(0));
    const source = (doc.images ||= []).push({ mimeType: 'image/png', bufferView: view(bytes) }) - 1;
    const info = { index: (doc.textures ||= []).push({ source }) - 1 };
    if (tex.repeat.x !== 1 || tex.repeat.y !== 1) {
      info.extensions = { KHR_texture_transform: { scale: tex.repeat.toArray() } };
      doc.extensionsUsed = [...new Set([...(doc.extensionsUsed || []), 'KHR_texture_transform'])];
    }
    textures.set(tex, info);
    return info;
  }
  for (const mesh of additions) {
    const g = mesh.geometry, m = mesh.material;
    if (!g.attributes.position?.count || !mesh.visible) continue;
    if (!materials.has(m)) {
      const pbr = { baseColorFactor: [...m.color.toArray(), m.opacity], metallicFactor: m.metalness, roughnessFactor: m.roughness };
      const mat = { name: m.name || mesh.name, pbrMetallicRoughness: pbr, doubleSided: m.side === 2 };
      if (m.transparent) mat.alphaMode = 'BLEND';
      if (m.map?.image?.data) pbr.baseColorTexture = bakeMap(m.map);
      if (m.normalMap?.image?.data) mat.normalTexture = { ...bakeMap(m.normalMap), scale: m.normalScale.x };
      materials.set(m, doc.materials.push(mat) - 1);
    }
    const attributes = {};
    for (const [attr, key] of [['position', 'POSITION'], ['normal', 'NORMAL'], ['uv', 'TEXCOORD_0'], ['color', 'COLOR_0']]) {
      const a = g.attributes[attr];
      if (a) {
        attributes[key] = store(a.array, a.itemSize, attr === 'position');
        if (a.normalized) doc.accessors[attributes[key]].normalized = true;
      }
    }
    if (transfer) {
      const { ids, ws } = transfer(g.attributes.position, mesh.userData.bone === 'Head');
      attributes.JOINTS_0 = store(ids, 4);
      attributes.WEIGHTS_0 = store(ws, 4);
    }
    const prim = { attributes, material: materials.get(m) };
    if (g.index) prim.indices = store(g.index.array, 1);
    const index = doc.meshes.push({ name: mesh.name, primitives: [prim] }) - 1;
    scene.nodes.push(doc.nodes.push({ name: mesh.name, mesh: index, ...(transfer ? { skin } : {}) }) - 1);
  }
  const container = { name: String(name || 'Actor'), children: scene.nodes, scale: [scale, scale, scale], extras: { icHeight: true } };
  if (wrapperIndex != null) doc.nodes[wrapperIndex] = container;
  scene.nodes = [wrapperIndex ?? doc.nodes.push(container) - 1];
  doc.buffers[0].byteLength = length;
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const bin = 28 + aligned(json.length), out = new Uint8Array(bin + length);
  const header = new DataView(out.buffer);
  [0x46546c67, 2, out.length, bin - 28, 0x4e4f534a].forEach((v, i) => header.setUint32(i * 4, v, true));
  out.fill(32, 20, bin - 8); out.set(json, 20);
  header.setUint32(bin - 8, length, true); header.setUint32(bin - 4, 0x004e4942, true);
  for (const [start, bytes] of chunks) out.set(bytes, bin + start);
  return out;
}
