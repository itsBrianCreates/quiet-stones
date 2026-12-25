// The game: choose a place, lift a stone, set it down gently on another, and see how high the cairn will go.
import * as THREE from 'three';
import { V, clamp, lerp, smooth, hex, jitter, makeNoiseTexture, makeBrushTexture } from './util.js';
import { U, NG } from './shaders.js';
import { PLACES } from './places.js';
import { gather, onTop, MID } from './stones.js';
import { TUNE, qmul, qaxis } from './physics.js';
import { Painter } from './post.js';
import { makeDragonfly, Bits } from './props.js';
import { Sound } from './audio.js';

const GOAL = 5; // this many stones make a cairn; after that you can go on for as long as you like
THREE.ColorManagement.enabled = false;
const $ = id => document.getElementById(id), canvas = $('painting'), next = $('next'), mute = $('mute'), back = $('back'), other = $('other'), home = $('home'), title = $('title'), hint = $('hint');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, touch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.info.autoReset = false;

U.uNoise.value = makeNoiseTexture(); U.uBrush.value = makeBrushTexture(); U.uWind.value = calm ? .3 : 1;
const painter = new Painter(renderer), sound = new Sound();
const tools = new THREE.Scene(), fly = makeDragonfly(), bits = new Bits(); tools.add(fly);

// ---------------------------------------------------------------- the three places
// Each keeps its own land, stones, light and camera, so that all three can stand on the page at once.
const target = n => { const t = new THREE.WebGLRenderTarget(n, n, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); t.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); return t; };
const shadowRT = target(2048);
const stages = Object.keys(PLACES).map((name, n) => {
  const place = PLACES[name], sun = V(...place.sun).normalize(), sunCam = new THREE.OrthographicCamera(-6.6, 6.6, 6.6, -6.6, 1, 30); sunCam.position.copy(sun).multiplyScalar(15).add(V(.4, 1, 0)); sunCam.lookAt(.4, 1, 0); sunCam.updateMatrixWorld();
  return {
    n, place, name, sun, sunCam, shadowMat: new THREE.Matrix4().multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse), small: null, stale: true, // small: its shadows while it stands on the first page
    scene: new THREE.Scene(), shadows: new THREE.Scene(), cam: new THREE.PerspectiveCamera(25, 1, 2, 40), M: Array.from({ length: NG }, () => new THREE.Matrix4()), F: Array.from({ length: NG }, () => new THREE.Vector4(0, 0, 0, 0)), H: Array.from({ length: NG }, () => new THREE.Vector3(1, 1, 1)), world: null, heap: null,
    reveal: 0, ragged: 1, wash: 0, glow: 0, wind: (calm ? .3 : 1) * (place.wind || 1), // how much of it is painted
    whole: true, done: false, best: 1, // whole: the old cairn is still standing
    born: -1, az: .12, vAz: 0, el: .3, big: 0, beat: n * 1.9, home: 1, mini: true, seat: null, held: null, view: { far: place.far },
  };
});
let stage = stages[0], place = stage.place, world = null, heap = null, level = 0;
// put on a place's light, water and wind, and the way its stones lie
function wear(s) {
  const p = s.place; U.uSun.value.copy(s.sun); U.uShadowMat.value.copy(s.shadowMat); U.uShadow.value = (s.mini && s.small || shadowRT).depthTexture; U.uG.value = s.M; U.uGf.value = s.F; U.uHalf.value = s.H; U.uMid.value.set(...(p.mid || [0, 0])); U.uWind.value = s.wind; U.uAir.value = p.air;
  U.uLitM.value.set(...p.light); U.uLitA.value.set(...p.glow); U.uDkA.value.set(...p.shade[0]); U.uDkB.value.set(...p.shade[1]); U.uWatA.value.set(...p.water[0]); U.uWatB.value.set(...p.water[1]); U.uWatL.value.set(...p.water[2]);
  U.uReveal.value = s.reveal; U.uRagged.value = s.ragged; U.uGlow.value = s.glow; if (s.world.skirt) s.world.skirt.visible = !s.mini; // (its hidden slope would cover the scene below)
}
for (const s of stages) s.view.wear = () => wear(s);
// A place takes a second or two to lay out, so it is made a sliver at a time while something else is on the page.
function* raise(s) {
  const w = yield* s.place.build(), h = yield* gather(s.name, w, { hit: (v, a, b, at) => s === stage && knock(v, a, b, at), splash: (b, v) => s === stage && splash(b, v) });
  s.scene.add(w.scene, h.scene); s.shadows.add(w.shadow, h.shadow); h.stones.forEach((o, i) => { o.i = i; s.H[i].set(...o.shape.half); o.perch = { stone: o, idx: i }; }); s.world = w; s.heap = h; poseStones(s, 0); return s;
}
let making = null;
function lay(s, until) {
  if (s.heap) return s; if (making?.s !== s) making = { s, gen: raise(s) }; // (only one is ever half made)
  do if (making.gen.next().done) { making = null; return s; } while (!until || performance.now() < until); return null;
}
const unmade = () => making?.s || [1, 2, 0].map(i => stages[(level + i) % 3]).find(s => !s.heap);

// ---------------------------------------------------------------- camera
const cam = new THREE.PerspectiveCamera(25, 1, 2, 40), NEAR = .70; // how close you stand while you build
const orbit = { az: .12, el: .25, vAz: 0, vEl: 0, zoom: 1, zoomT: 1, rise: 0, riseT: 0, idle: 0, base: 15, target: V(0, 2.02, 0) };
const viewOf = s => { const aspect = Math.max(1, innerWidth) / Math.max(1, innerHeight), t = Math.tan(cam.fov * Math.PI / 360), tall = aspect < .8, { look } = s.place; return { aspect, t, tall, base: Math.max(18.0 * look.zoom, (look.wide || 6.0) / (2 * t * aspect)), x: .05, y: (tall ? 1.65 : 1.74) + look.y * (tall ? .6 : 1) }; };
// Point a camera at a place. k, cx and cy shrink the finished picture and set it down elsewhere on the sheet, which leaves its perspective alone.
function aim(c, s, az, el, zoom = 1, rise = 0, k = 1, cx = 0, cy = 0) {
  const v = viewOf(s), d = v.base * zoom, q = Math.cos(el), y = v.y + rise; c.aspect = v.aspect; c.near = Math.max(1, v.base * .5 - 7.5); c.far = v.base * 1.6 + 14; c.updateProjectionMatrix();
  if (k !== 1 || cx || cy) { const e = c.projectionMatrix.elements; for (let i = 0; i < 16; i += 4) { e[i] = k * e[i] + cx * e[i + 3]; e[i + 1] = k * e[i + 1] + cy * e[i + 3]; } c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); }
  c.position.set(v.x + Math.sin(az) * q * d, y + Math.sin(el) * d, Math.cos(az) * q * d); c.lookAt(v.x, y, 0); c.updateMatrixWorld(); return v;
}
function placeCamera(k, cx, cy) { const v = aim(cam, stage, orbit.az, orbit.el, orbit.zoom, orbit.rise, k, cx, cy); orbit.base = v.base; orbit.target.set(v.x, v.y + orbit.rise, 0); }
// where the eye should rest: a little above the big rock, and higher as the cairn grows
const riseFor = (s, top) => { const v = viewOf(s); return (v.tall ? 1.72 : 1.62) + Math.max(0, top - 2.0) * .62 - v.y; };
// How finely to paint. A change of resolution nudges every brush stroke, so it is settled while the picture is
// painting in, and only touched mid-game if the machine is really struggling. The first page has its own: small pictures
// show every softness, and they sway slowly, so there a slow machine first draws half as often, and only then less finely.
const TOP = touch ? { page: 2.0e6, scene: 1.3e6 } : { page: 4.2e6, scene: 2.3e6 }, most = { ...TOP };
const tune = {
  on: 'page', sum: 0, n: 0, bad: 0, good: 0, half: false,
  tick(s) {
    const slow = game.phase === 'play', page = game.phase === 'home'; if (game.phase === 'open' || game.phase === 'close') return; // on its way from one to the other
    this.sum += s; if (++this.n < (slow ? 60 : 24)) return; const avg = this.sum / this.n; this.sum = this.n = 0;
    if (U.uTime.value < 1.4) return; const limit = slow ? .030 : page && this.half ? .040 : .0205; this.bad = avg > limit ? this.bad + 1 : 0; this.good = avg < limit * .87 ? this.good + 1 : 0;
    if (this.bad < (slow ? 3 : 2)) return; this.bad = 0;
    if (page && !this.half) { this.half = true; return; }
    const least = !page ? 4e5 : avg > .065 ? 6e5 : clamp(innerWidth * innerHeight, 1.3e6, TOP.scene); if (most[this.on] > least) { most[this.on] = Math.max(least, most[this.on] * .76); resize(); }
  },
  fresh(on = this.on) { // new paper: try for more detail
    const now = most[this.on]; this.sum = this.n = this.bad = 0; if (this.good > 12 && now < TOP[this.on]) most[this.on] = Math.min(TOP[this.on], now / .76); this.good = 0; this.on = on; if (most[on] !== now) resize();
  },
};
function resize() { painter.resize(Math.max(1, innerWidth), Math.max(1, innerHeight), Math.min(devicePixelRatio || 1, 2), most[tune.on]); placeCamera(); setOut(); }
addEventListener('resize', resize);

