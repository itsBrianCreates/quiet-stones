// How stones lie on one another. A small rigid-body engine made for one job: a pile of a few stones that can be
// built slowly and knocked down quickly. Nothing in here knows about the painting.
//
// Each stone is a distance field (how far is this point from my surface?) and a shell of points on that surface.
// Two stones touch where the points of one dip into the field of the other.
//
// The one number that decides how hard the game is: TUNE.bed. Real stones are rough, and rest on more than one grain,
// so a stone stays up while the weight above a contact is within that distance of it.
export const TUNE = {
  gravity: 6.2,    // a little under a real fall, so there is time to see it go
  grip: .78,       // friction
  bed: .105,       // how far off centre a stone may be and still stay, for a middling stone (its half-width is about .35)
  fresh: .40,      // a contact starts with this much of its hold, and beds in over `age` seconds
  age: .8,
  jolt: .55, shake: 1.15, // a knock faster than this shakes the whole pile, the more the harder it was
  sub: 4, iter: 7, // steps to a frame, passes to a step
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const fib = n => Array.from({ length: n }, (_, i) => { const y = 1 - 2 * (i + .5) / n, a = i * 2.399963, k = Math.sqrt(1 - y * y); return [k * Math.cos(a), y, k * Math.sin(a)]; });
const SHELL = fib(280), FINE = fib(1400);

// ---------------------------------------------------------------- one stone's shape, measured about its centre of mass
export class Shape {
  // form(x, y, z): how far the surface is in that direction, before it is stretched by s
  static *make(form, s) {
    const o = new Shape(), [sx, sy, sz] = s; let v = 0; const c = [0, 0, 0], m = [0, 0, 0, 0, 0, 0]; // m: xx yy zz xy xz yz
    for (const [x, y, z] of FINE) { const r = form(x, y, z), r3 = r * r * r / 3, r4 = r ** 4 / 4, r5 = r ** 5 / 5; v += r3; c[0] += r4 * x; c[1] += r4 * y; c[2] += r4 * z; m[0] += r5 * x * x; m[1] += r5 * y * y; m[2] += r5 * z * z; m[3] += r5 * x * y; m[4] += r5 * x * z; m[5] += r5 * y * z; }
    yield; o.c = [c[0] / v * sx, c[1] / v * sy, c[2] / v * sz]; const [cx, cy, cz] = o.c, xx = m[0] / v * sx * sx - cx * cx, yy = m[1] / v * sy * sy - cy * cy, zz = m[2] / v * sz * sz - cz * cz, xy = m[3] / v * sx * sy - cx * cy, xz = m[4] / v * sx * sz - cx * cz, yz = m[5] / v * sy * sz - cy * cz;
    o.volume = v * 4 * Math.PI / FINE.length * sx * sy * sz; o.inertia = [yy + zz, xx + zz, xx + yy, -xy, -xz, -yz]; // for a mass of one
    o.pts = new Float32Array(SHELL.length * 3); o.r = 0; const box = [0, 0, 0];
    SHELL.forEach(([x, y, z], i) => { const r = form(x, y, z), p = [x * r * sx - cx, y * r * sy - cy, z * r * sz - cz]; o.pts.set(p, i * 3); o.r = Math.max(o.r, Math.hypot(...p)); p.forEach((q, k) => { box[k] = Math.max(box[k], Math.abs(q)); }); });
    o.half = box; yield;
    // the field: a first guess everywhere, then divided by how steep that guess is
    const n = o.n = 28, hx = box[0] + .07, hy = box[1] + .07, hz = box[2] + .07, g = new Float32Array(n * n * n), d = o.d = new Float32Array(n * n * n); o.h = [hx, hy, hz]; o.k = [(n - 1) / 2 / hx, (n - 1) / 2 / hy, (n - 1) / 2 / hz];
    for (let k = 0; k < n; k++) { for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = (i / o.k[0] - hx + cx) / sx, y = (j / o.k[1] - hy + cy) / sy, z = (k / o.k[2] - hz + cz) / sz, l = Math.max(1e-4, Math.hypot(x, y, z)); g[(k * n + j) * n + i] = l - form(x / l, y / l, z / l); } if (k % 3 === 2) yield; }
    const at = (i, j, k) => g[(clamp(k, 0, n - 1) * n + clamp(j, 0, n - 1)) * n + clamp(i, 0, n - 1)], side = i => i > 0 && i < n - 1 ? .5 : 1;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = (at(i + 1, j, k) - at(i - 1, j, k)) * side(i) * o.k[0], b = (at(i, j + 1, k) - at(i, j - 1, k)) * side(j) * o.k[1], e = (at(i, j, k + 1) - at(i, j, k - 1)) * side(k) * o.k[2]; d[(k * n + j) * n + i] = at(i, j, k) / Math.max(.4, Math.hypot(a, b, e)); }
    return o;
  }
  // distance to the surface (negative inside); the way out goes into N
  at(x, y, z) {
    const n = this.n, [kx, ky, kz] = this.k, a = (x + this.h[0]) * kx, b = (y + this.h[1]) * ky, c = (z + this.h[2]) * kz; if (!(a >= 0 && b >= 0 && c >= 0 && a < n - 1 && b < n - 1 && c < n - 1)) return 1;
    const i = a | 0, j = b | 0, k = c | 0, u = a - i, v = b - j, w = c - k, d = this.d, o = (k * n + j) * n + i, p = o + n * n;
    const a00 = d[o], a10 = d[o + 1], a01 = d[o + n], a11 = d[o + n + 1], b00 = d[p], b10 = d[p + 1], b01 = d[p + n], b11 = d[p + n + 1];
    const x00 = a00 + (a10 - a00) * u, x01 = a01 + (a11 - a01) * u, y00 = b00 + (b10 - b00) * u, y01 = b01 + (b11 - b01) * u, z0 = x00 + (x01 - x00) * v, z1 = y00 + (y01 - y00) * v;
    N[0] = (((a10 - a00) * (1 - v) + (a11 - a01) * v) * (1 - w) + ((b10 - b00) * (1 - v) + (b11 - b01) * v) * w) * kx; N[1] = ((x01 - x00) * (1 - w) + (y01 - y00) * w) * ky; N[2] = (z1 - z0) * kz;
    const l = Math.hypot(N[0], N[1], N[2]) || 1; N[0] /= l; N[1] /= l; N[2] /= l; return z0 + (z1 - z0) * w;
  }
}
const N = [0, 1, 0];

