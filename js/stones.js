// The stones you stack: their shapes, their colours, where they lie to begin with, and the cairn that someone left before you came.
import * as THREE from 'three';
import { V, rng, lerp, smooth, noise3, hex, mixc, pick, jitter } from './util.js';
import { rockForm, ball, Strokes } from './world.js';
import { Shape, Pile, Floor, qaxis, TUNE } from './physics.js';
import { stoneMat, stoneShadowMat } from './shaders.js';

// s: half-widths. at: where it lies on the big rock. up: how it stands in the cairn (a turn about x, y, z)
// worn, rough, planes: see rockForm. fleck: how speckled. vein: a white line of quartz through it.
const S = (seed, s, col, at, o = {}) => ({ seed, s, col: hex(col), at, planes: 14, worn: 9, rough: .55, lo: .80, hi: .98, fleck: .5, ...o });
export const SETS = {
  creek: [ // rounded by the stream: warm granite, moss-grey, one red one
    S(101, [.52, .215, .43], 0xc08a72, [-1.12, .36], { fleck: 1 }), S(102, [.44, .19, .38], 0x8f9396, [1.08, .36], { fleck: .4 }), S(103, [.37, .22, .33], 0xb7ac98, [1.02, -.46], { fleck: .9 }), S(104, [.34, .165, .30], 0x747c86, [.60, 1.04], { fleck: .3, vein: .030 }),
    S(105, [.29, .175, .26], 0xc9a184, [-.74, 1.10], { fleck: .8 }), S(106, [.25, .125, .215], 0x9aa08c, [.62, -1.00], { fleck: .4 }), S(107, [.19, .120, .165], 0x86807c, [-.14, 1.22], { fleck: .5 }), S(108, [.33, .34, .27], 0xa29a92, [-1.02, -.62], { fleck: .9, planes: 12, worn: 11 }),
  ],
  mountain: [ // broken rather than worn: slate, pale limestone, a rusty one
    S(6531, [.50, .205, .42], 0xb98a6c, [-1.02, .24], { worn: 14, rough: .8, planes: 13, fleck: .3 }), S(3322, [.43, .185, .37], 0xd9d0c0, [.98, .34], { worn: 13, rough: .8, fleck: .5 }), S(2853, [.36, .21, .32], 0x626a80, [.80, -.36], { worn: 13, rough: .8, fleck: .3, vein: .034 }), S(2374, [.34, .15, .29], 0xc99a5e, [.62, 1.00], { worn: 13, rough: .7, fleck: .5 }),
    S(4665, [.28, .18, .25], 0xe2d9ca, [-.66, .92], { worn: 13, rough: .8, fleck: .6 }), S(206, [.25, .12, .21], 0x9a6250, [.62, -1.00], { worn: 13, rough: .8, fleck: .3 }), S(207, [.185, .12, .16], 0xd0c9bb, [-.14, 1.22], { worn: 12, rough: .8, fleck: .4 }), S(208, [.36, .37, .27], 0x6a6f7e, [-.74, -.66], { worn: 15, rough: 1, planes: 11, lo: .74, fleck: .3 }),
  ],
  shore: [ // tumbled smooth by the sea: sandstone, chalk, dark basalt with a white band
    S(1801, [.52, .20, .43], 0xcaa27c, [-1.12, .36], { worn: 7, rough: .35, fleck: .5 }), S(7202, [.43, .185, .38], 0x5f6470, [1.08, .36], { worn: 7, rough: .35, fleck: .2, vein: .040 }), S(353, [.37, .205, .33], 0xe2d5c0, [1.02, -.46], { worn: 7, rough: .35, fleck: .3 }), S(934, [.34, .155, .295], 0xb98878, [.60, 1.04], { worn: 7, rough: .35, fleck: .7 }),
    S(6015, [.285, .17, .255], 0x8b8790, [-.74, 1.10], { worn: 7, rough: .35, fleck: .9 }), S(2336, [.25, .12, .215], 0xd9b79a, [.62, -1.00], { worn: 7, rough: .35, fleck: .3 }), S(307, [.19, .115, .165], 0x6b6a70, [-.14, 1.22], { worn: 7, rough: .35, fleck: .2, vein: .026 }), S(308, [.32, .33, .27], 0xbfb09c, [-.88, -.58], { worn: 8, rough: .45, fleck: .8 }),
  ],
};
export const MID = [0, .10]; // the middle of the flat top of the big rock
export const onTop = (x, z) => Math.hypot((x - MID[0]) / 2.05, (z - MID[1]) / 1.62); // below 1 on the big rock

export const formOf = d => rockForm(rng(d.seed), d.planes, 0, d);