// ---------------------------------------------------------------- paper, water, time
const groundY = (x, z) => world.groundY(x, z), wetAt = (x, z) => world.wetAt(x, z), solidY = (x, z, b) => world.solidY(x, z, b), nearStream = (x, z) => world.near(x, z);
const paper = { from: [V(), V()], to: [V(), V()], page: PLACES.creek.paper }; // page: the sheet that the first page is painted on
const turnPaper = p => { paper.from[0].copy(U.uPapA.value); paper.from[1].copy(U.uPapB.value); paper.to[0].set(...p[0]); paper.to[1].set(...p[1]); const top = `rgb(${p[1].map((v, i) => Math.round(v * 255 - 4 - i * 2))})`; document.documentElement.style.setProperty('--top', top); document.querySelector('meta[name=theme-color]').content = top; }; // (the edges are painted a little darker)
const blendPaper = k => { U.uPapA.value.lerpVectors(paper.from[0], paper.to[0], k); U.uPapB.value.lerpVectors(paper.from[1], paper.to[1], k); };
let ripN = 0;
const ripple = (x, z, a = 1) => { painter.wu.uRip.value[ripN++ % 16].set(x, z, U.uTime.value, a); };
const later = []; const after = (s, f) => later.push({ t: U.uTime.value + s, f });

// ---------------------------------------------------------------- game state
const game = { phase: 'home', t0: 0, held: null, hover: null, cheer: 0, offer: 0, count: 1, doneAt: 0 };
// go to a place to work on its stones
function enter(s) {
  lay(s); stage = s; ({ place, world, heap, n: level } = s); game.held = game.hover = null; game.cheer = 0; game.count = heap.pile.cairn().n || 1; later.length = 0; s.scene.add(bits.mesh); bits.clear(); painter.wu.uRip.value.forEach(r => r.set(0, 0, -99, 0));
  sound.setPlace(s.name); sound.setProgress(Math.min(1, (game.count - 1) / (GOAL - 1))); turnPaper(place.paper);
}
const show = (el, on) => { if (el.classList.contains('on') === on) return; el.classList.toggle('on', on); el.tabIndex = on ? 0 : -1; if (!on) el.blur(); };
const letFall = () => { for (const e of easing) heap.pile.release(e.b); easing.clear(); if (game.held) { heap.pile.release(game.held.s.body); game.held = null; canvas.style.cursor = ''; } };
const leave = () => { show(next, false); show(other, false); show(back, false); say(''); later.length = 0; letFall(); game.hover = null; flight.from = fly.position.clone(); flight.to = null; flight.on = false; };

// ---- a few words for the first stones, and then no more
const known = new Set(); try { for (const k of JSON.parse(localStorage.getItem('stones-known') || '[]')) known.add(k); } catch { /* private window */ }
const WORDS = { lift: ['Pick up a stone', 'Pick up a stone'], lower: ['Lower it slowly. If it leans, move it. When it lies still, let go.', 'Lower it slowly. If it leans, move it. When it lies still, let go.'], turn: ['Scroll, or press Q and E, to turn the stone', 'A second finger turns the stone'] };
function say(k) { const t = k && !known.has(k) ? WORDS[k][touch ? 1 : 0] : ''; if (t) hint.textContent = t; hint.classList.toggle('on', !!t); game.said = t ? k : ''; }
const learnt = k => { if (game.said === k) say(''); if (known.has(k)) return; known.add(k); try { localStorage.setItem('stones-known', JSON.stringify([...known])); } catch { /* private window */ } };

// ---------------------------------------------------------------- stones
const tmp = { q: new THREE.Quaternion(), q2: new THREE.Quaternion(), v: V(), one: V(1, 1, 1) };
function poseStones(s, dt) {
  const t = U.uTime.value;
  for (const o of s.heap.stones) {
    const b = o.body, f = s.F[o.i], w = o.way;
    if (w) { // on its way through the air, carried by nobody
      const a = clamp((t - w.t0) / w.dur), k = smooth(0, 1, a); if (a > 0) { const lift = Math.sin(Math.PI * Math.min(1, k)) * w.high; for (let i = 0; i < 3; i++) b.p[i] = lerp(w.p0[i], w.p1[i], k); b.p[1] += lift; tmp.q.set(...w.q0).slerp(tmp.q2.set(...w.q1), smooth(.1, .95, a)); b.q = [tmp.q.x, tmp.q.y, tmp.q.z, tmp.q.w]; if (!w.told) { w.told = true; w.off?.(); } }
      if (a >= 1) { b.set(w.p1, w.q1); b.off = false; b.asleep = true; o.way = null; w.on?.(); }
    }
    if (o.fade) { o.fade.k += dt / .9; const k = o.fade.k; f.x = k < 1 ? smooth(0, 1, k) : 1 - smooth(1, 2, k); if (k >= 1 && !o.fade.moved) { o.fade.moved = true; putBack(s, o); } if (k >= 2) { o.fade = null; f.x = 0; } }
    const glow = game.held?.s === o ? .28 + .5 * (o.warm || 0) : game.hover === o ? .42 : 0; f.y += (glow - f.y) * Math.min(1, dt * 7); if (o.warm) o.warm = Math.max(0, o.warm - dt * .9);
    f.z = Math.max(b.wet ? 1 : 0, f.z - dt * .05);
    s.M[o.i].compose(tmp.v.set(...b.p), tmp.q.set(...b.q), tmp.one);
  }
}
// the cairn comes apart, from the top: every stone floats down to where it will lie
function scatter(s, wait) {
  const { stones, pile } = s.heap, t = U.uTime.value, order = [...stones].sort((a, b) => b.body.p[1] - a.body.p[1]); pile.touch.clear(); pile.pairs.clear(); let k = 0, end = 0;
  for (const o of order) { const b = o.body, far = Math.hypot(b.p[0] - o.home.p[0], b.p[1] - o.home.p[1], b.p[2] - o.home.p[2]); b.hand = null; o.fade = null; s.F[o.i].x = 0; if (far < .02) { b.set(o.home.p, o.home.q); b.off = false; b.asleep = true; continue; }
    const n = k++, t0 = t + wait + n * .30, dur = 1.15 + .12 * far; b.off = true; o.way = { t0, dur, p0: [...b.p], q0: [...b.q], p1: o.home.p, q1: o.home.q, high: .16 + .10 * far, off: () => sound.part(n), on: () => sound.clack(.28, o.shape.r, o.i, 'rock') }; end = Math.max(end, t0 + dur); }
  s.whole = false; s.done = false; s.best = 1; game.count = 1; return end;
}
// where a lost stone comes back: its own place if that is free, or else the most open one
function putBack(s, o) {
  const { stones, floor } = s.heap, free = ([x, , z]) => Math.min(...stones.filter(q => q !== o && !q.body.off).map(q => Math.hypot(q.body.p[0] - x, q.body.p[2] - z) - q.shape.r)) - o.shape.r, spots = [o, ...stones.filter(q => q !== o)].map(q => q.home.p), at = free(spots[0]) > -.12 ? spots[0] : spots.reduce((a, b) => free(b) > free(a) ? b : a), b = o.body;
  b.off = false; b.asleep = false; b.wet = false; b.set([at[0], floor.at(at[0], at[2]) + o.shape.half[1] + .015, at[2]], at === spots[0] ? o.home.q : qaxis(0, 1, 0, o.d.seed)); s.F[o.i].z = Math.min(s.F[o.i].z, .8);
}
// a stone that has rolled off the big rock is painted out, and painted back in where it lay
function mind(dt) {
  for (const o of heap.stones) { const b = o.body; if (b.off || b.hand || o.fade || o.way) { o.lost = 0; continue; } const gone = onTop(b.p[0], b.p[2]) > 1 || b.p[1] < .40; o.lost = gone ? (o.lost || 0) + dt * (b.wet ? 1.2 : 1) : 0; if (o.lost > 2.6) { o.lost = 0; o.fade = { k: 0 }; } if (o.fade?.k === 0) heap.pile.wake(b); }
  for (const o of heap.stones) if (o.fade?.moved === undefined && o.fade?.k > .9) o.body.off = true;
}
// nothing is left hanging in the air when you turn away
function tidy(s) { const { stones, pile } = s.heap; for (const o of stones) { const b = o.body; if (o.way) { b.set(o.way.p1, o.way.q1); b.off = false; o.way = null; } else if (o.fade || b.off || onTop(b.p[0], b.p[2]) > 1 || b.p[1] < .40) putBack(s, o); o.fade = null; o.lost = 0; s.F[o.i].x = 0; } for (let i = 0; i < 150 && (i < 20 || !pile.quiet()); i++) pile.step(1 / 60); }
function knock(v, a, b, at) {
  if (game.phase !== 'play') return; const c = b && b.shape.r < a.shape.r ? b : a; sound.clack(v, c.shape.r, c.id, b ? 'stone' : a.wet || at && (onTop(at.x, at.z) > 1.04 || at.y < .40) ? 'turf' : 'rock', at ? clamp(V(at.x, at.y, at.z).project(cam).x * .55, -.6, .6) : 0);
  if (v > .9 && at) for (let i = 0; i < Math.min(9, v * 4); i++) bits.emit(V(at.x, at.y, at.z), V((Math.random() - .5) * 1.3, .3 + Math.random() * .8, (Math.random() - .5) * 1.3), jitter(Math.random, [.70, .66, .58], .15, .02), 1.0, .30, 1);
}
function splash(b, v) {
  const [x, , z] = b.p, y = nearStream(x, z).q.y; sound.plop(.5 + .5 * v); for (let i = 0; i < 4; i++) after(i * .16, () => ripple(b.p[0] + (Math.random() - .5) * .3, b.p[2] + (Math.random() - .5) * .3, 1.1 - i * .15));
  for (let i = 0; i < 22 * v; i++) { const a = Math.random() * 6.283; bits.emit(V(x, y + .06, z), V(Math.cos(a) * (.4 + Math.random()), 1.0 + Math.random() * 1.6 * v, Math.sin(a) * (.4 + Math.random())), hex(0xe9f4ec), 1.2, .55, 1); }
}