// ---------------------------------------------------------------- one stone
export class Body {
  constructor(id, shape) {
    this.id = id; this.shape = shape; this.mass = Math.pow(shape.volume, .62); // the big ones are not as heavy as they look: kinder to what is underneath
    this.im = 1 / this.mass; const [a, b, c, d, e, f] = shape.inertia.map(x => x * this.mass * 1.15), D = a * (b * c - f * f) - d * (d * c - f * e) + e * (d * f - b * e);
    this.il = [(b * c - f * f) / D, (a * c - e * e) / D, (a * b - d * d) / D, (e * f - d * c) / D, (d * f - e * b) / D, (d * e - a * f) / D]; // inverse, in its own axes
    this.p = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.R = new Float64Array(9); this.I = new Float64Array(6); this.asleep = false; this.still = 0; this.off = false; this.hand = null; this.turn();
  }
  set(p, q) { this.p = [...p]; if (q) this.q = [...q]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.still = 0; this.turn(); }
  turn() {
    const [x, y, z, w] = this.q, R = this.R; R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w); R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w); R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
    const [a, b, c, d, e, f] = this.il, I = this.I, t = (i, j) => { const r0 = R[i * 3], r1 = R[i * 3 + 1], r2 = R[i * 3 + 2], s0 = R[j * 3], s1 = R[j * 3 + 1], s2 = R[j * 3 + 2]; return r0 * (a * s0 + d * s1 + e * s2) + r1 * (d * s0 + b * s1 + f * s2) + r2 * (e * s0 + f * s1 + c * s2); };
    I[0] = t(0, 0); I[1] = t(1, 1); I[2] = t(2, 2); I[3] = t(0, 1); I[4] = t(0, 2); I[5] = t(1, 2);
  }
  // furthest point up (or, with s = -1, down)
  tip(s = 1) { const { pts } = this.shape, R = this.R; let b = -1e9, o = 0; for (let i = 0; i < pts.length; i += 3) { const y = (R[3] * pts[i] + R[4] * pts[i + 1] + R[5] * pts[i + 2]) * s; if (y > b) { b = y; o = i; } } const x = pts[o], y = pts[o + 1], z = pts[o + 2]; return [this.p[0] + R[0] * x + R[1] * y + R[2] * z, this.p[1] + b * s, this.p[2] + R[6] * x + R[7] * y + R[8] * z]; }
  // the middle of the patch on top that something else would rest on
  seat() { const { pts } = this.shape, R = this.R, top = this.tip()[1] - this.p[1]; let sx = 0, sz = 0, n = 0; for (let i = 0; i < pts.length; i += 3) { const x = pts[i], y = pts[i + 1], z = pts[i + 2], k = R[3] * x + R[4] * y + R[5] * z - top + .035; if (k > 0) { sx += k * (R[0] * x + R[1] * y + R[2] * z); sz += k * (R[6] * x + R[7] * y + R[8] * z); n += k; } } return [this.p[0] + sx / n, this.p[1] + top, this.p[2] + sz / n]; }
  // give it a push: j at an arm of r
  push(jx, jy, jz, rx, ry, rz, s) { const { v, w, I } = this, m = this.im * s; v[0] += jx * m; v[1] += jy * m; v[2] += jz * m; const x = (ry * jz - rz * jy) * s, y = (rz * jx - rx * jz) * s, z = (rx * jy - ry * jx) * s; w[0] += I[0] * x + I[3] * y + I[4] * z; w[1] += I[3] * x + I[1] * y + I[5] * z; w[2] += I[4] * x + I[5] * y + I[2] * z; }
  // how readily it gives way along n at an arm of r
  give(nx, ny, nz, rx, ry, rz) { const I = this.I, x = ry * nz - rz * ny, y = rz * nx - rx * nz, z = rx * ny - ry * nx; return this.im + x * (I[0] * x + I[3] * y + I[4] * z) + y * (I[3] * x + I[1] * y + I[5] * z) + z * (I[4] * x + I[5] * y + I[2] * z); }
}
export const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qaxis = (x, y, z, a) => { const l = Math.hypot(x, y, z) || 1, s = Math.sin(a / 2) / l; return [x * s, y * s, z * s, Math.cos(a / 2)]; };
const qnorm = q => { const l = Math.hypot(...q); for (let i = 0; i < 4; i++) q[i] /= l; return q; };
// the turn that is still missing between two poses, as an axis times an angle
export const qleft = (from, to) => { const d = qmul(to, [-from[0], -from[1], -from[2], from[3]]), s = d[3] < 0 ? -1 : 1, l = Math.hypot(d[0], d[1], d[2]); if (l < 1e-7) return [0, 0, 0]; const a = 2 * Math.atan2(l, d[3] * s) * s / l; return [d[0] * a, d[1] * a, d[2] * a]; };

