/* Zingstudio DSP: pure functies op Float32Array. Geen afhankelijkheden. */
(function () {
  const D = {};
  const LOG2 = Math.log2;
  D.NOTES = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'Bes', 'B'];
  D.db = g => 20 * Math.log10(Math.max(g, 1e-9));
  D.gain = db => Math.pow(10, db / 20);

  /* RBJ-biquad, geeft een nieuwe array terug */
  D.biquad = function (x, sr, type, f, q, g) {
    const A = Math.pow(10, (g || 0) / 40), w = 2 * Math.PI * f / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else { const s = 2 * Math.sqrt(A) * al; /* high shelf */
      b0 = A * ((A + 1) + (A - 1) * cs + s); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - s);
      a0 = (A + 1) - (A - 1) * cs + s; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s; }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
    return y;
  };

  /* omlaag samplen met anti-aliasfilter */
  D.decimate = function (x, sr, target) {
    const f = Math.max(1, Math.round(sr / target)), lp = f > 1 ? D.biquad(D.biquad(x, sr, 'lp', sr / f * 0.42, 0.707), sr, 'lp', sr / f * 0.42, 0.707) : x;
    const n = Math.floor(x.length / f), y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = lp[i * f];
    return { y, sr: sr / f };
  };

  /* YIN-toonhoogteschatting voor één frame; d is een kladblok van lengte tMax+2 */
  D.yin = function (x, sr, i0, W, tMin, tMax, thr, d) {
    for (let t = 1; t <= tMax; t++) { let s = 0; for (let j = 0; j < W; j++) { const v = x[i0 + j] - x[i0 + j + t]; s += v * v; } d[t] = s; }
    let run = 0; d[0] = 1;
    for (let t = 1; t <= tMax; t++) { run += d[t]; d[t] = run ? d[t] * t / run : 1; }
    let tau = -1;
    for (let t = tMin; t <= tMax; t++) if (d[t] < thr) { while (t + 1 <= tMax && d[t + 1] < d[t]) t++; tau = t; break; }
    if (tau < 2) return 0;
    const a = d[tau - 1], b = d[tau], c = tau + 1 <= tMax ? d[tau + 1] : b, den = a + c - 2 * b;
    const tt = den ? tau + (a - c) / (2 * den) : tau;
    return sr / (Math.abs(tt - tau) < 1 ? tt : tau); /* interpolatie mag niet ontsporen */
  };

  /* toonhoogtespoor van een hele opname (async, met voortgang) */
  D.track = async function (x, sr, onp) {
    const { y, sr: dsr } = D.decimate(x, sr, 12000);
    const W = Math.round(dsr * 0.028), tMin = Math.floor(dsr / 1000), tMax = Math.ceil(dsr / 70), hop = Math.round(dsr * 0.01);
    const F = Math.max(0, Math.floor((y.length - W - tMax - 1) / hop)), f0 = new Float32Array(F), rms = new Float32Array(F), d = new Float32Array(tMax + 2);
    for (let k = 0; k < F; k++) { const i0 = k * hop; let s = 0; for (let j = 0; j < W; j++) s += y[i0 + j] * y[i0 + j]; rms[k] = Math.sqrt(s / W); }
    const so = Array.from(rms).sort((a, b) => a - b), lo = so[Math.floor(F * 0.2)] || 0, hi = so[Math.floor(F * 0.98)] || 0, gate = Math.max(Math.min(lo * 3, hi * 0.3), hi * 0.04, 1e-4);
    for (let k = 0; k < F; k++) {
      if (rms[k] > gate) f0[k] = D.yin(y, dsr, k * hop, W, tMin, tMax, 0.15, d);
      if (k % 500 === 0) { onp && onp(k / F); await new Promise(r => setTimeout(r, 0)); }
    }
    const m = new Float32Array(F); /* mediaan van 5 tegen octaafsprongen */
    for (let k = 0; k < F; k++) {
      if (!f0[k]) continue; const w = [];
      for (let j = -2; j <= 2; j++) { const v = f0[k + j]; if (v > 0) w.push(v); }
      if (w.length >= 3) m[k] = w.sort((a, b) => a - b)[w.length >> 1];
    }
    return { f0: m, hop: hop / dsr, t0: W / 2 / dsr };
  };

  D.mask = (tonic, minor, chrom) => { if (chrom) return Array(12).fill(true); const iv = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11], m = Array(12).fill(false); iv.forEach(i => m[(tonic + i) % 12] = true); return m; };
  D.snap = function (midi, mask, tune) {
    const v = midi - tune; let best = Math.round(v), bd = 99;
    for (let o = -2; o <= 2; o++) { const c = Math.round(v) + o, pc = ((c % 12) + 12) % 12; if (mask[pc] && Math.abs(c - v) < bd) { bd = Math.abs(c - v); best = c; } }
    return best + tune;
  };

  /* statistiek: hoe ver zat je naast de noot */
  D.tuneStats = function (tr, mask, tune) {
    let n = 0, sum = 0, off = 0;
    for (const f of tr.f0) { if (!f) continue; const m = 69 + 12 * LOG2(f / 440), c = Math.abs(m - D.snap(m, mask, tune)) * 100; n++; sum += c; if (c > 25) off++; }
    return n ? { cents: Math.round(sum / n), pctOff: Math.round(off / n * 100), voiced: n } : null;
  };

  /* toonhoogtecorrectie met pitch-synchrone overlap-add (TD-PSOLA) */
  D.correct = function (x, sr, tr, o) {
    const { f0, hop, t0 } = tr, F = f0.length, ratio = new Float32Array(F);
    const tc = 0.004 + o.speed * 0.16, a = 1 - Math.exp(-hop / tc);
    let cur = 0, was = false, tgt = 0;
    for (let k = 0; k < F; k++) {
      if (!f0[k]) { ratio[k] = 1; was = false; continue; }
      const m = 69 + 12 * LOG2(f0[k] / 440), nt = D.snap(m, o.mask, o.tune);
      if (!was || Math.abs(m - nt) + 0.3 < Math.abs(m - tgt)) tgt = nt; /* hysterese: niet heen en weer springen */
      const want = (tgt - m) * o.strength;
      cur = was ? cur + a * (want - cur) : want; was = true;
      ratio[k] = Math.pow(2, cur / 12);
    }
    const N = x.length, out = new Float32Array(N), ws = new Float32Array(N), uv = Math.round(sr * 0.005);
    const fr = s => { const k = Math.round((s / sr - t0) / hop); return k < 0 ? 0 : k >= F ? F - 1 : k; };
    let tOut = 0, aMark = 0;
    while (tOut < N) {
      const k = F ? fr(tOut) : 0, v = F && f0[k] > 0, Tin = v ? sr / f0[k] : uv, Tout = v ? Tin / ratio[k] : uv;
      if (!v) aMark = tOut; else { while (aMark + Tin * 0.5 < tOut) aMark += Tin; while (aMark - Tin * 0.5 > tOut) aMark -= Tin; }
      const L = Math.max(2, Math.round(Tin)), c = Math.round(aMark), oo = Math.round(tOut);
      for (let j = -L; j <= L; j++) {
        const si = c + j, di = oo + j; if (si < 0 || si >= N || di < 0 || di >= N) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * j / L); out[di] += x[si] * w; ws[di] += w;
      }
      tOut += Math.max(1, Tout);
    }
    for (let i = 0; i < N; i++) out[i] = ws[i] > 0.05 ? out[i] / ws[i] : x[i];
    return out;
  };

  /* ruisonderdrukking: neerwaartse expander met automatische drempel en lookahead */
  D.gate = function (x, sr, amount) {
    if (amount <= 0) return x;
    const B = Math.round(sr * 0.01), nb = Math.ceil(x.length / B), e = new Float32Array(nb);
    for (let b = 0; b < nb; b++) { let s = 0, n = 0; for (let i = b * B; i < Math.min(x.length, (b + 1) * B); i++) { s += x[i] * x[i]; n++; } e[b] = Math.sqrt(s / Math.max(1, n)); }
    const so = Array.from(e).filter(v => v > 1e-6).sort((a, b) => a - b); if (!so.length) return x;
    const noise = so[Math.floor(so.length * 0.1)], speech = so[Math.floor(so.length * 0.9)], thr = Math.max(Math.min(noise * 3, speech * 0.3), speech * 0.06);
    const gmin = D.gain(-amount * 24), tg = new Float32Array(nb); let hold = 0;
    for (let b = 0; b < nb; b++) {
      const pk = Math.max(e[b], e[b + 1] || 0, e[b + 2] || 0);
      if (pk >= thr) { hold = 15; tg[b] = 1; } else if (hold > 0) { hold--; tg[b] = 1; } else tg[b] = Math.max(gmin, Math.pow(pk / thr, 1.5));
    }
    const y = new Float32Array(x.length), ao = 1 - Math.exp(-1 / (sr * 0.003)), ac = 1 - Math.exp(-1 / (sr * 0.06)); let g = 1;
    for (let i = 0; i < x.length; i++) { const t = tg[(i / B) | 0]; g += (t - g) * (t > g ? ao : ac); y[i] = x[i] * g; }
    return y;
  };

  /* de-esser: dempt alleen de sisband als die de stem overheerst */
  D.deess = function (x, sr, amount) {
    if (amount <= 0) return x;
    const hp = D.biquad(D.biquad(x, sr, 'hp', 5500, 0.707), sr, 'hp', 5500, 0.707), y = new Float32Array(x.length);
    const ea = 1 - Math.exp(-1 / (sr * 0.0005)), er = 1 - Math.exp(-1 / (sr * 0.04)), ga = 1 - Math.exp(-1 / (sr * 0.001)), gr = 1 - Math.exp(-1 / (sr * 0.03));
    const k = 0.45 - amount * 0.25, gmin = D.gain(-amount * 14);
    let es = 0, ef = 0, g = 1;
    for (let i = 0; i < x.length; i++) {
      const s = Math.abs(hp[i]), f = Math.abs(x[i]);
      es += (s - es) * (s > es ? ea : er); ef += (f - ef) * (f > ef ? ea : er);
      const t = es > k * ef && es > 1e-4 ? Math.max(gmin, k * ef / es) : 1;
      g += (t - g) * (t < g ? ga : gr); y[i] = x[i] - (1 - g) * hp[i];
    }
    return y;
  };

  /* envelope op 50 Hz, genormaliseerd 0..1 (voor ducking en tekening) */
  D.envelope = function (x, sr, rate) {
    rate = rate || 50; const B = Math.max(1, Math.round(sr / rate)), n = Math.ceil(x.length / B), e = new Float32Array(n);
    for (let b = 0; b < n; b++) { let s = 0; const end = Math.min(x.length, (b + 1) * B); for (let i = b * B; i < end; i++) s += x[i] * x[i]; e[b] = Math.sqrt(s / B); }
    const so = Array.from(e).sort((a, b) => a - b), ref = so[Math.floor(n * 0.95)] || 1;
    for (let b = 0; b < n; b++) e[b] = Math.min(1, e[b] / (ref || 1));
    return e;
  };

  /* geïntegreerde luidheid volgens ITU-R BS.1770 (K-weging, gating) */
  D.lufs = function (chs, sr) {
    const len = chs[0].length, B = Math.round(sr * 0.4), H = Math.round(sr * 0.1);
    if (len < B) return -70;
    const cum = new Float64Array(len + 1);
    for (const c of chs) { const k = D.biquad(D.biquad(c, sr, 'hs', 1681, 0.707, 4), sr, 'hp', 38, 0.5); let s = 0; for (let i = 0; i < len; i++) { s += k[i] * k[i]; cum[i + 1] += s; } }
    const z = []; for (let s = 0; s + B <= len; s += H) z.push((cum[s + B] - cum[s]) / B);
    const lk = v => -0.691 + 10 * Math.log10(v + 1e-12), avg = a => a.reduce((p, v) => p + v, 0) / a.length;
    let g = z.filter(v => lk(v) > -70); if (!g.length) return -70;
    const rel = lk(avg(g)) - 10; g = g.filter(v => lk(v) > rel);
    return lk(avg(g));
  };

  /* brickwall-limiter met lookahead; werkt in place op de kanalen */
  D.limit = function (chs, sr, ceilDb) {
    const len = chs[0].length, ceil = D.gain(ceilDb), la = Math.max(1, Math.round(sr * 0.005)), req = new Float32Array(len);
    for (let i = 0; i < len; i++) { let p = 0; for (const c of chs) p = Math.max(p, Math.abs(c[i])); req[i] = p > ceil ? ceil / p : 1; }
    const mn = new Float32Array(len), dq = new Int32Array(len); let h = 0, t = 0; /* sliding-window-minimum over [i, i+la] */
    for (let j = len - 1; j >= 0; j--) { while (t > h && req[dq[t - 1]] >= req[j]) t--; dq[t++] = j; while (dq[h] > j + la) h++; mn[j] = req[dq[h]]; }
    const rc = 1 - Math.exp(-1 / (sr * 0.08)); let sum = 0, g = 1, red = 0;
    for (let i = 0; i < len; i++) {
      sum += mn[i]; if (i >= la) sum -= mn[i - la]; const avg = sum / Math.min(i + 1, la);
      g = Math.min(avg, g + (1 - g) * rc); if (g < 1) red = Math.max(red, 1 - g);
      for (const c of chs) c[i] *= g;
    }
    return D.db(1 - red);
  };

  D.fft = function (re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), hl = len >> 1;
      for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
        for (let j = 0; j < hl; j++) { const k = i + j + hl, vr = re[k] * cr - im[k] * ci, vi = re[k] * ci + im[k] * cr; re[k] = re[i + j] - vr; im[k] = im[i + j] - vi; re[i + j] += vr; im[i + j] += vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
    }
  };

  /* toonsoort + stemming van de instrumental (Krumhansl-profielen) */
  D.key = function (buf) {
    const n0 = buf.length, mono = new Float32Array(n0);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n0; i++) mono[i] += d[i] / buf.numberOfChannels; }
    const { y, sr } = D.decimate(mono, buf.sampleRate, 11025), N = 8192, frames = Math.min(140, Math.floor(y.length / N));
    const chroma = new Float64Array(12), re = new Float32Array(N), im = new Float32Array(N), win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let tc = 0, ts = 0; const step = frames ? Math.floor((y.length - N) / frames) : 0;
    for (let f = 0; f < frames; f++) {
      const o = f * step; for (let i = 0; i < N; i++) { re[i] = y[o + i] * win[i]; im[i] = 0; }
      D.fft(re, im); const mag = new Float32Array(N / 2);
      for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
      let mx = 0; for (let k = 1; k < N / 2; k++) mx = Math.max(mx, mag[k]);
      for (let k = 2; k < N / 2 - 1; k++) {
        const fq = k * sr / N; if (fq < 60 || fq > 2000) continue;
        const m = mag[k]; if (m < mag[k - 1] || m < mag[k + 1] || m < mx * 0.05) continue;
        const den = mag[k - 1] - 2 * m + mag[k + 1], dk = den ? 0.5 * (mag[k - 1] - mag[k + 1]) / den : 0;
        const midi = 69 + 12 * LOG2((k + dk) * sr / N / 440), r = Math.round(midi), fr = midi - r, w = Math.sqrt(m);
        chroma[((r % 12) + 12) % 12] += w; tc += w * Math.cos(2 * Math.PI * fr); ts += w * Math.sin(2 * Math.PI * fr);
      }
    }
    const MA = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MI = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    const corr = (p, t) => { const xs = [...chroma], ys = xs.map((_, i) => p[(i - t + 12) % 12]), mx = xs.reduce((a, b) => a + b) / 12, my = ys.reduce((a, b) => a + b) / 12; let s = 0, sx = 0, sy = 0; for (let i = 0; i < 12; i++) { s += (xs[i] - mx) * (ys[i] - my); sx += (xs[i] - mx) ** 2; sy += (ys[i] - my) ** 2; } return s / Math.sqrt(sx * sy || 1); };
    const all = []; for (let t = 0; t < 12; t++) { all.push({ tonic: t, minor: false, r: corr(MA, t) }); all.push({ tonic: t, minor: true, r: corr(MI, t) }); }
    all.sort((a, b) => b.r - a.r);
    const tune = Math.atan2(ts, tc) / (2 * Math.PI);
    return { tonic: all[0].tonic, minor: all[0].minor, conf: Math.max(0, Math.min(1, (all[0].r - all[1].r) * 6 + all[0].r * 0.5)), tune: Math.abs(tune) < 0.5 ? tune : 0 };
  };

  D.keyName = k => D.NOTES[k.tonic] + (k.minor ? ' mineur' : ' majeur');
  D.noteName = m => { const r = Math.round(m); return D.NOTES[((r % 12) + 12) % 12] + (Math.floor(r / 12) - 1); };

  D.wav = function (chs, sr) {
    const ch = chs.length, n = chs[0].length, o = new DataView(new ArrayBuffer(44 + n * ch * 2)), w = (p, s) => { for (let i = 0; i < s.length; i++) o.setUint8(p + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); o.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVEfmt '); o.setUint32(16, 16, true); o.setUint16(20, 1, true); o.setUint16(22, ch, true);
    o.setUint32(24, sr, true); o.setUint32(28, sr * ch * 2, true); o.setUint16(32, ch * 2, true); o.setUint16(34, 16, true); w(36, 'data'); o.setUint32(40, n * ch * 2, true);
    let p = 44; for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, chs[c][i])); o.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true); p += 2; }
    return new Blob([o], { type: 'audio/wav' });
  };
  D.i16 = x => { const o = new Int16Array(x.length); for (let i = 0; i < x.length; i++) { const s = Math.max(-1, Math.min(1, x[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return o; };
  D.f32 = x => { const o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] / 0x8000; return o; };

  window.DSP = D;
})();
