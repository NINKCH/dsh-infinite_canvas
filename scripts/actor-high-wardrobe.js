// Petite A-pose tailoring. Draft in millimetres and emit indexed metre meshes.
// The wearer, face, underlayers and these pieces share one subsequent body warp.
const TAU = Math.PI * 2;
const { cos, sin, abs, max, min, pow } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
const amount = (v, d = .5) => Number.isFinite(v) ? clamp(v, 0, 1) : d;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hex = (v) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v : null;
const dye = (spec, slot) => hex(spec.colors?.[slot]) || hex(spec.outfit?.colorway?.[slot]);
const originals = new WeakMap();

// Keep the Sand weave, normal maps and trims. The GLTFLoader assigns one
// group per garment, but names are sanitized and may carry numeric suffixes.
export function tintWardrobe(THREE, spec, root) {
  const outfit = spec.outfit || {};
  const dress = outfit.dress && outfit.dress !== 'original';
  root?.traverse((mesh) => {
    if (!mesh.isMesh) return;
    let slot;
    for (let node = mesh; node && !slot; node = node.parent) {
      const name = node.userData?.ultrahumanGarment?.type || node.name || '';
      if (/sandShorts|track[ _-]*shorts/i.test(name)) slot = 'bottom';
      if (/sandTop|crop[ _-]*top/i.test(name)) slot = 'top';
    }
    if (!slot) return;
    const color = dye(spec, dress ? 'top' : slot);
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!mat?.color || /snap|button/i.test(mat.name)) continue;
      if (!originals.has(mat)) originals.set(mat, { color: mat.color.clone(), roughness: mat.roughness });
      const saved = originals.get(mat);
      if (color && !(color.toLowerCase() === '#ffffff' && outfit[slot] === 'original')) {
        mat.color.set(color).multiplyScalar(/cuff|waistband|hem/i.test(mat.name) ? .8 : 1);
      } else mat.color.copy(saved.color);
      mat.roughness = Number.isFinite(outfit.cut?.roughness)
        ? .36 + .58 * amount(outfit.cut.roughness) : saved.roughness;
    }
  });
}

// Shape-preserving Hermite sections: avoid a sharp kink at the calf, waist
// or instep, and never overshoot a control measurement.
function section(rows, y) {
  let i = 0;
  while (i < rows.length - 2 && y > rows[i + 1][0]) i++;
  const a = rows[i], b = rows[i + 1], span = b[0] - a[0], t = clamp((y - a[0]) / span, 0, 1);
  const out = [];
  for (let k = 1; k < a.length; k++) {
    const slope = (j) => (rows[j + 1][k] - rows[j][k]) / (rows[j + 1][0] - rows[j][0]);
    const tangent = (j) => {
      if (j === 0 || j === rows.length - 1) return slope(i);
      const l = slope(j - 1), r = slope(j);
      return l * r > 0 ? 2 * l * r / (l + r) : 0;
    };
    out.push(mix(a[k], b[k], t * t * (3 - 2 * t)) + span * t * (1 - t) *
      ((1 - t) * tangent(i) - t * tangent(i + 1)));
  }
  return out;
}

// [Y, half width, back, front, Lamé exponent]. Includes the underlying
// track shorts, crop top, shoulder slope and a positive sewing allowance.
const torso = [
  [785,189,-95,135,3.4], [830,189,-111,133,3.4], [880,184,-121,130,3.2],
  [930,176,-113,128,3.1], [965,169,-99,127,3.1], [1000,156,-78,125,2.9],
  [1040,137,-57,126,2.6], [1080,125,-54,130,2.4], [1130,128,-69,138,2.55],
  [1180,136,-81,145,2.86], [1210,144,-89,157,3.2], [1245,153,-97,162,3.3],
  [1280,162,-106,153,3.05], [1320,170,-113,122,2.85], [1360,177,-112,104,2.5],
  [1385,185,-107,85,2.6], [1408,183,-102,58,2.65], [1422,157,-86,46,2.8],
  [1434,82,-73,47,2.3], [1445,56,-61,50,2.1], [1462,51,-54,62,2.1],
];
function outline(a, width, back, front, n) {
  const x = sin(a), z = cos(a);
  const r = pow(pow(abs(x), n) + pow(abs(z), n), -1 / n);
  return [x * width * r, mix(back, front, (z * r + 1) / 2)];
}