// Lays out the stones of a place: first as the old cairn, then each where it will lie. Both are found by letting them settle.
export function* gather(place, land, on) {
  const set = SETS[place], floor = new Floor(3.4, 150, (x, z) => land.solidY(x, z)); yield* floor.bake();
  const pile = new Pile(floor, (x, z) => land.wetAt(x, z) > .03 ? land.near(x, z).q.y : null, on), stones = [];
  for (const d of set) { const form = formOf(d), shape = yield* Shape.make(form, d.s), body = pile.add(shape); body.off = true; stones.push({ d, form, shape, body, home: null, old: null }); yield; }
  const quiet = { ...TUNE }, rest = function* (n) { for (let i = 0; i < n; i++) { pile.step(1 / 60); if (i % 3 === 2) yield; } };
  // where they lie
  for (const s of stones) { const [x, z] = s.d.at, b = s.body; b.off = false; b.set([x, floor.at(x, z) + s.shape.half[1] + .06, z], qaxis(0, 1, 0, s.d.seed * 1.7)); }
  yield* rest(130); for (const s of stones) { s.home = { p: [...s.body.p], q: [...s.body.q] }; s.body.off = true; } pile.touch.clear(); pile.pairs.clear();
  // the old cairn: widest at the bottom, each set over the middle of the one below, with a little more hold than usual while it is built
  TUNE.bed = .16; let at = [MID[0] + .05, 0, MID[1]], top = floor.at(at[0], at[2]);
  for (const [i, k] of [0, 1, 2, 3, 4, 5, 6].entries()) {
    const s = stones[k], b = s.body; b.off = false; b.set([at[0] + Math.sin(i * 2.3) * .03, top + s.shape.half[1] + .02, at[2]], qaxis(0, 1, 0, i * 1.9 + .4)); yield* rest(50); const t = b.tip(); at = [lerp(b.p[0], t[0], .5), 0, lerp(b.p[2], t[2], .5)]; top = t[1];
  }
  Object.assign(TUNE, quiet); for (const s of stones) { s.old = s.body.off ? s.home : { p: [...s.body.p], q: [...s.body.q] }; s.body.off = false; s.body.set(s.old.p, s.old.q); s.body.asleep = true; } pile.touch.clear(); pile.pairs.clear();
  return { floor, pile, stones, ...(yield* paintStones(stones, land.tint)) };
}

// one mesh and one sheet of brush strokes for all the stones of a place; which stone a corner belongs to is written on it
function* paintStones(stones, tint) {
  const P = [], N = [], C = [], A = [], I = [], st = new Strokes();
  for (const [g, { d, form, shape }] of stones.entries()) {
    const r = rng(d.seed + 7), [sx, sy, sz] = d.s, [cx, cy, cz] = shape.c, seed = r(), kin = new Map(), t = [];
    const at = v => { const l = Math.hypot(v.x, v.y, v.z), x = v.x / l, y = v.y / l, z = v.z / l, k = form(x, y, z); return V(x * k * sx - cx, y * k * sy - cy, z * k * sz - cz); };
    const surf = v => { const u = Math.abs(v.y) < .9 ? V(0, 1, 0) : V(1, 0, 0), a = V().crossVectors(v, u).normalize(), b = V().crossVectors(v, a), e = .05, p = at(v), n = V().crossVectors(at(v.clone().addScaledVector(a, e)).sub(p), at(v.clone().addScaledVector(b, e)).sub(p)).normalize(); if (n.dot(p) < 0) n.negate(); return { p, n }; };
    const hue = p => { const k = noise3(p.x * 3.1 + 30 + seed * 9, p.y * 5 + 30, p.z * 3.1 + 30, 4); return mixc(mixc(d.col, tint.cool, smooth(.50, .72, k) * .42), tint.pale, smooth(.42, .2, k) * .42); };
    let i = -1; for (const v of ball(15)) {
      i++; const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`; let j = kin.get(key);
      if (j === undefined) { const { p, n } = surf(v); kin.set(key, j = P.length / 3); P.push(p.x, p.y, p.z); N.push(n.x, n.y, n.z); C.push(...hue(p)); A.push(g, d.fleck, d.vein || 0, seed); }
      t[i % 3] = j; if (i % 3 === 2) I.push(...t); if (i % 300 === 299) yield;
    }
    for (let i = 0, n = Math.floor((sx * sz + sx * sy + sy * sz) * 2.6 * 150); i < n; i++) { // strokes that follow the turn of the stone
      const v = V(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize(), { p, n: m } = surf(v), u = V().crossVectors(m, V(0, 1, 0)); if (u.lengthSq() < .02) u.set(1, 0, .3); u.normalize(); if (r() < .22) u.cross(m).normalize(); u.applyAxisAngle(m, (r() - .5) * .9);
      let c = hue(p); const q = r(); c = q < .10 ? mixc(c, tint.b, .30) : q < .22 ? mixc(c, tint.c, .30) : q < .27 ? mixc(c, tint.a, .28) : c; const w = (.055 + .085 * r()) * (.55 + Math.min(sx, sz));
      if (d.vein && Math.abs(p.y) < .10) continue; // leave the white line clear
      st.add(p, m, u, w * 1.35, w * (.36 + .26 * r()), jitter(r, c, .10, .03), { brush: r() < .6 ? 0 : 1, seed: r(), group: g }); if (i % 40 === 39) yield;
    }
  }
  const g = new THREE.BufferGeometry(); [['position', P, 3], ['normal', N, 3], ['aCol', C, 3], ['aAux', A, 4]].forEach(([k, a, n]) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n))); g.setIndex(I);
  const scene = new THREE.Group(), shadow = new THREE.Mesh(g, stoneShadowMat()); scene.add(new THREE.Mesh(g, stoneMat()), st.mesh(true)); for (const m of [...scene.children, shadow]) m.frustumCulled = false; return { scene, shadow };
}
