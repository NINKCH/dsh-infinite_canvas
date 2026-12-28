// Petite has 51 targets on six meshes. Three's default WebGL path uploads
// every target as a dense texture array, even for an idle thumbnail. Only mix
// the active relative targets when the expression or rest shape changes.
const rest = new WeakMap();
export function restAttributes(mesh) {
  return rest.get(mesh) || mesh.geometry.attributes;
}

export function prepareExpression(mesh) {
  const g = mesh.geometry, morphs = g.morphAttributes;
  if (!g.morphTargetsRelative || !morphs.position?.length || !mesh.morphTargetInfluences) return;
  const keys = Object.keys(morphs);
  const floats = a => a?.array instanceof Float32Array && !a.isInterleavedBufferAttribute && a.itemSize === 3;
  // Keep the built-in shader path for other kinds of GLB.
  if (keys.some(key => !['position','normal'].includes(key) || !floats(g.attributes[key])
    || morphs[key].some(a => !floats(a) || a.count !== g.attributes[key].count))) return;
  const source = { ...g.attributes };
  rest.set(mesh, source);
  for (const key of keys) g.setAttribute(key, source[key].clone());
  g.morphAttributes = {};
  const last = mesh.morphTargetInfluences.slice();
  let version = source.position.version;
  let dirty = last.some(w => w !== 0);
  return function update() {
    const weights = mesh.morphTargetInfluences;
    if (!dirty && version === source.position.version && weights.every((w, i) => last[i] === w)) return;
    dirty = false;
    version = source.position.version;
    for (let i = 0; i < weights.length; i++) last[i] = weights[i];
    for (const key of keys) {
      const attr = g.attributes[key], out = attr.array;
      out.set(source[key].array);
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i];
        if (!w || !morphs[key][i]) continue;
        const delta = morphs[key][i].array;
        for (let p = 0; p < out.length; p++) out[p] += w * delta[p];
      }
      attr.needsUpdate = true;
    }
  };
}