// ---------------------------------------------------------------- the hand
// A stone follows the pointer across a sheet that stands facing you. How deep that sheet stands takes care of itself: a stone
// you carry over the cairn lines up with it, and on the way there it passes in front.
const right = V(), away = V();
const axes = () => { right.set(Math.cos(orbit.az), 0, -Math.sin(orbit.az)); away.set(-Math.sin(orbit.az), 0, -Math.cos(orbit.az)); };
const scaleAt = p => { const d = tmp.v.set(...p).sub(cam.position).dot(V(0, 0, -1).applyQuaternion(cam.quaternion)); return 2 * Math.tan(cam.fov * Math.PI / 360) * d / Math.max(1, innerHeight); }; // metres to a pixel
const across = p => (p[0] - MID[0]) * right.x + (p[2] - MID[1]) * right.z, depth = p => (p[0] - MID[0]) * away.x + (p[2] - MID[1]) * away.z;
// the stone the held one could be put down on: the highest one under it. A pebble lying about on its own does not count for a big stone.
function under(b, x) {
  let best = null, top = -9; const built = game.cairn;
  for (const o of heap.stones) {
    const c = o.body; if (c === b || c.off || o.fade) continue; const w = c.shape.half[0], ours = built?.n > 1 && built.all.has(c) || Math.hypot(c.p[0] - MID[0], c.p[2] - MID[1]) < .5;
    if (!ours && w < b.shape.half[0] * .8 || Math.abs(across(c.p) - x) > (ours ? .30 + w * .75 : w * .55)) continue; const y = c.tip()[1]; if (y > top) { top = y; best = o; }
  }
  return best && { o: best, top };
}
function pickUp(s, how) {
  const b = s.body; if (b.off || s.fade || s.way) return; axes(); const H = heap.pile.grab(b), up = [0, 0, 0]; let bi = 1, bs = 0; const R = b.R; for (let i = 0; i < 3; i++) if (Math.abs(R[3 + i]) > Math.abs(bs)) { bs = R[3 + i]; bi = i; }
  // it comes up level, on whichever of its sides it was lying
  const g = Math.sign(bs), a = V(R[bi] * g, R[3 + bi] * g, R[6 + bi] * g), t = new THREE.Quaternion().setFromUnitVectors(a, V(0, 1, 0)); H.q = qmul([t.x, t.y, t.z, t.w], b.q);
  game.held = { s, H, how, x: across(b.p), y: b.p[1] + (how === 'touch' ? .46 : .20), z: depth(b.p), z0: depth(b.p), from: [across(b.p), b.p[1]], speed: 0, still: 0, turned: 0, t: U.uTime.value }; if (how === 'key') { const c = heap.pile.cairn(), at = c.top || null; game.held.x = at ? across(at.p) : 0; game.held.y = (at ? at.tip()[1] : heap.floor.at(...MID)) + b.shape.half[1] + .55; }
  game.hover = null; orbit.idle = 0; sound.lift(b.shape.r, b.id); learnt('lift'); if (flight.to?.stone) { flight.from = fly.position.clone(); flight.to = null; flight.on = false; }
  show(next, false); show(other, false); canvas.style.cursor = 'none'; if (!known.has('lower')) say('lower'); else if (!known.has('turn')) say('turn'); return true;
}
// px, py: how far the pointer went. Close to the cairn a slow hand is given finer control; a hasty one is not.
function carry(px, py, dt) {
  const h = game.held, k = scaleAt(h.s.body.p), sp = Math.hypot(px, py) / Math.max(.004, dt); h.speed = lerp(h.speed, sp, .3); const slow = h.close ? lerp(.42, 1, smooth(140, 800, h.speed)) : 1; h.x += px * k * slow; h.y -= py * k * slow / Math.cos(orbit.el);
}
const turnIn = (roll, yaw) => { const h = game.held; if (!h) return; axes(); h.H.q = qmul(qmul(qaxis(0, 1, 0, yaw), qaxis(away.x, 0, away.z, roll)), h.H.q); h.turned += Math.abs(roll) + Math.abs(yaw); h.still = 0; h.told = false; if (h.turned > .5) learnt('turn'); };
// Let go a finger's breadth too early, and a calm hand still sees the stone down. A hasty one drops it.
const easing = new Set();
function easeStep(dt) { for (const e of easing) { const { b, H } = e; if (b.hand !== H) { easing.delete(e); continue; } e.t += dt; H.to[1] = Math.min(H.to[1], b.p[1] + .02) - .55 * dt; if (H.rest || e.t > .09) { heap.pile.release(b); easing.delete(e); } } }
function putDown() { const h = game.held; if (!h) return; if (!h.H.rest && h.speed < 260 && h.H.grip > .9) easing.add({ b: h.s.body, H: h.H, t: 0 }); else heap.pile.release(h.s.body); game.held = null; game.watch = U.uTime.value; canvas.style.cursor = ''; if (h.H.rest) learnt('lower'); say(''); }
function handStep(t, dt) {
  const h = game.held; if (!h) return; const b = h.s.body, H = h.H; axes(); h.speed *= Math.exp(-dt * 9);
  if (h.how === 'key') { const v = (keys.has('Shift') ? .10 : .34) * dt; if (keys.has('ArrowLeft')) h.x -= v; if (keys.has('ArrowRight')) h.x += v; if (keys.has('ArrowUp')) h.y += v * 1.4; if (keys.has('ArrowDown')) h.y -= v; }
  if (keys.has('q')) turnIn(1.4 * dt, 0); if (keys.has('e')) turnIn(-1.4 * dt, 0);
  // which stone are we over, and how deep does it stand
  const u = under(b, h.x), low = b.tip(-1)[1], moved = h.moved = Math.max(h.moved || 0, h.over ? 1 : smooth(.10, .42, Math.abs(h.x - h.from[0]))); let z = 0;
  if (u) { const c = u.o.body, seat = c.seat(), mid = [seat[0] * .7 + c.p[0] * .3, 0, seat[2] * .7 + c.p[2] * .3], over = h.over = h.over === u.o || low > u.top + .03 ? low > u.top - .16 && u.o : H.rest && u.o; z = depth(mid) - (over ? 0 : c.shape.half[2] + b.shape.r + .12); }
  h.close = !!u && Math.abs(low - u.top) < .42; 
  // Resting on something, it can still be eased along, slowly. You see to the balance that you can see; the hand feels for the one you cannot, towards you and away.
  const q = H.q, up = V(0, 1, 0).applyQuaternion(tmp.q.set(-q[0], -q[1], -q[2], q[3])).applyQuaternion(tmp.q.set(...b.q)); h.tilt = up.dot(right); const back = up.dot(away);
  if (H.rest && H.carry < .7) {
    h.feel = clamp((h.feel || 0) - back * .42 * dt, -.24, .24); const sx = clamp((h.x - across(b.p)) * 3, -.15, .15) * dt, sz = clamp((h.z + h.feel - depth(b.p)) * 3, -.09, .09) * dt; b.p[0] += right.x * sx + away.x * sz; b.p[2] += right.z * sx + away.z * sz;
  } else { h.z += (lerp(h.z0, z, moved) - h.z) * Math.min(1, dt * 7); if (!H.rest && low > (u ? u.top : 0) + .3) h.feel = 0; }
  // stay within reach
  const v = viewOf(stage), half = Math.min(2.3, v.t * v.aspect * orbit.base * orbit.zoom * .92); h.x = clamp(h.x, -half, half); h.y = clamp(h.y, .3, 7); if (H.rest) { h.y = Math.max(h.y, b.p[1] - .13); h.x = clamp(h.x, across(b.p) - .32, across(b.p) + .32); }
  { const z = h.z + (h.feel || 0); H.to[0] = MID[0] + right.x * h.x + away.x * z; H.to[2] = MID[1] + right.z * h.x + away.z * z; } H.to[1] = Math.max(h.y, heap.floor.at(H.to[0], H.to[2]) - .05);
  // it lies quiet: a soft note, and a little warmth in the stone, to say that you may let go
  const calmNow = H.rest && H.carry < .12 && H.lean < .11 && Math.hypot(...b.v) < .03 && Math.hypot(...b.w) < .08; h.still = calmNow ? h.still + dt : 0; if (h.still > .32 && !h.told) { h.told = true; h.s.warm = 1; if (u) sound.still(); } if (H.carry > .6) h.told = false;
}
// the hand near a loose stone, from the pointer
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), ptr = new Map();
function stoneAt(x, y, slack) {
  ndc.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2); ray.setFromCamera(ndc, cam); const o = ray.ray.origin, d = ray.ray.direction; let best = null, bt = 1e9, near = null, nd = slack;
  for (const s of heap.stones) {
    const b = s.body; if (b.off || s.fade || s.way) continue; const c = V(...b.p), along = c.clone().sub(o).dot(d), miss = c.distanceTo(o.clone().addScaledVector(d, along)), R = b.R; if (miss - b.shape.r > .5) continue;
    let t = along - b.shape.r - .1, hit = false, close = 9; for (let i = 0; i < 40 && t < along + b.shape.r + .1; i++) { const p = [o.x + d.x * t - c.x, o.y + d.y * t - c.y, o.z + d.z * t - c.z], q = b.shape.at(R[0] * p[0] + R[3] * p[1] + R[6] * p[2], R[1] * p[0] + R[4] * p[1] + R[7] * p[2], R[2] * p[0] + R[5] * p[1] + R[8] * p[2]), g = q > .9 ? Math.max(.03, Math.hypot(...p) - b.shape.r) : q; close = Math.min(close, g); if (g < .006) { hit = true; break; } t += Math.max(.012, g * .8); }
    if (hit) { if (t < bt) { bt = t; best = s; } } else { const px = close / scaleAt(b.p); if (px < nd) { nd = px; near = s; } }
  }
  return best || near;
}

