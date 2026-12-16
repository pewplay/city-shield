/*
 * City Shield — PewPlay original arcade defence, revised shell.
 * Core kept from the original game: six cities, three bases with
 * ten interceptors each (the middle one faster), waves of falling
 * missiles, some splitting halfway down from wave 3, chain blasts,
 * end-of-wave bonus for surviving cities and leftover ammo, and a
 * destroyed city rebuilt every 10,000 points.
 * Everything (art, sound) is generated in code.
 * Revision: common pp-start/pp-panel shell, light/dark theme, three
 * modes (Gentle slower with 12 ammo and bigger blasts / Classic
 * original / Onslaught x1.5), diamond marker and dashed trail on
 * splitter missiles so they differ by shape too, crosshair showing
 * the blast radius, keyboard crosshair, chain counter, fixed-step
 * simulation, pause truly frozen and automatic in background.
 * Rifacimento: zero bars — mode panel top-left, big score board
 * top-centre, red fullscreen top-right also in the menu (hidden
 * where unsupported/refused, Esc leaves fullscreen without pausing),
 * dusk menu/panels in the game's indigo/amber colours, distant
 * skyline, street lamps and a road along the ground. Tap/click
 * fires directly, so no touch buttons. Gameplay unchanged.
 */
(function () {
  'use strict';

  var GAME_ID = 'city-shield';
  var TAU = Math.PI * 2;

  /* Storage: keys prefixed with the game id. Old keys kept: the old
     best (best) is the Classic best; played/muted keep their formats
     (JSON-encoded, as the old kit wrote them). */
  var store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(GAME_ID + ':' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    }
  };

  // Gentle: slower missiles, 12 ammo, bigger blasts, splitters later.
  // Classic: the original numbers. Onslaught x1.5: faster, denser,
  // more splitters, score and a half again.
  var MODES = {
    gentle:    { label: 'Gentle',    ammo: 12, speedMul: 0.78, blast: 58,
                 splitWave: 5, splitBase: 0.08, splitGain: 0.015,
                 spawnMul: 1.15, mult: 1 },
    classic:   { label: 'Classic',   ammo: 10, speedMul: 1, blast: 48,
                 splitWave: 3, splitBase: 0.15, splitGain: 0.02,
                 spawnMul: 1, mult: 1 },
    onslaught: { label: 'Onslaught', ammo: 10, speedMul: 1.22, blast: 46,
                 splitWave: 2, splitBase: 0.22, splitGain: 0.025,
                 spawnMul: 0.82, mult: 1.5 }
  };
  var BEST_KEY = { gentle: 'best:gentle', classic: 'best', onslaught: 'best:onslaught' };
  var mode = 'classic';
  if (MODES[store.get('mode', '')]) mode = store.get('mode', 'classic');
  function conf() { return MODES[mode]; }
  var bests = {
    gentle: +store.get(BEST_KEY.gentle, 0) || 0,
    classic: +store.get(BEST_KEY.classic, 0) || 0,
    onslaught: +store.get(BEST_KEY.onslaught, 0) || 0
  };

  /* DOM */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    btnFs: $('btn-fullscreen'), btnPause: $('btn-pause'), btnSound: $('btn-sound'),
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'), sbScore: $('sb-score'), sbCities: $('sb-cities'),
    sbAmmo: $('sb-ammo'), sbBest: $('sb-best'),
    sr: $('sr-status'), start: $('start'), record: $('record'),
    overlay: $('overlay'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(msg) { if (ui.sr) ui.sr.textContent = msg; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* Sound: tiny Web Audio synth */
  var Snd = {
    ac: null, muted: store.get('muted', false) === true,
    init: function () {
      if (!this.ac) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { try { this.ac = new AC(); } catch (e) { this.ac = null; } }
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    setMuted: function (m) { this.muted = m; store.set('muted', m); },
    ok: function () { return this.ac && this.ac.state === 'running' && !this.muted; },
    tone: function (f0, f1, dur, type, vol, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.ac.destination);
      o.start(t); o.stop(t + dur + 0.02);
    },
    noise: function (dur, vol, freq, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var n = Math.floor(this.ac.sampleRate * dur);
      var buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = this.ac.createBufferSource(); src.buffer = buf;
      var f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = this.ac.createGain(); g.gain.value = vol || 0.06;
      src.connect(f); f.connect(g); g.connect(this.ac.destination);
      src.start(t);
    },
    launch: function () { this.tone(700, 1400, 0.08, 'sawtooth', 0.035); },
    empty: function () { this.tone(140, 110, 0.08, 'square', 0.04); },
    boom: function (big) { this.noise(big ? 0.5 : 0.32, big ? 0.14 : 0.07, big ? 500 : 1100); },
    clear: function () { this.tone(660, 660, 0.1, 'triangle', 0.08); this.tone(880, 880, 0.12, 'triangle', 0.08, 0.12); },
    rebuild: function () { this.tone(520, 1040, 0.18, 'triangle', 0.09); },
    lose: function () { this.tone(320, 80, 0.7, 'sawtooth', 0.07); this.noise(0.7, 0.12, 400); }
  };
  function syncSoundBtn() {
    ui.btnSound.setAttribute('aria-pressed', Snd.muted ? 'false' : 'true');
    ui.btnSound.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
  }

  /* HUD in the DOM: mode top-left, big score top-centre. No pills. */
  var hudCache = '';
  function syncHud() {
    var inGame = state !== 'menu';
    ui.hudMode.classList.toggle('hidden', !inGame);
    ui.scoreboard.classList.toggle('hidden', !inGame);
    ui.btnPause.classList.toggle('hidden', !inGame);
    if (!inGame) { hudCache = ''; return; }
    var key = [mode, wave, score, citiesAlive(), ammoLeft(), bests[mode]].join('|');
    if (key === hudCache) return;
    hudCache = key;
    ui.hudModeName.textContent = conf().label;
    ui.hudModeSub.textContent = 'Wave ' + wave + ' · ' + citiesAlive() + ' cities standing';
    ui.sbScore.textContent = score;
    ui.sbCities.textContent = citiesAlive() + '/6';
    ui.sbAmmo.textContent = ammoLeft();
    ui.sbBest.textContent = Math.max(bests[mode], score);
  }

  /* Fullscreen: red button inside the game, also in the menu.
     iPhone Safari has no element fullscreen: button hidden.
     If the request is refused (iframe without allowfullscreen) hide it. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { ui.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) ui.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);

  /* State */
  var state = 'menu'; // menu | playing | paused | over
  var cities = [], bases = [], enemies = [], shots = [], booms = [];
  var parts = [], floats = [], stars = null;
  var wave = 0, score = 0, toSpawn = 0, spawnT = 0, between = 0;
  var kills = 0, bestChain = 0, cityBonusAt = 10000;
  var flash = 0, shake = 0, banner = null, time = 0;
  var auto = false, autoT = 0;
  var cursor = { x: 0, y: 0, seen: false };
  var geo = { W: 0, H: 0, u: 1, ground: 0, baseX: [], cityX: [], cw: 60 };
  var rnd = Math.random;

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rand(a, b) { return a + rnd() * (b - a); }

  function layout() {
    var W = canvas.clientWidth || window.innerWidth;
    var H = canvas.clientHeight || window.innerHeight;
    geo = {
      W: W, H: H,
      u: clamp(H / 700, 0.55, 1.4),
      ground: H - Math.max(54, H * 0.1),
      baseX: [W * 0.07, W * 0.5, W * 0.93],
      cityX: [0.19, 0.28, 0.37, 0.63, 0.72, 0.81].map(function (f) { return f * W; }),
      cw: Math.min(W * 0.075, 80)
    };
    if (!cursor.seen) { cursor.x = W / 2; cursor.y = H * 0.4; }
  }
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((canvas.clientWidth || window.innerWidth) * dpr);
    canvas.height = Math.round((canvas.clientHeight || window.innerHeight) * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
  }
  window.addEventListener('resize', resize);

  function citiesAlive() { return cities.filter(function (c) { return c.alive; }).length; }
  function ammoLeft() { return bases.reduce(function (s, b) { return s + b.ammo; }, 0); }

  function prep(seed) {
    rnd = mulberry(seed == null ? Math.floor(Math.random() * 1e9) : seed);
    layout();
    cities = [0, 1, 2, 3, 4, 5].map(function (i) { return { alive: true, seed: i * 31 + 7 }; });
    bases = [0, 1, 2].map(function () { return { ammo: conf().ammo, alive: true }; });
    enemies = []; shots = []; booms = []; parts = []; floats = [];
    wave = 0; score = 0; kills = 0; bestChain = 0;
    flash = 0; shake = 0; banner = null; cityBonusAt = 10000;
    nextWave(true);
  }
  function nextWave(first) {
    wave++;
    toSpawn = 8 + wave * 3;
    spawnT = 1.2; between = 0;
    bases.forEach(function (b) { b.ammo = conf().ammo; b.alive = true; });
    banner = { text: 'Wave ' + wave, t: 0 };
    if (!first) announce('Wave ' + wave + '. ' + citiesAlive() + ' cities standing.');
  }
  function start(m, opts) {
    if (MODES[m]) { mode = m; store.set('mode', m); }
    Snd.init();
    auto = false;
    prep(opts && opts.seed);
    if (!opts || !opts.quiet) store.set('played', (+store.get('played', 0) || 0) + 1);
    state = 'playing';
    ui.start.classList.add('hidden');
    ui.overlay.classList.add('hidden');
    syncHud();
    announce(conf().label + ' defence started. Tap the sky to launch interceptors, aim ahead of the missiles.');
  }
  function toMenu() {
    state = 'menu'; auto = false;
    prep(1234567);
    // a few decorative trails behind the menu
    for (var k = 0; k < 5; k++) {
      spawnEnemy(rand(0, geo.W), -10);
      var e = enemies[enemies.length - 1];
      if (e) { var t = rand(0.15, 0.55); e.x = lerp(e.sx, e.tx, t); e.y = lerp(e.sy, e.ty, t); }
    }
    boom(geo.W * 0.45, geo.H * 0.32, conf().blast * geo.u, false);
    booms[0].t = 0.4;
    ui.overlay.classList.add('hidden');
    ui.start.classList.remove('hidden');
    syncHud();
    refreshRecord();
  }
  function refreshRecord() {
    ui.record.textContent =
      'Best — Gentle ' + bests.gentle + ' · Classic ' + bests.classic +
      ' · Onslaught ' + bests.onslaught + ' · Games ' + (+store.get('played', 0) || 0);
  }
  function showPanel(eyebrow, title, text, primary, onPrimary) {
    ui.ovTitle.textContent = eyebrow;
    ui.ovName.textContent = title;
    ui.ovText.textContent = text;
    ui.ovPrimary.textContent = primary;
    ui.ovPrimary.onclick = function () { Snd.init(); onPrimary(); };
    ui.ovSecondary.onclick = function () { toMenu(); };
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    showPanel('Paused', 'City Shield',
      'Wave ' + wave + ' · ' + score + ' points · ' + citiesAlive() +
      ' cities standing · ' + ammoLeft() + ' interceptors left.',
      'Resume', resume);
    announce('Paused on wave ' + wave + '.');
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    ui.overlay.classList.add('hidden');
    announce('Defending again.');
  }

  /* Combat */
  function targets() {
    var t = [];
    cities.forEach(function (c, i) { if (c.alive) t.push({ x: geo.cityX[i] }); });
    bases.forEach(function (b, i) { if (b.alive) t.push({ x: geo.baseX[i] }); });
    return t;
  }
  function spawnEnemy(x, y, split) {
    var T = targets();
    if (!T.length) return;
    var tg = T[Math.floor(rnd() * T.length)];
    var c = conf();
    var speed = (26 + wave * 7) * (0.8 + rnd() * 0.4) * geo.u * c.speedMul;
    var tx = tg.x + rand(-10, 10), ty = geo.ground;
    var d = Math.hypot(tx - x, ty - y) || 1;
    enemies.push({
      sx: x, sy: y, x: x, y: y, tx: tx, ty: ty,
      vx: (tx - x) / d * speed, vy: (ty - y) / d * speed,
      split: split === undefined
        ? (wave >= c.splitWave && rnd() < c.splitBase + wave * c.splitGain)
        : split,
      splitY: geo.H * rand(0.25, 0.5), dead: false
    });
  }
  function fire(px, py) {
    if (state !== 'playing' || between) return false;
    py = Math.min(py, geo.ground - 30);
    var best = -1, bd = Infinity;
    bases.forEach(function (b, i) {
      if (b.alive && b.ammo > 0) {
        var d = Math.abs(geo.baseX[i] - px) + (i === 1 ? -20 : 0);
        if (d < bd) { bd = d; best = i; }
      }
    });
    if (best < 0) { Snd.empty(); return false; }
    bases[best].ammo--;
    var sx = geo.baseX[best], sy = geo.ground - 22;
    var d = Math.hypot(px - sx, py - sy) || 1;
    var sp = (best === 1 ? 900 : 650) * geo.u;
    shots.push({ sx: sx, sy: sy, x: sx, y: sy, tx: px, ty: py,
                 vx: (px - sx) / d * sp, vy: (py - sy) / d * sp, dead: false });
    Snd.launch();
    return true;
  }
  function boom(x, y, r, enemy, root) {
    booms.push({ x: x, y: y, r: 0, max: r, t: 0, enemy: !!enemy,
                 root: root || { kills: 0 } });
    Snd.boom(enemy);
  }
  function burst(x, y, colors, n, spd) {
    if (reduced) n = Math.min(n, 12);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, v = (0.25 + Math.random() * 0.75) * spd;
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
                   t: 0, life: 0.7 + Math.random() * 0.6,
                   r: 2 + Math.random() * 3, col: colors[i % colors.length] });
    }
  }
  function floatText(text, x, y, col, size) {
    floats.push({ text: text, x: x, y: y, t: 0, col: col, size: size || 14 });
  }

  function waveEnd() {
    var bonus = Math.round((citiesAlive() * 100 + ammoLeft() * 5) * conf().mult);
    score += bonus;
    banner = { text: 'Wave ' + wave + ' cleared · +' + bonus, t: 0 };
    announce('Wave ' + wave + ' cleared. Bonus ' + bonus + '. ' +
             citiesAlive() + ' cities standing.');
    Snd.clear();
    while (score >= cityBonusAt) {
      cityBonusAt += 10000;
      var dead = -1;
      cities.forEach(function (c, i) { if (!c.alive && dead < 0) dead = i; });
      if (dead >= 0) {
        cities[dead].alive = true;
        floatText('City rebuilt!', geo.cityX[dead], geo.ground - 60, '#7cf0a4', 16);
        announce('A destroyed city has been rebuilt.');
        Snd.rebuild();
      }
    }
    between = 2.2;
  }
  function end() {
    state = 'over';
    var rec = score > bests[mode];
    if (rec) { bests[mode] = score; store.set(BEST_KEY[mode], score); }
    Snd.lose();
    announce('The cities have fallen on wave ' + wave + '. Score ' + score +
             (rec ? ', a new best!' : '.'));
    setTimeout(function () {
      if (state !== 'over') return;
      showPanel(conf().label + (rec && score > 0 ? ' · New best!' : ''),
        'The cities have fallen',
        'Wave ' + wave + ' · score ' + score + ' · best ' + bests[mode] +
        ' · ' + kills + ' missiles stopped' +
        (bestChain > 1 ? ' · best chain ×' + bestChain : '') + '.',
        'Defend again', function () { start(mode); });
    }, reduced ? 250 : 900);
  }

  /* Autopilot (screenshots / balance): fire at the lowest missile,
     leading it by the interceptor flight time. */
  function autopilot(dt) {
    autoT -= dt;
    if (autoT > 0 || between || !enemies.length) return;
    var e = null;
    enemies.forEach(function (en) { if (!e || en.y > e.y) e = en; });
    if (!e || e.y > geo.ground - 90) return;
    var aimX = e.x, aimY = e.y;
    for (var k = 0; k < 3; k++) {
      var best = -1, bd = Infinity;
      bases.forEach(function (b, i) {
        if (b.alive && b.ammo > 0) {
          var d = Math.abs(geo.baseX[i] - aimX) + (i === 1 ? -20 : 0);
          if (d < bd) { bd = d; best = i; }
        }
      });
      if (best < 0) return;
      var sp = (best === 1 ? 900 : 650) * geo.u;
      var ft = Math.hypot(aimX - geo.baseX[best], aimY - (geo.ground - 22)) / sp;
      aimX = e.x + e.vx * ft; aimY = e.y + e.vy * ft;
    }
    if (aimY < geo.ground - 40 && fire(aimX, aimY)) autoT = 0.32;
    else autoT = 0.1;
  }

  function step(dt) {
    flash = Math.max(0, flash - dt * 3);
    shake = Math.max(0, shake - dt * 26);
    if (banner) { banner.t += dt; if (banner.t > 1.8) banner = null; }
    parts.forEach(function (p) {
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 400 * dt;
    });
    parts = parts.filter(function (p) { return p.t < p.life; });
    floats.forEach(function (f) { f.t += dt; f.y -= 26 * dt; });
    floats = floats.filter(function (f) { return f.t < 1.1; });
    if (state !== 'playing') {
      // let blasts finish behind the end panel
      booms.forEach(function (b) { b.t += dt; b.r = b.max * Math.sin(Math.min(1, b.t / 0.9) * Math.PI); });
      booms = booms.filter(function (b) { return b.t < 0.9; });
      return;
    }
    layout();
    // keyboard crosshair
    var mv = 460 * dt;
    if (keys.ArrowLeft || keys.KeyA) { cursor.x -= mv; cursor.seen = true; }
    if (keys.ArrowRight || keys.KeyD) { cursor.x += mv; cursor.seen = true; }
    if (keys.ArrowUp || keys.KeyW) { cursor.y -= mv; cursor.seen = true; }
    if (keys.ArrowDown || keys.KeyS) { cursor.y += mv; cursor.seen = true; }
    cursor.x = clamp(cursor.x, 0, geo.W);
    cursor.y = clamp(cursor.y, 0, geo.ground - 30);

    if (between) {
      between -= dt;
      if (between <= 0) {
        if (!citiesAlive()) { end(); return; }
        nextWave();
      }
    } else {
      spawnT -= dt;
      if (toSpawn > 0 && spawnT <= 0) {
        var n = Math.min(toSpawn, 1 + Math.floor(rnd() * Math.min(4, 1 + wave / 2)));
        for (var k = 0; k < n; k++) spawnEnemy(rand(0, geo.W), -10);
        toSpawn -= n;
        spawnT = Math.max(0.6, 2.6 - wave * 0.15) * rand(0.6, 1.2) * conf().spawnMul;
      }
      if (toSpawn <= 0 && !enemies.length &&
          !booms.some(function (b) { return b.enemy; })) waveEnd();
    }
    if (auto) autopilot(dt);

    shots.forEach(function (s) {
      s.x += s.vx * dt; s.y += s.vy * dt;
      if ((s.vy < 0 && s.y <= s.ty) ||
          Math.hypot(s.x - s.sx, s.y - s.sy) >= Math.hypot(s.tx - s.sx, s.ty - s.sy)) {
        s.dead = true;
        boom(s.tx, s.ty, conf().blast * geo.u, false);
      }
    });
    shots = shots.filter(function (s) { return !s.dead; });
    booms.forEach(function (b) {
      b.t += dt;
      b.r = b.max * Math.sin(Math.min(1, b.t / 0.9) * Math.PI);
    });
    booms = booms.filter(function (b) { return b.t < 0.9; });

    enemies.forEach(function (e) {
      e.x += e.vx * dt; e.y += e.vy * dt;
      if (e.split && e.y > e.splitY) {
        e.split = false;
        spawnEnemy(e.x, e.y, false);
        spawnEnemy(e.x, e.y, false);
        floatText('◆ split!', e.x, e.y - 14, '#ffd27a', 12);
      }
      for (var i = 0; i < booms.length; i++) {
        var b = booms[i];
        if (!b.enemy && Math.hypot(e.x - b.x, e.y - b.y) < b.r) {
          e.dead = true;
          kills++;
          b.root.kills++;
          var chain = b.root.kills;
          if (chain > bestChain) bestChain = chain;
          var pts = Math.round(25 * Math.min(6, wave) * conf().mult);
          score += pts;
          floatText(chain > 1 ? 'Chain ×' + chain + ' +' + pts : '+' + pts,
                    e.x, e.y, chain > 1 ? '#7cf0a4' : '#ffd27a', chain > 1 ? 15 : 13);
          boom(e.x, e.y, 30 * geo.u, false, b.root);
          break;
        }
      }
      if (!e.dead && e.y >= e.ty) {
        e.dead = true;
        boom(e.x, e.y, 46 * geo.u, true);
        if (!reduced) { shake = 8; flash = 1; }
        geo.cityX.forEach(function (cx, ci) {
          if (cities[ci].alive && Math.abs(cx - e.x) < geo.cw * 0.7) {
            cities[ci].alive = false;
            burst(cx, geo.ground - 20, ['#ff6a3d', '#ffd27a', '#8a7a80'], 40, 300);
            floatText('City lost!', cx, geo.ground - 64, '#ff8a6a', 15);
            announce('A city has fallen. ' + citiesAlive() + ' remaining.');
          }
        });
        geo.baseX.forEach(function (bx, bi) {
          if (bases[bi].alive && Math.abs(bx - e.x) < 34) {
            bases[bi].alive = false; bases[bi].ammo = 0;
            floatText('Base destroyed!', bx, geo.ground - 52, '#ff8a6a', 13);
            announce('A missile base has been destroyed.');
          }
        });
      }
    });
    enemies = enemies.filter(function (e) { return !e.dead; });
    if (!citiesAlive() && !between) between = 1.2;
  }

  /* Drawing */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function palette() {
    return isDark() ? {
      sky: ['#050817', '#141a3e', '#3a2650'], hill: '#1a1326', ground: '#3a2c30',
      bld: ['#2c3656', '#151a2e'], win: '#ffd77a', win2: '#9fd0ff',
      ruin: '#2a2224', mound: '#5a4a3a', far: '#232a52', road: '#241c2c',
      hud: '#ffffff', hudDim: 'rgba(255,255,255,.78)',
      vig: 0.4, star: 1
    } : {
      sky: ['#a8c2ec', '#cfd8f2', '#f2d8b8'], hill: '#7a6a8a', ground: '#6a5570',
      bld: ['#46538a', '#2e3860'], win: '#fff2b0', win2: '#d8ecff',
      ruin: '#5a4a52', mound: '#7a6448', far: '#8a90b8', road: '#54445e',
      hud: '#1a2038', hudDim: 'rgba(26,32,56,.75)',
      vig: 0.18, star: 0.25
    };
  }
  function skyline(x, y, w, seed, alive, pal) {
    var r = rng(seed);
    if (!alive) {
      ctx.fillStyle = pal.ruin;
      for (var k = 0; k < 5; k++) {
        var bx = x - w / 2 + k * w / 5, bh = w * (0.08 + r() * 0.15);
        ctx.fillRect(bx, y - bh, w / 5 - 1, bh);
      }
      for (var f = 0; f < 3; f++) {
        var fx = x - w / 3 + r() * w * 0.66;
        var fg = ctx.createRadialGradient(fx, y - 6, 0, fx, y - 6, 12);
        fg.addColorStop(0, 'rgba(255,140,70,.55)');
        fg.addColorStop(1, 'rgba(255,106,61,0)');
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(fx, y - 6, 12, 0, TAU); ctx.fill();
      }
      // crossed marker over the ruins
      ctx.strokeStyle = 'rgba(255,110,90,.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - 7, y - w * 0.42); ctx.lineTo(x + 7, y - w * 0.42 + 14);
      ctx.moveTo(x + 7, y - w * 0.42); ctx.lineTo(x - 7, y - w * 0.42 + 14);
      ctx.stroke();
      return;
    }
    var n = 4 + Math.floor(r() * 2);
    for (var i = 0; i < n; i++) {
      var bw = w / n * (0.8 + r() * 0.3), bx2 = x - w / 2 + i * w / n;
      var bh2 = w * (0.35 + r() * 0.65);
      var g = ctx.createLinearGradient(bx2, y - bh2, bx2 + bw, y);
      g.addColorStop(0, pal.bld[0]); g.addColorStop(1, pal.bld[1]);
      ctx.fillStyle = g;
      ctx.fillRect(bx2, y - bh2, bw - 1, bh2);
      for (var wy = y - bh2 + 4; wy < y - 4; wy += 5) {
        for (var wx = bx2 + 2; wx < bx2 + bw - 3; wx += 4) {
          if (r() < 0.45) {
            ctx.fillStyle = r() < 0.15 ? pal.win2 : pal.win;
            ctx.globalAlpha = 0.55 + r() * 0.45;
            ctx.fillRect(wx, wy, 2, 2);
          }
        }
      }
      ctx.globalAlpha = 1;
      if (r() < 0.3) {
        ctx.fillStyle = '#ff4040';
        ctx.globalAlpha = reduced ? 0.8 : 0.5 + 0.5 * Math.sin(time * 3 + i);
        ctx.fillRect(bx2 + bw / 2 - 1, y - bh2 - 4, 2, 2);
        ctx.globalAlpha = 1;
      }
    }
  }
  function draw() {
    layout();
    var W = geo.W, H = geo.H, pal = palette();
    ctx.save();
    if (shake > 0 && !reduced) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }
    var sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, pal.sky[0]);
    sky.addColorStop(0.7, pal.sky[1]);
    sky.addColorStop(1, pal.sky[2]);
    ctx.fillStyle = sky;
    ctx.fillRect(-16, -16, W + 32, H + 32);
    if (!stars) {
      var r = rng(5);
      stars = [];
      for (var i = 0; i < 140; i++) stars.push([r(), r() * 0.75, r()]);
    }
    stars.forEach(function (s) {
      var tw = reduced ? 0.85 : 0.7 + 0.3 * Math.sin(time * 2 + s[2] * 20);
      ctx.fillStyle = 'rgba(255,255,255,' + ((0.3 + s[2] * 0.6) * tw * pal.star).toFixed(3) + ')';
      var sz = s[2] > 0.8 ? 2 : 1;
      ctx.fillRect(s[0] * W, s[1] * H, sz, sz);
    });
    // moon / low sun
    var mx = W * 0.82, my = H * 0.16;
    var mg = ctx.createRadialGradient(mx, my, 0, mx, my, 90);
    mg.addColorStop(0, isDark() ? 'rgba(223,232,255,.28)' : 'rgba(255,220,150,.5)');
    mg.addColorStop(1, 'rgba(223,232,255,0)');
    ctx.fillStyle = mg;
    ctx.beginPath(); ctx.arc(mx, my, 90, 0, TAU); ctx.fill();
    ctx.fillStyle = isDark() ? '#e8edf7' : '#ffe9b8';
    ctx.beginPath(); ctx.arc(mx, my, 26, 0, TAU); ctx.fill();
    if (isDark()) {
      ctx.fillStyle = 'rgba(160,170,190,.35)';
      ctx.beginPath();
      ctx.arc(mx - 8, my - 5, 6, 0, TAU);
      ctx.arc(mx + 7, my + 8, 4, 0, TAU);
      ctx.fill();
    }
    // slow dusk clouds, thin bands catching the last light
    ctx.fillStyle = isDark() ? 'rgba(120,110,180,.10)' : 'rgba(255,240,220,.28)';
    [[0.16, 0.13, 95], [0.52, 0.08, 120], [0.68, 0.26, 80], [0.30, 0.32, 70]].forEach(function (cl) {
      var cx2 = ((cl[0] + (reduced ? 0 : time * 0.0022)) % 1.15) * W - W * 0.07;
      ctx.beginPath();
      ctx.ellipse(cx2, cl[1] * H, cl[2] * geo.u, 6 * geo.u, 0, 0, TAU);
      ctx.ellipse(cx2 + cl[2] * 0.4 * geo.u, cl[1] * H + 7 * geo.u, cl[2] * 0.6 * geo.u, 7 * geo.u, 0, 0, TAU);
      ctx.fill();
    });
    if (flash && !reduced) {
      ctx.fillStyle = 'rgba(255,120,60,' + (flash * 0.25).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
    var ground = geo.ground;
    ctx.fillStyle = pal.hill;
    ctx.beginPath();
    ctx.moveTo(0, ground);
    for (var x = 0; x <= W; x += 20) ctx.lineTo(x, ground - 10 - Math.sin(x * 0.01) * 8);
    ctx.lineTo(W, H); ctx.lineTo(0, H);
    ctx.fill();
    ctx.fillStyle = pal.ground;
    ctx.fillRect(0, ground, W, H - ground);
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.fillRect(0, ground, W, 2);
    // distant skyline behind the six neighbourhoods
    (function () {
      var r = rng(99);
      ctx.fillStyle = pal.far;
      var fx = -10;
      while (fx < W + 10) {
        var fw = 26 + r() * 44, fh = 20 + r() * Math.min(48, H * 0.08, W * 0.1);
        ctx.globalAlpha = 0.38;
        ctx.fillRect(fx, ground - fh, fw, fh);
        if (r() < 0.4) ctx.fillRect(fx + fw * 0.3, ground - fh - 8, fw * 0.4, 8);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = pal.win;
        for (var wy2 = ground - fh + 6; wy2 < ground - 6; wy2 += 9) {
          for (var wx2 = fx + 4; wx2 < fx + fw - 4; wx2 += 8) {
            if (r() < 0.3) ctx.fillRect(wx2, wy2, 2, 2.5);
          }
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = pal.far;
        fx += fw + 3 + r() * 14;
      }
    })();
    // the road the cities sleep along, with lamps between them
    ctx.fillStyle = pal.road;
    ctx.fillRect(0, ground + Math.max(34, (H - ground) * 0.55), W, H - ground);
    ctx.fillStyle = 'rgba(255,220,150,.5)';
    for (var dx = 8; dx < W; dx += 46) {
      ctx.fillRect(dx, ground + Math.max(34, (H - ground) * 0.55) + 10, 22, 3);
    }
    for (var lx = W * 0.115; lx < W; lx += W * 0.09) {
      var lg = ctx.createRadialGradient(lx, ground - 16, 0, lx, ground - 16, 22);
      lg.addColorStop(0, 'rgba(255,205,120,.5)');
      lg.addColorStop(1, 'rgba(255,205,120,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(lx, ground - 16, 22, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(20,18,40,.75)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(lx, ground); ctx.lineTo(lx, ground - 16); ctx.stroke();
      ctx.fillStyle = '#ffd98a';
      ctx.beginPath(); ctx.arc(lx, ground - 17, 2.4, 0, TAU); ctx.fill();
    }

    cities.forEach(function (c, ci) {
      skyline(geo.cityX[ci], ground, geo.cw, c.seed, c.alive, pal);
    });
    bases.forEach(function (b, bi) {
      var x = geo.baseX[bi];
      ctx.fillStyle = b.alive ? pal.mound : pal.ruin;
      ctx.beginPath();
      ctx.moveTo(x - 34, ground); ctx.lineTo(x - 18, ground - 22);
      ctx.lineTo(x + 18, ground - 22); ctx.lineTo(x + 34, ground);
      ctx.fill();
      if (!b.alive) {
        ctx.strokeStyle = 'rgba(255,110,90,.85)'; ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x - 6, ground - 34); ctx.lineTo(x + 6, ground - 22);
        ctx.moveTo(x + 6, ground - 34); ctx.lineTo(x - 6, ground - 22);
        ctx.stroke();
        return;
      }
      // sandbags along the mound
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      for (var sb2 = -2; sb2 <= 2; sb2++) {
        ctx.beginPath();
        ctx.ellipse(x + sb2 * 11, ground - 3, 6, 3.4, 0, 0, TAU);
        ctx.fill();
      }
      // launcher tube leaning toward the crosshair
      var la = state === 'playing' && cursor.seen
        ? Math.atan2(cursor.y - (ground - 24), cursor.x - x) : -Math.PI / 2;
      ctx.strokeStyle = '#6e7885'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, ground - 24);
      ctx.lineTo(x + Math.cos(la) * 15, ground - 24 + Math.sin(la) * 15);
      ctx.stroke();
      ctx.fillStyle = '#9aa4b0';
      ctx.beginPath(); ctx.arc(x, ground - 24, 7, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.beginPath(); ctx.arc(x - 2, ground - 27, 2.5, 0, TAU); ctx.fill();
      // ammo pips in a little pyramid
      var rows = [5, 4, 2, 1], placed = 0;
      for (var row = 0; row < rows.length && placed < conf().ammo; row++) {
        var inRow = Math.min(rows[row], conf().ammo - placed);
        for (var col = 0; col < inRow; col++) {
          ctx.fillStyle = placed < b.ammo ? '#7cc8ff' : 'rgba(124,200,255,.18)';
          ctx.fillRect(x - inRow * 4 + col * 8 + 1, ground + 6 + row * 7, 5, 5);
          placed++;
        }
      }
      if (!b.ammo) {
        ctx.font = '900 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ff6a6a';
        ctx.fillText('OUT', x, ground + 16);
      }
    });

    // enemy trails: solid = plain, dashed + diamond = splitter
    enemies.forEach(function (e) {
      var g = ctx.createLinearGradient(e.sx, e.sy, e.x, e.y);
      g.addColorStop(0, 'rgba(255,90,60,0)');
      g.addColorStop(1, 'rgba(255,120,80,.9)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(e.split ? [6, 5] : []);
      ctx.beginPath(); ctx.moveTo(e.sx, e.sy); ctx.lineTo(e.x, e.y); ctx.stroke();
      ctx.setLineDash([]);
      var hg = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, 9);
      hg.addColorStop(0, 'rgba(255,200,150,.9)');
      hg.addColorStop(1, 'rgba(255,140,80,0)');
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.arc(e.x, e.y, 9, 0, TAU); ctx.fill();
      if (e.split) {
        ctx.fillStyle = '#ffd27a';
        ctx.beginPath();
        ctx.moveTo(e.x, e.y - 6); ctx.lineTo(e.x + 4.5, e.y);
        ctx.lineTo(e.x, e.y + 6); ctx.lineTo(e.x - 4.5, e.y);
        ctx.closePath(); ctx.fill();
      } else {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(e.x, e.y, 2, 0, TAU); ctx.fill();
      }
      // target tick once it is low
      if (e.y > geo.H * 0.55) {
        ctx.fillStyle = 'rgba(255,110,90,.75)';
        ctx.beginPath();
        ctx.moveTo(e.tx, ground - 2);
        ctx.lineTo(e.tx - 5, ground - 11);
        ctx.lineTo(e.tx + 5, ground - 11);
        ctx.closePath(); ctx.fill();
      }
    });
    shots.forEach(function (s) {
      ctx.strokeStyle = 'rgba(124,200,255,.85)';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(s.sx, s.sy); ctx.lineTo(s.x, s.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(124,200,255,.65)';
      ctx.beginPath();
      ctx.moveTo(s.tx - 5, s.ty - 5); ctx.lineTo(s.tx + 5, s.ty + 5);
      ctx.moveTo(s.tx + 5, s.ty - 5); ctx.lineTo(s.tx - 5, s.ty + 5);
      ctx.stroke();
    });
    booms.forEach(function (b) {
      if (b.r <= 0) return;
      ctx.save();
      ctx.globalCompositeOperation = isDark() ? 'lighter' : 'source-over';
      var g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      g.addColorStop(0, 'rgba(255,255,230,.95)');
      g.addColorStop(0.4, b.enemy ? 'rgba(255,120,40,.8)' : 'rgba(255,200,90,.75)');
      g.addColorStop(1, b.enemy ? 'rgba(160,30,10,0)' : 'rgba(255,80,160,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = b.enemy ? 'rgba(255,120,60,.5)' : 'rgba(255,210,122,.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.stroke();
    });
    parts.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
    });
    ctx.globalAlpha = 1;
    floats.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, 1 - f.t / 1.1);
      ctx.font = '800 ' + f.size + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = f.col;
      ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;

    // crosshair with the blast radius it will make
    if (state === 'playing' && cursor.seen && !auto) {
      var cr = conf().blast * geo.u;
      ctx.strokeStyle = ammoLeft() ? 'rgba(124,200,255,.55)' : 'rgba(255,106,106,.55)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(cursor.x, cursor.y, cr, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(cursor.x - 9, cursor.y); ctx.lineTo(cursor.x + 9, cursor.y);
      ctx.moveTo(cursor.x, cursor.y - 9); ctx.lineTo(cursor.x, cursor.y + 9);
      ctx.stroke();
    }

    var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42,
                                      W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,' + pal.vig + ')');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    if (state === 'playing' || state === 'paused' || state === 'over') {
      if (banner) {
        var a = banner.t < 0.2 ? banner.t / 0.2
              : Math.max(0, 1 - (banner.t - 1.2) / 0.6);
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.textAlign = 'center';
        ctx.font = '900 ' + Math.round(30 * geo.u + 8) + 'px system-ui, sans-serif';
        ctx.fillStyle = isDark() ? '#ffd27a' : '#b35a1e';
        ctx.fillText(banner.text, W / 2, Math.max(H * 0.3, W < 640 ? 210 : 150));
        ctx.globalAlpha = 1;
      }
      if (state === 'playing' && wave === 1 && score === 0 && !auto) {
        ctx.textAlign = 'center';
        ctx.font = '700 15px system-ui, sans-serif';
        ctx.fillStyle = pal.hudDim;
        ctx.fillText('Tap the sky — aim ahead of the missiles', W / 2, W < 640 ? 168 : 132);
      }
    }
  }

  /* Main loop: fixed-step simulation, render each frame. */
  var last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!last) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    if (state === 'playing' || state === 'over') {
      time += dt;
      acc += dt;
      var h = 1 / 120, n = 0;
      while (acc >= h && n < 24) { step(h); acc -= h; n++; }
      if (n === 24) acc = 0;
    } else if (state === 'menu') {
      time += dt;
      // decorative blasts pulse behind the menu (paused: truly frozen)
      booms.forEach(function (b) {
        b.t += dt;
        if (b.t > 0.9) b.t = 0.15;
        b.r = b.max * Math.sin(Math.min(1, b.t / 0.9) * Math.PI);
      });
    }
    draw();
    syncHud();
  }

  /* Input: every tap fires at once; keyboard moves the crosshair. */
  var keys = {};
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    Snd.init();
    var rect = canvas.getBoundingClientRect();
    cursor.x = e.clientX - rect.left;
    cursor.y = e.clientY - rect.top;
    cursor.seen = true;
    fire(cursor.x, cursor.y);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', function (e) {
    var rect = canvas.getBoundingClientRect();
    cursor.x = e.clientX - rect.left;
    cursor.y = clamp(e.clientY - rect.top, 0, geo.ground - 30);
    cursor.seen = true;
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause
      if (state === 'playing') pause();
      else if (state === 'paused') resume();
      return;
    }
    if (e.code === 'KeyM') {
      Snd.setMuted(!Snd.muted); syncSoundBtn();
      return;
    }
    if (state !== 'playing') return;
    if (e.code === 'Space' || e.code === 'Enter') {
      Snd.init();
      cursor.seen = true;
      fire(cursor.x, cursor.y);
      e.preventDefault();
    } else if (e.code.indexOf('Arrow') === 0 ||
               e.code === 'KeyW' || e.code === 'KeyA' ||
               e.code === 'KeyS' || e.code === 'KeyD') {
      keys[e.code] = true;
      cursor.seen = true;
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', function (e) { delete keys[e.code]; });
  window.addEventListener('blur', function () {
    keys = {};
    if (state === 'playing') pause();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') pause();
  });

  /* Buttons */
  function bindMode(id, m) {
    $(id).addEventListener('click', function (e) { start(m); e.currentTarget.blur(); });
  }
  bindMode('btn-gentle', 'gentle');
  bindMode('btn-classic', 'classic');
  bindMode('btn-onslaught', 'onslaught');
  ui.btnPause.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (state === 'playing') pause(); else if (state === 'paused') resume();
  });
  ui.btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { ui.btnFs.classList.add('hidden'); });
    } catch (err) { ui.btnFs.classList.add('hidden'); }
  });
  ui.btnSound.addEventListener('click', function (e) {
    Snd.init(); Snd.setMuted(!Snd.muted); syncSoundBtn();
    e.currentTarget.blur();
  });

  /* Screenshot/test hook: arrange(n) puts a defence on screen with
     the autopilot firing, state() reads it. */
  function arrange(n) {
    var modes = ['gentle', 'classic', 'onslaught'];
    var targetWave = [2, 4, 5][n] || 2;
    for (var seed = 1; seed <= 40; seed++) {
      start(modes[n] || 'classic', { quiet: true, seed: seed * 104729 + n });
      auto = true;
      var guard = 0;
      while (state === 'playing' && guard++ < 60 * 240) {
        step(1 / 60);
        if (wave >= targetWave && enemies.length >= 4 && booms.length >= 1) break;
      }
      if (state === 'playing' && citiesAlive() >= 4) break;
    }
    // frame the shot: a spread of trails, one splitter, two blasts
    enemies = []; shots = []; booms = [];
    var spots = [[0.10, 0.30], [0.26, 0.16], [0.40, 0.44], [0.58, 0.20],
                 [0.72, 0.38], [0.86, 0.24], [0.66, 0.55]];
    spots.forEach(function (sp, i) {
      spawnEnemy(sp[0] * geo.W - 60, -10, i === 4);
      var e = enemies[enemies.length - 1];
      if (!e) return;
      e.x = sp[0] * geo.W; e.y = sp[1] * geo.H;
      e.splitY = geo.H * 0.72;
    });
    boom(geo.W * 0.46, geo.H * 0.34, conf().blast * geo.u, false);
    booms[0].t = 0.35;
    boom(geo.W * 0.63, geo.H * 0.47, 34 * geo.u, false);
    booms[1].t = 0.22;
    shots.push({ sx: geo.baseX[1], sy: geo.ground - 22,
                 x: geo.W * 0.55, y: geo.H * 0.52,
                 tx: geo.W * 0.58, ty: geo.H * 0.42,
                 vx: 0, vy: -1, dead: false });
    banner = null;
  }
  window.__cityShield = {
    arrange: arrange,
    start: start,
    fire: fire,
    state: function () {
      return {
        state: state, mode: mode, wave: wave, score: score,
        best: bests[mode], cities: citiesAlive(), ammo: ammoLeft(),
        enemies: enemies.length, shots: shots.length, booms: booms.length,
        kills: kills, bestChain: bestChain, between: between > 0,
        cursor: { x: Math.round(cursor.x), y: Math.round(cursor.y) },
        played: +store.get('played', 0) || 0, muted: Snd.muted
      };
    },
    // test-only: rain fast missiles straight onto every city
    rainOnCities: function () {
      auto = false; booms = []; shots = [];
      layout();
      cities.forEach(function (c, i) {
        if (!c.alive) return;
        enemies.push({
          sx: geo.cityX[i], sy: geo.ground - 160,
          x: geo.cityX[i], y: geo.ground - 160,
          tx: geo.cityX[i], ty: geo.ground,
          vx: 0, vy: 420 * geo.u, split: false, splitY: 0, dead: false
        });
      });
      toSpawn = 0;
    }
  };

  resize();
  toMenu();
  syncSoundBtn();
  requestAnimationFrame(frame);
})();