// Periodic tangent-space yarn relief. Coordinates are physical UV metres
// mapped onto 16 mm repeating tiles so long and short panels share a pitch.
function weave(THREE, twill) {
  const size = 64, rgba = new Uint8Array(size * size * 4);
  for (let y = 0, p = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * TAU / 4, v = y * TAU / 4;
      const bias = twill ? sin((u - v) / 2) * 19 : 0;
      rgba[p++] = 128 + 28 * cos(u) * sin(v / 2) + bias;
      rgba[p++] = 128 + 25 * cos(v) * cos(u / 2) - bias;
      rgba[p++] = 250;
      rgba[p++] = 255;
    }
  }
  const texture = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Keep a single draw call per finish, including repeated gems, laces and
// buttons. All pieces are already indexed in identical object coordinates.
function batchMaterials(THREE, group) {
  const batches = new Map();
  for (const mesh of group.children) {
    if (!batches.has(mesh.material)) batches.set(mesh.material, []);
    batches.get(mesh.material).push(mesh);
  }
  for (const batch of batches.values()) {
    if (batch.length === 1) continue;
    const vertexCount = batch.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0);
    const indexCount = batch.reduce((sum, mesh) => sum + mesh.geometry.index.count, 0);
    const merged = new THREE.BufferGeometry();
    const indices = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    for (const name of ['position', 'normal', 'uv']) {
      const dim = name === 'uv' ? 2 : 3;
      merged.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vertexCount * dim), dim));
    }
    let base = 0, index = 0;
    for (const mesh of batch) {
      const g = mesh.geometry;
      for (const [name, attr] of Object.entries(merged.attributes)) {
        attr.array.set(g.attributes[name].array, base * attr.itemSize);
      }
      for (const k of g.index.array) indices[index++] = base + k;
      base += g.attributes.position.count;
      g.dispose();
      if (mesh !== batch[0]) group.remove(mesh);
    }
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
    batch[0].geometry = merged;
  }
}