// ---------------------------------------------------------------- the dragonfly
// It settles on a stone you might pick up next, and when a stone stays, on top of that.
const flight = { from: V(5, 4.4, 3), t: 0, to: null, on: false, dur: 2.6 }; fly.position.copy(flight.from); fly.visible = false;
const quatLook = (f, u = V(0, 1, 0)) => { const z = f.clone().normalize(), x = V().crossVectors(u, z).normalize(), y = V().crossVectors(z, x); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
let lastFly = fly.position.clone();
function perchOf(to) {
  if (to.stone) { const p = to.stone.body.tip(); return V(p[0], p[1] + .075, p[2]).add(tmp.v.copy(eye.position).sub(orbit.target).setY(0).normalize().multiplyScalar(.05)); }
  const [x, y] = to.spot(), p = V(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2, .5).unproject(eye).sub(eye.position).normalize();
  return p.multiplyScalar((eye === page ? viewOf(stages[0]).base : orbit.base * orbit.zoom) * to.near).add(eye.position);
}
const land = (to, dur) => { flight.from = fly.position.clone(); flight.to = to; flight.t = 0; flight.on = false; flight.dur = dur; };
function flyStep(t, dt) {
  const fl = fly.userData.flap; if (!fly.visible) return; const top = game.phase === 'play' ? game.top || 1.2 : 2.6;
  const goal = flight.to ? perchOf(flight.to) : V(Math.sin(t * .42 + orbit.az) * 1.9, top + 1.25 + Math.sin(t * .8) * .25, Math.cos(t * .42 + orbit.az) * 1.0 - 1.2 * Math.cos(orbit.az));
  if (!flight.on) {
    flight.t += dt / flight.dur; const k = smooth(0, 1, clamp(flight.t));
    if (flight.to) { // go round the cairn, not through it
      const a0 = Math.atan2(flight.from.x, flight.from.z), a1 = Math.atan2(goal.x, goal.z), da = ((a1 - a0 + 9.4248) % 6.2832) - 3.1416, r0 = Math.hypot(flight.from.x, flight.from.z), r1 = Math.hypot(goal.x, goal.z), bow = Math.sin(k * Math.PI);
      const a = a0 + da * k, r = lerp(r0, r1, k) + bow * .9; fly.position.set(Math.sin(a) * r, lerp(flight.from.y, goal.y, k) + bow * .55 + Math.sin(t * 5) * .05 * bow, Math.cos(a) * r);
      if (flight.t >= 1) { flight.on = true; flight.at = t; if (flight.to.stone && !(game.cheer > t)) blush.t0 = t + .12; if (flight.to.stone && game.phase === 'play') sound.settle(); }
    } else fly.position.lerp(goal, Math.min(1, dt * 1.6));
    const d = fly.position.clone().sub(lastFly); d.y *= .4; if (d.lengthSq() > 1e-6) fly.quaternion.slerp(quatLook(d, eye.position.clone().normalize().multiplyScalar(.8).add(V(0, .7, 0))), Math.min(1, dt * 7)); fl.value = Math.sin(t * 70) * .75;
  } else {
    fly.position.copy(goal); // it turns to keep an eye on you, wings open
    const toYou = eye.position.clone().sub(goal).normalize(), side = V(1, 0, 0).applyQuaternion(eye.quaternion).multiplyScalar(flight.to.idx % 2 ? .62 : -.62); fly.quaternion.slerp(quatLook(side.add(V(0, .62, 0)), toYou.add(V(0, .35, 0))), Math.min(1, dt * 1.8));
    const s = (t * .37 + flight.to.idx) % 1; fl.value = lerp(fl.value, s < .10 ? Math.sin(t * 60) * .5 : -.18 + .06 * Math.sin(t * 1.7), .4);
  }
  const small = eye === page ? 1 : 0; fly.scale.setScalar((small ? 2.3 : 2.15) * lerp(1, .55 * 1.15, small)); fly.userData.bias.value = lerp(.35, 9, small);
  lastFly.copy(fly.position);
}
// where it goes next. The first time, red runs from it through the stone it sits on.
const blush = { t0: -1 };
function guide(t) {
  if (game.phase !== 'play' || !game.ready) return; const c = game.cairn;
  if (game.held || (flight.to?.stone && Math.hypot(...flight.to.stone.body.v) > .3)) { if (flight.to) { flight.from = fly.position.clone(); flight.to = null; flight.on = false; } return; }
  if (!heap.pile.quiet()) return; let to;
  if (game.cheer > t || stage.done) to = c?.top && heap.stones.find(o => o.body === c.top)?.perch; if (!to && !stage.done) to = suggest()?.perch;
  if (to && flight.to !== to) land(to, game.cheer > t ? 1.5 : 2.2);
}
const loose = () => { const c = game.cairn; return heap.stones.filter(o => !o.body.off && !o.fade && !o.way && !(c && c.n > 1 && c.all.has(o.body))); };
function suggest() { const l = loose(), first = !game.cairn || game.cairn.n < 2; let best = null, bs = -9; for (const o of l) { if (first && !stage.touched && o.i !== 0) continue; const z = depth(o.body.p), s = o.shape.half[0] * 2 - Math.max(0, z) * .4 - (first && Math.abs(across(o.body.p)) < .5 ? 2 : 0); if (s > bs) { bs = s; best = o; } } return best; }
function blushStep(t, dt) {
  const o = flight.on && flight.to?.stone, a = t - blush.t0, first = !known.has('lower'), s = o && blush.t0 > 0 && game.phase === 'play' && !(game.cheer > t) && !stage.done ? smooth(0, .25, a) * (1 - smooth(first ? 2.4 : 1.2, first ? 3.9 : 2.4, a)) * (first ? 1 : .62) : 0;
  if (o) { const p = o.body.tip(), b = o.body, R = b.R, d = [p[0] - b.p[0], p[1] - b.p[1], p[2] - b.p[2]]; U.uBlushP.value.set(R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]); U.uBlushR.value = .1 + 1.6 * smooth(0, 1.3, a); if (first && a > 7) blush.t0 = t; }
  for (const q of heap.stones) { const f = stage.F[q.i]; f.w = q === o ? s : f.w * Math.exp(-dt * 6); }
}