// ---------------------------------------------------------------- the ground: a height for every place
export class Floor {
  constructor(size, n, height) { this.size = size; this.n = n; this.y = new Float32Array((n + 1) ** 2); this.height = height; }
  *bake() { const { n, size, y } = this; for (let j = 0; j <= n; j++) { for (let i = 0; i <= n; i++) y[j * (n + 1) + i] = this.height((i / n * 2 - 1) * size, (j / n * 2 - 1) * size); yield; } }
  // height here, with the way up in N
  at(x, z) {
    const { n, size, y } = this, k = n / 2 / size, a = clamp((x + size) * k, 0, n - .001), b = clamp((z + size) * k, 0, n - .001), i = a | 0, j = b | 0, u = a - i, v = b - j, o = j * (n + 1) + i, p = o + n + 1, y0 = y[o], y1 = y[o + 1], y2 = y[p], y3 = y[p + 1];
    const dx = ((y1 - y0) * (1 - v) + (y3 - y2) * v) * k, dz = ((y2 - y0) * (1 - u) + (y3 - y1) * u) * k, l = Math.hypot(dx, 1, dz); N[0] = -dx / l; N[1] = 1 / l; N[2] = -dz / l; return (y0 + (y1 - y0) * u) * (1 - v) + (y2 + (y3 - y2) * u) * v;
  }
}

