// The stones you stack: their shapes, their colours, where they lie to begin with, and the cairn that someone left before you came.
import * as THREE from 'three';
import { V, rng, lerp, smooth, noise3, hex, mixc, pick, jitter } from './util.js';
import { ball, Strokes } from './world.js';
import { Shape, Pile, Floor, qaxis, qmul, TUNE } from './physics.js';
import { stoneMat, stoneShadowMat } from './shaders.js';

// s: half-widths. at: where it lies on the big rock.
// plump, flat: how square it is seen from above and from the side (2 is an egg, 3 a cushion). lean: how much fuller one end is. wave: how far its outline wanders.
// cuts: broad worn faces, cut: how near the middle they lie, worn: how round their edges are (low is rounder).
// fleck: how speckled. vein: a white line of quartz through it, or, below zero, how clearly it is laid down in bands.
const S = (seed, s, col, at, o = {}) => ({ seed, s, col: hex(col), at, plump: 2.25, flat: 2.45, lean: .10, wave: .05, cuts: 2, cut: .92, worn: 9, fleck: .5, ...o });
export const SETS = {
  creek: [ // rounded by the stream: rose granite, moss-grey, cream
    S(101, [.52, .205, .43], 0xc28b74, [-1.12, .36], { fleck: 1, flat: 2.7 }), S(102, [.44, .185, .38], 0x949a98, [1.08, .36], { fleck: .45, lean: .16 }), S(103, [.37, .215, .33], 0xc2b69f, [1.02, -.46], { fleck: .9 }), S(104, [.34, .155, .30], 0x78828c, [.60, 1.04], { fleck: .15, vein: .026 }),
    S(105, [.29, .165, .26], 0xd0ab8c, [-.74, 1.10], { fleck: .7, lean: .14 }), S(106, [.25, .125, .215], 0x9ea68f, [.62, -1.00], { fleck: .3, vein: -.6 }), S(107, [.19, .115, .165], 0x8d8781, [-.14, 1.22], { fleck: .5 }), S(108, [.32, .34, .27], 0xaaa298, [-1.02, -.62], { fleck: .9, flat: 2.1, lean: .12 }),
  ],
  mountain: [ // slabs, their corners long since gone: slate, pale limestone, a rusty one
    S(6531, [.50, .195, .42], 0xb98d70, [-1.02, .24], { flat: 2.9, plump: 2.4, cuts: 5, cut: .92, worn: 8, fleck: .3, vein: -.7 }), S(3322, [.43, .180, .37], 0xd8cfbf, [.98, .34], { flat: 2.8, cuts: 4, cut: .91, fleck: .45 }), S(2853, [.36, .20, .32], 0x67708a, [1.00, -.48], { flat: 2.7, cuts: 4, cut: .90, fleck: .12, vein: .028 }), S(2374, [.34, .145, .29], 0xc99e66, [.62, 1.00], { flat: 2.8, plump: 2.4, cuts: 4, cut: .91, worn: 8, fleck: .3, vein: -.8 }),
    S(4665, [.28, .17, .25], 0xdfd6c7, [-.66, .92], { flat: 2.6, cuts: 4, cut: .91, fleck: .5 }), S(206, [.25, .12, .21], 0x9d6a58, [.48, -.86], { flat: 2.7, cuts: 4, cut: .90, fleck: .25, vein: -.5 }), S(207, [.185, .115, .16], 0xcfc8ba, [-.14, 1.22], { cuts: 3, cut: .88, fleck: .4 }), S(208, [.36, .37, .27], 0x6c7282, [-.74, -.66], { flat: 2.2, cuts: 6, cut: .85, worn: 9, lean: .20, fleck: .2 }),
  ],
  shore: [ // tumbled smooth by the sea: sandstone, chalk, dark basalt with a white band
    S(1801, [.52, .19, .43], 0xcfa983, [-1.12, .36], { cuts: 0, fleck: .3, vein: -.8 }), S(7202, [.43, .18, .38], 0x616774, [1.08, .36], { cuts: 0, fleck: .1, vein: .034 }), S(353, [.37, .195, .33], 0xe0d4c0, [1.02, -.46], { cuts: 0, fleck: .2 }), S(934, [.34, .15, .295], 0xbd8e7e, [.60, 1.04], { cuts: 0, fleck: .6 }),
    S(6015, [.285, .165, .255], 0x918d97, [-.74, 1.10], { cuts: 0, fleck: .8 }), S(2336, [.25, .12, .215], 0xdabc9f, [.62, -1.00], { cuts: 0, fleck: .2, vein: -.6 }), S(307, [.19, .11, .165], 0x6e6e75, [-.14, 1.22], { cuts: 0, fleck: .1, vein: .022 }), S(308, [.31, .33, .27], 0xc0b29f, [-.88, -.58], { cuts: 1, flat: 2.1, fleck: .7 }),
  ],
};
export const MID = [0, .10]; // the middle of the flat top of the big rock
export const onTop = (x, z) => Math.hypot((x - MID[0]) / 2.05, (z - MID[1]) / 1.62); // below 1 on the big rock