// ---- petals that ride the stream, so the eye can follow the current
const currentAt = (x, z) => { if (wetAt(x, z) < .015) return null; const { q, d } = nearStream(x, z), v = .46 * (q.slow || 1) * (1 - .55 * clamp(d / q.w)) * (1 + 1.8 * q.foam); return { x: q.tx * v + (q.x - x) * .10, z: q.tz * v + (q.z - z) * .10, y: q.y }; };
let nextPetal = 0;
function drift(dt) {
  if (game.phase !== 'play') return; nextPetal -= dt; if (nextPetal > 0) return; nextPetal = .9 + Math.random() * 1.3;
  const q = world.spring(); if (q) bits.emit(V(q.x, q.y + .014, q.z), V(), hex(place.petals[Math.random() * 4 | 0]), 8 + Math.random() * 4, 2.1, 2, .22);
}

// ---------------------------------------------------------------- how the cairn is doing
function tally(t) {
  const c = game.cairn = heap.pile.cairn(); game.top = Math.max(.9, ...[...c.all].map(b => b.p[1] + b.shape.half[1]));
  if (game.held || !heap.pile.quiet() || heap.stones.some(o => o.way)) { game.calm = t; return; } if (t - game.calm < .25) return; const n = Math.max(1, c.n); if (n === game.count) return;
  if (n > game.count) { sound.stays(n - 2); game.cheer = t + 3.6; if (n > stage.best) stage.best = n; for (const b of c.all) { const o = heap.stones.find(q => q.body === b); if (o) o.warm = .7; } if (n >= GOAL && !stage.done) finish(t); }
  game.count = n; sound.setProgress(Math.min(1, (n - 1) / (GOAL - 1)));
}
function finish(t) { stage.done = stage.sealed = true; game.doneAt = t; game.offer = t + 4.4; sound.finale(); for (let i = 0; i < 34; i++) after(.6 + i * .13, () => { const a = Math.random() * 6.283, r = .5 + Math.random() * 1.8; bits.emit(V(Math.cos(a) * r, 3.4 + Math.random() * 1.6, Math.sin(a) * r), V(0, -.2, 0), hex(place.petals[Math.random() * 4 | 0]), 9, 2.0, 0, .25); }); }
function moveOn() { // straight to the next place that has no cairn yet, or round again
  if (game.phase !== 'play' || !next.classList.contains('on')) return; leave(); game.phase = 'outro'; game.t0 = U.uTime.value; sound.start(); sound.slide();
}
const nextStage = () => { const ring = [1, 2].map(i => stages[(level + i) % 3]); return ring.find(s => !s.done) || ring[0]; };
// paint a place in from bare paper, filling the sheet
function begin(s) {
  for (const o of stages) o.mini = false; enter(s); s.reveal = s.wash = 0; s.ragged = 1; painter.fineness = 1; eye = cam; orbit.zoom = orbit.zoomT = NEAR; orbit.az = .12; orbit.el = place.look.el; orbit.vAz = orbit.vEl = 0; orbit.rise = orbit.riseT = riseFor(s, 2); placeCamera();
  game.phase = 'intro'; game.t0 = U.uTime.value; game.ready = false; game.settleAt = s.whole || s.done ? scatter(s, 2.6) : 0; fly.visible = false; describe(); tune.fresh('scene');
}
// the dragonfly comes in from the right
function arrive() { game.ready = true; fly.userData.fade.value = 1; fly.visible = true; flight.from.set(5, 4.0, 2); fly.position.copy(flight.from); lastFly.copy(flight.from); flight.dur = 3; flight.to = null; flight.on = false; }
const settled = () => { game.phase = 'play'; game.calm = U.uTime.value; show(back, true); after(1.2, () => { if (!game.held) say('lift'); }); };
next.addEventListener('click', moveOn);