// ---------------------------------------------------------------- the pile
const EARTH = 63, SLOP = .005, MARGIN = .012; // SLOP: resting stones are pressed this far into each other, so that no light ever shows between them
export class Pile {
  // water(x, z): the height of the water there, or null. on.hit(speed, body, other, point) and on.splash(body) tell the painting what happened.
  constructor(floor, water = () => null, on = {}) { this.floor = floor; this.water = water; this.on = on; this.bodies = []; this.touch = new Map(); this.pairs = new Map(); this.left = 0; this.time = 0; this.dice = 48271; }
  add(shape) { const b = new Body(this.bodies.length, shape); this.bodies.push(b); return b; }
  forget(b) { for (const [k, c] of this.touch) if (c.a === b || c.b === b) this.touch.delete(k); for (const [k, c] of this.pairs) if (c.a === b || c.b === b) this.pairs.delete(k); }
  // everything that leans on b, wakes with it
  wake(b, seen = new Set()) { if (seen.has(b)) return; seen.add(b); b.asleep = false; b.still = 0; for (const p of this.pairs.values()) if (p.b) { if (p.a === b) this.wake(p.b, seen); else if (p.b === b) this.wake(p.a, seen); } }
  // stones that touch, directly or through others
  group(b) { const seen = new Set([b]), go = [b]; while (go.length) { const c = go.pop(); for (const p of this.pairs.values()) if (p.b) { const o = p.a === c ? p.b : p.b === c ? p.a : null; if (o && !seen.has(o)) { seen.add(o); go.push(o); } } } return seen; }

  // what stands on what: how many stones up each one is, and the tallest cairn there is
  cairn() {
    const up = new Map(), on = this.bodies.filter(b => !b.off && !b.hand).sort((a, b) => a.p[1] - b.p[1]), earth = new Set(); for (const p of this.pairs.values()) if (!p.b) earth.add(p.a);
    for (const b of on) { let l = earth.has(b) ? 1 : 0; if (!l) for (const p of this.pairs.values()) if (p.b && p.ny > .3 && (p.a === b || p.b === b)) { const o = p.a === b ? p.b : p.a; if (o.p[1] < b.p[1] && up.get(o)) l = Math.max(l, up.get(o) + 1); } up.set(b, l); }
    let best = { n: 0, top: null, all: new Set() }; for (const b of on) if (up.get(b) > 1) { const all = [...this.group(b)].filter(o => up.get(o) > 1), n = all.length + 1; if (n > best.n) best = { n, all: new Set([...this.group(b)].filter(o => up.has(o))), top: all.reduce((a, o) => o.p[1] + o.shape.half[1] * .5 > a.p[1] + a.shape.half[1] * .5 ? o : a) }; } return best;
  }
  quiet() { return this.bodies.every(b => b.off || b.asleep || (!b.hand && b.still > .3)); }

  step(dt) { this.left += Math.min(dt, .05); const h = 1 / 60 / TUNE.sub; while (this.left >= h) { this.left -= h; this.sub(h); } }