// A stone worn round by water: a plump ellipsoid, a little fuller at one end, with a broad flat place or two. Smooth everywhere,
// so that its outline is one clean line. Gives how far the surface lies in the direction x, y, z.
export function pebbleForm(r, { plump, flat, lean, wave, cuts, cut, worn }) {
  const a = r() * 6.283, b = r() * 6.283, c = r() * 6.283, lx = Math.cos(a) * lean, lz = Math.sin(a) * lean, w2 = wave * (.6 + .6 * r()), w3 = wave * (.5 + .7 * r()), c2 = Math.cos(b) * w2, s2 = Math.sin(b) * w2, c3 = Math.cos(c) * w3, s3 = Math.sin(c) * w3, belly = (r() - .5) * .16, s = Math.floor(r() * 1000), faces = [];
  for (let i = 0; i < cuts; i++) { const t = i * 2.39996 + r() * 1.2 + a, y = (r() - .5) * 1.1, k = Math.sqrt(1 - y * y); faces.push([Math.cos(t) * k, y, Math.sin(t) * k, cut + (r() - .5) * .10]); }
  return (x, y, z) => {
    const round = Math.pow(Math.pow(Math.pow(Math.abs(x), plump) + Math.pow(Math.abs(z), plump), flat / plump) + Math.pow(Math.abs(y), flat), -1 / flat), h = x * x + z * z;
    let k = round * (1 + x * lx + z * lz + c2 * (x * x - z * z) + s2 * 2 * x * z + c3 * (x * x - 3 * z * z) * x + s3 * (3 * x * x - z * z) * z - belly * y * h + .045 * (noise3(x * 1.7 + 9, y * 1.7 + 9, z * 1.7 + 9, s) - .5));
    if (faces.length) { let e = Math.exp(-worn * k); for (const f of faces) { const d = x * f[0] + y * f[1] + z * f[2]; if (d > .1) e += Math.exp(-worn * f[3] / d); } k = -Math.log(e) / worn; }
    return k;
  };
}
export const formOf = d => pebbleForm(rng(d.seed), d);

// Lays out the stones of a place: first as the old cairn, then each where it will lie. Both are found by letting them settle.
export function* gather(place, land, on) {
  const set = SETS[place], floor = new Floor(3.4, 150, (x, z) => land.solidY(x, z)); yield* floor.bake();
  const pile = new Pile(floor, (x, z) => land.wetAt(x, z) > .03 ? land.near(x, z).q.y : null, on), stones = [];
  for (const d of set) { const form = formOf(d), shape = yield* Shape.make(form, d.s), body = pile.add(shape); body.off = true; stones.push({ d, form, shape, body, home: null, old: null }); yield; }
  const quiet = { ...TUNE }, rest = function* (n) { for (let i = 0; i < n; i++) { pile.step(1 / 60); if (i % 3 === 2) yield; } };
  // how each lies by itself on level ground: its middle is then right above the point it rests on
  const plain = new Floor(20, 2, () => 0); yield* plain.bake(); const alone = new Pile(plain); for (const [i, s] of stones.entries()) { s.flat = alone.add(s.shape); s.flat.set([i * 2 - 7, s.shape.half[1] + .02, 0]); } TUNE.bed = .012; for (let i = 0; i < 150; i++) { alone.step(1 / 60); if (i % 6 === 5) yield; } Object.assign(TUNE, quiet);
  // where they lie
  for (const s of stones) { const [x, z] = s.d.at, b = s.body; b.off = false; b.set([x, 0, z], qmul(qaxis(0, 1, 0, s.d.seed * 1.7), s.flat.q)); const lo = b.tip(-1); b.p[1] = floor.at(lo[0], lo[2]) - lo[1] + .03; }
  yield* rest(130); for (const s of stones) { s.home = { p: [...s.body.p], q: [...s.body.q] }; s.body.off = true; } pile.touch.clear(); pile.pairs.clear();
  // the old cairn, built as you would build it: each stone in that pose, turned until its top comes closest to the middle, with its
  // lowest point set on the highest point of the one below. Then it has to hold by itself, though with a little more grip than you get.
  TUNE.bed = .16; let top = null, mid = [MID[0] + .05, MID[1]];
  for (const k of [0, 1, 2, 3, 4, 5, 6]) {
    const s = stones[k], b = s.body, at = top || [mid[0], floor.at(mid[0], mid[1]), mid[1]]; let best = 9, pose = null; b.off = b.asleep = false;
    for (let i = 0; i < 18; i++) { const q = qmul(qaxis(0, 1, 0, i * .349 + k * 1.9), s.flat.q); b.set([0, 0, 0], q); const lo = b.tip(-1), hi = b.tip(), p = [at[0] - lo[0], at[1] - lo[1] + .002, at[2] - lo[2]], off = Math.hypot(p[0] + hi[0] - mid[0], p[2] + hi[2] - mid[1]) + .8 * Math.hypot(p[0] - mid[0], p[2] - mid[1]) + .6 * Math.hypot(lo[0], lo[2]); if (off < best) { best = off; pose = [p, q]; } }
    b.set(...pose); yield* rest(45); top = b.tip();
  }
  yield* rest(60);
  Object.assign(TUNE, quiet); for (const s of stones) { s.old = s.body.off ? s.home : { p: [...s.body.p], q: [...s.body.q] }; s.body.off = false; s.body.set(s.old.p, s.old.q); s.body.asleep = true; } pile.touch.clear(); pile.pairs.clear();
  return { floor, pile, stones, ...(yield* paintStones(stones, land.tint)) };
}