export function buildWardrobe(THREE, spec = {}, root) {
  const group = new THREE.Group();
  group.name = 'IC_Wardrobe';
  const outfit = spec.outfit || {}, cut = outfit.cut || {};
  const length = amount(cut.length), flare = amount(cut.flare), waist = amount(cut.waist);
  const pleats = amount(cut.pleats), sleeve = amount(cut.sleeve);
  const dress = ['dress_a', 'dress_b', 'dress_qipao'].includes(outfit.dress) ? outfit.dress : null;
  const top = dress || outfit.top, bottom = dress ? 'skirt' : outfit.bottom;
  const qipao = dress === 'dress_qipao', outer = top === 'coat' || top === 'jacket';
  const jeans = bottom === 'jeans';
  // Cloth fibres scatter broad highlights. Avoid a mirror-like response
  // from the room environment on dark wool, poplin and denim.
  const rough = .54 + .43 * amount(cut.roughness);
  const topColor = dye(spec, 'top') || '#60788d';
  const bottomColor = dress ? topColor : dye(spec, 'bottom') || '#293142';
  const materials = new Map(), maps = new Map();
  function material(label, color, roughness = rough, metalness = 0, textile = '') {
    if (!materials.has(label)) {
      const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
      m.name = 'IC_' + label;
      if (textile) {
        if (!maps.has(textile)) maps.set(textile, weave(THREE, textile === 'twill'));
        m.normalMap = maps.get(textile);
      }
      materials.set(label, m);
    }
    return materials.get(label);
  }
  const shade = (color, f) => new THREE.Color(color).multiplyScalar(f);
  const topMat = () => material('Bodice', topColor, rough, 0, 'plain');
  const lowerMat = () => material('Lower', bottomColor, dress ? rough : .69 + .26 * amount(cut.roughness), 0, jeans ? 'twill' : 'plain');
  const facing = () => material('Facing', shade(topColor, .54), min(.96, rough + .09), 0, 'twill');
  const band = () => material('Binding', shade(bottomColor, .68));
  const metal = () => material('Fastener', qipao ? '#e5c783' : '#cbb794', .29, .8);
  function add(name, geo, mat) {
    geo.scale(.001, .001, .001);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'IC_' + name;
    if (/earring|crown|glasses/i.test(name)) mesh.userData.bone = 'Head';
    group.add(mesh);
    return mesh;
  }
  // Closed horizontal strips duplicate their UV seam, then share normals.
  function panel(name, mat, nx, ny, point, sizeX, sizeY, closed = true, reverse = false) {
    const pos = [], uv = [], idx = [];
    for (let j = 0; j <= ny; j++) {
      const v = j / ny;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx, p = j * (nx + 1) + i, q = p + nx + 1;
        pos.push(...point(closed && i === nx ? 0 : u, v));
        uv.push(u * sizeX / 16, v * sizeY / 16);
        if (j < ny && i < nx) {
          if (reverse) idx.push(p, q, p + 1, p + 1, q, q + 1);
          else idx.push(p, p + 1, q, p + 1, q + 1, q);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (closed) {
      const n = geo.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let l = 0; l < n.count; l += nx + 1) {
        a.fromBufferAttribute(n, l).add(b.fromBufferAttribute(n, l + nx)).normalize();
        n.setXYZ(l, a.x, a.y, a.z);
        n.setXYZ(l + nx, a.x, a.y, a.z);
      }
    }
    add(name, geo, mat);
  }
  function pipe(name, mat, radius, samples, fn, closed = false, sides = 6) {
    const pts = Array.from({ length: samples + (closed ? 0 : 1) }, (_, i) => new THREE.Vector3(...fn(i / samples)));
    const curve = new THREE.CatmullRomCurve3(pts, closed);
    add(name, new THREE.TubeGeometry(curve, samples, radius, sides, closed), mat);
  }
  function bead(name, mat, xyz, rx, ry = rx, rz = rx) {
    const geo = new THREE.SphereGeometry(1, 12, 8).scale(rx, ry, rz).translate(...xyz);
    add(name, geo, mat);
  }
  function waistEase(y) {
    return (1 + 21 * waist * waist) * smooth(890, 1085, y) * smooth(1220, 1085, y);
  }
  function body(a, y, extra = 0) {
    const [w, b, f, n] = section(torso, y);
    const d = waistEase(y) + extra;
    const [x, z] = outline(a, w + d, b - d * .72, f + d * .72, n);
    return [x, y, z];
  }

  const skirtHem = dress === 'dress_b' ? mix(430, 112, length)
    : qipao ? mix(580, 238, length) : mix(731, 275, length);
  function skirt() {
    const hem = skirtHem;
    const cap = dress ? 1087 : 1068;
    const count = 10 + Math.round(pleats * 6) * 2;
    const nx = count * 8;
    function skirtPoint(a, y) {
      // Hem is still falling at the edge, so a flared skirt keeps an
      // A-line silhouette instead of curling inward below the hips.
      const drop = clamp((946 - y) / (946 - hem), 0, 1);
      const t = drop * drop * (1.8 - .8 * drop), fall = smooth(1000, 675, y);
      const sweep = (qipao ? 7 + flare * 35 : 35 + flare * 139) * t;
      const phase = a * count + .38 * t + .18 * sin(3 * a);
      const fold = (.36 + .55 * cos(phase) + .16 * sin(phase * 2)) *
        (qipao ? 6 : 29) * pleats * fall;
      const bias = 2.8 * sin(7 * a + t) * fall;
      const p = body(a, y, (dress ? 0 : 4) + sweep + fold + bias);
      p[1] += (4 * cos(5 * a + .2) + 2.6 * sin(phase)) * t * pleats;
      return p;
    }
    panel('Skirt', lowerMat(), nx, 44, (u, v) => skirtPoint(u * TAU, mix(hem, cap, v)), 1340, cap - hem);
    pipe('SkirtHem', band(), 2.3, nx, u => skirtPoint(u * TAU, hem), true);
    if (qipao) {
      for (const s of [-1, 1]) pipe('SidePiping', metal(), 1.25, 52,
        t => skirtPoint(s * Math.PI / 2, mix(hem, cap, t)));
    }
  }
  function waistband(low, high, extra) {
    const lip = (a, y) => body(a, y, extra);
    panel('Waistband', band(), 72, 7, (u, v) => lip(u * TAU, mix(low, high, v)), 760, high - low);
    for (const y of [low, high]) pipe('WaistPiping', band(), 1.6, 72, u => lip(u * TAU, y), true);
    if (dress && !qipao) bead('Clasp', metal(), lip(0, (high + low) / 2), 14, 11, 4);
  }

  function pants() {
    const shorts = bottom === 'shorts';
    const hem = shorts ? mix(701, 545, length) : mix(167, 61, length);
    // Let the joined yoke extend below the lowest edge of the Sand lining.
    const fork = 789;
    const leg = [
      [65,127,45,-53,51], [145,126,44,-56,46], [245,121,52,-67,46],
      [345,115,61,-79,49], [420,109,58,-70,55], [485,98,63,-53,80],
      [550,94,64,-46,97], [635,94,73,-53,111], [705,93,82,-57,124],
      [765,95,88,-73,130], [814,93,96,-105,137],
    ];
    for (const s of [-1, 1]) {
      function legPoint(u, y) {
        const [cx, w, b, f] = section(leg, y);
        const extra = (jeans ? 2 : 5) + 15 * flare * smooth(395, 65, y);
        const fold = 2 * sin(8 * TAU * u + y * .025) * smooth(700, 400, y) +
          2.8 * sin(4 * TAU * u + y * .088) * max(0, 1 - abs(y - 468) / 65);
        const a = (u - .125) * TAU;
        const [x, z] = outline(a, min(cx - 1, w + extra + fold), b - extra - fold, f + extra + fold, 2.38);
        const p = [s * (cx + x), y, z];
        if (y <= 674) return p;
        // The middle three quarters meet the half-hip perimeter exactly.
        // Opposing inseams share the same centre line across the crotch.
        const t = smooth(674, fork, y);
        const q = body(s * Math.PI * clamp((u - .125) / .75, 0, 1), y);
        if (u < .125 || u > .875) {
          q[0] = 0;
          q[2] = mix(body(0, y)[2], body(Math.PI, y)[2], u < .125 ? .5 - u * 4 : .5 + (1 - u) * 4);
        }
        return [mix(p[0], q[0], t), y, mix(p[2], q[2], t)];
      }
      panel('TrouserLeg', lowerMat(), 64, shorts ? 24 : 56,
        (u, v) => legPoint(u, mix(hem, fork, v)), 450, fork - hem, true, s < 0);
      pipe('LegHem', band(), 2.1, 64, u => legPoint(u, hem), true);
      pipe('Outseam', jeans ? metal() : band(), jeans ? .67 : 1.1, 40,
        t => legPoint(.375, mix(hem, fork, t)));
    }
    panel('TrouserYoke', lowerMat(), 96, 30, (u, v) => body(u * TAU, mix(fork, 1052, v)), 990, 1052 - fork);
    for (const s of [-1, 1]) pipe('PocketBinding', band(), 1.9, 26,
      t => body(s * (.6 + .9 * t), 1018 - 109 * t, 1.8));
    pipe('Fly', band(), 1.25, 26, t => body(.085, 895 + t * 125, 1.4));
  }
  if (bottom === 'skirt') skirt();
  else if (['shorts', 'jeans', 'pants'].includes(bottom)) pants();

  // Sleeve station along the A-pose arm, distance above its local axis and
  // depth. The forearm turns towards the lens at the elbow.
  function sleeves() {
    const arm = [
      [-35,-32,23,-59,6], [-8,-13,52,-75,35], [18,-10,57,-72,40],
      [65,-12,54,-70,40], [120,-16,45,-68,23], [168,-18,43,-67,21],
      [217,-21,47,-67,26], [248,-19,49,-62,48], [280,-17,48,-47,74],
      [317,-14,44,-22,101], [350,-11,40,7,124], [375,-8,37,30,144],
      [391,-6,36,47,165],
    ];
    const end = 126 + 252 * (outer || top === 'shirt' ? 1 - (1 - sleeve) ** 2.4 : sleeve);
    for (const s of [-1, 1]) {
      function cuff(u, t, inset = 0) {
        const [offset, w, b, f] = section(arm, t);
        const [radial, z] = outline(u * TAU, w - inset, b + inset, f - inset, 2.3);
        return [s * (170 + .60 * t + .80 * (offset + radial)), 1370 - .80 * t + .60 * (offset + radial), z];
      }
      const start = end - (outer ? 29 : 19);
      panel('Sleeve', topMat(), 40, 42, (u, v) => {
        const t = mix(-35, start, v);
        const elbow = max(0, 1 - abs(t - 240) / 65);
        const ripple = 1.2 * sin(5 * TAU * u + .025 * t) * sin(v * Math.PI)
          + 1.6 * sin(t * .145 + 3 * cos(TAU * u)) * (elbow + v * v);
        return cuff(u, t, -ripple * smooth(1, .9, v));
      }, 320, start + 35, true, s > 0);
      panel('SleeveCuff', facing(), 40, 8, (u, v) => cuff(u, mix(start, end, v), .6 * sin(10 * Math.PI * v)), 300, end - start, true, s > 0);
      panel('CuffReturn', facing(), 40, 4, (u, v) => cuff(u, end, 16 * v), 300, 16, true, s > 0);
      for (const t of [start, end]) pipe('SleeveBinding', qipao ? metal() : facing(), 1.25, 40, u => cuff(u, t), true);
      if (outer || top === 'shirt') bead('CuffStud', metal(), cuff(.16, end - 11, -1), 3.8);
    }
  }
  function bodice() {
    const hem = dress ? 1072 : top === 'coat' ? mix(928, 660, length) : mix(1048, 938, length);
    const cap = qipao ? 1458 : top === 'tee' ? 1438 : 1446;
    const tailored = spec.body?.preset?.startsWith?.('male_');
    function front(a, y, offset = 0) {
      const fall = smooth(1170, 1075, y);
      const coverage = bottom === 'skirt' ? 14 + (35 + 139 * flare) * smooth(946, skirtHem, y)
        + 32 * pleats * smooth(1000, 675, y) : 4 + 5 * smooth(973, 1018, y);
      // Only add ease where a layer actually lies underneath. Stacking the
      // shoulder allowance on the hip, waistband and hem produces a barrel.
      const folds = (1.25 * sin(11 * a + y * .007) + .89 * cos(15 * a - y * .012))
        * smooth(1320, 1060, y) * (.25 + .75 * abs(sin(a)));
      const drape = top === 'coat' ? 12 * smooth(920, 660, y) : 0;
      const chest = outer ? (tailored ? 11 : 6) * smooth(1440, 1320, y) * smooth(1020, 1210, y) : 0;
      const ease = drape + chest + (dress ? 0 : coverage * fall);
      const p = body(a, y, offset + ease + folds);
      // A coat bridges the waist dart, so its fabric hangs straighter
      // between the rib cage and the side seam over the hip.
      if (outer) p[0] *= 1 + (tailored ? .064 : .021) * smooth(970, 1110, y) * smooth(1250, 1110, y);
      return p;
    }
    panel('Bodice', topMat(), 80, 52, (u, v) => front(u * TAU, mix(hem, cap, v)), 880, cap - hem);
    pipe('CollarEdge', qipao ? metal() : facing(), 2.5, 80, u => front(u * TAU, cap), true);
    if (!dress) pipe('BodiceHem', facing(), 2.8, 80, u => front(u * TAU, hem), true);
    if (qipao) {
      pipe('MandarinPlacket', metal(), 1.4, 56, t => front(.88 * sin(t * Math.PI / 2), 1412 - 166 * t, 2.2));
      for (let i = 0; i < 4; i++) {
        const t = (i + .4) / 4, a = .88 * sin(t * Math.PI / 2), y = 1412 - 166 * t;
        pipe('FrogLoop', metal(), 1.8, 20, v => front(a + .14 * sin(v * TAU), y + 3 * sin(v * TAU * 2), 4), true);
        bead('Frog', metal(), front(a, y, 5), 4);
      }
    } else if (top === 'jacket' && ['bomber','sport'].includes(cut.collar)) {
      const sport = cut.collar === 'sport';
      const trim = sport ? material('Piping', '#f4f3e8', .78, 0, 'twill') : facing();
      const neck = cap - (sport ? 31 : 22);
      panel('RibNeck', facing(), 80, 10, (u,v) => front(u * TAU, mix(neck, cap, v), 5 + sin(v * Math.PI) * 2), 370, cap - neck);
      panel('RibWaist', facing(), 80, 9, (u,v) => front(u * TAU, hem + 35 * v, 4), 840, 35);
      for (const s of [-1,1]) {
        pipe('ZipTape', facing(), 3.2, 55, t => front(s * .036, mix(hem,cap,t), 6));
        pipe('Welt', facing(), 6.2, 18, t => front(s * (.43 + .47 * t), hem + 65 + 104 * t, 3));
        if (sport) {
          panel('ChestStripe', trim, 40, 4, (u,v) =>
            front(s * (.075 + 1.53 * u), 1274 + u * 62 + 20 * v, 3), 265, 20, false, s < 0);
          pipe('ChestPiping', trim, 2.5, 42, t => front(s * (.075 + 1.53 * t), 1261 + t * 62, 3));
        } else {
          panel('PatchPocket', facing(), 18, 12, (u,v) =>
            front(s * (.2 + .57 * u), 1202 + 88 * v + u * 9, 3), 93, 88, false, s < 0);
          pipe('PatchBinding', topMat(), 3, 18, t => front(s * (.2 + .57 * t), 1265 + t * 9, 6));
          bead('PocketSnap', metal(), front(s * .49,1283,6), 5.5,5.5,2);
        }
      }
      pipe('Zip', metal(), 2.2, 55, t => front(0, mix(hem,cap,t), 8));
      bead('ZipPull', metal(), front(0, neck - 14, 11), 5, 16, 3);
    } else if (outer || top === 'shirt' || top === 'blouse') {
      const split = outer ? 1220 : 1335;
      const roll = v => mix(.024, outer ? .72 : .82, v ** 1.65);
      const neckline = 1433;
      if (outer) {
        const inner = material('ShirtFront', top === 'coat' ? '#bcbfc3' : shade(topColor, .32), .89, 0, 'plain');
        panel('ShirtFront', inner, 32, 46, (u, v) =>
          front((u * 2 - 1) * (roll(v) + .01), mix(split, neckline, v), 2.8), 170, neckline - split, false);
        pipe('ShirtOpening', facing(), 1.4, 25, t => front(0, mix(split, neckline, t), 4));
        for (const y of [1252, 1314, 1376]) bead('ShirtStud', metal(), front(0, y, 4), 3.6);
      }
      for (const s of [-1, 1]) {
        // The break at the gorge gives the folded lapel its notch.
        function lapel(u, v) {
          const angle = roll(v);
          const width = outer ? .02 + .38 * sin(Math.PI * v * .86)
            - .155 * max(0, 1 - abs(v - .78) / .045) : .016 + .235 * sin(Math.PI * v);
          return front(s * (angle + u * width), mix(split, neckline, v), 5 + u * 2.5 + 2.2 * sin(Math.PI * u));
        }
        panel('Lapel', facing(), 9, 50, lapel, 48, neckline - split, false, s < 0);
        pipe('LapelEdge', facing(), 1.3, 50, v => lapel(1, v));
        if (outer) {
          const pocket = max(996, hem + 79);
          pipe('Dart', facing(), .9, 49, t => front(s * (.78 - .14 * sin(t * Math.PI)), mix(hem, 1290, t), 1.2));
          panel('PocketFlap', facing(), 18, 5, (u, v) =>
            front(s * (.39 + u * .67), pocket - 32 * u + 26 * (v - 1), 3 + 2 * (1 - v)), 104, 26, false, s < 0);
          pipe('PocketEdge', facing(), 1.65, 20, t => front(s * (.39 + t * .67), pocket - 32 * t, 3));
        }
      }
      pipe('Placket', facing(), 3, 40, t => front(0, mix(hem, split, t), 2));
      const n = Math.max(2, Math.round((split - max(hem, 915)) / (outer ? 81 : 56)));
      const columns = top === 'coat' ? [-.22, .22] : [0];
      for (const a of columns) {
        for (let i = 0; i < n; i++) bead('Button', metal(), front(a, split - 16 - i * (split - max(hem, 915) - 32) / n, a === 0 ? 5 : 2), outer ? 7 : 4, outer ? 7 : 4, 2);
      }
      if (top === 'blouse') {
        for (const s of [-1, 1]) pipe('Bow', facing(), 5, 36, t => front(s * .46 * (1 - cos(TAU * t)), 1368 + 22 * sin(TAU * t), 9), true);
      }
    }
    sleeves();
  }
  if (dress || ['tee', 'shirt', 'blouse', 'jacket', 'coat'].includes(top)) bodice();
  if (bottom === 'skirt') waistband(dress ? 1058 : 1034, dress ? 1094 : 1075, dress ? 4 : 9);
  else if (['shorts', 'jeans', 'pants'].includes(bottom)) waistband(1018, 1056, 4);

  function shoes(type) {
    const boot = type === 'boots', wedge = type === 'heels';
    const color = dye(spec, 'shoes') || '#dedad0';
    const leather = material('Upper', color, boot || wedge ? .42 : .67);
    const rubber = material('Outsole', wedge || boot ? shade(color, .35) : '#c1bbb1', .85);
    const trim = material('ShoeBinding', shade(color, .67), .52);
    const sole = boot ? 25 : wedge ? 35 : 17;
    const cap = boot ? 190 + 147 * length : wedge ? 77 : 104;
    const last = [
      [-35, 57, -61, 190, 2.45], [12, 57, -61, 190, 2.45],
      [24, 55, -58, 181, 2.45], [34, 52, -57, 153, 2.34],
      [46, 48, -54, 118, 2.28], [72, 40, -48, 77, 2.21],
      [105, 35, -48, 47, 2.08], [140, 35, -51, 40, 2.05],
      [210, 45, -60, 39, 2.06], [285, 54, -71, 44, 2.1], [355, 60, -79, 49, 2.12],
    ];
    for (const s of [-1, 1]) {
      function upper(a, y, d = 0) {
        const [w, b, f, n] = section(last, y);
        const [x, z] = outline(a, w + d, b - d, f + d, n);
        // The feet toe out. Keep the heel centred, with a rockered sole.
        const cx = 126 + 25 * smooth(-38, 116, z) - 11 * smooth(140, 350, y);
        const arch = wedge ? 17 * smooth(46, 165, z) : 0;
        const lift = (arch + 9 * smooth(119, 195, z)) * smooth(3, -sole, y);
        return [s * (cx + x), y + lift, z];
      }
      const lastPanel = (name, mat, lo, hi, d, ny) =>
        panel(name, mat, 48, ny, (u, v) => upper(u * TAU, mix(lo, hi, v), d), 580, hi - lo, true, s < 0);
      lastPanel('Shoe', leather, 6, cap, 0, boot ? 38 : 20);
      lastPanel('Outsole', rubber, -sole, 9, 2, 4);
      panel('SoleBase', rubber, 24, 8, (u, v) => {
        const p = upper(Math.PI * u, -sole, 2), q = upper(-Math.PI * u, -sole, 2);
        return [mix(p[0], q[0], v), p[1], p[2]];
      }, 249, 112, false, s > 0);
      pipe('Welt', trim, 2.6, 48, u => upper(u * TAU, 9, 2), true);
      pipe('ShoeCollar', trim, 3.2, 48, u => upper(u * TAU, cap), true);
      if (boot || wedge) {
        lastPanel('AnkleStrap', trim, 60, 73, 2, 4);
        bead('Buckle', metal(), upper(1.38, 67, 3), 4, 8, 11);
      } else {
        for (const side of [-1, 1]) {
          pipe('Eyestay', trim, 3.2, 19, t => upper(side * .68, 34 + t * 61, 1));
          for (let i = 0; i < 4; i++) pipe('Lace', trim, 1.65, 16, t =>
            upper(side * (t - .5) * 1.36, 39 + i * 13 + t * 13, side > 0 ? 2 : 3.7));
        }
      }
    }
  }
  if (['sneakers', 'heels', 'boots'].includes(outfit.shoes)) shoes(outfit.shoes);

  function jewellery(acc, index) {
    const { kind } = acc || {};
    if (!['earrings', 'glasses', 'crown', 'necklace'].includes(kind)) return;
    const k = Number.isFinite(acc.size) ? clamp(acc.size, .6, 1.6) : 1;
    const l = amount(acc.length);
    const gold = material(kind + index, hex(acc.color) || '#dcb25a', .22, .92);
    const gem = material(kind + 'Jewel' + index, hex(acc.gem) || '#74b6bf', .14, .28);
    if (kind === 'earrings') {
      for (const s of [-1, 1]) {
        const drop = 11 + 42 * l, y = 1534 - drop;
        bead('EarringStud', gold, [s * 73, 1534, 15], 3.8 * k);
        bead('EarringStone', gem, [s * 73, 1534, 17], 3.2 * k);
        pipe('EarringPendant', gold, 1.1 * k, 36, t => [
          s * (73 + 3 * (1 - cos(TAU * t)) + 6 * k * sin(TAU * t)),
          1534 - drop * .5 * (1 - cos(TAU * t)), 16 + 2 * sin(TAU * t),
        ], true);
        bead('EarringDrop', gem, [s * 79, y, 16], 4.7 * k, 7.5 * k, 4.7 * k);
        bead('EarringTip', gold, [s * 79, y - 7.2 * k, 16], 1.6 * k);
      }
    } else if (kind === 'glasses') {
      const rx = 21 + 5.2 * k, ry = 14 + 9 * l;
      const rim = (s, a) => {
        const [dx, dy] = outline(a, rx, -ry, ry, 2.4);
        return [s * (33 + dx), 1583 + dy, 111 - dx * .17];
      };
      for (const s of [-1, 1]) {
        pipe('GlassesRim', gold, 1.3 * k, 56, t => rim(s, TAU * t), true, 8);
        const end = rim(s, 1.3);
        bead('GlassesHinge', gem, end, 2.1 * k);
        pipe('GlassesTemple', gold, 1.35 * k, 32, t => [
          s * mix(abs(end[0]), 78, smooth(0, .6, t)), end[1] + 6 * t - 16 * smooth(.77, 1, t),
          mix(end[2], -18, t),
        ]);
      }
      pipe('GlassesBridge', gold, 1.45 * k, 24, t => [
        (33 - rx) * (t * 2 - 1), 1583 + 6 * sin(t * Math.PI), 111 + rx * .17 + 3 * sin(Math.PI * t),
      ]);
    } else if (kind === 'necklace') {
      function chain(a) {
        const collar = 1444;
        const y = collar - (77 + 133 * l) * pow(max(0, cos(a)), 2.4);
        if (cos(a) <= 0) return body(a, y, 4);
        const [width, back, front, n] = section(torso, y);
        const d = 4 + smooth(collar, 1360, y) * (outer ? 14 : 6);
        const x = (section(torso, collar)[0] + 4) * sin(a);
        const z = pow(max(0, 1 - pow(abs(x) / (width + d), n)), 1 / n);
        return [x, y, mix(back - d, front + d, .5 + .5 * z)];
      }
      pipe('Necklace', gold, 1.65 * k, 100, u => chain(TAU * u), true, 8);
      const [x, y, z] = chain(0);
      bead('NecklaceSetting', gold, [x, y, z + 1], 9.1 * k, 12 * k, 4.3 * k);
      bead('NecklacePendant', gem, [x, y, z + 4], 7 * k, 9.7 * k, 4.4 * k);
    } else {
      const base = 1620, crownHeight = 24 + 44 * l;
      function rim(a, v) {
        const peak = pow(.5 + .5 * cos(a * 9), 2);
        const h = 12 * k + peak * crownHeight * (.8 + .2 * cos(a));
        const scale = 1 + .11 * v * peak;
        return [(83 + 3 * k) * scale * sin(a), base + h * v, 14 + 101 * scale * cos(a)];
      }
      panel('Crown', gold, 144, 6, (u, v) => rim(u * TAU, v), 595, 45);
      for (const v of [0, 1]) pipe('CrownEdge', gold, 1.7 * k, 144, t => rim(t * TAU, v), true);
      for (let i = 0; i < 9; i++) {
        const a = i * TAU / 9;
        bead('CrownJewel', gem, rim(a, .34), 4.1 * k, 7.2 * k, 4.1 * k);
        bead('CrownPearl', gold, rim(a, 1), 3 * k);
      }
    }
  }
  if (Array.isArray(spec.accessories)) spec.accessories.slice(0, 6).forEach(jewellery);

  batchMaterials(THREE, group);
  return group;
}
