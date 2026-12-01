// ================================================================
//  CITY SHIELD — PewPlay
//  @bg #070b1c
//  @accent #ff6a3d
//  @files art.js
//  Difendi sei città dai missili in arrivo: tocca il cielo per far
//  esplodere un intercettore e fermarli. Ondate sempre più fitte.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;

  const GAME_ID = 'city-shield';
  const AMMO = 10;

  let cities, bases, enemies, shots, booms, wave, score, toSpawn, spawnT, between, over, stars, flash, cityBonusAt;
  let geo = {};

  function start() {
    cities = [0, 1, 2, 3, 4, 5].map(i => ({ alive: true, seed: i * 31 + 7 }));
    bases = [0, 1, 2].map(() => ({ ammo: AMMO, alive: true }));
    enemies = []; shots = []; booms = []; wave = 0; score = 0; over = false; flash = 0; cityBonusAt = 10000;
    nextWave();
    store.set('played', store.get('played', 0) + 1);
  }
  function nextWave() {
    wave++;
    toSpawn = 8 + wave * 3; spawnT = 1.2; between = 0;
    bases.forEach(b => { b.ammo = AMMO; b.alive = true; });
    PP.floatText(`Wave ${wave}`, PP.W / 2, PP.H * 0.35, '#ffd27a', 30);
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H;
    const ground = H - Math.max(54, H * 0.1);
    const baseX = [W * 0.07, W * 0.5, W * 0.93];
    const cityX = [0.19, 0.28, 0.37, 0.63, 0.72, 0.81].map(f => f * W);
    geo = { W, H, ground, baseX, cityX, cw: Math.min(W * 0.075, 80) };
  }
  function targets() {
    const t = [];
    cities.forEach((c, i) => c.alive && t.push({ x: geo.cityX[i], kind: 'city', i }));
    bases.forEach((b, i) => b.alive && t.push({ x: geo.baseX[i], kind: 'base', i }));
    return t;
  }
  function spawnEnemy(x, y, split) {
    const T = targets(); if (!T.length) return;
    const tg = T[Math.floor(Math.random() * T.length)];
    const speed = (26 + wave * 7) * (0.8 + Math.random() * 0.4) * (geo.H / 700);
    const tx = tg.x + rand(-10, 10), ty = geo.ground;
    const d = Math.hypot(tx - x, ty - y);
    enemies.push({ sx: x, sy: y, x, y, tx, ty, vx: (tx - x) / d * speed, vy: (ty - y) / d * speed, split: split === undefined ? (wave >= 3 && Math.random() < 0.15 + wave * 0.02) : split, splitY: geo.H * rand(0.25, 0.5) });
  }

  function fire(px, py) {
    if (over || between) return;
    py = Math.min(py, geo.ground - 30);
    // la base più vicina con munizioni
    let best = -1, bd = Infinity;
    bases.forEach((b, i) => { if (b.alive && b.ammo > 0) { const d = Math.abs(geo.baseX[i] - px) + (i === 1 ? -20 : 0); if (d < bd) { bd = d; best = i; } } });
    if (best < 0) { sfx.tone(140, 0.08, 'square', 0.04); return; }
    bases[best].ammo--;
    const sx = geo.baseX[best], sy = geo.ground - 22;
    const d = Math.hypot(px - sx, py - sy), sp = (best === 1 ? 900 : 650) * (geo.H / 700);
    shots.push({ sx, sy, x: sx, y: sy, tx: px, ty: py, vx: (px - sx) / d * sp, vy: (py - sy) / d * sp });
    sfx.tone(700, 0.08, 'sawtooth', 0.04, 1400);
  }
  function boom(x, y, r, enemy) {
    booms.push({ x, y, r: 0, max: r, t: 0, enemy });
    sfx.noise(enemy ? 0.5 : 0.35, enemy ? 0.12 : 0.08, enemy ? 500 : 1100);
  }

  function update(dt) {
    if (!cities) return;
    flash = Math.max(0, flash - dt * 3);
    if (over) return;
    layout();
    if (between) {
      between -= dt;
      if (between <= 0) {
        if (!cities.some(c => c.alive)) return end();
        nextWave();
      }
    } else {
      spawnT -= dt;
      if (toSpawn > 0 && spawnT <= 0) {
        const n = Math.min(toSpawn, 1 + Math.floor(Math.random() * Math.min(4, 1 + wave / 2)));
        for (let k = 0; k < n; k++) spawnEnemy(rand(0, geo.W), -10);
        toSpawn -= n; spawnT = Math.max(0.6, 2.6 - wave * 0.15) * rand(0.6, 1.2);
      }
      if (toSpawn <= 0 && !enemies.length && !booms.some(b => b.enemy)) waveEnd();
    }
    for (const s of shots) { s.x += s.vx * dt; s.y += s.vy * dt; if ((s.vy < 0 && s.y <= s.ty) || Math.hypot(s.x - s.sx, s.y - s.sy) >= Math.hypot(s.tx - s.sx, s.ty - s.sy)) { s.dead = true; boom(s.tx, s.ty, 48 * (geo.H / 700)); } }
    shots = shots.filter(s => !s.dead);
    for (const b of booms) { b.t += dt; b.r = b.max * Math.sin(Math.min(1, b.t / 0.9) * Math.PI); }
    booms = booms.filter(b => b.t < 0.9);
    for (const e of enemies) {
      e.x += e.vx * dt; e.y += e.vy * dt;
      if (e.split && e.y > e.splitY) { e.split = false; for (let k = 0; k < 2; k++) spawnEnemy(e.x, e.y, false); }
      for (const b of booms) if (!b.enemy && Math.hypot(e.x - b.x, e.y - b.y) < b.r) { e.dead = true; score += 25 * Math.min(6, wave); PP.floatText(`${25 * Math.min(6, wave)}`, e.x, e.y, '#ffd27a', 13); boom(e.x, e.y, 30 * (geo.H / 700), false); break; }
      if (!e.dead && e.y >= e.ty) {
        e.dead = true; boom(e.x, e.y, 46 * (geo.H / 700), true); PP.shake = 8; flash = 1;
        geo.cityX.forEach((cx, i) => { if (cities[i].alive && Math.abs(cx - e.x) < geo.cw * 0.7) { cities[i].alive = false; PP.burst(cx, geo.ground - 20, ['#ff6a3d', '#ffd27a', '#555'], 40, 300, 4, 1.2, 400); } });
        geo.baseX.forEach((bx, i) => { if (bases[i].alive && Math.abs(bx - e.x) < 34) { bases[i].alive = false; bases[i].ammo = 0; } });
      }
    }
    enemies = enemies.filter(e => !e.dead);
    if (!cities.some(c => c.alive) && !between) { between = 1.2; }
  }
  function waveEnd() {
    const c = cities.filter(x => x.alive).length, a = bases.reduce((s, b) => s + b.ammo, 0);
    const bonus = c * 100 + a * 5;
    score += bonus;
    PP.floatText(`Wave ${wave} cleared · bonus ${bonus}`, PP.W / 2, PP.H * 0.4, '#7cf0a4', 20);
    sfx.tone(660, 0.1, 'triangle', 0.08); setTimeout(() => sfx.tone(880, 0.12, 'triangle', 0.08), 120);
    // città bonus
    while (score >= cityBonusAt) { cityBonusAt += 10000; const dead = cities.findIndex(x => !x.alive); if (dead >= 0) { cities[dead].alive = true; PP.floatText('City rebuilt!', geo.cityX[dead], geo.ground - 60, '#7cf0a4', 16); } }
    between = 2.2;
  }
  function end() {
    over = true;
    const b = store.get('best', 0), rec = score > b;
    if (rec) store.set('best', score);
    sfx.lose();
    PP.game.overDelay = 600;
    PP.result({ title: 'The cities have fallen', score, record: rec && b > 0, best: Math.max(b, score), stats: [{ label: 'Wave', value: wave }] });
  }

  // ── DISEGNO ─────────────────────────────────────
  function skyline(ctx, x, y, w, seed, alive) {
    const r = A.rng(seed);
    if (!alive) {
      ctx.fillStyle = '#2a2224';
      for (let k = 0; k < 5; k++) { const bx = x - w / 2 + k * w / 5, bh = w * (0.08 + r() * 0.15); ctx.fillRect(bx, y - bh, w / 5 - 1, bh); }
      ctx.fillStyle = 'rgba(255,106,61,.5)'; for (let k = 0; k < 3; k++) { const fx = x - w / 3 + r() * w * 0.66; A.glow(ctx, fx, y - 6, 10 + Math.sin(PP.time * 9 + k) * 3, '#ff6a3d', 0.4); }
      return;
    }
    const n = 4 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const bw = w / n * (0.8 + r() * 0.3), bx = x - w / 2 + k * w / n, bh = w * (0.35 + r() * 0.65);
      const g = ctx.createLinearGradient(bx, y - bh, bx + bw, y); g.addColorStop(0, '#2c3656'); g.addColorStop(1, '#151a2e');
      ctx.fillStyle = g; ctx.fillRect(bx, y - bh, bw - 1, bh);
      // finestre accese
      for (let wy = y - bh + 4; wy < y - 4; wy += 5) for (let wx = bx + 2; wx < bx + bw - 3; wx += 4) if (r() < 0.45) { ctx.fillStyle = r() < 0.15 ? '#9fd0ff' : '#ffd77a'; ctx.globalAlpha = 0.55 + r() * 0.45; ctx.fillRect(wx, wy, 2, 2); }
      ctx.globalAlpha = 1;
      if (r() < 0.3) { ctx.fillStyle = '#ff4040'; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(PP.time * 3 + k); ctx.fillRect(bx + bw / 2 - 1, y - bh - 4, 2, 2); ctx.globalAlpha = 1; }
    }
  }
  function draw(ctx, W, H) {
    layout();
    const sky = ctx.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#050817'); sky.addColorStop(0.7, '#141a3e'); sky.addColorStop(1, '#3a2650');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    if (!stars) { const r = A.rng(5); stars = Array.from({ length: 140 }, () => [r(), r() * 0.75, r()]); }
    for (const [sx, sy, b] of stars) { ctx.fillStyle = `rgba(255,255,255,${0.3 + b * 0.6 * (0.7 + 0.3 * Math.sin(PP.time * 2 + b * 20))})`; ctx.fillRect(sx * W, sy * H, b > 0.8 ? 2 : 1, b > 0.8 ? 2 : 1); }
    // luna
    A.glow(ctx, W * 0.82, H * 0.16, 90, '#dfe8ff', 0.25);
    ctx.fillStyle = '#e8edf7'; ctx.beginPath(); ctx.arc(W * 0.82, H * 0.16, 26, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(160,170,190,.35)'; ctx.beginPath(); ctx.arc(W * 0.82 - 8, H * 0.16 - 5, 6, 0, 7); ctx.arc(W * 0.82 + 7, H * 0.16 + 8, 4, 0, 7); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.12; ctx.fillStyle = A.pat(ctx, 'clouds', { seed: 21, scale: 3 }); ctx.translate(PP.time * 4, 0); ctx.fillRect(-PP.time * 4, H * 0.1, W, H * 0.5); ctx.restore();
    if (flash) { ctx.fillStyle = `rgba(255,120,60,${flash * 0.25})`; ctx.fillRect(0, 0, W, H); }
    const { ground } = geo;
    // colline e terreno
    ctx.fillStyle = '#1a1326'; ctx.beginPath(); ctx.moveTo(0, ground); for (let x = 0; x <= W; x += 20) ctx.lineTo(x, ground - 10 - Math.sin(x * 0.01) * 8); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
    A.fillTex(ctx, 'stone', { color: '#3a2c30', seed: 33 }, 0, ground, W, H - ground);
    if (!cities) return;
    cities.forEach((c, i) => skyline(ctx, geo.cityX[i], ground, geo.cw, c.seed, c.alive));
    // basi con le munizioni
    bases.forEach((b, i) => {
      const x = geo.baseX[i];
      ctx.fillStyle = b.alive ? '#5a4a3a' : '#2a2224'; ctx.beginPath(); ctx.moveTo(x - 34, ground); ctx.lineTo(x - 18, ground - 22); ctx.lineTo(x + 18, ground - 22); ctx.lineTo(x + 34, ground); ctx.fill();
      if (!b.alive) return;
      A.ball(ctx, x, ground - 24, 7, '#9aa4b0');
      for (let k = 0; k < b.ammo; k++) { const row = k < 4 ? 0 : k < 7 ? 1 : k < 9 ? 2 : 3, inRow = [4, 3, 2, 1][row], col = k - [0, 4, 7, 9][row]; ctx.fillStyle = '#7cc8ff'; ctx.fillRect(x - inRow * 4 + col * 8 + 1, ground + 6 + row * 7, 5, 5); }
      if (!b.ammo) PP.text('OUT', x, ground + 16, 10, '#ff6a6a', 'center', 900);
    });
    // scie dei missili nemici
    ctx.lineWidth = 1.6;
    for (const e of enemies) {
      const g = ctx.createLinearGradient(e.sx, e.sy, e.x, e.y); g.addColorStop(0, 'rgba(255,90,60,0)'); g.addColorStop(1, 'rgba(255,120,80,.9)');
      ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(e.sx, e.sy); ctx.lineTo(e.x, e.y); ctx.stroke();
      A.glow(ctx, e.x, e.y, 8, '#ffb070', 0.8); ctx.fillStyle = '#fff'; ctx.fillRect(e.x - 1, e.y - 1, 2, 2);
    }
    for (const s of shots) {
      ctx.strokeStyle = 'rgba(124,200,255,.8)'; ctx.beginPath(); ctx.moveTo(s.sx, s.sy); ctx.lineTo(s.x, s.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(124,200,255,.6)'; ctx.beginPath(); ctx.moveTo(s.tx - 5, s.ty - 5); ctx.lineTo(s.tx + 5, s.ty + 5); ctx.moveTo(s.tx + 5, s.ty - 5); ctx.lineTo(s.tx - 5, s.ty + 5); ctx.stroke();
    }
    for (const b of booms) {
      if (b.r <= 0) continue;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      g.addColorStop(0, 'rgba(255,255,230,.95)'); g.addColorStop(0.4, b.enemy ? 'rgba(255,120,40,.8)' : 'rgba(255,200,90,.75)'); g.addColorStop(1, b.enemy ? 'rgba(160,30,10,0)' : 'rgba(255,80,160,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    PP.drawFx();
    PP.text(`${score}`, 14, 26, 24, '#fff', 'left', 900);
    PP.text(`Wave ${wave} · ${cities.filter(c => c.alive).length} cities · best ${Math.max(store.get('best', 0), score)}`, 14, 47, 11.5, 'rgba(255,255,255,.75)', 'left', 650);
    A.vignette(ctx, W, H, 0.4);
  }

  function pointerDown(p) { if (cities && PP.state === 'playing') fire(p.x, p.y); }
  let cursor = null;
  function pointerMove(p) { cursor = p; }
  function keyDown(code) {
    if (!cursor) cursor = { x: PP.W / 2, y: PP.H / 2 };
    if (code === 'Space' || code === 'Enter') fire(cursor.x, cursor.y);
  }

  function demo(n) {
    start();
    layout();
    wave = [1, 4, 7, 2][n]; score = [0, 2350, 7900, 600][n];
    if (n) { for (let k = 0; k < 5 + n * 2; k++) { spawnEnemy(rand(0, geo.W), -10); const e = enemies[enemies.length - 1]; const t = rand(0.15, 0.6); e.x = lerp(e.sx, e.tx, t); e.y = lerp(e.sy, e.ty, t); } }
    if (n >= 1) { boom(geo.W * 0.45, geo.H * 0.35, 48, false); booms[0].t = 0.4; boom(geo.W * 0.6, geo.H * 0.45, 40, false); booms[1].t = 0.25; bases[0].ammo = 6; bases[1].ammo = 3; }
    if (n === 2) { cities[1].alive = false; cities[4].alive = false; }
    between = 0; toSpawn = 10; PP.clearFx();
  }

  function icon(c, S) {
    const sky = c.createLinearGradient(0, 0, 0, S); sky.addColorStop(0, '#050817'); sky.addColorStop(1, '#3a2650'); c.fillStyle = sky; c.fillRect(0, 0, S, S);
    c.lineWidth = S * 0.008;
    for (const [x, y] of [[0.2, 0.45], [0.55, 0.3], [0.8, 0.5]]) { c.strokeStyle = 'rgba(255,120,80,.9)'; c.beginPath(); c.moveTo(x * S - S * 0.15, 0); c.lineTo(x * S, y * S); c.stroke(); A.glow(c, x * S, y * S, S * 0.03, '#ffb070', 0.9); }
    const g = c.createRadialGradient(S * 0.5, S * 0.35, 0, S * 0.5, S * 0.35, S * 0.2); g.addColorStop(0, 'rgba(255,255,230,1)'); g.addColorStop(0.5, 'rgba(255,200,90,.8)'); g.addColorStop(1, 'rgba(255,80,160,0)');
    c.fillStyle = g; c.beginPath(); c.arc(S * 0.5, S * 0.35, S * 0.2, 0, 7); c.fill();
    c.fillStyle = '#1a1326'; c.fillRect(0, S * 0.8, S, S * 0.2);
    skyline(c, S * 0.3, S * 0.8, S * 0.3, 7, true); skyline(c, S * 0.72, S * 0.8, S * 0.3, 38, true);
  }

  PP.run({
    id: GAME_ID,
    title: 'City Shield',
    intro: 'Missiles are raining down on six sleeping cities.\nTap the sky to launch interceptors — their blasts stop anything they touch.',
    stats: () => [{ label: 'Best', value: store.get('best', 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    playLabel: 'Defend',
    pauseText: () => `Wave ${wave} · ${score} points`,
    start, update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
