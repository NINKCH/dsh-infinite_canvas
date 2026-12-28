// Rest-space hair for the Petite A-pose. Coordinates are metres, +Z faces the
// camera. Build before the body warp so hair, brows and ears share its field.
// Each guide carries a curved ribbon and finer followers. Everything needed
// for rendering (including root shading and streaks) travels in the GLB.
const PI = Math.PI;
const TAU = 2 * PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const unit = (v, d = .5) => Number.isFinite(v) ? clamp(v, 0, 1) : d;
const blend = (a, b, x) => a + (b - a) * x;
function ease(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const color = (s, fallback) => /^#[0-9a-f]{6}$/i.test(s) ? s : fallback;
const DROP = { short: .055, undercut: .024, bob: .134, medium: .225, long: .403, curly: .204, ponytail: .314, bun: .08 };

// Keep the centreline outside the fitted shoulders and jersey. Every guide
// is assigned to one side of the collar before it starts falling.
function settle(p, front) {
  const fall = 1.606 - p.y;
  const weight = ease(.117, .175, fall);
  if (!weight) return;
  if (front) {
    const minZ = .058 + .048 * ease(.170, .252, fall) + .062 * ease(.254, .347, fall);
    p.z += Math.max(0, minZ - p.z) * weight;
  } else {
    const maxZ = -.091 - .028 * ease(.161, .235, fall);
    p.z += Math.min(0, maxZ - p.z) * weight;
  }
}

// Polar cut around the temples. The ear opening lies between the sideburn
// and the lower nape. These are control angles, not model vertex indices.
const HAIRLINE = [[0, 1.16], [.31, 1.135], [.61, 1.20], [.89, 1.42],
  [1.12, 1.44], [1.29, 1.94], [1.48, 1.68], [1.80, 1.68],
  [2.05, 2.13], [2.29, 2.33], [2.79, 2.54], [PI, 2.57]];
function hairline(a) {
  a = Math.abs(a);
  for (let i = 1; i < HAIRLINE.length; i++) {
    const [u, start] = HAIRLINE[i - 1], [v, end] = HAIRLINE[i];
    if (a <= v) return blend(start, end, ease(u, v, a));
  }
  return HAIRLINE.at(-1)[1];
}

// Return one indexed mesh, including the occlusion layer. This keeps the
// draw-call count independent of the number of hand-authored locks.
function strandBatch(T) {
  const positions = [], normals = [], uvs = [], colors = [], indices = [];
  function point(p, n, u, v, dye, light) {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    uvs.push(u, v);
    colors.push(Math.min(1, dye.r * light), Math.min(1, dye.g * light), Math.min(1, dye.b * light));
  }
  function grid(n, m, sample) {
    const offset = positions.length / 3;
    for (let j = 0; j <= m; ++j) {
      for (let i = 0; i <= n; ++i) {
        sample(i / n, j / m, j);
        if (i && j) {
          const k = offset + j * (n + 1) + i;
          indices.push(k - n - 2, k - 1, k, k - n - 2, k, k - n - 1);
        }
      }
    }
  }
  function mesh() {
    const geo = new T.BufferGeometry();
    for (const [name, data, size] of [['position', positions, 3], ['normal', normals, 3], ['uv', uvs, 2], ['color', colors, 3]]) {
      geo.setAttribute(name, new T.Float32BufferAttribute(data, size));
    }
    geo.setIndex(indices);
    const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: .54, metalness: 0, side: T.DoubleSide });
    mat.name = 'Groom • fibres';
    const hair = new T.Mesh(geo, mat);
    hair.name = 'Groom • locks';
    return hair;
  }
  return { point, grid, mesh };
}