// ---------------------------------------------------------------- the first page: three small scenes to choose from
const page = new THREE.PerspectiveCamera(25, 1, 2, 40), picks = [...home.querySelectorAll('button')], NEAT = .36; let eye = page, over = null; // page: the dragonfly is seen through it, and never turns
function setOut() { // side by side, or one above the other on a tall sheet, clear of a notch and of the bar along the bottom
  const edge = getComputedStyle(home), T = parseFloat(edge.paddingTop) || 0, B = parseFloat(edge.paddingBottom) || 0;
  const W = Math.max(1, innerWidth), H = Math.max(1, innerHeight), tall = W < H * .82, size = tall ? Math.max(30, Math.min(W * .092, 50)) : Math.max(28, Math.min(W * .04, H * .075, 60)), head = T + size * (tall ? 1.9 : 1.7); // the name of the game is written above them
  const room = tall ? (H - 48 - B * .6 - head) / 3 : H, u = tall ? Math.min(W / 9.4, (room - 26) / 7.5) : Math.min(W / 3 / 9.0, (H - head) / 9.4), mid = Math.max(H * .52, head + u * 4.6), gap = tall ? room : Math.min(W / 3, u * 11.5); // u: css pixels to a metre
  stages.forEach((s, i) => {
    const x = tall ? W / 2 : W / 2 + (i - 1) * gap, y = tall ? head + room * i + u * 3.8 : mid, v = viewOf(s), a = i ? x - gap / 2 : 0, b = i < 2 ? x + gap / 2 : W, w = Math.min(tall ? W : gap, u * 9.4), h = tall ? room : u * 8.6, top = tall ? head + room * i : y - u * 3.9;
    s.seat = { k: u * 2 * v.base * v.t / H, x: (x - u * .6 * (s.place.mid?.[0] || 0)) / W * 2 - 1, y: 1 - y / H * 2, wide: s.place.small[1] / (v.base * v.t), box: tall ? null : [Math.max(0, a - gap * .2) / W, 0, (b - a + gap * .4) / W, 1] };
    Object.assign(picks[i].style, { left: `${x - w / 2}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  });
  Object.assign(title.style, { fontSize: `${size}px`, top: `${tall ? T + size * 1.064 : mid - u * 4.6 - size * .95}px` }); aim(page, stages[0], 0, .2);
}
const spots = picks.map((el, i) => ({ idx: i, near: .55, spot: () => { const b = el.firstElementChild.getBoundingClientRect(); return [b.right + (stages[i].sealed ? 46 : 13), b.top + b.height * .40]; } })), off = { idx: 0, near: .55, spot: () => [innerWidth * .62, -140] };
function smallStep(t, dt, fade = 1) { // each sways about its best side, and livelier under your hand; spin one and it finds its way back
  for (const s of stages) {
    if (!s.mini || !s.heap || s.born < 0) continue; const a = t - s.born, { seat } = s, e = Math.min(1, dt * 6); s.big += ((over === s ? 1 : 0) - s.big) * e; picks[s.n].classList.toggle('in', a > .5);
    if (!s.held) {
      if (!calm) s.beat += dt * (.20 + .75 * s.big); const goal = .10 + .50 * Math.sin(s.beat), d = ((goal - s.az) % 6.28318 + 9.42478) % 6.28318 - 3.14159; s.home = Math.min(1, s.home + dt * .22);
      s.az += s.vAz * dt + d * Math.min(1, dt * 2.6 * s.home * s.home); s.vAz *= Math.exp(-dt * 2.2); s.el += (.30 - s.el) * Math.min(1, dt * .8);
    } else s.home = 0;
    s.reveal = s.place.small[0] * smooth(.1, 3.2, a) * fade; s.wash = smooth(.8, 3.6, a) * fade; if (a < 3.8) s.stale = true;
    poseStones(s, dt); const k = seat.k * (1 + .06 * s.big); aim(s.cam, s, s.az, s.el, 1, 0, k, seat.x, seat.y); picture(s, s.cam, [seat.x, seat.y, k, seat.wide], seat.box, -1); s.ragged = NEAT;
  }
}
const picture = (s, c, spot, box, broad) => Object.assign(s.view, { broad, scene: s.scene, cam: c, water: s.world.water, sea: s.world.sea, wash: s.wash, spot, box });
function openPage() { // from nothing: the scenes paint themselves in as they are ready
  game.phase = 'home'; game.t0 = U.uTime.value; game.ready = false; for (const s of stages) { s.mini = true; s.born = -1; } eye = page; fly.visible = false; painter.fineness = .74; turnPaper(paper.page); blendPaper(1); sound.setPlace('home'); show(home, true); describe();
}
function homeStep(t, dt) {
  for (const s of stages) if (s.heap && s.born < 0 && !stages.some(o => o.born >= 0 && t - o.born < .7)) { s.born = t; s.stale = true; }
  smallStep(t, dt); const up = stages.filter(s => s.born >= 0 && t - s.born > 1.6);
  if (!game.ready && up.length) { game.ready = true; game.look = false; fly.position.copy(perchOf(off)); lastFly.copy(fly.position); fly.userData.fade.value = 1; fly.visible = true; land(spots[up[0].n], 2.6); game.stay = t + 9; }
  if (game.ready) { const to = over && over.born >= 0 ? over : t > game.stay ? up[(up.findIndex(s => spots[s.n] === flight.to) + 1) % up.length] : null; if (to) { if (spots[to.n] !== flight.to) land(spots[to.n], over ? 1.1 : 2.2); game.stay = t + 7; } } // it goes where you point; otherwise it visits each in turn
}
function choose(s, keyed) {
  if (game.phase !== 'home' || !s.heap || s.born < 0) return; sound.start(); const again = s.whole || s.done; // a finished cairn comes apart, to be built again
  const t = U.uTime.value; enter(s); s.mini = false; over = null; game.phase = 'open'; game.t0 = t; game.ready = false; game.from = { az: s.az, el: s.el, k: s.view.spot[2], reveal: s.reveal, wash: s.wash, goal: .12 + 6.28318 * Math.round((s.az - .12) / 6.28318) }; game.settleAt = again ? scatter(s, 1.7) : 0;
  orbit.riseT = riseFor(s, game.cairn?.n > 1 ? game.top : 2); if (fly.visible) land(off, 1.1); show(home, false); picks.forEach(p => p.blur()); describe(); if (keyed) canvas.focus({ preventScroll: true }); sound.open(); tune.fresh('scene');
}
const REACH = 5.6;
function openStep(t, dt) { // the small scene grows until it fills the sheet
  const a = t - game.t0, f = game.from, s = stage, e = smooth(.2, 3.0, a), r = smooth(0, 3.2, a), k = Math.exp(Math.log(f.k) * (1 - e)), c = (1 - k) / (1 - f.k);
  if (a < .9) smallStep(t, dt, 1 - smooth(0, .85, a)); else for (const o of stages) o.mini = false;
  orbit.az = lerp(f.az, f.goal, r); orbit.el = lerp(f.el, place.look.el, r); orbit.zoom = orbit.zoomT = lerp(1, NEAR, smooth(.6, 3.9, a)); orbit.rise = orbit.riseT * smooth(.6, 3.9, a); orbit.vAz = orbit.vEl = orbit.idle = 0; placeCamera(k, s.seat.x * c, s.seat.y * c); painter.fineness = lerp(.74, 1, e);
  s.reveal = lerp(f.reveal, place.reach || REACH, smooth(.5, 3.6, a)); s.wash = lerp(f.wash, 1, smooth(0, 1.5, a)); blendPaper(smooth(.2, 2.6, a));
  picture(s, cam, e < 1 ? [s.seat.x * c, s.seat.y * c, k, s.seat.wide * Math.exp(1.5 * e)] : null, null, e); s.ragged = lerp(NEAT, 1, smooth(.5, 3.6, a));
  if (a > 1.25 && eye === page) { fly.visible = false; eye = cam; } if (a > 3.4 && !game.ready) arrive(); if (a > 4.2 && t > game.settleAt) settled();
}
function goHome() { // and back: it shrinks to its seat, and the others paint themselves in beside it
  if (game.phase !== 'play') return; const s = stage, t = U.uTime.value; leave(); sound.start(); sound.slide(); sound.setPlace('home'); turnPaper(paper.page); if (s.wash < 1) s.wash = 1;
  game.phase = 'close'; game.t0 = t; game.from = { az: orbit.az, el: orbit.el, zoom: orbit.zoom, rise: orbit.rise, reveal: s.reveal, glow: s.glow }; let n = 0; for (const o of stages) { o.big = o.vAz = 0; if (o !== s) { o.mini = true; o.born = o.heap ? t + 1.5 + .4 * n++ : -1; o.reveal = 0; picks[o.n].classList.remove('in'); } } marks(); describe();
}
function closeStep(t, dt) {
  const a = t - game.t0, f = game.from, s = stage, e = smooth(0, 2.4, a), k = Math.exp(Math.log(s.seat.k) * e), c = (1 - k) / (1 - s.seat.k); orbit.az = f.az + (calm ? 0 : .10) * a; orbit.el = lerp(f.el, .30, e); orbit.zoom = orbit.zoomT = lerp(f.zoom, 1, e); orbit.rise = lerp(f.rise, 0, e);
  placeCamera(k, s.seat.x * c, s.seat.y * c); painter.fineness = lerp(1, .74, e); s.reveal = lerp(f.reveal, place.small[0], smooth(0, 1.9, a)); s.glow = lerp(f.glow, 0, e); blendPaper(smooth(0, 2, a));
  picture(s, cam, [s.seat.x * c, s.seat.y * c, k, s.seat.wide * Math.exp(1.5 * (1 - e))], null, 1 - e); s.ragged = lerp(1, NEAT, smooth(0, 1.9, a));
  fly.userData.fade.value = 1 - smooth(0, .7, a); if (a > .75 && eye === cam) { fly.visible = false; eye = page; } if (a > 1.2) show(home, true); heap.pile.step(dt); mind(dt); if (a > 1.45) smallStep(t, dt); else poseStones(s, 0);
  if (a >= 2.4) { tidy(s); Object.assign(s, { mini: true, born: t - 9, az: orbit.az, el: orbit.el, home: 0, stale: true }); picks[s.n].classList.add('in'); bits.clear(); game.phase = 'home'; game.ready = false; tune.fresh('page'); smallStep(t, 0); }
}
const NAMES = { creek: 'Creek', mountain: 'Mountain', shore: 'Seaside' }, WHERE = { creek: 'beside a stream', mountain: 'on a mountainside', shore: 'on the seashore' };
const marks = () => picks.forEach((p, i) => { p.classList.toggle('done', !!stages[i].sealed); p.setAttribute('aria-label', NAMES[stages[i].name] + (stages[i].sealed ? ', finished' : '')); }); // a finished cairn gets its seal
function describe() {
  const small = game.phase === 'home' || game.phase === 'close'; canvas.tabIndex = small ? -1 : 0; canvas.setAttribute('aria-label', small ? 'Three small painted scenes, each with a cairn of stones.' : `Loose stones on a big rock ${WHERE[stage.name]}. Press on a stone, lift it and set it down on another; or click to pick it up and click again to let go. Or press Enter to pick one up, the arrow keys to move it, Q and E to turn it, and Enter again to let go. With no stone in your hand, drag or use the arrow keys to look around. Press Escape to choose another scene, M to mute.`);
}
picks.forEach((el, i) => {
  const s = stages[i];
  el.addEventListener('pointerdown', e => { sound.start(); el.setPointerCapture(e.pointerId); s.spun = false; s.vAz = 0; s.held = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() }; });
  el.addEventListener('pointermove', e => {
    const h = s.held; if (!h) return; const dx = e.clientX - h.x, dy = e.clientY - h.y, now = performance.now(), dt = Math.max(8, now - h.t) / 1000; h.x = e.clientX; h.y = e.clientY; h.t = now;
    if (Math.hypot(h.x - h.x0, h.y - h.y0) > 7) s.spun = true; if (s.spun) { s.az -= dx * .012; s.el = clamp(s.el + dy * .005, .08, .62); s.vAz = lerp(s.vAz, clamp(-dx * .012 / dt, -5, 5), .4); el.style.cursor = 'grabbing'; }
  });
  const drop = () => { if (s.held && performance.now() - s.held.t > 70) s.vAz = 0; s.held = null; el.style.cursor = ''; };
  el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop);
  const point = () => { if (over !== s && game.phase === 'home') { over = s; sound.setPlace('home', s.name); sound.point(i); } }, unpoint = () => { if (over === s) { over = null; if (game.phase === 'home') sound.setPlace('home'); } };
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') point(); }); el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') unpoint(); });
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) point(); }); el.addEventListener('blur', unpoint);
  el.addEventListener('click', e => { if (s.spun) { s.spun = false; return; } choose(s, e.detail === 0); });
});
back.addEventListener('click', goHome); other.addEventListener('click', goHome);
const working = () => game.phase !== 'home' && game.phase !== 'open' && game.phase !== 'close';

// ---------------------------------------------------------------- pointers and keys
function touchWorld(x, y) { // tap the water
  ndc.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2); ray.setFromCamera(ndc, cam); const o = ray.ray.origin, d = ray.ray.direction;
  for (let s = orbit.base * orbit.zoom - 8; s < orbit.base * orbit.zoom + 12; s += .06) { const p = o.clone().addScaledVector(d, s); if (p.y > 2.6 || Math.hypot(p.x, p.z) > 7.5) continue; const n = nearStream(p.x, p.z), wet = wetAt(p.x, p.z) > .02; if (p.y < solidY(p.x, p.z, true)) return; if (wet && p.y < n.q.y) { ripple(p.x, p.z, 1); after(.14, () => ripple(p.x, p.z, .6)); sound.drop(); return; } }
}
canvas.addEventListener('pointerdown', e => {
  if (e.button > 0) return; canvas.setPointerCapture(e.pointerId); sound.start(); const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now(), lt: performance.now(), moved: ptr.size > 0 }; ptr.set(e.pointerId, p); orbit.vAz = orbit.vEl = 0; orbit.idle = 0;
  if (game.held) { if (game.held.how === 'key' || game.held.how === 'click') { putDown(); p.moved = p.spent = true; } else p.turns = true; return; } // a second finger turns the stone
  if (game.phase === 'play' && ptr.size === 1) { const mouse = e.pointerType === 'mouse', s = stoneAt(e.clientX, e.clientY, mouse ? 7 : 24); if (s && pickUp(s, mouse ? 'mouse' : 'touch')) { stage.touched = true; p.holds = true; return; } }
  if (ptr.size === 2) { const [a, b] = [...ptr.values()]; a.moved = b.moved = true; orbit.pinch = Math.hypot(a.x - b.x, a.y - b.y); orbit.pz = orbit.zoomT; }
});
canvas.addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId);
  if (!p) { if (e.pointerType === 'mouse') { if (game.held?.how === 'click') carry(e.clientX - game.mx, e.clientY - game.my, Math.max(4, performance.now() - game.mt) / 1000); game.mx = e.clientX; game.my = e.clientY; game.mt = performance.now(); game.look = true; } return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y, now = performance.now(), dt = Math.max(4, now - p.lt) / 1000; p.lt = now; p.x = e.clientX; p.y = e.clientY; if (Math.hypot(p.x - p.x0, p.y - p.y0) > 7) p.moved = true; orbit.idle = 0;
  if (p.holds) { if (game.held) carry(dx, dy, dt); game.mx = p.x; game.my = p.y; return; } if (p.turns) { turnIn(-dx * .011, dy * .009); return; }
  if (ptr.size === 2) { const [a, b] = [...ptr.values()]; orbit.zoomT = clamp(orbit.pz * orbit.pinch / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), .38, 1.2); return; }
  if (p.moved && working()) { const k = 4.4 / Math.min(innerWidth, 1100); orbit.az -= dx * k; orbit.el = clamp(orbit.el + dy * k * .55, .03, .85); orbit.vAz = lerp(orbit.vAz, -dx * k / dt, .4); orbit.vEl = lerp(orbit.vEl, dy * k * .55 / dt, .4); game.hover = null; canvas.style.cursor = 'grabbing'; }
});
const lift = e => {
  const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); if (p.holds) { if (e.type === 'pointerup' && e.pointerType === 'mouse' && !p.moved && performance.now() - p.t < 320 && game.held) { game.held.how = 'click'; game.mx = e.clientX; game.my = e.clientY; game.mt = performance.now(); return; } putDown(); return; } if (p.turns || p.spent) { canvas.style.cursor = ''; return; } // (a click, rather than a drag: the stone stays in your hand until the next one) canvas.style.cursor = ''; if (performance.now() - p.lt > 70) orbit.vAz = orbit.vEl = 0;
  if (e.type === 'pointerup' && !p.moved && performance.now() - p.t < 600 && working()) touchWorld(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift); canvas.addEventListener('pointerleave', () => { game.look = false; game.hover = null; });
canvas.addEventListener('contextmenu', e => { if (game.held) e.preventDefault(); });
canvas.addEventListener('wheel', e => {
  e.preventDefault(); if (!working()) return; orbit.idle = 0; const u = e.deltaMode === 1 ? 18 : 1, y = clamp(e.deltaY * u, -90, 90), x = clamp(e.deltaX * u, -90, 90);
  if (game.held) { e.shiftKey ? turnIn(0, (y || x) * .004) : turnIn(y * .0036, x * .0036); return; } orbit.zoomT = clamp(orbit.zoomT * Math.exp(y * .0011), .38, 1.2); if (Math.abs(x) > Math.abs(y)) orbit.vAz += x * .004;
}, { passive: false });
const setMute = (on, save = true) => { sound.hush(on); mute.setAttribute('aria-pressed', on); mute.title = on ? 'Sound on' : 'Mute'; if (save) { if (!on) sound.start(); try { localStorage.setItem('stones-muted', on ? '1' : ''); } catch { /* private window */ } } };
mute.addEventListener('click', () => setMute(!sound.muted)); try { if (localStorage.getItem('stones-muted')) setMute(true, false); } catch { /* fine */ }
const keys = new Set();
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === 'm') setMute(!sound.muted); if (k === 'Escape') { game.held ? putDown() : goHome(); }
  if (/^Arrow/.test(k) && game.phase === 'home') { const n = picks.indexOf(document.activeElement), d = /Left|Up/.test(k) ? 2 : 1; picks[n < 0 ? 0 : (n + d) % 3].focus(); e.preventDefault(); return; }
  if (/^Arrow/.test(k)) { keys.add(k); e.preventDefault(); sound.start(); } if (k === 'q' || k === 'e' || k === 'Shift') keys.add(k);
  if ((k === 'Enter' || k === ' ') && !(document.activeElement instanceof HTMLButtonElement) && !e.repeat) { e.preventDefault(); sound.start(); if (game.phase !== 'play') return; if (game.held) { if (game.held.how === 'key') putDown(); } else { const o = suggest(); if (o) { stage.touched = true; pickUp(o, 'key'); } } }
});
addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key)); addEventListener('blur', () => keys.clear());
document.addEventListener('visibilitychange', () => sound.hidden(document.hidden));

// ---------------------------------------------------------------- every frame
let prev = 0;
const floorAt = (x, z) => Math.max(groundY(x, z), wetAt(x, z) > 0 ? nearStream(x, z).q.y : -9, Math.max(Math.abs(x), Math.abs(z)) < 3.3 ? heap.floor.at(x, z) : -9);
// spinning, leaning and zooming
function turn(t, dt) {
  orbit.idle += dt; const spin = stage.done && orbit.idle > 5 ? .05 : orbit.idle > 45 || game.phase === 'intro' ? .035 : 0; orbit.drift = lerp(orbit.drift || 0, calm || game.held ? 0 : spin, Math.min(1, dt * .8));
  if (keys.size && !game.held) { orbit.idle = 0; const k = dt * 9; if (keys.has('ArrowLeft')) orbit.vAz -= k; if (keys.has('ArrowRight')) orbit.vAz += k; if (keys.has('ArrowUp')) orbit.vEl += k * .5; if (keys.has('ArrowDown')) orbit.vEl -= k * .5; }
  if (!ptr.size || game.held) { orbit.az += (orbit.vAz + orbit.drift) * dt; orbit.el = clamp(orbit.el + orbit.vEl * dt, .03, .85); const f = Math.exp(-dt * (game.held ? 9 : 2.6)); orbit.vAz = clamp(orbit.vAz * f, -3.2, 3.2); orbit.vEl *= Math.exp(-dt * 5); }
  const reach = game.held ? game.held.s.body.p[1] + .1 : 0; orbit.riseT = riseFor(stage, Math.max(2, game.cairn?.n > 1 ? game.top + .35 : 0, reach)); orbit.rise += (orbit.riseT - orbit.rise) * Math.min(1, dt * (game.held ? 1.1 : .9));
  orbit.zoom += (orbit.zoomT - orbit.zoom) * Math.min(1, dt * 7); placeCamera();
}
function step(dt) {
  const t = U.uTime.value += dt;
  for (let i = later.length - 1; i >= 0; i--) if (t >= later[i].t) later.splice(i, 1)[0].f();
  if (game.phase === 'home') { homeStep(t, dt); flyStep(t, dt); return; }
  // the picture paints itself in, outward from the big rock; after that the landscape never changes
  const s = stage, full = place.reach || REACH;
  if (game.phase === 'intro') { const a = t - game.t0; s.reveal = full * smooth(.3, 4.6, a); s.wash = smooth(1.2, 5.4, a); blendPaper(smooth(0, 1.6, a)); if (a > 3.8 && !game.ready) arrive(); if (a > 5.2 && t > game.settleAt) settled(); }
  if (game.phase === 'outro') { const a = t - game.t0; s.wash = 1 - smooth(.2, 2.4, a); s.reveal = full * (1 - smooth(.5, 2.6, a)); fly.userData.fade.value = 1 - smooth(0, .8, a); s.glow *= Math.exp(-dt * 2); if (a > 2.9) begin(nextStage()); }
  if (game.phase === 'open') openStep(t, dt); else if (game.phase === 'close') closeStep(t, dt);
  if (game.phase === 'home') return;

  if (working()) turn(t, dt);
  { const s = V(place.voice[0], 0, place.voice[1]), r = V(1, 0, 0).applyQuaternion(cam.quaternion); sound.at(clamp(s.dot(r) / 3.6, -.75, .75), s.dot(cam.position.clone().normalize()) > 0 ? 1 : .4); }

  if (game.phase === 'play') {
    handStep(t, dt); easeStep(dt); heap.pile.step(dt); mind(dt); tally(t); guide(t); blushStep(t, dt);
    if (game.look && !ptr.size && !game.held) { const o = stoneAt(game.mx, game.my, 7); if (o !== game.hover) game.hover = o; canvas.style.cursor = o ? 'grab' : ''; }
    const lit = stage.done ? smooth(0, 4, t - game.doneAt) * (game.count >= GOAL ? 1 : .45) : 0; s.glow += (lit * .8 - s.glow) * Math.min(1, dt * .9);
    const offer = stage.done && !game.held && t > game.offer; if (game.held || !next.classList.contains('on') && !heap.pile.quiet()) game.offer = Math.max(game.offer, t + 2.2); show(next, offer); show(other, offer);
  }
  poseStones(s, dt); flyStep(t, dt); drift(dt); bits.step(dt, t, floorAt, currentAt);
}
let tick = 0; const views = [];
const cast = (s, t) => { wear(s); renderer.setRenderTarget(t); renderer.clear(true, true, true); renderer.render(s.shadows, s.sunCam); };
function draw() {
  renderer.info.reset(); views.length = 0; tick++; const busy = game.phase !== 'home';
  for (const s of stages) if (s.mini && s.heap && s.reveal > 0) { if (s.stale && (!s.small || (tick + s.n) % 3 === 0)) { cast(s, s.small ??= target(1024)); s.stale = false; } views.push(s.view); }
  if (busy) { if (tick & 1 || game.phase !== 'play' || heap.pile.bodies.some(b => !b.off && !b.asleep)) cast(stage, shadowRT); if (working()) picture(stage, cam, null, null, 1); views.unshift(stage.view); }
  painter.render(views, eye, tools, busy ? stage.glow * (game.phase === 'close' ? 1 - smooth(0, 2.4, U.uTime.value - game.t0) : 1) : 0);
}
function frame(now) {
  requestAnimationFrame(frame); const raw = (now - prev) / 1000, s = unmade(), skip = game.phase === 'home' && (s || tune.half) && raw < .029; // on the first page, every other frame may be left out
  if (!skip) { prev = now; if (!window.cairn.paused) step(Math.min(.04, Math.max(.001, raw))); draw(); }
  const making = s && (game.phase === 'home' ? 9 : game.phase === 'play' && !game.held && raw < .030 ? 1.2 : 0); if (making) lay(s, performance.now() + making);
  if (!skip && raw < .2 && !document.hidden && !(making > 2)) tune.tick(raw);
}
renderer.setClearColor(0x000000, 0);
window.cairn = { cam, game, orbit, U, step, draw, sound, stages, lay, begin, choose, goHome, painter, renderer, fly, flight, next, picks, tune, TUNE, known, pickUp, putDown, suggest, tally, get stage() { return stage; }, get heap() { return heap; }, get world() { return world; }, at: p => { const q = V(...p).project(cam); return [(q.x * .5 + .5) * innerWidth, (.5 - q.y * .5) * innerHeight]; } };
// what to keep if the page is reloaded in the middle of a cairn
const memory = () => ({ level, home: game.phase === 'home' || game.phase === 'close', places: stages.map(s => s.heap && { whole: s.whole, done: s.done, sealed: s.sealed, best: s.best, stones: s.whole ? null : s.heap.stones.map(o => { const at = o.way || o.fade || game.held?.s === o ? o.home : o.body; return { p: [...at.p], q: [...at.q] }; }) }) });
const recall = (s, m) => { if (!m) return; Object.assign(s, { whole: m.whole, done: m.done, sealed: m.sealed, best: m.best }); if (m.stones) s.heap.stones.forEach((o, i) => { const k = m.stones[i]; if (k) { o.body.set(k.p, k.q); o.body.asleep = false; } }); if (m.stones) { for (let i = 0; i < 40; i++) s.heap.pile.step(1 / 60); poseStones(s, 0); } };
const boot = saved => {
  resize(); const n = saved?.level != null && !saved.home ? saved.level % 3 : -1; if (saved?.places) { const lay0 = lay; for (const s of stages) if (saved.places[s.n] && (saved.places[s.n].sealed || !saved.places[s.n].whole)) recall(lay0(s), saved.places[s.n]); marks(); } lay(stages[Math.max(0, n)]);
  if (n >= 0) begin(Object.assign(stages[n], { done: false })); else openPage();
  { const s = stages[Math.max(0, n)]; cast(s, shadowRT); const was = s.mini; s.mini = false; aim(cam, s, .12, .25); picture(s, cam, null, null, 1); painter.warm([s.view], cam, tools); s.mini = was; } draw(); document.getElementById('wait').classList.add('gone');
  requestAnimationFrame(n => { prev = n; requestAnimationFrame(frame); });
};
const hot = window.claude?.hot; hot?.snapshot?.(memory); hot?.ready ? hot.ready(boot) : boot(hot?.data);
