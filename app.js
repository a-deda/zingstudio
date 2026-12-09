/* Zingstudio app */
(function () {
  const D = window.DSP, $ = id => document.getElementById(id);
  const fmt = s => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  const nl = (v, d) => v.toFixed(d).replace('.', ',');
  const tick = () => new Promise(r => setTimeout(r, 0));
  const clone = o => JSON.parse(JSON.stringify(o));
  const lrcT = s => { const m = Math.floor(s / 60), r = (s - m * 60).toFixed(2).padStart(5, '0'); return `[${String(m).padStart(2, '0')}:${r}]`; };

  /* ---------- opslag (IndexedDB) ---------- */
  const DB = {
    db: null,
    open() {
      return new Promise(res => {
        try {
          const r = indexedDB.open('zingstudio', 1);
          r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('songs', { keyPath: 'id' }); d.createObjectStore('takes', { keyPath: 'id', autoIncrement: true }).createIndex('song', 'song'); d.createObjectStore('meta'); };
          r.onsuccess = () => { this.db = r.result; res(true); }; r.onerror = () => res(false);
        } catch (e) { res(false); }
      });
    },
    run(store, mode, fn) {
      return new Promise(res => {
        if (!this.db) return res(null);
        try { const t = this.db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q ? q.result : null); t.onerror = t.onabort = () => res(null); } catch (e) { res(null); }
      });
    },
    put(s, v, k) { return this.run(s, 'readwrite', o => k === undefined ? o.put(v) : o.put(v, k)); },
    get(s, k) { return this.run(s, 'readonly', o => o.get(k)); },
    all(s) { return this.run(s, 'readonly', o => o.getAll()); },
    del(s, k) { return this.run(s, 'readwrite', o => o.delete(k)); },
    bySong(id) { return this.run('takes', 'readonly', o => o.index('song').getAll(id)); }
  };

  /* ---------- toestand ---------- */
  const S = { ctx: null, song: null, lyr: { synced: false, lines: [] }, off: 0, key: null, keyAuto: null, takes: [], sel: -1, takeN: 0,
    mode: 'idle', view: 'nummer', t0: 0, from: 0, nodes: null, raf: 0, lastIdx: -2, tapIdx: -1, tapTimes: [], ab: 'fx',
    mic: null, rec: null, an: null, chunks: [], worklet: false, pitch: [], pc: 60, instLufs: -20, lineEls: [] };
  const ctx = () => { if (!S.ctx) S.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); return S.ctx; };
  /* iPhone/Safari: geluid ook met de stille-modusschakelaar, en na opnemen terug naar de luidspreker */
  const session = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) {} };
  /* audio ontgrendelen bij het eerste gebaar (vereist door Safari en Chrome) */
  function unlock() {
    const c = ctx(); session(S.mode === 'rec' || S.mode === 'count' ? 'play-and-record' : 'playback');
    if (c.state !== 'running') c.resume().catch(() => {});
    if (!S.unlocked) { try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, c.sampleRate); s.connect(c.destination); s.start(0); S.unlocked = true; } catch (e) {} }
  }
  ['pointerdown', 'keydown', 'touchend'].forEach(t => document.addEventListener(t, unlock, { capture: true, passive: true }));
  async function wake() {
    unlock(); const c = ctx();
    if (c.state !== 'running') { try { await Promise.race([c.resume(), new Promise(r => setTimeout(r, 1500))]); } catch (e) {} }
    if (c.state !== 'running') { toast('De browser houdt het geluid tegen. Tik nog een keer op afspelen.'); return false; }
    return true;
  }
  const curPos = () => (S.mode === 'idle' || S.mode === 'count' || !S.ctx) ? S.from : Math.max(0, S.ctx.currentTime - S.t0 + S.from);
  const take = () => S.takes[S.sel];
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.ctx && S.ctx.state !== 'running' && S.mode !== 'idle') S.ctx.resume().catch(() => {}); });

  if (!window.isSecureContext || !navigator.mediaDevices) { $('warn').hidden = false; $('warn').textContent = 'Opnemen werkt alleen via https:// of localhost. Oefenen en tekst zoeken werken wel.'; }

  let toastT = 0;
  function toast(msg, link, href) {
    const t = $('toast'); t.textContent = msg;
    if (link) { const a = document.createElement('a'); a.href = href; a.textContent = link; a.onclick = () => t.hidden = true; t.append(a); }
    t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 5000);
  }

  /* ---------- hoes-art uit de titel ---------- */
  function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  let svgN = 0;
  function coverSvg(name) {
    const h = hash(name || 'zing'), h1 = h % 360, h2 = (h1 + 40 + (h >>> 9) % 140) % 360, h3 = (h1 + 180) % 360, cx = 20 + (h >>> 3) % 60, cy = 20 + (h >>> 11) % 55, id = 'c' + h + '_' + (++svgN);
    let rings = ''; for (let r = 14; r <= 46; r += 5) rings += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff" stroke-opacity="${(0.05 + (r % 3) * 0.03).toFixed(2)}" stroke-width=".6"/>`;
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h1} 82% 60%)"/><stop offset="1" stop-color="hsl(${h2} 72% 30%)"/></linearGradient><radialGradient id="r${id}" cx="${100 - cx}%" cy="${100 - cy}%" r="65%"><stop offset="0" stop-color="hsl(${h3} 90% 66%)" stop-opacity=".7"/><stop offset="1" stop-color="hsl(${h3} 90% 66%)" stop-opacity="0"/></radialGradient></defs><rect width="100" height="100" fill="url(#g${id})"/><rect width="100" height="100" fill="url(#r${id})"/>${rings}<circle cx="${cx}" cy="${cy}" r="7" fill="#000" fill-opacity=".25"/><circle cx="${cx}" cy="${cy}" r="2" fill="#fff" fill-opacity=".8"/></svg>`;
  }
  function paintSong() {
    const s = S.song, name = s ? (s.artist || '') + '|' + (s.title || s.name) : '';
    ['coverBig', 'coverStage', 'coverSm', 'backdrop'].forEach(id => $(id).innerHTML = s ? coverSvg(name) : '');
    const title = s ? (s.title || s.name) : 'Nog geen nummer', artist = s ? (s.artist || 'Onbekende artiest') : 'Laad een instrumental bij Nummer';
    $('sTitle').textContent = title; $('sArtist').textContent = artist; $('iTitle').textContent = title; $('iArtist').textContent = artist;
    $('nTitle').textContent = s ? title : 'Zingstudio'; $('nSub').textContent = s ? artist : 'Geen nummer geladen';
    $('dropEmpty').hidden = !!s; $('dropSong').hidden = !s; $('keyRow').hidden = !s;
    if (s) $('sInfo').textContent = fmt(s.buf.duration) + ' · ' + (s.buf.sampleRate / 1000) + ' kHz · ' + s.name + ' · klik om te wisselen';
    document.title = s ? title + ' · Zingstudio' : 'Zingstudio';
  }

  /* ---------- weergaven ---------- */
  function route() {
    let v = location.hash.slice(1); if (!['nummer', 'zingen', 'studio'].includes(v)) v = S.song ? 'zingen' : 'nummer';
    S.view = v;
    document.querySelectorAll('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
    document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
    if (v === 'zingen') { S.lastIdx = -2; render(curPos()); }
    if (v === 'studio') { renderStudio(); const t = take(); if (t) ensureProc(t); }
    if (v === 'nummer') drawWave();
    if (S.mode === 'preview' && v !== 'studio') stopAll();
    ui();
  }
  window.addEventListener('hashchange', route);

  /* ---------- instrumental laden ---------- */
  function id3(buf) {
    const u = new Uint8Array(buf); if (u[0] !== 73 || u[1] !== 68 || u[2] !== 51) return {};
    const v = u[3], ss = i => (u[i] << 21) | (u[i + 1] << 14) | (u[i + 2] << 7) | u[i + 3];
    const end = Math.min(10 + ss(6), u.length); let p = 10; const out = {};
    if (v < 3) return {};
    if (u[5] & 0x40) p += v === 4 ? ss(10) : ((u[10] << 24) | (u[11] << 16) | (u[12] << 8) | u[13]) + 4;
    while (p + 10 < end) {
      const fid = String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]); if (!/^[A-Z0-9]{4}$/.test(fid)) break;
      const sz = v === 4 ? ss(p + 4) : ((u[p + 4] << 24) | (u[p + 5] << 16) | (u[p + 6] << 8) | u[p + 7]);
      if (fid === 'TIT2' || fid === 'TPE1') {
        const enc = u[p + 10], b = u.subarray(p + 11, p + 10 + sz);
        const d = enc === 0 ? new TextDecoder('latin1') : enc === 3 ? new TextDecoder('utf-8') : enc === 2 ? new TextDecoder('utf-16be') : new TextDecoder('utf-16');
        out[fid] = d.decode(b).replace(/\0/g, '').trim();
      }
      p += 10 + sz;
    }
    return { title: out.TIT2, artist: out.TPE1 };
  }
  const byRe = /[\(\[]?\s*(?:originally performed by|in the style of|as made famous by|made famous by)\s+([^\)\]]+)[\)\]]?/i;
  const clean = s => (s || '').replace(byRe, '').replace(/[\(\[]\s*(?:feat\.?|ft\.?|featuring)[^\)\]]*[\)\]]/ig, '').replace(/\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?.*$/i, '').replace(/[\(\[][^\)\]]*(audio|video|hq|hd)[^\)\]]*[\)\]]/ig, '').replace(/[\(\[][^\)\]]*(instrumental|karaoke|backing|minus|lyrics?|version|official)[^\)\]]*[\)\]]/ig, '').replace(/\b(instrumental|karaoke( version)?|backing track)\b/ig, '').replace(/\s+/g, ' ').replace(/[-–\s]+$/, '').trim();

  async function loadFile(f) {
    if (!f) return; stopAll();
    $('sInfo').textContent = 'Laden…';
    try {
      const ab = await f.arrayBuffer(), tags = id3(ab), id = f.name + '|' + f.size;
      let rec = await DB.get('songs', id);
      if (!rec) {
        let artist = tags.artist, title = tags.title;
        if (!title) { const base = f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.\-]+/, ''), m = base.split(/\s+[-–]\s+/); if (m.length > 1) { artist = artist || m[0]; title = m.slice(1).join(' - '); } else title = base; }
        const by = (title || '').match(byRe); if (by && (!artist || /karaoke|instrumental|backing/i.test(artist))) artist = by[1].trim();
        rec = { id, name: f.name, artist: clean(artist), title: clean(title), blob: f, updated: Date.now() };
      }
      await openSong(rec, ab);
    } catch (e) { toast('Kon dit bestand niet afspelen. Probeer een mp3 of wav.'); paintSong(); }
  }
  async function openSong(rec, ab) {
    stopAll();
    const buf = await ctx().decodeAudioData((ab || await rec.blob.arrayBuffer()).slice(0));
    rec.updated = Date.now(); rec.dur = buf.duration;
    S.song = Object.assign({}, rec, { buf }); S.takes = []; S.sel = -1; S.takeN = 0; S.from = 0;
    $('artist').value = rec.artist || ''; $('title').value = rec.title || '';
    paintSong(); drawWave();
    DB.put('songs', rec); DB.put('meta', rec.id, 'last');
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    /* toonsoort */
    const savedKey = await DB.get('meta', 'key:' + rec.id);
    S.keyAuto = D.key(buf); S.key = savedKey || S.keyAuto; fillKeys();
    /* tekst */
    const ly = await DB.get('meta', 'lyr:' + rec.id);
    $('res').innerHTML = '';
    if (ly) { $('lyrText').value = ly.text || ''; S.off = ly.off || 0; $('lyrSt').textContent = 'Tekst en timing van de vorige keer teruggezet.'; }
    else { $('lyrText').value = ''; S.off = 0; if (rec.title) search(); }
    $('off').value = S.off; showOff(); parseText();
    /* takes */
    const tk = (await DB.bySong(rec.id)) || [];
    for (const r of tk.sort((a, b) => a.n - b.n)) {
      const fx = await DB.get('meta', 'fx:' + r.id);
      S.takes.unshift({ id: r.id, n: r.n, raw: D.f32(new Int16Array(r.pcm)), sr: r.sr, lat: r.lat, time: r.time, fx: Object.assign(defFx(), fx || {}) });
      S.takeN = Math.max(S.takeN, r.n);
    }
    S.sel = S.takes.length ? 0 : -1;
    setTimeout(() => { const c = []; for (let i = 0; i < buf.numberOfChannels; i++) c.push(buf.getChannelData(i)); S.instLufs = D.lufs(c, buf.sampleRate); }, 50);
    renderRecent(); renderStudio(); render(0); ui();
  }
  $('file').addEventListener('change', e => loadFile(e.target.files[0]));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => loadFile(e.dataTransfer.files[0]));

  function fitCanvas(c) { const W = c.clientWidth, H = c.clientHeight, r = window.devicePixelRatio || 1; if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); return { g, W, H }; }
  function peaks(x, W, from, to) { const n = Math.max(1, Math.floor((to - from) / W)), out = new Float32Array(W); for (let i = 0; i < W; i++) { let m = 0; const s = from + i * n; for (let k = s; k < s + n && k < x.length; k += 6) { const v = Math.abs(x[k]); if (v > m) m = v; } out[i] = m; } return out; }
  function drawWave() {
    const c = $('wave'); if (!c.clientWidth) return; const { g, W, H } = fitCanvas(c); if (!S.song) return;
    const d = S.song.buf.getChannelData(0), pk = peaks(d, Math.floor(W / 3), 0, d.length), mx = Math.max(...pk) || 1;
    const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#ff4f7b'); gr.addColorStop(1, '#ffc94a'); g.fillStyle = gr;
    pk.forEach((v, i) => { const h = Math.max(2, v / mx * H); g.fillRect(i * 3, (H - h) / 2, 2, h); });
  }
  const waveRO = new ResizeObserver(drawWave); waveRO.observe($('wave'));

  /* ---------- toonsoort ---------- */
  function fillKeys() {
    const sel = $('keySel'), a = S.keyAuto; let h = '';
    for (let m = 0; m < 2; m++) for (let t = 0; t < 12; t++) { const k = { tonic: t, minor: !!m }; h += `<option value="${t},${m}">${D.keyName(k)}${a && a.tonic === t && a.minor === !!m ? ' (gedetecteerd)' : ''}</option>`; }
    sel.innerHTML = h; sel.value = S.key.tonic + ',' + (S.key.minor ? 1 : 0);
    const hz = 440 * Math.pow(2, S.key.tune / 12);
    $('keyInfo').textContent = 'stemming A = ' + nl(hz, 1) + ' Hz' + (a && S.key === a && a.conf < 0.35 ? ' · onzeker, controleer even' : '');
    $('keyChip').hidden = false; $('keyChip').textContent = D.keyName(S.key) + ' · A=' + Math.round(hz);
  }
  $('keySel').addEventListener('change', e => {
    const [t, m] = e.target.value.split(',').map(Number);
    S.key = { tonic: t, minor: !!m, tune: S.keyAuto ? S.keyAuto.tune : 0, conf: 1 };
    DB.put('meta', S.key, 'key:' + S.song.id); fillKeys(); renderStudio(); const tk = take(); if (tk) scheduleProc(tk);
  });

  /* ---------- songtekst ---------- */
  /* LRCLIB (getimede teksten) met time-out en herhaalpogingen bij drukte; lyrics.ovh als reserve */
  async function getJSON(url, say) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const ac = new AbortController(), to = setTimeout(() => ac.abort(), 12000); let res;
      try { res = await fetch(url, { signal: ac.signal }); }
      catch (e) { clearTimeout(to); throw new Error(e.name === 'AbortError' ? 'timeout' : 'network'); }
      clearTimeout(to);
      if (res.status === 404) return null;
      if (res.status === 503 || res.status === 429 || res.status === 502 || res.status === 504) {
        const ra = Math.min(8, +res.headers.get('Retry-After') || 2 * (attempt + 1));
        say && say(`LRCLIB is druk, nieuwe poging over ${ra} s…`); await new Promise(r => setTimeout(r, ra * 1000)); continue;
      }
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }
    throw new Error('busy');
  }
  const LRC = 'https://lrclib.net/api';
  let searchSeq = 0;
  async function search() {
    const a = $('artist').value.trim(), t = $('title').value.trim(); if (!t) { $('lyrSt').textContent = 'Vul minstens een titel in.'; return; }
    const seq = ++searchSeq, say = m => { if (seq === searchSeq) $('lyrSt').textContent = m; }, errs = [];
    say('Zoeken…'); $('res').innerHTML = ''; $('bSearch').disabled = true;
    const tryIt = async f => { try { return await f(); } catch (e) { errs.push(e.message); return null; } };
    const found = new Map(), add = r => { if (r && (r.syncedLyrics || r.plainLyrics) && !r.instrumental) found.set(r.id, r); };
    const bare = t.replace(/[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || t;
    try {
      const q = new URLSearchParams({ track_name: t }); if (a) q.set('artist_name', a);
      const [one, list] = await Promise.all([
        a ? tryIt(() => getJSON(LRC + '/get?' + new URLSearchParams({ track_name: t, artist_name: a }), say)) : null,
        tryIt(() => getJSON(LRC + '/search?' + q, say))]);
      add(one); (Array.isArray(list) ? list : []).forEach(add);
      if (seq !== searchSeq) return;
      if (found.size < 3) { const r = await tryIt(() => getJSON(LRC + '/search?' + new URLSearchParams({ q: (a + ' ' + bare).trim() }), say)); (Array.isArray(r) ? r : []).forEach(add); }
      if (!found.size && a) { const r = await tryIt(() => getJSON(LRC + '/search?' + new URLSearchParams({ q: bare }), say)); (Array.isArray(r) ? r : []).forEach(add); }
      if (!found.size && a) {
        say('Niet in LRCLIB, ik probeer lyrics.ovh…');
        const r = await tryIt(() => getJSON('https://api.lyrics.ovh/v1/' + encodeURIComponent(a) + '/' + encodeURIComponent(bare)));
        if (r && r.lyrics) add({ id: 'ovh', artistName: a, trackName: bare, duration: 0, src: 'lyrics.ovh', plainLyrics: r.lyrics.replace(/\r/g, '').replace(/^Paroles de la chanson[^\n]*\n/, '').replace(/\n{3,}/g, '\n\n').trim() });
      }
    } finally { if (seq === searchSeq) $('bSearch').disabled = false; }
    if (seq !== searchSeq) return;
    const dur = S.song ? S.song.buf.duration : 0;
    const r = [...found.values()].sort((x, y) => (!!y.syncedLyrics - !!x.syncedLyrics) || (dur ? Math.abs((x.duration || 0) - dur) - Math.abs((y.duration || 0) - dur) : 0)).slice(0, 8);
    if (!r.length) {
      const why = errs.includes('network') ? 'Kon de tekstdatabase niet bereiken. Blokkeert een adblocker, bedrijfs- of schoolnetwerk lrclib.net?'
        : errs.includes('timeout') ? 'De tekstdatabase reageert niet (time-out). Probeer het zo nog eens.'
        : errs.includes('busy') ? 'De tekstdatabase is overbelast. Probeer het over een minuut nog eens.'
        : errs.length ? 'Zoeken mislukte (' + errs[0] + ').' : 'Niets gevonden voor "' + (a ? a + ' – ' : '') + t + '". Controleer de spelling of probeer zonder artiest.';
      return noLyrics(a, t, why);
    }
    say(r.length + (r.length === 1 ? ' resultaat' : ' resultaten') + (r.some(x => x.syncedLyrics) ? '. Getimede teksten lopen vanzelf mee.' : '. Geen getimede versie: je tikt de regels één keer mee.'));
    $('res').innerHTML = r.map(() => '<li><button><span><b></b><em class="tag"></em></span><small></small></button></li>').join('');
    $('res').querySelectorAll('button').forEach((b, i) => {
      const x = r[i], dd = dur && x.duration ? Math.round(x.duration - dur) : 0;
      b.querySelector('b').textContent = x.artistName + ' – ' + x.trackName;
      const tg = b.querySelector('.tag'); if (x.syncedLyrics) tg.textContent = 'getimed'; else if (x.src) tg.textContent = x.src; else tg.remove();
      b.querySelector('small').textContent = x.duration ? fmt(x.duration) + (Math.abs(dd) > 2 ? ` (${dd > 0 ? '+' : ''}${dd} s)` : '') : '';
      b.onclick = () => { $('lyrText').value = x.syncedLyrics || x.plainLyrics; parseText(); saveLyr(); $('res').innerHTML = ''; say('Gekozen: ' + x.artistName + ' – ' + x.trackName + (x.syncedLyrics ? '.' : '. Niet getimed: tik één keer mee tijdens oefenen, daarna loopt hij vanzelf.')); };
    });
    if ((r[0].syncedLyrics || r.length === 1) && !$('lyrText').value.trim()) $('res').querySelector('button').click();
  }
  function noLyrics(a, t, msg) {
    const st = $('lyrSt'); st.textContent = msg + ' Plak de tekst hieronder, bijvoorbeeld uit ';
    const l = document.createElement('a'); l.href = 'https://www.google.com/search?q=' + encodeURIComponent(a + ' ' + t + ' lyrics'); l.target = '_blank'; l.rel = 'noopener'; l.textContent = 'een zoekopdracht'; l.style.color = 'var(--acc)'; st.append(l, '.');
  }
  $('bSearch').onclick = search;
  [$('artist'), $('title')].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') search(); }));
  [$('artist'), $('title')].forEach(i => i.addEventListener('change', () => { if (!S.song) return; S.song.artist = $('artist').value.trim(); S.song.title = $('title').value.trim(); const { buf, ...rec } = S.song; DB.put('songs', rec); paintSong(); renderRecent(); }));

  function parseText() {
    const re = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g, out = []; let any = false;
    for (const raw of $('lyrText').value.split(/\r?\n/)) {
      const tags = [...raw.matchAll(re)], text = raw.replace(/\[[^\]]*\]/g, '').trim();
      if (tags.length) { any = true; for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text }); }
      else if (text && !/^\[/.test(raw.trim())) out.push({ t: null, text });
    }
    S.lyr = any ? { synced: true, lines: out.filter(l => l.t !== null).sort((a, b) => a.t - b.t) } : { synced: false, lines: out };
    $('stage').classList.toggle('plain', !S.lyr.synced);
    buildLines(); render(curPos());
  }
  let lyrT = 0; const saveLyr = () => { clearTimeout(lyrT); lyrT = setTimeout(() => S.song && DB.put('meta', { text: $('lyrText').value, off: S.off }, 'lyr:' + S.song.id), 400); };
  $('lyrText').addEventListener('input', () => { parseText(); saveLyr(); });
  const showOff = () => { $('offOut').textContent = (S.off > 0 ? '+' : '') + nl(S.off, 1) + ' s'; fill($('off')); };
  $('off').addEventListener('input', e => { S.off = +e.target.value; showOff(); S.lastIdx = -2; render(curPos()); saveLyr(); });

  /* ---------- podium ---------- */
  function buildLines() {
    const box = $('lines'); box.innerHTML = S.lyr.lines.map(() => '<div class="ln"></div>').join('');
    S.lineEls = [...box.children]; S.lineEls.forEach((e, i) => e.textContent = S.lyr.lines[i].text || '♪'); S.lastIdx = -2;
  }
  function setLine(i) {
    S.lineEls.forEach((e, k) => { e.className = 'ln' + (k < i ? ' past' : '') + (k === i ? ' cur' : '') + (Math.abs(k - Math.max(i, 0)) > 4 ? ' far' : ''); });
    const el = S.lineEls[Math.max(0, i)]; if (!el) return;
    const y = el.offsetTop + el.offsetHeight / 2 - (i < 0 ? 70 : 0);
    $('lines').style.transform = `translateY(${-y}px)`;
  }
  function render(pos) {
    const dur = S.song ? S.song.buf.duration : 0;
    $('clock').textContent = fmt(pos) + ' / ' + fmt(dur); $('progFill').style.width = (dur ? Math.min(100, pos / dur * 100) : 0) + '%';
    if (S.view !== 'zingen') return;
    const L = S.lyr.lines, playing = S.mode === 'practice' || S.mode === 'rec' || S.mode === 'preview';
    let intro = !S.song || !L.length || S.mode === 'idle' || S.mode === 'count', dots = 0, i = -1;
    if (S.lyr.synced && L.length) {
      const t = pos - S.off; for (let k = 0; k < L.length && L[k].t <= t; k++) i = k;
      if (playing && i < 0 && L[0].t - t > 3) { intro = true; $('iWhen').textContent = 'Tekst begint over ' + fmt(L[0].t - t); }
      if (i !== S.lastIdx) { S.lastIdx = i; setLine(i); }
      let p = 0; if (i >= 0) { const nt = L[i + 1] ? L[i + 1].t : L[i].t + 5, d = Math.min(nt - L[i].t, Math.max(2, L[i].text.length * 0.11)); p = Math.min(1, (t - L[i].t) / d); }
      if (S.lineEls[i]) S.lineEls[i].style.setProperty('--p', (p * 100).toFixed(1) + '%');
      const nx = L[i + 1]; if (playing && nx && (i < 0 || p >= 1)) { const r = nx.t - t; if (r <= 3.2) dots = Math.ceil(r); }
    } else if (L.length) {
      i = S.tapIdx; if (i !== S.lastIdx) { S.lastIdx = i; setLine(i); }
    }
    if (S.mode === 'idle' || S.mode === 'count') $('iWhen').textContent = !S.song ? '' : !L.length ? 'Zoek of plak eerst een songtekst bij Nummer' : S.lyr.synced ? 'Druk op opnemen, of oefen eerst met ▶' : 'Tik tijdens het zingen bij elke nieuwe regel (of spatie)';
    if (playing && !S.lyr.synced) intro = false;
    $('intro').classList.toggle('off', !intro); $('lines').style.opacity = intro ? 0 : 1;
    $('dots').innerHTML = '<i></i>'.repeat(intro ? 0 : Math.max(0, Math.min(3, dots)));
  }

  /* ---------- live toonhoogte tijdens opnemen ---------- */
  const yinBuf = new Float32Array(200);
  function livePitch() {
    if (!S.an) return; const n = S.an.fftSize, b = S.tdBuf || (S.tdBuf = new Float32Array(n)); S.an.getFloatTimeDomainData(b);
    let s = 0; for (let i = 0; i < n; i++) s += b[i] * b[i]; const rms = Math.sqrt(s / n);
    $('bRec').style.setProperty('--lv', Math.min(1, rms * 6).toFixed(2));
    if (S.mode !== 'rec') return;
    const f = Math.max(1, Math.round(S.ctx.sampleRate / 12000)), m = Math.floor(n / f), y = S.dsBuf || (S.dsBuf = new Float32Array(m));
    for (let i = 0; i < m; i++) { let a = 0; for (let k = 0; k < f; k++) a += b[i * f + k]; y[i] = a / f; }
    const dsr = S.ctx.sampleRate / f, tMax = Math.min(Math.ceil(dsr / 75), 190), W = Math.min(m - tMax - 1, Math.round(dsr * 0.025));
    const hz = rms > 0.008 ? D.yin(y, dsr, 0, W, Math.floor(dsr / 1000), tMax, 0.15, yinBuf) : 0;
    S.pitch.push({ t: S.ctx.currentTime, m: hz ? 69 + 12 * Math.log2(hz / 440) : 0 });
    while (S.pitch.length && S.pitch[0].t < S.ctx.currentTime - 5) S.pitch.shift();
    drawRibbon();
  }
  function drawRibbon() {
    const c = $('ribbon'); if (c.hidden || !c.clientWidth) return; const { g, W, H } = fitCanvas(c);
    const now = S.ctx.currentTime, span = 5, xNow = W * 0.72, vs = S.pitch.filter(p => p.m).slice(-40).map(p => p.m).sort((a, b) => a - b);
    if (vs.length) S.pc += (vs[vs.length >> 1] - S.pc) * 0.04;
    const lo = S.pc - 7, hi = S.pc + 7, Y = m => H - 10 - (m - lo) / (hi - lo) * (H - 20), k = S.key || { tonic: 0, minor: false, tune: 0 }, mask = D.mask(k.tonic, k.minor);
    g.font = '11px Inter, sans-serif'; g.textBaseline = 'middle';
    let ly = 1e9;
    for (let m = Math.ceil(lo); m <= hi; m++) { const pc = ((m % 12) + 12) % 12, y = Y(m + k.tune); if (!mask[pc]) continue; g.fillStyle = pc === k.tonic ? 'rgba(255,201,74,.25)' : 'rgba(255,255,255,.08)'; g.fillRect(0, y - 0.5, W, 1); if (ly - y >= 15) { g.fillStyle = 'rgba(255,255,255,.45)'; g.fillText(D.NOTES[pc], 12, y); ly = y; } }
    let prev = null;
    for (const p of S.pitch) {
      if (!p.m) { prev = null; continue; } const x = xNow - (now - p.t) / span * W, y = Y(p.m); if (x < 0) { prev = null; continue; }
      const off = Math.abs(p.m - D.snap(p.m, mask, k.tune)) * 100;
      g.strokeStyle = g.fillStyle = off < 30 ? '#ffc94a' : '#ff4f7b';
      if (prev && Math.abs(prev.m - p.m) > 1.5) prev = null;
      if (prev) { g.lineWidth = 4; g.lineCap = 'round'; g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(x, y); g.stroke(); } prev = { x, y, m: p.m };
    }
    const last = S.pitch[S.pitch.length - 1];
    if (last && last.m) { const y = Y(last.m); g.beginPath(); g.arc(xNow, y, 7, 0, 7); g.fillStyle = '#fff'; g.fill(); g.font = '600 13px Inter, sans-serif'; g.fillText(D.noteName(last.m - k.tune), xNow + 14, y); }
  }
  const ribRO = new ResizeObserver(() => S.ctx && drawRibbon()); ribRO.observe($('ribbon'));

  /* ---------- transport ---------- */
  function ui() {
    const busy = S.mode !== 'idle', st = S.view === 'studio';
    $('bPlay').disabled = busy || !S.song || (st && !take());
    $('bPlay').setAttribute('aria-label', st ? 'Mix afspelen' : 'Oefenen zonder opname'); $('bPlay').title = $('bPlay').getAttribute('aria-label');
    const recOn = S.mode === 'rec' || S.mode === 'count';
    $('bRec').hidden = st; $('bRec').disabled = (busy && !recOn) || !S.song || !navigator.mediaDevices; $('bRec').setAttribute('aria-label', recOn ? 'Opname stoppen' : 'Opnemen');
    $('hint').hidden = recOn;
    $('bRec').classList.toggle('live', S.mode === 'rec' || S.mode === 'count'); $('bRec').querySelector('span').textContent = S.mode === 'rec' ? 'Neemt op' : 'Opnemen';
    $('bStop').disabled = !busy;
    $('bTap').hidden = !((S.mode === 'practice' || S.mode === 'rec') && !S.lyr.synced && S.lyr.lines.length);
    $('file').disabled = busy;
    $('ribbon').hidden = !(S.mode === 'rec');
    document.querySelectorAll('#modules [data-exp]').forEach(b => b.disabled = busy || !take());
  }
  function loop() {
    const p = curPos(); render(p); livePitch(); if (S.view === 'studio') drawTl(p);
    if (S.mode !== 'idle' && S.mode !== 'count' && S.song && p >= S.song.buf.duration + 0.2) { stopAll(); return; }
    S.raf = requestAnimationFrame(loop);
  }
  function startInst(at) { const c = ctx(), s = c.createBufferSource(); s.buffer = S.song.buf; s.connect(c.destination); S.t0 = c.currentTime + 0.12; s.start(S.t0, at); S.from = at; return s; }
  async function practice(at) {
    if (!await wake()) return; stopAll(); session('playback'); S.mode = 'practice'; S.tapIdx = -1; S.tapTimes = [];
    if (!S.lyr.synced) at = 0; S.nodes = { src: startInst(at || 0) }; S.lastIdx = -2; ui(); loop();
  }
  const WORKLET = `class R extends AudioWorkletProcessor{constructor(){super();this.on=true;this.b=new Float32Array(4096);this.n=0;this.f=0;this.port.onmessage=e=>{if(e.data==='stop'){this.flush();this.on=false}}}
flush(){if(this.n){this.port.postMessage({f:this.f,d:this.b.slice(0,this.n)});this.n=0}}
process(inp){const c=inp[0]&&inp[0][0];if(this.on&&c){if(!this.n)this.f=currentFrame;this.b.set(c,this.n);this.n+=c.length;if(this.n>=4096-128)this.flush()}return this.on}}
registerProcessor('rec',R)`;
  async function record() {
    if (S.view !== 'zingen') location.hash = '#zingen';
    const c = ctx(); if (!await wake()) return; stopAll(); session('play-and-record');
    try { S.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }); }
    catch (e) { toast('Geen toegang tot de microfoon. Sta het toe in je browser en probeer opnieuw.'); return; }
    if (!S.worklet) {
      if (!c.audioWorklet) { toast('Deze browser kan niet opnemen. Gebruik een recente Chrome, Edge, Firefox of Safari.'); S.mic.getTracks().forEach(t => t.stop()); S.mic = null; return; }
      await c.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))); S.worklet = true;
    }
    const src = c.createMediaStreamSource(S.mic), mute = c.createGain(); mute.gain.value = 0;
    S.rec = new AudioWorkletNode(c, 'rec'); S.an = c.createAnalyser(); S.an.fftSize = 2048;
    src.connect(S.an); src.connect(S.rec); S.rec.connect(mute).connect(c.destination);
    S.chunks = []; S.rec.port.onmessage = e => S.chunks.push(e.data); S.pitch = [];
    S.mode = 'count'; S.lastIdx = -2; S.tapIdx = -1; S.tapTimes = []; ui(); loop();
    for (const n of [3, 2, 1]) { $('count').hidden = false; $('count').textContent = n; await new Promise(r => setTimeout(r, 800)); if (S.mode !== 'count') { $('count').hidden = true; return; } }
    $('count').hidden = true; S.mode = 'rec';
    const tr = S.mic.getAudioTracks()[0].getSettings();
    S.nodes = { src: startInst(0), f0: Math.round(S.t0 * c.sampleRate), lat: ((c.outputLatency || 0) + (c.baseLatency || 0) + (tr.latency || 0.01)) * 1000 };
    ui();
  }
  async function finishTake(n, chunks) {
    const c = S.ctx, sr = c.sampleRate, len = Math.max(0, Math.min(n.endF - n.f0, Math.round(S.song.buf.duration * sr)));
    if (len < sr) { toast('Opname te kort, niet bewaard.'); return; }
    const raw = new Float32Array(len);
    for (const ch of chunks) { const o = ch.f - n.f0; for (let k = 0; k < ch.d.length; k++) { const j = o + k; if (j >= 0 && j < len) raw[j] = ch.d[k]; } }
    let pk = 0; for (let k = 0; k < len; k += 16) pk = Math.max(pk, Math.abs(raw[k]));
    const prev = take(), t = { n: ++S.takeN, raw, sr, lat: Math.round(n.lat), time: new Date().toTimeString().slice(0, 5), fx: prev ? clone(prev.fx) : defFx() };
    t.fx.mix.shift = prev ? prev.fx.mix.shift : 0;
    S.takes.unshift(t); S.sel = 0; freeOthers(); renderStudio(); ui();
    toast(pk < 0.02 ? `Take ${t.n} bewaard, maar erg stil. Staat de juiste microfoon aan? ` : `Take ${t.n} bewaard. `, 'Naar studio', '#studio');
    t.id = await DB.put('takes', { song: S.song.id, n: t.n, pcm: D.i16(raw).buffer, sr, lat: t.lat, time: t.time });
    if (t.id != null) DB.put('meta', t.fx, 'fx:' + t.id); else toast(`Take ${t.n} staat alleen in dit tabblad: opslaan in de browser lukte niet.`);
    renderRecent();
  }
  function stopAll() {
    const was = S.mode; cancelAnimationFrame(S.raf);
    if (S.nodes) { for (const k of ['src', 'is', 'vs']) { try { S.nodes[k] && S.nodes[k].stop(); } catch (e) {} } }
    if (S.rec) { S.rec.port.postMessage('stop'); const r = S.rec; setTimeout(() => r.disconnect(), 100); }
    if (was === 'rec' && S.nodes && S.nodes.f0 != null) { const n = S.nodes, ch = S.chunks; n.endF = Math.round(S.ctx.currentTime * S.ctx.sampleRate); setTimeout(() => finishTake(n, ch), 150); }
    if (S.mic) { S.mic.getTracks().forEach(t => t.stop()); S.mic = null; session('playback'); }
    if (!S.lyr.synced && S.tapTimes.length && (was === 'practice' || was === 'rec')) {
      const L = S.lyr.lines, done = S.tapTimes.filter(x => x != null).length;
      if (done === L.length) { $('lyrText').value = L.map((l, i) => lrcT(S.tapTimes[i]) + ' ' + l.text).join('\n'); S.off = 0; $('off').value = 0; showOff(); parseText(); saveLyr(); toast('Je tikken zijn bewaard als timing. Vanaf nu loopt de tekst vanzelf mee.'); }
      else toast(`Timing niet bewaard: ${done} van ${L.length} regels getikt.`);
    }
    S.rec = null; S.an = null; $('count').hidden = true; $('bRec').style.setProperty('--lv', 0);
    if (was !== 'idle' && was !== 'preview') S.from = 0;
    if (was === 'preview') { const p = curPosAt(); S.from = S.song && p < S.song.buf.duration - 1 ? p : 0; }
    S.mode = 'idle'; S.nodes = null; S.tapIdx = -1; S.tapTimes = []; S.lastIdx = -2; render(S.from); if (S.view === 'studio') drawTl(S.from); ui();
  }
  function curPosAt() { return S.ctx ? Math.max(0, S.ctx.currentTime - S.t0 + S.from) : 0; }
  function tap() {
    if (S.lyr.synced || !(S.mode === 'practice' || S.mode === 'rec') || !S.lyr.lines.length) return;
    if (S.tapIdx < S.lyr.lines.length - 1) { S.tapIdx++; S.tapTimes[S.tapIdx] = curPos(); render(curPos()); }
  }
  $('bTap').onclick = tap; $('stage').addEventListener('pointerdown', tap);
  document.addEventListener('keydown', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.code === 'Space' && (S.mode === 'practice' || S.mode === 'rec')) { e.preventDefault(); tap(); }
    if (e.key === 'Escape' && S.mode !== 'idle') stopAll();
  });
  $('bPlay').onclick = () => S.view === 'studio' ? preview(S.from) : practice(0);
  $('bRec').onclick = () => (S.mode === 'rec' || S.mode === 'count') ? stopAll() : record(); $('bStop').onclick = stopAll;
  $('prog').addEventListener('click', e => {
    if (!S.song) return; const r = $('prog').getBoundingClientRect(), at = (e.clientX - r.left) / r.width * S.song.buf.duration;
    if (S.mode === 'practice' && S.lyr.synced) practice(at); else if (S.view === 'studio' && take() && S.mode !== 'rec') preview(at);
  });

  /* ---------- studio: instellingen ---------- */
  const PRESETS = {
    naturel: { l: 'Naturel', s: 'Eerlijk, licht opgepoetst', eq: { hp: 80, mud: -2, pres: 1, air: 1.5, warm: 0 }, comp: 0.35, space: { rev: 0.14, size: 'kamer', delay: 0, dtime: 180 } },
    warm: { l: 'Warm', s: 'Rond en dichtbij', eq: { hp: 70, mud: -1, pres: 0, air: 0, warm: 0.4 }, comp: 0.5, space: { rev: 0.22, size: 'plaat', delay: 0, dtime: 180 } },
    pop: { l: 'Pop', s: 'Helder en vooraan', eq: { hp: 100, mud: -3, pres: 3, air: 4, warm: 0.15 }, comp: 0.7, space: { rev: 0.24, size: 'plaat', delay: 0.14, dtime: 190 } },
    radio: { l: 'Radio', s: 'Strak en luid', eq: { hp: 140, mud: -4, pres: 5, air: 2, warm: 0.5 }, comp: 0.9, space: { rev: 0.08, size: 'kamer', delay: 0, dtime: 120 } },
    zaal: { l: 'Zaal', s: 'Groots, voor ballads', eq: { hp: 90, mud: -2, pres: 2, air: 3, warm: 0.1 }, comp: 0.6, space: { rev: 0.48, size: 'zaal', delay: 0.18, dtime: 360 } }
  };
  function defFx() { const p = PRESETS.pop; return { preset: 'pop', tune: { on: true, strength: 0.6, speed: 0.45, chrom: false }, clean: { gate: 0.4, deess: 0.5 }, eq: clone(p.eq), comp: p.comp, space: clone(p.space), mix: { voc: 1, inst: 0.8, duck: 0.3, shift: 0 }, master: { target: -14 } }; }
  const pct = v => Math.round(v * 100) + '%', dB = v => (v > 0 ? '+' : '') + nl(v, 1) + ' dB', ms = v => (v > 0 ? '+' : '') + v + ' ms';
  const MODS = [
    { id: 'tune', t: 'Toonhoogtecorrectie', d: 'Trekt valse noten naar de dichtstbijzijnde noot van de toonsoort.', sw: 'tune.on', items: [
      { k: 'tune.strength', l: 'Sterkte', min: 0, max: 1, step: 0.01, f: pct },
      { k: 'tune.speed', l: 'Karakter', min: 0, max: 1, step: 0.01, f: v => v < 0.12 ? 'Robot' : v < 0.4 ? 'Strak' : 'Natuurlijk' },
      { sel: 'scale', l: 'Noten' }], stat: 'stTune' },
    { id: 'clean', t: 'Opschonen', d: 'Dempt ruis en ademgeluid tussen zinnen en tempert scherpe s-klanken.', items: [
      { k: 'clean.gate', l: 'Ruis weg', min: 0, max: 1, step: 0.01, f: pct },
      { k: 'clean.deess', l: 'De-esser', min: 0, max: 1, step: 0.01, f: pct }] },
    { id: 'eq', t: 'Klank & dynamiek', d: 'EQ, warmte en compressie: hier zit het verschil tussen thuis en studio.', items: [
      { k: 'eq.hp', l: 'Laag weg', min: 40, max: 220, step: 5, f: v => v + ' Hz' },
      { k: 'eq.mud', l: 'Modder 300 Hz', min: -8, max: 4, step: 0.5, f: dB },
      { k: 'eq.pres', l: 'Aanwezigheid', min: -4, max: 8, step: 0.5, f: dB },
      { k: 'eq.air', l: 'Lucht', min: -4, max: 8, step: 0.5, f: dB },
      { k: 'eq.warm', l: 'Warmte', min: 0, max: 1, step: 0.01, f: pct },
      { k: 'comp', l: 'Compressie', min: 0, max: 1, step: 0.01, f: pct }] },
    { id: 'space', t: 'Ruimte', d: 'Galm en echo zetten je stem in een ruimte in plaats van in je woonkamer.', items: [
      { k: 'space.rev', l: 'Galm', min: 0, max: 1, step: 0.01, f: pct }, { sel: 'size', l: 'Ruimte' },
      { k: 'space.delay', l: 'Echo', min: 0, max: 1, step: 0.01, f: pct },
      { k: 'space.dtime', l: 'Echo-tijd', min: 80, max: 600, step: 10, f: v => v + ' ms' }] },
    { id: 'mix', t: 'Mix', d: 'Balans tussen jou en de muziek.', items: [
      { k: 'mix.voc', l: 'Stem', min: 0, max: 2, step: 0.01, f: pct },
      { k: 'mix.inst', l: 'Muziek', min: 0, max: 1.5, step: 0.01, f: pct },
      { k: 'mix.duck', l: 'Muziek wijkt', min: 0, max: 1, step: 0.01, f: pct },
      { k: 'mix.shift', l: 'Stem-timing', min: -400, max: 400, step: 5, f: ms }], stat: 'stLat' },
    { id: 'master', t: 'Master & export', d: 'Meet de luidheid van de hele mix, brengt hem op niveau en zet er een limiter op (−1 dB).', items: [{ sel: 'target', l: 'Luidheid' }], exp: true, stat: 'stExp' }
  ];
  const get = (o, k) => k.split('.').reduce((a, b) => a[b], o);
  const set = (o, k, v) => { const p = k.split('.'), l = p.pop(); p.reduce((a, b) => a[b], o)[l] = v; };
  const fill = r => r.style.setProperty('--f', ((r.value - r.min) / (r.max - r.min) * 100) + '%');
  function buildModules() {
    $('presets').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button data-p="${k}"><b>${p.l}</b><small>${p.s}</small></button>`).join('');
    $('modules').innerHTML = MODS.map(m => `<section class="mod${m.id === 'master' ? ' master' : ''}" id="mod-${m.id}"><header><h3>${m.t}</h3>${m.sw ? `<label class="sw"><input type="checkbox" data-k="${m.sw}" aria-label="${m.t} aan"><i></i></label>` : ''}</header><p>${m.d}</p>` +
      m.items.map(it => it.sel ? `<div class="sel"><label for="sel-${it.sel}">${it.l}</label><select id="sel-${it.sel}" data-sel="${it.sel}"></select></div>` :
        `<div class="slider"><label for="fx-${it.k}">${it.l}</label><input type="range" id="fx-${it.k}" data-k="${it.k}" min="${it.min}" max="${it.max}" step="${it.step}"><output></output></div>`).join('') +
      (m.exp ? `<div class="row"><button class="btn primary" data-exp="mp3"><svg><use href="#i-down"/></svg>MP3</button><button class="btn" data-exp="wav"><svg><use href="#i-down"/></svg>WAV</button></div>` : '') +
      (m.stat ? `<div class="stat" id="${m.stat}" hidden></div>` : '') + '</section>').join('');
    $('sel-size').innerHTML = '<option value="kamer">Kamer</option><option value="plaat">Plaat (pop)</option><option value="zaal">Zaal</option>';
    $('sel-target').innerHTML = '<option value="-14">Streaming (−14 LUFS)</option><option value="-10">Luid (−10 LUFS)</option><option value="-18">Dynamisch (−18 LUFS)</option>';
  }
  buildModules();
  const ITEM = {}; MODS.forEach(m => m.items.forEach(it => { if (it.k) ITEM[it.k] = it; }));
  function syncControls() {
    const t = take(); if (!t) return; const fx = t.fx;
    document.querySelectorAll('#modules input[type=range]').forEach(r => { r.value = get(fx, r.dataset.k); fill(r); r.nextElementSibling.textContent = ITEM[r.dataset.k].f(+r.value); });
    document.querySelector('[data-k="tune.on"]').checked = fx.tune.on; $('mod-tune').classList.toggle('off', !fx.tune.on);
    const k = S.key; $('sel-scale').innerHTML = `<option value="0">Toonsoort${k ? ': ' + D.keyName(k) : ''}</option><option value="1">Alle halve tonen</option>`;
    $('sel-scale').value = fx.tune.chrom ? '1' : '0'; $('sel-size').value = fx.space.size; $('sel-target').value = String(fx.master.target);
    document.querySelectorAll('#presets button').forEach(b => b.classList.toggle('on', b.dataset.p === fx.preset));
    stats();
  }
  function stats() {
    const t = take(); if (!t) return;
    const st = $('stTune'); st.hidden = !t.stat;
    if (t.stat) st.textContent = `Ruwe opname: gemiddeld ${t.stat.cents} cent naast de noot (100 cent = halve toon); ${t.stat.pctOff}% van de tijd meer dan een kwart halve toon ernaast.`;
    const sl = $('stLat'); sl.hidden = false; sl.textContent = `Automatische vertragingscorrectie: ${t.lat} ms. Loopt je stem nog achter, schuif Stem-timing naar links.`;
  }
  let fxT = 0;
  const saveFx = t => { clearTimeout(fxT); fxT = setTimeout(() => t.id != null && DB.put('meta', t.fx, 'fx:' + t.id), 500); };
  $('modules').addEventListener('input', e => {
    const t = take(), el = e.target; if (!t) return;
    if (el.dataset.k) {
      const k = el.dataset.k, v = el.type === 'checkbox' ? el.checked : +el.value; set(t.fx, k, v);
      if (el.type === 'range') { fill(el); el.nextElementSibling.textContent = ITEM[k].f(v); }
      if (/^(eq|comp|space)/.test(k)) { t.fx.preset = 'eigen'; document.querySelectorAll('#presets button').forEach(b => b.classList.remove('on')); }
      if (k === 'tune.on') $('mod-tune').classList.toggle('off', !v);
      if (/^(tune|clean)/.test(k)) scheduleProc(t); else applyLive(k);
    } else if (el.dataset.sel) {
      const s = el.dataset.sel;
      if (s === 'scale') { t.fx.tune.chrom = el.value === '1'; scheduleProc(t); }
      if (s === 'size') { t.fx.space.size = el.value; t.fx.preset = 'eigen'; restartIfPlaying(); }
      if (s === 'target') { t.fx.master.target = +el.value; applyLive('master'); }
    }
    saveFx(t);
  });
  $('modules').addEventListener('click', e => { const b = e.target.closest('[data-exp]'); if (b) exportMix(b.dataset.exp); });
  $('presets').addEventListener('click', e => {
    const b = e.target.closest('button'), t = take(); if (!b || !t) return; const p = PRESETS[b.dataset.p];
    t.fx.preset = b.dataset.p; t.fx.eq = clone(p.eq); t.fx.comp = p.comp; t.fx.space = clone(p.space);
    syncControls(); saveFx(t); restartIfPlaying();
  });
  function setAB(v) { S.ab = v; $('abFx').classList.toggle('on', v === 'fx'); $('abRaw').classList.toggle('on', v === 'raw'); restartIfPlaying(); }
  $('abFx').onclick = () => setAB('fx'); $('abRaw').onclick = () => setAB('raw');

  function renderStudio() {
    const has = S.takes.length > 0; $('studioEmpty').hidden = has; $('studio').hidden = !has;
    $('takes').innerHTML = S.takes.map((t, i) => `<button role="option" aria-selected="${i === S.sel}" class="${i === S.sel ? 'on' : ''}" data-i="${i}"><b>Take ${t.n}</b><small>${fmt(t.raw.length / t.sr)} · ${t.time}</small></button>`).join('');
    syncControls(); drawTl(S.from); ui();
  }
  function freeOthers() { S.takes.forEach((t, i) => { if (i !== S.sel) { t.proc = t.pbuf = t.rawBuf = t.tl = null; t.sig = ''; } }); } /* geheugen sparen op telefoons */
  $('takes').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; stopAll(); S.sel = +b.dataset.i; S.from = 0; freeOthers(); renderStudio(); ensureProc(take()); });
  let delArm = 0;
  $('bDel').onclick = () => {
    const t = take(); if (!t) return;
    if (!delArm) { delArm = setTimeout(() => { delArm = 0; $('bDel').lastChild.textContent = 'Verwijder take'; }, 3000); $('bDel').lastChild.textContent = `Take ${t.n} echt weg?`; return; }
    clearTimeout(delArm); delArm = 0; $('bDel').lastChild.textContent = 'Verwijder take';
    stopAll(); S.takes.splice(S.sel, 1); if (t.id != null) { DB.del('takes', t.id); DB.del('meta', 'fx:' + t.id); }
    S.sel = Math.min(S.sel, S.takes.length - 1); renderStudio(); renderRecent();
  };

  /* ---------- studio: verwerking ---------- */
  let procGen = 0, procT = 0;
  function showProc(p, txt) { $('proc').hidden = false; $('procBar').style.width = Math.round(p * 100) + '%'; $('procTxt').textContent = txt + ' ' + Math.round(p * 100) + '%'; }
  function scheduleProc(t) { clearTimeout(procT); procT = setTimeout(() => ensureProc(t).then(ok => { if (ok) restartIfPlaying(); }), 300); }
  async function ensureProc(t) {
    if (!t) return false;
    const k = S.key || { tonic: 0, minor: false, tune: 0 }, sig = JSON.stringify([t.fx.tune, t.fx.clean, k.tonic, k.minor, k.tune]);
    if (t.proc && t.sig === sig) return true;
    const gen = ++procGen;
    if (!t.track) { if (!t.trackP) t.trackP = D.track(t.raw, t.sr, p => gen === procGen && showProc(p * 0.85, 'Toonhoogte analyseren…')); t.track = await t.trackP; }
    if (gen !== procGen) return false;
    showProc(0.9, 'Bewerken…'); await tick();
    const mask = D.mask(k.tonic, k.minor, t.fx.tune.chrom);
    let x = D.gate(t.raw, t.sr, t.fx.clean.gate);
    if (t.fx.tune.on && t.fx.tune.strength > 0) x = D.correct(x, t.sr, t.track, { mask, strength: t.fx.tune.strength, speed: t.fx.tune.speed, tune: k.tune });
    x = D.deess(x, t.sr, t.fx.clean.deess);
    if (gen !== procGen) return false;
    const env = D.envelope(x, t.sr, 50), sm = new Float32Array(env.length); let v = 0;
    for (let i = 0; i < env.length; i++) { v += (env[i] - v) * (env[i] > v ? 0.5 : 0.08); sm[i] = v; }
    t.proc = x; t.sig = sig; t.pbuf = null; t.duckEnv = sm; t.vLufs = D.lufs([x], t.sr);
    t.stat = D.tuneStats(t.track, D.mask(k.tonic, k.minor, t.fx.tune.chrom), k.tune);
    $('proc').hidden = true; if (t === take()) { stats(); drawTl(curPos()); }
    return true;
  }
  function restartIfPlaying() { if (S.mode === 'preview') preview(curPos()); }

  /* ---------- audiograaf (live en offline gelijk) ---------- */
  const IR = {};
  function impulse(c, size) {
    const key = size + c.sampleRate; if (IR[key]) return IR[key];
    const [dur, damp, pre] = { kamer: [0.7, 0.9, 0.004], plaat: [1.9, 0.45, 0.012], zaal: [3.3, 0.6, 0.03] }[size], sr = c.sampleRate, n = Math.round(sr * dur), p0 = Math.round(sr * pre), b = c.createBuffer(2, n + p0, sr);
    let s = 1;
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let lp = 0; for (let i = 0; i < n; i++) { s = s * 16807 % 2147483647; const t = i / n, nz = s / 1073741823.5 - 1, a = Math.max(0.05, 1 - t * damp); lp += (nz - lp) * a; d[p0 + i] = lp * Math.pow(1 - t, 2.4); } }
    return IR[key] = b;
  }
  function satCurve(w) { const k = 1 + w * 2.5, b = 0.08 * w, n = 2048, c = new Float32Array(n), o = Math.tanh(k * b); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = (Math.tanh(k * (x + b)) - o) / k; } return c; }
  const abuf = (c, x, sr) => { const b = c.createBuffer(1, x.length, sr); b.copyToChannel(x, 0); return b; };
  function predictedGain(t) {
    const fx = t.fx, vl = (t.vLufs || -24) + 3 + D.db(Math.max(fx.mix.voc, 0.01)) + fx.comp * 4, il = S.instLufs + D.db(Math.max(fx.mix.inst, 0.01));
    const sum = 10 * Math.log10(Math.pow(10, vl / 10) + Math.pow(10, il / 10));
    return D.gain(Math.max(-6, Math.min(12, fx.master.target - sum)));
  }
  function build(c, t, o) {
    const fx = t.fx, raw = o.raw, N = {};
    const bus = c.createGain(), mg = c.createGain(); N.mg = mg;
    if (raw) { bus.connect(mg); mg.gain.value = 1; }
    else { const glue = c.createDynamicsCompressor(); glue.threshold.value = -16; glue.knee.value = 6; glue.ratio.value = 2; glue.attack.value = 0.03; glue.release.value = 0.25; bus.connect(glue).connect(mg); mg.gain.value = o.live ? predictedGain(t) : 1; }
    if (o.live) { const lim = c.createDynamicsCompressor(); lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12; mg.connect(lim).connect(c.destination); } else mg.connect(c.destination);
    /* instrumental */
    const is = c.createBufferSource(); is.buffer = S.song.buf; const ig = c.createGain(); ig.gain.value = fx.mix.inst; const dk = c.createGain(); is.connect(ig).connect(dk).connect(bus);
    Object.assign(N, { is, ig, dk });
    /* stem */
    const vs = c.createBufferSource(), vg = c.createGain(); vg.gain.value = fx.mix.voc; N.vs = vs; N.vg = vg;
    if (raw) { vs.buffer = t.rawBuf || (t.rawBuf = abuf(c, t.raw, t.sr)); vs.connect(vg).connect(bus); }
    else {
      vs.buffer = t.pbuf || (t.pbuf = abuf(c, t.proc || t.raw, t.sr));
      const bq = (type, f, q, g) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (g !== undefined) b.gain.value = g; return b; };
      N.hp = bq('highpass', fx.eq.hp, 0.707); N.mud = bq('peaking', 300, 1, fx.eq.mud); N.pres = bq('peaking', 3500, 0.9, fx.eq.pres); N.air = bq('highshelf', 11000, 0.707, fx.eq.air);
      N.cp = c.createDynamicsCompressor(); N.mk = c.createGain(); setComp(N, fx.comp);
      let last = vs.connect(N.hp).connect(N.mud).connect(N.pres).connect(N.air).connect(N.cp).connect(N.mk);
      if (fx.eq.warm > 0) { const ws = c.createWaveShaper(); ws.curve = satCurve(fx.eq.warm); ws.oversample = '4x'; last = last.connect(ws); }
      last.connect(vg); vg.connect(bus);
      N.rs = c.createGain(); N.rs.gain.value = fx.space.rev * 0.9; const rhp = bq('highpass', 220, 0.7), cv = c.createConvolver(); cv.buffer = impulse(c, fx.space.size);
      vg.connect(N.rs).connect(rhp).connect(cv).connect(bus);
      N.ds = c.createGain(); N.ds.gain.value = fx.space.delay * 0.55; N.dl = c.createDelay(2); N.dr = c.createDelay(2); N.dl.delayTime.value = N.dr.delayTime.value = fx.space.dtime / 1000;
      const fb = c.createGain(); fb.gain.value = 0.36; const dlp = bq('lowpass', 4200, 0.7), mrg = c.createChannelMerger(2);
      vg.connect(N.ds).connect(N.dl); N.dl.connect(N.dr); N.dr.connect(dlp).connect(fb).connect(N.dl); N.dl.connect(mrg, 0, 0); N.dr.connect(mrg, 0, 1); mrg.connect(bus);
    }
    /* timing */
    const sh = (fx.mix.shift - t.lat) / 1000, at = o.at || 0, when = o.when, dur = o.len || S.song.buf.duration;
    is.start(when, at); const vo = at - sh; if (vo >= 0) vs.start(when, vo); else vs.start(when - vo, 0);
    if (!raw && fx.mix.duck > 0 && t.duckEnv) {
      const M = Math.max(2, Math.ceil((dur - at) * 50)), cu = new Float32Array(M), e = t.duckEnv;
      for (let i = 0; i < M; i++) { const j = Math.round((at + i / 50 - sh) * 50); cu[i] = 1 - fx.mix.duck * 0.5 * (j >= 0 && j < e.length ? e[j] : 0); }
      dk.gain.setValueCurveAtTime(cu, when, M / 50);
    }
    if (o.len && o.len < S.song.buf.duration - 0.5) { ig.gain.setValueAtTime(fx.mix.inst, when + o.len - 3); ig.gain.linearRampToValueAtTime(0, when + o.len); }
    N.raw = raw; return N;
  }
  function setComp(N, a) { N.cp.threshold.value = -8 - 22 * a; N.cp.ratio.value = 1.5 + 4.5 * a; N.cp.knee.value = 10; N.cp.attack.value = 0.004; N.cp.release.value = 0.15; N.mk.gain.value = D.gain(a * 7); }
  function applyLive(k) {
    const N = S.nodes, t = take(); if (S.mode !== 'preview' || !N || !t) return; const fx = t.fx, now = S.ctx.currentTime;
    const sp = (p, v) => p.setTargetAtTime(v, now, 0.03);
    if (k === 'mix.voc') sp(N.vg.gain, fx.mix.voc);
    else if (k === 'mix.inst') sp(N.ig.gain, fx.mix.inst);
    else if (k === 'master') { if (!N.raw) sp(N.mg.gain, predictedGain(t)); }
    else if (N.raw) return;
    else if (k === 'eq.hp') sp(N.hp.frequency, fx.eq.hp);
    else if (k === 'eq.mud') sp(N.mud.gain, fx.eq.mud);
    else if (k === 'eq.pres') sp(N.pres.gain, fx.eq.pres);
    else if (k === 'eq.air') sp(N.air.gain, fx.eq.air);
    else if (k === 'comp') setComp(N, fx.comp);
    else if (k === 'space.rev') sp(N.rs.gain, fx.space.rev * 0.9);
    else if (k === 'space.delay') sp(N.ds.gain, fx.space.delay * 0.55);
    else if (k === 'space.dtime') { sp(N.dl.delayTime, fx.space.dtime / 1000); sp(N.dr.delayTime, fx.space.dtime / 1000); }
    else { clearTimeout(S.rsT); S.rsT = setTimeout(restartIfPlaying, 250); }
  }
  async function preview(at) {
    const t = take(); if (!t || !S.song) return; if (!await wake()) return; stopAll(); session('playback');
    if (S.ab === 'fx' && !t.proc) await ensureProc(t);
    S.mode = 'preview'; S.t0 = S.ctx.currentTime + 0.08; S.from = Math.max(0, Math.min(at || 0, S.song.buf.duration - 0.5));
    S.nodes = build(S.ctx, t, { when: S.t0, at: S.from, live: true, raw: S.ab === 'raw' });
    ui(); loop();
  }

  /* ---------- tijdlijn ---------- */
  function drawTl(pos) {
    const c = $('tl'); if (!c.clientWidth || S.view !== 'studio') return; const { g, W, H } = fitCanvas(c); const t = take(); if (!t || !S.song) return;
    const dur = S.song.buf.duration, sr = S.song.buf.sampleRate, ib = S.song.buf.getChannelData(0), cols = Math.floor(W / 2);
    const key = W + '|' + dur; if (S.tlKey !== key) { S.tlKey = key; S.tlInst = peaks(ib, cols, 0, ib.length); }
    const im = Math.max(...S.tlInst) || 1; g.fillStyle = 'rgba(255,255,255,.13)';
    S.tlInst.forEach((v, i) => { const h = Math.max(1, v / im * H * 0.9); g.fillRect(i * 2, (H - h) / 2, 1.5, h); });
    const x = t.proc || t.raw, sh = (t.fx.mix.shift - t.lat) / 1000, vsr = t.sr, sig = (t.sig || 'raw') + key + sh;
    if (t.tlSig !== sig) {
      const v = new Float32Array(cols); let mx = 0;
      for (let i = 0; i < cols; i++) { const s0 = Math.floor(((i / cols) * dur - sh) * vsr), s1 = Math.floor((((i + 1) / cols) * dur - sh) * vsr); let m = 0; for (let k = Math.max(0, s0); k < Math.min(x.length, s1); k += 4) { const a = Math.abs(x[k]); if (a > m) m = a; } v[i] = m; if (m > mx) mx = m; }
      t.tl = v; t.tlMx = mx || 1; t.tlSig = sig;
    }
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#ffc94a'); gr.addColorStop(0.5, '#ff4f7b'); gr.addColorStop(1, '#ffc94a'); g.fillStyle = gr;
    t.tl.forEach((v, i) => { if (v < t.tlMx * 0.02) return; const h = Math.max(1, v / t.tlMx * H * 0.8); g.fillRect(i * 2, (H - h) / 2, 1.5, h); });
    const px = (pos || 0) / dur * W; g.fillStyle = '#fff'; g.fillRect(px - 1, 0, 2, H);
  }
  $('tl').addEventListener('click', e => { if (!S.song || !take()) return; const r = $('tl').getBoundingClientRect(); preview((e.clientX - r.left) / r.width * S.song.buf.duration); });
  const tlRO = new ResizeObserver(() => drawTl(curPos())); tlRO.observe($('tl'));

  /* ---------- export ---------- */
  function loadLame() {
    return new Promise((res, rej) => {
      if (window.lamejs) return res();
      const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js';
      s.onload = () => window.lamejs ? res() : rej(new Error('MP3-encoder niet beschikbaar')); s.onerror = () => rej(new Error('MP3-encoder kon niet laden')); document.head.append(s);
    });
  }
  async function toMp3(chs, sr, say) {
    await loadLame(); const enc = new lamejs.Mp3Encoder(2, sr, 192), l = D.i16(chs[0]), r = D.i16(chs[1]), parts = [], B = 1152;
    for (let i = 0; i < l.length; i += B) { const b = enc.encodeBuffer(l.subarray(i, i + B), r.subarray(i, i + B)); if (b.length) parts.push(new Uint8Array(b)); if (i % (B * 300) === 0) { say('MP3 maken… ' + Math.round(i / l.length * 100) + '%'); await tick(); } }
    const e = enc.flush(); if (e.length) parts.push(new Uint8Array(e)); return new Blob(parts, { type: 'audio/mpeg' });
  }
  async function exportMix(kind) {
    const t = take(); if (!t || !S.song) return; stopAll();
    const st = $('stExp'), say = m => { st.hidden = false; st.textContent = m; };
    document.querySelectorAll('[data-exp]').forEach(b => b.disabled = true);
    try {
      say('Stem bewerken…'); await ensureProc(t);
      say('Mix renderen…'); await tick();
      const sr = S.ctx.sampleRate, sh = (t.fx.mix.shift - t.lat) / 1000, len = Math.min(S.song.buf.duration, t.raw.length / t.sr + sh + 4);
      const oc = new OfflineAudioContext(2, Math.ceil(len * sr), sr); build(oc, t, { when: 0, at: 0, len, live: false, raw: false });
      const out = await oc.startRendering(), L = out.getChannelData(0), R = out.getChannelData(1);
      say('Luidheid meten…'); await tick();
      const before = D.lufs([L, R], sr), g = D.gain(t.fx.master.target - before);
      for (const ch of [L, R]) for (let i = 0; i < ch.length; i++) ch[i] *= g;
      const red = D.limit([L, R], sr, -1), after = D.lufs([L, R], sr);
      const blob = kind === 'mp3' ? await toMp3([L, R], sr, say) : D.wav([L, R], sr);
      const a = document.createElement('a'), name = ((S.song.title || 'zingstudio').replace(/[^\w\- ]+/g, '').trim() || 'zingstudio') + ' - take ' + t.n + '.' + kind;
      a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      say(`Klaar: ${name} (${nl(blob.size / 1048576, 1)} MB). Luidheid ${nl(after, 1)} LUFS, was ${nl(before, 1)}. Limiter pakte maximaal ${nl(-red, 1)} dB${-red > 6 ? ': veel, kies Streaming voor meer dynamiek' : ''}.`);
    } catch (e) { say('Exporteren mislukt: ' + e.message); }
    ui();
  }

  /* ---------- recent ---------- */
  async function renderRecent() {
    const all = ((await DB.all('songs')) || []).sort((a, b) => b.updated - a.updated);
    $('recentPanel').hidden = !all.length;
    $('recent').innerHTML = all.map(() => '<li><button class="open"><span class="cover"></span><span><b></b><small></small></span></button><button class="x" aria-label="Verwijder"><svg><use href="#i-trash"/></svg></button></li>').join('');
    [...$('recent').children].forEach((li, i) => {
      const r = all[i]; li.classList.toggle('cur', !!S.song && S.song.id === r.id);
      li.querySelector('.cover').innerHTML = coverSvg((r.artist || '') + '|' + (r.title || r.name));
      li.querySelector('b').textContent = r.title || r.name; li.querySelector('small').textContent = [r.artist, r.dur ? fmt(r.dur) : ''].filter(Boolean).join(' · ');
      li.querySelector('.open').onclick = () => { if (S.mode === 'idle') openSong(r).then(() => location.hash = '#zingen').catch(() => toast('Kon dit nummer niet openen.')); };
      const x = li.querySelector('.x'); x.onclick = async () => {
        if (!x.dataset.arm) { x.dataset.arm = 1; x.style.color = 'var(--acc)'; x.setAttribute('aria-label', 'Nog een keer om te verwijderen'); toast('Klik nog een keer op het prullenbakje om ' + (r.title || r.name) + ' met alle takes te verwijderen.'); setTimeout(() => { delete x.dataset.arm; x.style.color = ''; }, 3000); return; }
        for (const tk of (await DB.bySong(r.id)) || []) { await DB.del('takes', tk.id); await DB.del('meta', 'fx:' + tk.id); }
        await DB.del('songs', r.id); await DB.del('meta', 'lyr:' + r.id); await DB.del('meta', 'key:' + r.id);
        if (S.song && S.song.id === r.id) { stopAll(); S.song = null; S.takes = []; S.sel = -1; paintSong(); renderStudio(); render(0); $('keyChip').hidden = true; drawWave(); }
        renderRecent(); ui();
      };
    });
    if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => $('storeInfo').textContent = 'Alles blijft in deze browser op dit apparaat. In gebruik: ' + Math.round((e.usage || 0) / 1048576) + ' MB.').catch(() => {});
  }

  /* ---------- start ---------- */
  (async () => {
    parseText(); paintSong(); route();
    if (await DB.open()) {
      const last = await DB.get('meta', 'last'), rec = last && await DB.get('songs', last);
      if (rec) { try { await openSong(rec); } catch (e) { } }
      renderRecent();
    }
    route();
  })();
})();