  sub(h) {
    this.time += h; const { bodies, touch, pairs } = this; if (!bodies.some(b => !b.off && !b.asleep)) return;
    this.find(); const live = bodies.filter(b => !b.off && !b.asleep), cs = [...touch.values()].filter(c => c.on), ps = [...pairs.values()].filter(p => p.on), T = TUNE;
    // forces: weight, water, the hand
    for (const b of live) {
      const { v, w } = b; let g = T.gravity; const level = this.water(b.p[0], b.p[2]), sunk = level === null ? 0 : clamp((level - b.p[1]) / b.shape.half[1] * .5 + .5, 0, 1);
      if (sunk > .4 && !b.wet) { b.wet = true; if (v[1] < -.6) this.on.splash?.(b, Math.min(1.6, -v[1] / 2.2)); } else if (sunk === 0) b.wet = false;
      if (b.hand) this.hold(b, h); else { v[1] -= g * h * (1 - .45 * sunk); }
      const quiet = Math.hypot(...v) < .035 && Math.hypot(...w) < .09 ? 5 : 0, dv = Math.exp(-h * (.06 + 3.2 * sunk + quiet)), dw = Math.exp(-h * (.35 + 3.5 * sunk + quiet)); // the last tremble dies away
      for (let i = 0; i < 3; i++) { v[i] *= dv; w[i] *= dw; }
    }
    for (const c of cs) this.ready(c, h); for (const p of ps) { this.kick(p, p.l[0], p.l[1], p.l[2]); }
    for (let i = 0; i < T.iter; i++) { for (const c of cs) this.solve(c, true); for (const p of ps) this.roll(p); }
    for (const b of live) {
      const { p, v, w, q } = b, sp = Math.hypot(...w); if (sp > 14) for (let i = 0; i < 3; i++) w[i] *= 14 / sp;
      for (let i = 0; i < 3; i++) p[i] += v[i] * h; const d = qmul([w[0], w[1], w[2], 0], q); for (let i = 0; i < 4; i++) q[i] += d[i] * h * .5; qnorm(q); b.turn();
    }
    for (let i = 0; i < 2; i++) { for (const c of cs) this.solve(c, false); for (const p of ps) this.roll(p); } // take back the speed that only served to push things apart
    // a knock
    for (const p of ps) { let j = 0; for (const c of p.c) j += c.jn; p.load = j / h; const s = p.hit; if (s > .12 && p.age < .03 && !p.told) { p.told = true; this.on.hit?.(s, p.a, p.b, p.c[0]?.at); if (s > T.jolt && p.b) this.shake(p, s, ps); } p.age += h; }
    // to sleep, a whole pile at a time
    for (const b of live) { const e = Math.hypot(...b.v) + .3 * Math.hypot(...b.w); b.still = e < .028 && !b.hand ? b.still + h : 0; }
    const seen = new Set(); for (const b of live) if (!seen.has(b)) { const g = [...this.group(b)]; g.forEach(o => seen.add(o)); if (g.every(o => o.asleep || o.still > .55) && ps.some(p => g.includes(p.a))) for (const o of g) { o.asleep = true; o.v.fill(0); o.w.fill(0); } }
  }