// one mesh and one sheet of brush strokes for all the stones of a place; which stone a corner belongs to is written on it
function* paintStones(stones, tint) {
  const P = [], N = [], C = [], A = [], I = [], st = new Strokes();
  for (const [g, { d, form, shape }] of stones.entries()) {
    const r = rng(d.seed + 7), [sx, sy, sz] = d.s, [cx, cy, cz] = shape.c, seed = r(), kin = new Map(), t = [];
    const at = v => { const l = Math.hypot(v.x, v.y, v.z), x = v.x / l, y = v.y / l, z = v.z / l, k = form(x, y, z); return V(x * k * sx - cx, y * k * sy - cy, z * k * sz - cz); };
    const surf = v => { const u = Math.abs(v.y) < .9 ? V(0, 1, 0) : V(1, 0, 0), a = V().crossVectors(v, u).normalize(), b = V().crossVectors(v, a), e = .05, p = at(v), n = V().crossVectors(at(v.clone().addScaledVector(a, e)).sub(p), at(v.clone().addScaledVector(b, e)).sub(p)).normalize(); if (n.dot(p) < 0) n.negate(); return { p: p.addScaledVector(n, .005), n }; }; // (painted half a centimetre fuller than it is, so that two stones that touch are seen to touch)
    const hue = p => { const k = noise3(p.x * 1.9 + 30 + seed * 9, p.y * 3.2 + 30, p.z * 1.9 + 30, 4); return mixc(mixc(d.col, tint.cool, smooth(.48, .80, k) * .26), tint.pale, smooth(.46, .16, k) * .26); };
    let i = -1; for (const v of ball(15)) {
      i++; const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`; let j = kin.get(key);
      if (j === undefined) { const { p, n } = surf(v); kin.set(key, j = P.length / 3); P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); C.push(...hue(p)); A.push(g, d.fleck, d.vein || 0, seed); }
      t[i % 3] = j; if (i % 3 === 2) I.push(...t); if (i % 300 === 299) yield;
    }
    for (let i = 0, n = Math.floor((sx * sz + sx * sy + sy * sz) * 2.6 * 40); i < n; i++) { // a few soft strokes that follow the turn of the stone; at its edge they fade, so that the outline stays clean
      const v = V(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize(), { p, n: m } = surf(v), u = V().crossVectors(m, V(0, 1, 0)); if (u.lengthSq() < .02) u.set(1, 0, .3); u.normalize(); u.applyAxisAngle(m, (r() - .5) * .5);
      const c = hue(p), w = (.055 + .085 * r()) * (.55 + Math.min(sx, sz));
      if (d.vein > 0 && Math.abs(p.y) < .10) continue; // leave the white line clear
      st.add(p, m, u, w * 1.7, w * (.34 + .24 * r()), jitter(r, c, .045, .012), { brush: r() < .75 ? 0 : 1, seed: r(), group: g }); if (i % 40 === 39) yield;
    }
  }
  const g = new THREE.BufferGeometry(); [['position', P, 3], ['normal', N, 3], ['aCol', C, 3], ['aAux', A, 4]].forEach(([k, a, n]) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n))); g.setIndex(I);
  const scene = new THREE.Group(), shadow = new THREE.Mesh(g, stoneShadowMat()); scene.add(new THREE.Mesh(g, stoneMat()), st.mesh(true)); for (const m of [...scene.children, shadow]) m.frustumCulled = false; return { scene, shadow };
}