export function buildHighHair(THREE, spec = {}, root) {
  const group = new THREE.Group();
  group.name = 'Actor hair';
  if (spec.showHair === false) return group;
  const hair = spec.hair || {};
  const style = Object.hasOwn(DROP, hair.style) ? hair.style : 'short';
  const g = hair.groom || {};
  const length = unit(g.length), volume = unit(g.volume), density = unit(g.density);
  const curl = unit(g.curl), bangs = unit(g.bangs), part = unit(g.part) * 2 - 1;
  const rnd = randomSource(Number.isFinite(g.seed) ? clamp(Math.round(g.seed), 1, 999) : 1);
  const noise = () => rnd() * 2 - 1;
  const V = THREE.Vector3;
  const base = new THREE.Color(color(spec.colors?.hair, color(hair.color, '#2b2118')));
  const highlight = new THREE.Color(color(g.highlight, '#ce986d'));
  const streak = unit(g.streak, 0);
  const tied = style === 'bun' || style === 'ponytail';
  const clipped = style === 'undercut';
  const short = clipped || style === 'short';
  const curly = style === 'curly';
  const lift = (.005 + .020 * volume) * (tied ? .52 : curly ? 1.65 : 1);
  const drop = DROP[style] * (.47 + 1.06 * length);
  const followers = 2 + Math.round(density * 6);
  const { grid, point, mesh } = strandBatch(THREE);
  const y0 = 1.606, z0 = .010;
  function direction(a, b) {
    return new V(Math.sin(a) * Math.sin(b), Math.cos(b), Math.cos(a) * Math.sin(b));
  }
  function shell(n, offset) {
    const ry = .083 + .023 * ease(.0, -.85, n.y);
    return new V(n.x * (.076 + offset), y0 + n.y * (ry + offset), z0 + n.z * (.093 + .005 * n.z + offset));
  }

  // Fit a dark underlayer to the crown. Vary the edge and follicle lightness
  // separately so adjacent locks never expose a uniform painted hairline.
  grid(136, 24, (u, t) => {
    const a = (2 * u - 1) * PI;
    const b = t * (hairline(a) + .022 * Math.sin(a * 54) + .012 * Math.sin(a * 37));
    const n = direction(a, b);
    const p = shell(n, .003 - .005 * ease(.92, 1, t));
    const fade = clipped ? ease(.64, 1, t) * 1.65 : 0;
    point(p, n, u, t, base, .47 + fade + .13 * Math.sin(a * 79 + 3 * t));
  });

  // Orthogonal frames follow the centreline. Rotate each fibre's normal
  // across its width, fading its tip and drawing loose ends independently.
  function lock(path, segments, width, tint, strandCount = followers) {
    const guide = Array.from({ length: segments + 1 }, (_, j) => path(j / segments));
    // Soften the transition from scalp contact to free fall without moving
    // the rooted end or rounding off the cut tips.
    let past = guide[0][0];
    for (let j = 1; j < segments; ++j) {
      const current = guide[j][0];
      guide[j][0] = current.clone().multiplyScalar(.50).addScaledVector(past, .25).addScaledVector(guide[j + 1][0], .25);
      past = current;
    }
    const frames = [];
    for (let j = 0; j <= segments; ++j) {
      const [p, radial] = guide[j];
      const tangent = new V().subVectors(guide[Math.min(segments, j + 1)][0], guide[Math.max(0, j - 1)][0]).normalize();
      const across = new V().crossVectors(radial, tangent);
      if (across.lengthSq() < 1e-8) across.copy(frames[j - 1]?.across || new V(1, 0, 0));
      across.normalize();
      if (j && across.dot(frames[j - 1].across) < 0) across.negate();
      const normal = new V().crossVectors(tangent, across).normalize();
      frames.push({ p, tangent, normal, across });
    }
    // Draw both random values even when a lock has a manual tint. Re-dyeing
    // one lock must never regenerate the rest of the hairstyle.
    const dyed = rnd() < streak, mix = .65 + .35 * rnd();
    const dye = tint || (dyed ? base.clone().lerp(highlight, mix) : base);
    const brightness = .72 + rnd() * .52;
    const p = new V(), n = new V();
    for (let k = 0; k <= strandCount; ++k) {
      const phase = rnd() * TAU, strand = k > 0;
      const offset = strand ? noise() * .94 : 0;
      const w = strand ? .024 + .077 * rnd() : 1;
      const feather = strand ? width * noise() * .86 : 0;
      const value = brightness * (strand ? .64 + rnd() * 1.22 : 1);
      grid(strand ? 1 : 4, segments, (u, t, j) => {
        const { p: centre, tangent, normal, across } = frames[j];
        const end = ease(.72, 1, t);
        const radius = width * (.64 + .36 * ease(0, .24, t)) * (1 - .95 * end);
        const f = u * 2 - 1;
        const spread = offset + f * w + (strand ? .12 * Math.sin(phase + 10 * t) : 0);
        const crest = .24 * (1 - spread * spread) + (strand ? .045 + .05 * Math.sin(phase + 4 * t) : 0);
        p.copy(centre).addScaledVector(across, radius * spread + feather * end)
          .addScaledVector(normal, crest * radius + Math.abs(feather) * end * .46).addScaledVector(tangent, end * feather);
        n.copy(normal).addScaledVector(across, .43 * spread + (strand ? .23 * f : 0)).normalize();
        const light = value * (.43 + .57 * ease(0, .27, t)) * (1.04 - .25 * spread * spread) * (1 + end * .14);
        point(p, n, u, t, dye, light);
      });
    }
  }

  // A part is a line over the crown, not a single pole. Guides fan out from
  // this line, turn at the parietal ridge, then clear the ear and shoulder.
  function fan(sign, q, edit) {
    const sweep = edit ? (unit(edit.sweep) - .5) * 1.45 : 0;
    // Front locks curve around a temple before falling past the eyes.
    // Even the largest sweep must finish outside the orbital region.
    const a = edit ? clamp(.78 + .75 * Math.abs(edit.azimuth) + sign * sweep, .79, PI) : blend(.83, PI, q);
    const front = 1 - ease(.86, 1.44, a), rear = ease(1.7, 2.82, a);
    const rootZ = blend(.77, -.50, q) + noise() * .028;
    const rootX = (part * .41 + sign * .009) * (1 - .44 * q);
    const origin = new V(rootX, Math.sqrt(1 - rootZ * rootZ - rootX * rootX), rootZ);
    const aEnd = sign * a + (edit ? 0 : noise() * .063);
    const end = direction(aEnd, PI / 2);
    const d = edit ? .022 + unit(edit.length) * .46
      : short ? (.010 + .023 * front + .075 * rear + .017 * (1 - rear)) * (.5 + length) * (clipped ? .48 : 1)
        : drop * (1 - .08 * front - .06 * rear);
    const fall = d * (1 + (short || curly ? .28 : .09) * noise());
    const c = edit ? unit(edit.curl) : curl;
    const amp = (curly ? .007 + .010 * c : .001 + .016 * c * c) * (short ? .51 : 1);
    const wave = (curly ? 79 + 37 * c : 20 + 42 * c) * (1 + .13 * noise());
    const phase = 15 * q + noise() * .61;
    const liftHere = lift * (.56 + rnd() * .66) * (clipped ? 1 - .82 * ease(.12, .55, q) : 1) + (edit ? .008 : 0);
    const turn = .14 / (.14 + fall);
    const crown = Math.acos(clamp(origin.dot(end), -.99999, .99999));
    const inv = 1 / Math.sin(crown);
    const arc = (u) => origin.clone().multiplyScalar(Math.sin((1 - u) * crown) * inv)
      .addScaledVector(end, Math.sin(u * crown) * inv).normalize();
    const segments = 18 + Math.round(fall * (curly ? 152 : 78));
    lock(t => {
      const u = Math.min(1, t / turn);
      const n = arc(u);
      if (edit) { n.x += .20 * sweep * Math.sin(u * PI); n.normalize(); }
      const x = Math.max(0, (t - turn) / (1 - turn));
      const down = fall * x;
      const theta = phase + wave * (down + u * .043);
      const envelope = ease(.08, .95, u);
      const rise = .002 + liftHere * (.56 * envelope + .82 * Math.sin(PI * u * .84));
      const p = shell(n, rise);
      const az = Math.atan2(n.x, n.z);
      const lateral = new V(Math.cos(az), 0, -Math.sin(az));
      p.addScaledVector(lateral, amp * Math.sin(theta) * envelope);
      p.addScaledVector(n, amp * (.35 + .53 * Math.cos(theta)) * envelope);
      p.y -= down;
      if ((!short && !tied) || edit) {
        // The guiding envelope rolls over the ear before the loose lengths
        // either drape in front of the clavicle or fall behind the shoulder.
        const side = ease(1.19, 1.44, a) * (1 - ease(1.84, 2.10, a));
        p.x += sign * side * .006 * ease(.58, 1, u);
        const shoulder = ease(.087, .228, down) * ease(.130, .176, fall);
        const drape = ease(.196, .321, down);
        if (a < 1.39) {
          p.z += shoulder * (.031 + .062 * ease(.79, 1.48, a)) + drape * .054;
          p.x += sign * .009 * shoulder;
        } else {
          p.z -= shoulder * (.025 + .129 * (1 - ease(1.30, 2.50, a)));
          p.x += sign * .019 * shoulder * Math.sin(a);
        }
        if (style === 'bob' && !edit) p.addScaledVector(n, -.020 * ease(.43, 1, x));
        settle(p, a < 1.39);
      } else {
        p.addScaledVector(n, -(.012 + rear * .024) * x * x);
      }
      return [p, n];
    }, segments, (edit ? .0055 : .0065) * (.85 + .34 * density), edit?.tint ? new THREE.Color(edit.tint) : null);
  }

  if (!tied) {
    const count = 40 + Math.round(20 * density);
    for (const sign of [-1, 1]) {
      for (let i = 0; i < count; ++i) fan(sign, (i + .5 + noise() * .35) / count);
    }
  } else {
    // Hair pulled away from the face. The gather lies above the occiput;
    // the knot and ponytail both begin at the same binding.
    const knot = style === 'bun';
    const gather = new V(0, knot ? 1.667 : 1.635, knot ? -.064 : -.081);
    for (let i = 0; i < 104; ++i) {
      const a = (i / 104 * 2 - 1) * PI;
      const root = direction(a, hairline(a) * (.94 + .07 * rnd()));
      const target = new V(.083 * Math.sin(a), (gather.y - y0) * 11, -1).normalize();
      const height = lift * (.80 + rnd() * .47);
      lock(t => {
        const n = root.clone().lerp(target, t).add(new V(part * .22, .58, 0).multiplyScalar(Math.sin(PI * t))).normalize();
        const p = shell(n, .001 + height * Math.sin(PI * t));
        p.lerp(gather, ease(.65, 1, t));
        return [p, n];
      }, 20, .006);
    }
    const radius = (.031 + .028 * volume) * (.76 + .48 * length);
    for (let i = 0; i < 52; ++i) {
      const a = i * TAU / 52, r = radius * (.74 + .28 * rnd()), end = drop * (.80 + .32 * rnd());
      lock(t => {
        if (knot) {
          const b = TAU * t, twist = a + 1.9 * t;
          const n = new V(Math.sin(twist) * Math.sin(b), Math.cos(twist) * Math.sin(b), Math.cos(b));
          return [gather.clone().addScaledVector(n, r).add(new V(0, r * .38, -r * .70)), n];
        }
        const theta = a + (1 + curl) * t;
        const n = new V(Math.sin(theta), 0, Math.cos(theta));
        const p = gather.clone().addScaledVector(n, r * (.40 + .45 * ease(0, .32, t)) * (1 - .42 * t));
        p.x += t * (.009 + .027 * curl) * Math.sin(8 * t);
        p.y += .027 * Math.sin(2 * PI * t) * (1 - t) - end * Math.pow(t, 1.44) + .026 * ease(0, .15, t) * Math.cos(theta);
        p.z -= (.066 + .009 * Math.sin(t * (6 + curl * 13))) * (1 - Math.exp(-7 * t));
        settle(p, false);
        return [p, n];
      }, knot ? 28 : 35, .0052, null, 3);
    }
  }
  if (clipped) {
    // Raised forelock combed across the close-cut sides.
    for (let i = 0; i < 47; i++) {
      const q = (i + .5) / 47;
      const height = (.012 + .025 * volume + .015 * length) * (.75 + .37 * rnd());
      const side = part > 0 ? -1 : 1;
      const start = direction((q * 1.94 - .97) * side, 1.12 + .15 * bangs + noise() * .075);
      const end = direction((1.62 + 1.55 * (1 - q)) * side, .86 + .69 * q + noise() * .14);
      lock(t => {
        const n = start.clone().lerp(end, t);
        n.x += side * (.10 + .14 * Math.abs(part)) * Math.sin(t * PI);
        n.y += .10 * Math.sin(t * PI);
        n.normalize();
        const p = shell(n, .003 + height * Math.sin(Math.sqrt(t) * PI));
        return [p, n];
      }, 22, .006);
    }
  } else {
    // Bangs set the distance to the eyebrow independently of the overall cut.
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 18; ++i) {
        const q = (i + .5) / 18;
        const spread = .39 * part + sign * (1.21 * q - .09);
        const b = 1.15 + bangs * (.39 + q * .054) + .029 * Math.sin(10 * q) + noise() * .028;
        const strength = .56 + .57 * rnd();
        lock(t => {
          const a = blend(.47 * part, spread, ease(.04, 1.10, t))
            + (.14 * sign * q + .16 - .28 * part) * Math.sin(PI * t);
          const n = direction(a, blend(.41, b, t));
          const p = shell(n, .002 + strength * lift * (Math.sin(t * 2.79) + .16));
          return [p, n];
        }, 18, .0059);
      }
    }
  }

  if (Array.isArray(g.locks)) {
    for (const edit of g.locks.slice(0, 12)) {
      if (!edit || typeof edit !== 'object') continue;
      const a = clamp(Number.isFinite(edit.azimuth) ? edit.azimuth : 0, -PI, PI);
      fan(a < 0 ? -1 : 1, clamp((Math.abs(a) - .83) / (PI - .83), 0, 1),
        { ...edit, azimuth: a, tint: color(edit.tint, null) });
    }
  }
  group.add(mesh());
  return group;
}