  // ---- who touches whom
  find() {
    const { bodies, touch, pairs } = this; for (const a of bodies) if (!a.off && !a.asleep) for (const b of bodies) if (!b.off && b.asleep) { const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]); if (d > a.shape.r + b.shape.r + MARGIN) continue; L.length = 0; this.dip(a, b, 1, d); if (!L.length) this.dip(b, a, -1, d); if (L.length) this.wake(b); } // a touch wakes what was asleep
    for (const c of touch.values()) c.on = c.held = false; for (const p of pairs.values()) { p.on = false; p.c.length = 0; }
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]; if (a.off) continue;
      if (!a.asleep) this.earth(a);
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]; if (b.off || (a.asleep && b.asleep)) continue; const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]); if (d > a.shape.r + b.shape.r + MARGIN) continue;
        L.length = 0; this.dip(a, b, 1, d); this.dip(b, a, -1, d); if (L.length) this.keep(a, b, 6);
      }
    }
    // what lies asleep keeps its hold, so that it wakes as it was
    const done = p => p.a.off || p.b?.off || !(p.a.asleep && (!p.b || p.b.asleep)); for (const [k, c] of touch) if (!c.held && done(c)) touch.delete(k); for (const [k, p] of pairs) if (!p.on && done(p)) pairs.delete(k);
  }
  // points of a that dip into b
  dip(a, b, s, dist) {
    const P = a.shape.pts, A = a.R, B = b.R, dx = a.p[0] - b.p[0], dy = a.p[1] - b.p[1], dz = a.p[2] - b.p[2], ux = -(A[0] * dx + A[3] * dy + A[6] * dz) / dist, uy = -(A[1] * dx + A[4] * dy + A[7] * dz) / dist, uz = -(A[2] * dx + A[5] * dy + A[8] * dz) / dist, far = dist - b.shape.r - MARGIN;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2]; if (x * ux + y * uy + z * uz < far) continue;
      const rx = A[0] * x + A[1] * y + A[2] * z, ry = A[3] * x + A[4] * y + A[5] * z, rz = A[6] * x + A[7] * y + A[8] * z, wx = rx + dx, wy = ry + dy, wz = rz + dz, d = b.shape.at(B[0] * wx + B[3] * wy + B[6] * wz, B[1] * wx + B[4] * wy + B[7] * wz, B[2] * wx + B[5] * wy + B[8] * wz); if (d > MARGIN) continue;
      L.push({ id: i / 3 + (s > 0 ? 0 : 512), d, x: a.p[0] + rx, y: a.p[1] + ry, z: a.p[2] + rz, nx: s * (B[0] * N[0] + B[1] * N[1] + B[2] * N[2]), ny: s * (B[3] * N[0] + B[4] * N[1] + B[5] * N[2]), nz: s * (B[6] * N[0] + B[7] * N[1] + B[8] * N[2]) });
    }
  }
  earth(a) {
    const P = a.shape.pts, A = a.R; L.length = 0;
    for (let i = 0; i < P.length; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2], ry = A[3] * x + A[4] * y + A[5] * z; if (ry > 0) continue; const X = a.p[0] + A[0] * x + A[1] * y + A[2] * z, Y = a.p[1] + ry, Z = a.p[2] + A[6] * x + A[7] * y + A[8] * z, d = (Y - this.floor.at(X, Z)) * N[1]; if (d < MARGIN) L.push({ id: i / 3, d, x: X, y: Y, z: Z, nx: N[0], ny: N[1], nz: N[2] }); }
    if (L.length) this.keep(a, null, 6);
  }
  // of all the points in a contact keep a few that are deep and far apart, and remember them from one step to the next
  keep(a, b, most) {
    const { touch, pairs } = this, key = a.id * 64 + (b ? b.id : EARTH); let p = pairs.get(key); if (!p) { pairs.set(key, p = { a, b, l: [0, 0, 0], age: 0, c: [], load: 0, hit: 0, told: false }); }
    for (const c of L) { c.key = key * 1024 + c.id; c.was = touch.get(c.key); c.s = -c.d * 40 + (c.was ? .35 : 0); } const all = L.length > most ? [] : L;
    if (L.length > most) { const pool = [...L]; while (all.length < most && pool.length) { let bi = 0, bs = -1e9; for (let i = 0; i < pool.length; i++) { let far = .5; for (const o of all) far = Math.min(far, Math.hypot(pool[i].x - o.x, pool[i].y - o.y, pool[i].z - o.z)); const s = pool[i].s + (all.length ? far * 5 : 0); if (s > bs) { bs = s; bi = i; } } all.push(pool.splice(bi, 1)[0]); } }
    for (const c of all) { let o = c.was; if (!o) { touch.set(c.key, o = { a, b, jn: 0, jt: 0, ju: 0 }); const near = p.old?.find(q => Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) < .05); if (near) o.jn = near.jn * .5; } o.on = o.held = true; o.sep = c.d; o.at = c; o.n = [c.nx, c.ny, c.nz]; p.c.push(o); }
    p.ny = Math.max(...p.c.map(o => Math.abs(o.n[1]))); p.old = p.c.map(o => ({ x: o.at.x, y: o.at.y, z: o.at.z, jn: o.jn })); p.on = true;
  }

  // ---- pushing back
  ready(c, h) {
    const { a, b, n } = c, [nx, ny, nz] = n, { x, y, z } = c.at, ra = c.ra = [x - a.p[0], y - a.p[1], z - a.p[2]], rb = c.rb = b ? [x - b.p[0], y - b.p[1], z - b.p[2]] : null;
    let tx, ty, tz; if (Math.abs(ny) < .8) { const l = Math.hypot(nx, nz); tx = nz / l; ty = 0; tz = -nx / l; } else { const l = Math.hypot(ny, nz); tx = 0; ty = -nz / l; tz = ny / l; } const t = c.t = [tx, ty, tz], u = c.u = [ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx];
    const m = d => 1 / (a.give(...d, ...ra) + (b ? b.give(...d, ...rb) : 0)); c.mn = m(n); c.mt = m(t); c.mu = m(u);
    const s = this.speed(c, n); c.bias = c.sep > 0 ? c.sep / h : Math.max(-1.1, (c.sep + SLOP) * .12 / h * (c.sep < -SLOP ? 1 : 0)); const pair = this.pairs.get(a.id * 64 + (b ? b.id : EARTH)); if (pair.age < .03) pair.hit = Math.max(pair.hit, -s); c.p = pair;
    this.shove(c, n, c.jn); this.shove(c, t, c.jt); this.shove(c, u, c.ju);
  }
  speed({ a, b, ra, rb }, d) { const f = (o, r) => (o.v[0] + o.w[1] * r[2] - o.w[2] * r[1]) * d[0] + (o.v[1] + o.w[2] * r[0] - o.w[0] * r[2]) * d[1] + (o.v[2] + o.w[0] * r[1] - o.w[1] * r[0]) * d[2]; return f(a, ra) - (b ? f(b, rb) : 0); }
  shove({ a, b, ra, rb }, d, j) { if (!j) return; const x = d[0] * j, y = d[1] * j, z = d[2] * j; a.push(x, y, z, ra[0], ra[1], ra[2], 1); if (b) b.push(x, y, z, rb[0], rb[1], rb[2], -1); }
  solve(c, push) {
    { const s = this.speed(c, c.n), o = c.jn, bias = c.sep > 0 || push ? c.bias : 0; c.jn = Math.max(0, o - c.mn * (s + bias)); this.shove(c, c.n, c.jn - o); }
    const most = TUNE.grip * c.jn; { const o = c.jt; c.jt = clamp(o - c.mt * this.speed(c, c.t), -most, most); this.shove(c, c.t, c.jt - o); } { const o = c.ju; c.ju = clamp(o - c.mu * this.speed(c, c.u), -most, most); this.shove(c, c.u, c.ju - o); }
  }
  // the hold of a rough surface against rolling
  kick(p, x, y, z) { const f = (o, s) => { const I = o.I, w = o.w; w[0] += s * (I[0] * x + I[3] * y + I[4] * z); w[1] += s * (I[3] * x + I[1] * y + I[5] * z); w[2] += s * (I[4] * x + I[5] * y + I[2] * z); }; f(p.a, 1); if (p.b) f(p.b, -1); }
  hold1(p) { return TUNE.bed * Math.sqrt(Math.min(p.a.shape.r, p.b ? p.b.shape.r : .5) / .42) * (p.b ? 1 : 1.25) * (TUNE.fresh + (1 - TUNE.fresh) * clamp(p.age / TUNE.age, 0, 1)); }
  roll(p) {
    let j = 0; for (const c of p.c) j += c.jn; const most = j * this.hold1(p), { a, b, l } = p, o0 = l[0], o1 = l[1], o2 = l[2], g = i => 1 / (a.I[i] + (b ? b.I[i] : 0));
    l[0] -= g(0) * (a.w[0] - (b ? b.w[0] : 0)) * .8; l[1] -= g(1) * (a.w[1] - (b ? b.w[1] : 0)) * .8; l[2] -= g(2) * (a.w[2] - (b ? b.w[2] : 0)) * .8; const s = Math.hypot(...l); if (s > most) { const k = most / s; l[0] *= k; l[1] *= k; l[2] *= k; } this.kick(p, l[0] - o0, l[1] - o1, l[2] - o2);
  }

  // A hard knock: every stone in the pile loses some of its hold and gets a small shove, each its own way. A heavy stone shakes a light one more than the other way round.
  shake(p, s, ps) {
    const T = TUNE, top = p.a.p[1] > p.b.p[1] ? p.a : p.b, k = Math.min(1.6, s - T.jolt) * T.shake;
    for (const b of this.group(p.a)) { if (b.hand) continue; for (const o of ps) if (o.a === b || o.b === b) o.age *= .25; const f = k * Math.min(1.2, Math.sqrt(top.mass / b.mass)), a = (this.dice = (this.dice * 16807) % 2147483647) / 2147483647 * 6.283; b.v[0] += Math.cos(a) * f; b.v[2] += Math.sin(a) * f; b.w[0] += Math.sin(a) * f * 2.2; b.w[2] -= Math.cos(a) * f * 2.2; b.still = 0; b.asleep = false; }
  }
  // ---- the hand
  // hand: { to: [x, y, z], q, grip }. In the air it holds firmly. As the stone comes to rest on something, the hand lets it take its own
  // weight and turn a little: a stone that is off centre leans, further the further off it is, and that is how you can tell before letting go.
  grab(b) { this.wake(b); b.hand = { to: [...b.p], q: [...b.q], grip: 0, carry: 1, up: 1, let: 0 }; return b.hand; }
  release(b) { if (b.hand) b.hand.let = 1e-6; }
  resting(b) { for (const p of this.pairs.values()) if (p.on && (p.a === b || p.b === b) && p.load > b.mass * TUNE.gravity * .10) return true; return false; }
  hold(b, h) {
    const H = b.hand, { p, v, w } = b, rest = this.resting(b), T = TUNE; H.rest = rest;
    if (H.let) { H.let += h; H.up = Math.max(0, H.up - h / (rest ? .16 : .06)); H.grip = Math.max(0, H.grip - h / (rest ? .34 : .06)); if (H.grip <= 0 && H.up <= 0) { b.hand = null; v[1] -= T.gravity * h; return; } } else H.grip = Math.min(1, H.grip + h / .12);
    if (rest) H.to[1] = Math.max(H.to[1], p[1] - .13); // the hand does not go on through a stone that has stopped; and as the weight leaves it, so does its hold, so that nothing is propped up that would fall
    const k = 15 * 15, c = 2 * 15 * 1.05, den = 1 / (1 + h * c + h * h * k), soft = .05 + .95 * H.carry * H.carry, ax = (k * (H.to[0] - p[0]) - c * v[0]) * den * soft, az = (k * (H.to[2] - p[2]) - c * v[2]) * den * soft, l = Math.hypot(ax, az), cap = l > 46 ? 46 / l : 1; v[0] += ax * cap * H.grip * h; v[2] += az * cap * H.grip * h;
    const lift = clamp((k * (H.to[1] - p[1]) - c * v[1]) * den, rest ? -T.gravity * 1.06 : -40, 46); H.carry += ((rest ? clamp(1 + lift / T.gravity, 0, 1) : 1) - H.carry) * Math.min(1, h * 14); // how much of the weight is still in the hand
    v[1] += (H.up * Math.max(rest ? -.06 * T.gravity : -40, T.gravity + lift) - T.gravity) * h; // letting go only ever takes the hand's own lift away
    const e = qleft(b.q, H.q), f = H.carry * H.carry, kw = 12 + 244 * f, cw = 2 * Math.sqrt(kw) * (1 - .25 * (1 - f)), dw = 1 / (1 + h * cw + h * h * kw); H.lean = Math.hypot(...e); for (let i = 0; i < 3; i++) w[i] += clamp((kw * e[i] - cw * w[i]) * dw, -120, 120) * H.grip * h;
  }
}
const L = [];
