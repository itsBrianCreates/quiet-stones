// All sound is synthesised here: a stream, a little wind, distant birds, plucked strings, and stone on stone.
// Each stone that stays adds a note, and the place grows a little more musical.
const YO = [146.83, 164.81, 196.0, 220.0, 246.94, 293.66, 329.63, 392.0, 440.0, 493.88, 587.33, 659.26, 783.99, 880.0];
const MELODY = [5, 8, 7, 9, 8, 11, 10];

const WIND = { home: 0.05, creek: 0.05, mountain: 0.09, shore: 0.08 }, ROOM = { creek: 1, mountain: 0.52, shore: 0.72 }; // so that no place is louder than another

export class Sound {
  constructor() { this.ready = false; this.muted = false; this.progress = 0; this.strings = new Map(); this.where = 'home'; }

  start() {
    if (this.ready) { if (this.ac.state !== 'running') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ac = this.ac = new AC(); ac.resume(); this.ready = true;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.connect(ac.destination);
    this.master = ac.createGain(); this.master.gain.value = 0; this.master.connect(comp);
    this.master.gain.linearRampToValueAtTime(this.muted ? 0 : 0.9, ac.currentTime + 3.5);
    // a soft open-air room
    const len = ac.sampleRate * 3.4, ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { const t = i / len, k = 0.55 - 0.45 * t; lp += k * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.pow(1 - t, 3.2) * (i < 900 ? i / 900 : 1); } }
    const rev = ac.createConvolver(); rev.buffer = ir; const rg = ac.createGain(); rg.gain.value = 0.85; rev.connect(rg); rg.connect(this.master);
    this.wet = ac.createGain(); this.wet.connect(rev); this.dry = ac.createGain(); this.dry.connect(this.master);
    const n = ac.sampleRate * 5, nb = this.noise = ac.createBuffer(1, n, ac.sampleRate), nd = nb.getChannelData(0);
    let p0 = 0, p1 = 0, p2 = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; p0 = 0.997 * p0 + w * 0.029; p1 = 0.985 * p1 + w * 0.032; p2 = 0.95 * p2 + w * 0.048; nd[i] = (p0 + p1 + p2 + w * 0.05) * 1.5; }
    // stream
    this.pan = ac.createStereoPanner(); this.waterGain = ac.createGain(); this.waterGain.gain.value = 0.34; this.pan.connect(this.waterGain); this.waterGain.connect(this.master);
    const bed = (f, q, g, rate, lfo, to) => {
      const s = ac.createBufferSource(); s.buffer = nb; s.loop = true; s.playbackRate.value = rate; const b = ac.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q;
      const a = ac.createGain(); a.gain.value = g; const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = lfo; og.gain.value = g * 0.35; o.connect(og); og.connect(a.gain); o.start(); s.connect(b); b.connect(a); a.connect(to); s.start(0, Math.random() * 4);
    };
    this.beds = {}; const room = (name, f) => { const g = ac.createGain(); g.gain.value = this.level(name); g.connect(this.pan); this.beds[name] = g; f(g); };
    room('creek', g => { bed(420, 0.7, 0.55, 1, 0.13, g); bed(1150, 0.9, 0.50, 1.13, 0.21, g); bed(2900, 0.7, 0.30, 0.91, 0.34, g); });
    room('mountain', g => { bed(230, 0.5, 0.85, 0.8, 0.09, g); bed(760, 0.6, 0.60, 1.07, 0.17, g); bed(2100, 0.5, 0.34, 1.2, 0.26, g); }); // a fall into deep water
    room('shore', g => { // waves, in time with the painted ones: a long draw, then the break
      const a = ac.createGain(); a.gain.value = 0.42; a.connect(g); const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = 1.05 / 6.2832; og.gain.value = 0.34; o.connect(og); og.connect(a.gain); o.start(); bed(310, 0.4, 0.95, 0.7, 0.05, a); bed(1300, 0.5, 0.48, 1.1, 0.11, a);
      const b = ac.createGain(); b.gain.value = 0.10; b.connect(g); const o2 = ac.createOscillator(), og2 = ac.createGain(); o2.frequency.value = 1.05 / 6.2832; og2.gain.value = 0.10; const late = ac.createDelay(3); late.delayTime.value = 1.1; o2.connect(late); late.connect(og2); og2.connect(b.gain); o2.start(); bed(4200, 0.5, 0.60, 1.3, 0.3, b); // the hiss as it runs back
    });
    // wind
    { const s = ac.createBufferSource(); s.buffer = nb; s.loop = true; s.playbackRate.value = 0.6; const b = ac.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = 320; const a = this.wind = ac.createGain(); a.gain.value = WIND[this.where]; const o = ac.createOscillator(), og = ac.createGain(); o.frequency.value = 0.07; og.gain.value = 0.04; o.connect(og); og.connect(a.gain); o.start(); s.connect(b); b.connect(a); a.connect(this.master); s.start(); }
    // a very quiet drone that warms as the cairn grows
    this.drone = ac.createGain(); this.drone.gain.value = 0.0; const df = ac.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 520; df.connect(this.drone); this.drone.connect(this.wet);
    [73.42, 110, 146.83, 220.3].forEach((f, i) => { const o = ac.createOscillator(); o.type = i % 2 ? 'sine' : 'triangle'; o.frequency.value = f; o.detune.value = (i - 1.5) * 3; const g = ac.createGain(); g.gain.value = 0.22 / (i + 1); o.connect(g); g.connect(df); o.start(); });
    this.loop = () => {
      const t = ac.currentTime;
      if (ac.state === 'running') {
        for (let k = 0; k < (this.where === 'creek' ? 3 : 1); k++) if (Math.random() < 0.75) this.bubble(t + Math.random() * 0.4);
        if (t > (this.nextPluck || (this.nextPluck = t + 5))) { this.phrase(t); this.nextPluck = t + (6.5 - 3.0 * this.progress) + Math.random() * 5; }
        if (t > (this.nextBird || (this.nextBird = t + 9))) { this.bird(t); this.nextBird = t + 9 + Math.random() * 16; }
      }
      this.timer = setTimeout(this.loop, 400);
    };
    this.loop();
  }
  hush(on) { this.muted = on; if (this.ready) { const g = this.master.gain, t = this.ac.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setTargetAtTime(on ? 0 : 0.9, t, 0.15); } }
  hidden(on) { if (this.ready) on ? this.ac.suspend() : this.ac.resume(); }
  at(pan, near) { if (this.ready) { this.pan.pan.setTargetAtTime(pan, this.ac.currentTime, 0.2); this.waterGain.gain.setTargetAtTime(0.25 + 0.15 * near, this.ac.currentTime, 0.3); } }
  setProgress(p) { this.progress = p; if (this.ready) this.drone.gain.setTargetAtTime(0.05 + 0.16 * p, this.ac.currentTime, 2.5); }

  env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  burst(t, f, q, peak, dur, type = 'bandpass', wet = 0.25, att = 0.002) {
    const ac = this.ac, s = ac.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 1.6; const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = ac.createGain(); this.env(g, t, att, peak, dur);
    s.connect(b); b.connect(g); g.connect(this.dry); if (wet) { const w = ac.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.wet); } s.start(t, Math.random() * 4); s.stop(t + dur + 0.1);
  }
  tone(t, f0, f1, peak, dur, wet = 0.3, out) {
    const ac = this.ac, o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8); this.env(g, t, 0.004, peak, dur); o.connect(g); g.connect(out || this.dry); const w = ac.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.wet); o.start(t); o.stop(t + dur + 0.1);
  }
  bubble(t) { const f = 340 + Math.random() * 900; this.tone(t, f, f * (1.2 + Math.random() * 0.5), 0.008 + 0.022 * Math.random(), 0.04 + 0.07 * Math.random(), 0.15, this.pan); }

  pluck(i, t, vel = 0.3, wet = 0.8) {
    if (!this.ready) return; const ac = this.ac, f = YO[i];
    let b = this.strings.get(i);
    if (!b) {
      const sr = ac.sampleRate, n = Math.floor(sr * 3.6), P = sr / f, N = Math.floor(P - 0.5), fr = P - 0.5 - N; b = ac.createBuffer(1, n, sr); const d = b.getChannelData(0);
      let lp = 0; const seed = new Float32Array(N + 2); for (let k = 0; k < N; k++) { lp += 0.42 * ((Math.random() * 2 - 1) - lp); seed[k] = lp; } const pick = Math.floor(N * 0.18);
      for (let k = 0; k < n; k++) { if (k < N) d[k] = seed[k] - 0.8 * seed[(k + N - pick) % N]; else { const a = d[k - N], c = k > N ? d[k - N - 1] : 0, e = k > N + 1 ? d[k - N - 2] : 0; d[k] = 0.9985 * 0.5 * ((1 - fr) * a + c + fr * e); } }
      let m = 0; for (let k = 0; k < n; k++) m = Math.max(m, Math.abs(d[k])); for (let k = 0; k < n; k++) d[k] = d[k] / m * Math.min(1, (n - k) / 6000); this.strings.set(i, b);
    }
    const s = ac.createBufferSource(); s.buffer = b; const lpf = ac.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = 1500 + 3200 * vel; const g = ac.createGain(); g.gain.value = vel; s.connect(lpf); lpf.connect(g); g.connect(this.dry); const w = ac.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.wet); s.start(t);
  }
  phrase(t) {
    const n = 1 + Math.floor(Math.random() * (1.6 + 2.4 * this.progress)); let i = 3 + Math.floor(Math.random() * 6), at = t + 0.05;
    for (let k = 0; k < n; k++) { this.pluck(i, at, 0.10 + 0.08 * Math.random()); at += [0.38, 0.55, 0.76, 1.1][Math.floor(Math.random() * 4)]; i = Math.max(0, Math.min(12, i + [-2, -1, 1, 1, 2][Math.floor(Math.random() * 5)])); }
  }
  // on the first page all three waters murmur together, and the one you point at comes nearer
  setPlace(name, near) {
    this.where = name; this.near = near; if (!this.ready) return; const t = this.ac.currentTime, home = name === 'home';
    for (const k in this.beds) this.beds[k].gain.setTargetAtTime(this.level(k), t, home && near ? 0.45 : 1.2); this.wind.gain.setTargetAtTime(WIND[name], t, 1.5); if (home) this.pan.pan.setTargetAtTime(0, t, 0.4);
  }
  level(k) { return this.where === 'home' ? ROOM[k] * (this.near ? (k === this.near ? 0.75 : 0.10) : 0.26) : k === this.where ? ROOM[k] : 0; }
  bird(t) {
    if (this.where === 'mountain') { const f = 2500 + Math.random() * 300; this.tone(t, f, f * 0.62, 0.012, 0.9, 2.2); return; } // a hawk, far off
    if (this.where === 'shore') { const f = 1150 + Math.random() * 250, n = 2 + Math.floor(Math.random() * 3); for (let k = 0; k < n; k++) { this.tone(t + k * 0.34, f * 1.25, f * 0.86, 0.010, 0.24, 1.8); this.tone(t + k * 0.34, f * 2.5, f * 1.72, 0.004, 0.20, 1.8); } return; } // gulls
    const f = 2300 + Math.random() * 1300, n = 2 + Math.floor(Math.random() * 3); for (let k = 0; k < n; k++) this.tone(t + k * (0.13 + Math.random() * 0.05), f * (1 + 0.08 * k), f * (0.86 + 0.3 * Math.random()), 0.010, 0.09, 1.6); }

  settle() { if (!this.ready) return; const t = this.ac.currentTime; this.pluck(8, t + 0.02, 0.13, 1.2); this.pluck(10, t + 0.34, 0.11, 1.2); } // the dragonfly lands
  point(i) { if (this.ready) this.pluck([5, 7, 9][i], this.ac.currentTime + 0.01, 0.11, 1.2); } // your hand over one of the small scenes
  open() { if (!this.ready) return; const t = this.ac.currentTime; [3, 5, 8, 10].forEach((n, i) => this.pluck(n, t + 0.05 + i * 0.24, 0.24 - i * 0.03, 1.1)); }
  slide() { if (this.ready) this.burst(this.ac.currentTime, 5200, 1.2, 0.05, 0.12, 'bandpass', 0.1, 0.05); }
  // ---- stone on stone
  // A stone rings for a few hundredths of a second, at pitches that its size and shape decide, so every stone has a voice of its own.
  voice(r, id) {
    let k = (id + 1) * 7919 % 2147483647; const q = () => (k = k * 16807 % 2147483647) / 2147483647; q(); q(); const f = 1180 * Math.pow(0.35 / r, 0.8) * (0.94 + 0.12 * q());
    return [1, 1.19, 1.43, 1.62, 1.87, 2.11, 2.38, 2.71, 3.05, 3.42, 3.9, 4.4, 5.0].map((m, i) => [f * m * (0.95 + 0.10 * q()), Math.pow(m, -0.55), (0.35 + 0.65 * q()) * (i ? 1 : 0.6) / (1 + i * 0.05)]); // many, close together: no one note stands out, as it would in wood
  }
  // How bright a knock is depends on how hard it is: a stone set down gently says "tok", one that falls cracks. on: what it meets, 'stone', 'rock' (the big one below) or 'turf'
  strike(at, v, r, id, on, pan, gain) {
    const ac = this.ac, sr = ac.sampleRate, h = Math.min(1, v / 2.8), n = Math.floor(sr * (on === 'turf' ? 0.26 : 0.20)), b = ac.createBuffer(1, n, sr), d = b.getChannelData(0);
    if (on === 'turf') { // earth takes the ring away: a soft thud, and the grass about it
      let l = 0, l2 = 0, g = 0; for (let i = 0; i < n; i++) { const t = i / sr, w = Math.random() * 2 - 1; l += 0.055 * (w - l); l2 += 0.055 * (l - l2); g += 0.45 * (w - g); d[i] = (l2 * 9 + 0.45 * Math.sin(6.283 * (84 + 50 * Math.exp(-t * 34)) * t)) * Math.exp(-t * 30) * Math.min(1, t * 260) + (w - g) * 0.030 * h * Math.exp(-t * 22) * Math.min(1, t * 60); }
    } else {
      const rock = on === 'rock', ring = (rock ? 0.0062 : 0.0088) * Math.pow(r / 0.35, 0.3), cut = 1 - Math.exp(-6.283 * (1500 + 10500 * h * Math.sqrt(h)) / sr), soft = 0.0022 - 0.0017 * h; // soft: how long the two are in touch
      for (const [f, t60, g] of this.voice(r, id)) { const k = Math.exp(-1 / (ring * t60 * sr)), w = 6.283 * f / sr, c = 2 * Math.cos(w) * k; let y1 = 0, y2 = -Math.sin(w) / k; for (let i = 0; i < n; i++) { const y = c * y1 - k * k * y2; y2 = y1; y1 = y; d[i] += y * g; } }
      let l1 = 0, l2 = 0, low = 0, mid = 0, thump = 0; const fb = (rock ? 150 : 196) * Math.pow(0.35 / r, 0.4), body = (rock ? 0.62 : 0.36) * Math.min(1.2, r / 0.35);
      for (let i = 0; i < n; i++) { const t = i / sr, w = Math.random() * 2 - 1; low += 0.20 * (w - low); mid += 0.075 * (w - mid); thump += 0.02 * (mid - thump); const x = (d[i] + (w - low) * (0.8 + 1.4 * h) * Math.exp(-t / (0.0018 + 0.0030 * h))) * Math.min(1, t / soft); l1 += cut * (x - l1); l2 += cut * (l1 - l2); d[i] = l2 + (rock ? 5.2 : 2.6) * (mid - thump) * Math.exp(-t / 0.0085) * Math.min(1, t / soft) + body * Math.sin(6.283 * fb * t) * Math.exp(-t / 0.014) * Math.min(1, t * 700) * (0.35 + 0.25 * h); }
    }
    let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(d[i])); for (let i = 0; i < n; i++) d[i] *= Math.min(1, (n - i) / 900) / m;
    const s = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner(), w = ac.createGain(); s.buffer = b; g.gain.value = gain; p.pan.value = pan; w.gain.value = on === 'turf' ? 0.12 : 0.20 + 0.16 * h; s.connect(g); g.connect(p); p.connect(this.dry); p.connect(w); w.connect(this.wet); s.start(at);
  }
  // v: how fast they met, r: how big the stone is, id: which one it is, pan: where on the sheet
  clack(v, r = 0.35, id = 0, on = 'stone', pan = 0) {
    if (!this.ready || v < 0.10) return; const t = this.ac.currentTime; if (t < (this.quietTill || 0)) return; this.quietTill = t + 0.016;
    this.crowd = (this.crowd || 0) * Math.exp(-(t - (this.lastHit || 0)) / 0.22); this.lastHit = t; const a = 0.80 * Math.pow(Math.min(1.25, v / 2.6), 0.78) * (on === 'turf' ? 0.62 : 1) / (1 + 0.9 * this.crowd), R = Math.random; this.crowd += Math.min(1, v / 2.6); // in a tumble each knock leaves room for the next
    this.strike(t, v, r, id, on, pan, a); if (on === 'turf') return;
    let at = t, k = v < 0.7 ? 0.42 : 0.30; for (let i = 0; i < (v < 0.7 ? 2 : 1); i++) { at += (0.034 + 0.040 * R()) / (1 + i * 0.7); this.strike(at, v * k, r * (0.9 + 0.1 * R()), id + 40 + i, on, pan, a * k); k *= 0.45; } // it rocks once or twice before it lies
  }
  lift(r, id = 0) { if (!this.ready) return; const t = this.ac.currentTime; this.burst(t, 2100, 0.8, 0.018, 0.13, 'bandpass', 0.2, 0.04); this.strike(t + 0.01, 0.20, r, id, 'stone', 0, 0.045); this.strike(t + 0.07, 0.14, r * 0.9, id + 40, 'stone', 0, 0.022); } // it comes away with a little grit
  still() { if (this.ready) this.pluck(5, this.ac.currentTime + 0.01, 0.12, 1.3); } // it lies quiet under your hand
  stays(k) { if (!this.ready) return; const t = this.ac.currentTime, m = MELODY[Math.min(k, MELODY.length - 1)]; this.pluck(m, t + 0.02, 0.40); this.pluck(Math.max(0, m - 5), t + 0.10, 0.24); }
  part(k) { if (this.ready) this.pluck([10, 9, 8, 7, 5, 4, 3, 2][k % 8], this.ac.currentTime + 0.01, 0.17, 1.2); } // the old cairn comes apart, a stone and a note at a time
  rustle(v = 0.12) { if (!this.ready) return; const t = this.ac.currentTime; for (let i = 0; i < 6; i++) this.burst(t + i * 0.035 + Math.random() * 0.03, 2600 + Math.random() * 2600, 0.8, v * (1 - i * 0.13), 0.07, 'bandpass', 0.2, 0.012); }
  plop(v = 1) { if (!this.ready) return; const t = this.ac.currentTime; this.tone(t, 420, 130, 0.30 * v, 0.16, 0.5); this.tone(t + 0.09, 260, 720, 0.13 * v, 0.11, 0.6); this.burst(t, 1500, 0.7, 0.26 * v, 0.28, 'bandpass', 0.4, 0.006); this.tone(t + 0.24, 520, 980, 0.05 * v, 0.07, 0.6); }
  drop() { if (!this.ready) return; const t = this.ac.currentTime, f = 480 + Math.random() * 380; this.tone(t, f, f * 1.9, 0.12, 0.09, 0.8); }
  stamp() { if (!this.ready) return; const t = this.ac.currentTime; this.tone(t, 170, 70, 0.34, 0.12, 0.3); this.burst(t, 700, 1, 0.2, 0.05); }
  finale() {
    if (!this.ready) return; const t = this.ac.currentTime + 0.05;
    [0, 3, 5, 7, 8, 10, 11, 13].forEach((n, i) => this.pluck(n, t + i * 0.27, 0.34 - i * 0.015)); [2, 5, 9, 12].forEach((n, i) => this.pluck(n, t + 3.1 + i * 0.05, 0.26)); this.nextPluck = t + 7;
  }
}
