// Petite facial landmarks in millimetres. Cache the masks in bind space so
// expression weights and head edits carry the pigmentation with the skin.
const sat = x => Math.max(0, Math.min(1, x));
function ramp(lo, hi, x) {
  const t = sat((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}
const peak = (x, center, radius) => 1 - ramp(0, radius, Math.abs(x - center));
const amount = x => Number.isFinite(x) ? sat(x) : 0;

function masks(x, y, z) {
  const u = Math.abs(x);
  // Exclude the oral cavity and the inside of the eyelids. The cheek
  // surface curves away from the mouth towards the temples.
  const surface = ramp(82, 93, z + .011 * u * u + Math.max(0, y - 1535) * .06);
  if (!surface) return null;

  const mouth = 1 - ramp(18, 26, u);
  const lipTop = 1527 + 1.8 * peak(u, 6, 6) - .017 * u * u;
  const lipBase = 1504 + .021 * u * u;
  const lips = mouth * ramp(lipBase - 1, lipBase + 3, y) * (1 - ramp(lipTop - 3, lipTop + 1, y));
  const cheek = peak(u, 44, 27) * peak(y, 1550 + .35 * (u - 39), 22);

  const orbit = peak(u, 30, 21);
  const underEye = 1570 + .022 * (u - 30) ** 2;
  const trough = orbit * (.23 * peak(y, underEye, 5) + .21 * peak(y, underEye + 4, 12));
  const corner = peak(u, 51, 10);
  const lines = corner * (.19 * peak(y, 1581 - .37 * (u - 45), 3) + .15 * peak(y, 1584, 2.5));
  const foldX = 29 - .25 * (y - 1522) - .006 * (y - 1522) ** 2;
  const fold = peak(u, foldX, 5.5) * peak(y, 1529, 26);
  const forehead = peak(u, 0, 51) * (.17 * peak(y, 1622 - .002 * u * u, 3.5)
    + .13 * peak(y, 1632 - .0025 * u * u, 3.5));
  const maturity = sat(trough + lines + .36 * fold + forehead
    + .18 * peak(y, 1510, 14) * peak(u, 25, 7) + .11 * cheek);

  // A soft jaw shadow, sideburns and moustache with deterministic variation.
  // Identical positions on opposite sides of UV seams sample the same grain.
  const jaw = ramp(1469, 1483, y) * (1 - ramp(1497 + u * .58, 1508 + u * .65, y));
  const sideburns = ramp(39, 61, u) * peak(y, 1527, 45);
  const upperLip = peak(y, 1532 - .012 * u * u, 9) * (1 - ramp(14, 28, u));
  const sample = Math.sin(Math.round(x * 10) * 31 + Math.round(y * 10) * 71 + Math.round(z * 10) * 37) * 43758.5453;
  const beard = Math.max(jaw, sideburns, upperLip) * (1 - lips) * (.57 + .43 * (sample - Math.floor(sample)));
  if (!(maturity || beard || cheek || lips)) return null;
  return [surface * maturity, surface * beard, surface * cheek, surface * lips];
}

export function createComplexion(THREE, mesh) {
  const geometry = mesh.geometry, material = mesh.material;
  const { position, color: original } = geometry.attributes;
  const enabled = material.vertexColors;
  const vertices = [];
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) * 1000;
    if (y < 1468 || y > 1640) continue;
    const x = position.getX(i) * 1000, z = position.getZ(i) * 1000;
    if (Math.abs(x) > 74 || z < 22) continue;
    const weights = masks(x, y, z);
    if (weights) vertices.push(i, ...weights);
  }
  // Linear RGB packed as floats to keep each GLB vertex on a 4-byte boundary.
  // Reuse a single attribute for all slider changes, retaining original alpha.
  let tint, last = '';
  return function apply(skin = {}) {
    const age = amount(skin?.maturity), hair = amount(skin?.stubble);
    const blush = amount(skin?.blush), lip = amount(skin?.lipTint);
    const key = [age, hair, blush, lip].join(',');
    if (last === key || !vertices.length) return false;
    last = key;
    if (!(age || hair || blush || lip)) {
      if (!tint || geometry.attributes.color !== tint) return false;
      if (original) geometry.setAttribute('color', original);
      else geometry.deleteAttribute('color');
      material.vertexColors = enabled;
      material.needsUpdate = true;
      return true;
    }
    if (!tint) {
      const size = original?.itemSize === 4 ? 4 : 3;
      tint = new THREE.BufferAttribute(new Float32Array(position.count * size).fill(1), size);
      if (original) for (let i = 0; i < position.count; i++) {
        tint.setXYZ(i, original.getX(i), original.getY(i), original.getZ(i));
        if (size === 4) tint.setW(i, original.getW(i));
      }
    }
    if (geometry.attributes.color !== tint) {
      geometry.setAttribute('color', tint);
      material.vertexColors = true;
      material.needsUpdate = true;
    }
    for (let j = 0; j < vertices.length; j += 5) {
      const i = vertices[j], a = age * vertices[j+1], h = hair * vertices[j+2];
      const b = blush * vertices[j+3], l = lip * vertices[j+4];
      tint.setXYZ(i,
        (original?.getX(i) ?? 1) * (1 - .82 * a) * (1 - .85 * h) * (1 - .12 * l),
        (original?.getY(i) ?? 1) * (1 - .88 * a) * (1 - .76 * h) * (1 - .49 * b) * (1 - .78 * l),
        (original?.getZ(i) ?? 1) * (1 - .72 * a) * (1 - .66 * h) * (1 - .36 * b) * (1 - .56 * l));
    }
    tint.needsUpdate = true;
    return true;
  };
}
