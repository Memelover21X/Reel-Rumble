import {
  WORLD, HARBOR, ISLANDS, ZONES, FISH, HOSTILE, UPGRADES, MAX_LV, CAST_RANGE, COLORS,
  zoneAt, inHarbor, playerStats, stepBoat, upgradeCost,
} from './shared.js';

const $ = (id) => document.getElementById(id);
const cv = $('c');
const cx = cv.getContext('2d');
const TAU = Math.PI * 2;
const lerpA = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
const isTouch = 'ontouchstart' in window || matchMedia('(pointer: coarse)').matches;
if (isTouch) document.body.classList.add('touch');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let token = store.get('rr_token');
if (!token || !/^[a-z0-9]{16,40}$/i.test(token)) {
  token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  store.set('rr_token', token);
}
$('name').value = store.get('rr_name') || '';
$('room').value = new URLSearchParams(location.search).get('room') || store.get('rr_room') || '';

// ---------- state ----------
let W = 0, H = 0, DPR = 1;
let ws = null, myId = null, joined = false, wantName = '', room = 'main';
const names = new Map(); // id -> {name,color}
const players = new Map();
const fish = new Map();
let shots = [];
let bossHp = -1;
let me = { coins: 0, score: 0, lv: { rod: 1, harpoon: 1, hull: 1, engine: 1 }, best: null, catches: 0, kills: 0 };
const local = { x: HARBOR.x, y: HARBOR.y, vx: 0, vy: 0, a: 0, ready: false };
const cam = { x: HARBOR.x, y: HARBOR.y };
const fx = [];
const texts = [];
let shake = 0, hurtFlash = 0, time = 0, ping = 0;
const input = { keys: new Set(), mouseX: 0, mouseY: 0, stickX: 0, stickY: 0, sentX: 0, sentY: 0, reelOn: false };

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
}
addEventListener('resize', resize);
resize();

// ---------- networking ----------
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(room)}`);
  ws.onopen = () => { send({ t: 'join', name: wantName, token }); $('conn').hidden = true; };
  ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  ws.onclose = (e) => {
    if (e.code === 4000) { $('conn').hidden = false; $('conn').textContent = 'Opened in another tab.'; joined = false; return; }
    if (joined) { $('conn').hidden = false; setTimeout(connect, 1500); }
  };
}

$('play').onclick = start;
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
$('room').addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
function start() {
  wantName = $('name').value.trim().slice(0, 16) || 'Angler';
  room = $('room').value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '') || 'main';
  store.set('rr_name', wantName); store.set('rr_room', room === 'main' ? '' : room);
  $('join').hidden = true; $('hud').hidden = false; $('touch').hidden = !isTouch;
  joined = true;
  connect();
}

function onMsg(m) {
  switch (m.t) {
    case 'welcome': myId = m.id; local.ready = false; break;
    case 'roster': {
      names.clear();
      for (const [id, n, c] of m.list) names.set(id, { name: n, color: c });
      break;
    }
    case 's': applySnapshot(m); break;
    case 'me': me = m; updateHud(true); if (!$('shop').hidden) renderShop(); break;
    case 'lb': renderLb(m.top); break;
    case 'ev': for (const ev of m.list) onEvent(ev); break;
    case 'chat': addChat(m.n, COLORS[m.c] || '#fff', m.m); break;
    case 'pong': ping = Math.round(performance.now() - m.ts); break;
    case 'kicked': joined = false; break;
  }
}

function applySnapshot(m) {
  const seen = new Set();
  for (const [id, x, y, a, hp, mh, dead, line] of m.P) {
    seen.add(id);
    let p = players.get(id);
    if (!p) { p = { id, x, y, a }; players.set(id, p); }
    Object.assign(p, { tx: x, ty: y, ta: a, hp, mh, dead });
    p.line = line ? { x: line[0], y: line[1], s: line[2], tension: line[3], progress: line[4], burst: line[5] } : null;
    if (p.line) {
      if (!p.bob) p.bob = { x: p.line.x, y: p.line.y };
    } else p.bob = null;
    if (id === myId) {
      if (!local.ready || dead) { Object.assign(local, { x, y, a, vx: 0, vy: 0, ready: true }); }
      else {
        const err = Math.hypot(local.x - x, local.y - y);
        if (err > 140) { local.x = x; local.y = y; }
        else if (err > 25) { local.x += (x - local.x) * 0.15; local.y += (y - local.y) * 0.15; }
      }
    }
  }
  for (const id of players.keys()) if (!seen.has(id)) players.delete(id);

  const fseen = new Set();
  for (const [id, k, sp, x, y, a, hp, busy] of m.F) {
    fseen.add(id);
    let f = fish.get(id);
    if (!f) { f = { id, k, sp, x, y, a, born: time }; fish.set(id, f); }
    Object.assign(f, { tx: x, ty: y, ta: a, hp, busy });
  }
  for (const id of fish.keys()) if (!fseen.has(id)) fish.delete(id);

  shots = m.S.map(([x, y, a]) => ({ x, y, a }));
  bossHp = m.b;
}

// ---------- events / feed ----------
function feed(text, color) {
  const d = document.createElement('div');
  d.textContent = text;
  if (color) d.style.color = color;
  $('feed').appendChild(d);
  while ($('feed').children.length > 5) $('feed').firstChild.remove();
  setTimeout(() => d.remove(), 8000);
}
let bannerT = null;
function banner(text, color = '#fff') {
  const b = $('banner');
  b.textContent = text; b.style.color = color; b.classList.add('show');
  clearTimeout(bannerT);
  bannerT = setTimeout(() => b.classList.remove('show'), 3200);
}
let tipText = '', tipT = 0;
function tip(t) { tipText = t; tipT = 2.6; }

function burst(x, y, color, n = 14, spd = 140) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = spd * (0.3 + Math.random());
    fx.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.6 + Math.random() * 0.4, max: 1, r: 2 + Math.random() * 3, c: color });
  }
}
function floatText(x, y, text, c = '#fde047') { texts.push({ x, y, text, c, life: 1.6 }); }

function onEvent(ev) {
  switch (ev.e) {
    case 'catch':
      burst(ev.x, ev.y, ev.rare ? '#ffd700' : '#bde0fe', ev.rare ? 30 : 16);
      floatText(ev.x, ev.y - 10, `+$${ev.v}`);
      feed(`${ev.n} caught a ${ev.kg}kg ${ev.f} (+$${ev.v})`, ev.rare ? '#ffd700' : null);
      if (ev.id === myId) banner(`${ev.f}! ${ev.kg}kg  +$${ev.v}`, ev.rare ? '#ffd700' : '#5eead4');
      else if (ev.rare) banner(`${ev.n} landed a GOLDEN KOI!`, '#ffd700');
      break;
    case 'kill':
      burst(ev.x, ev.y, '#ff8787', 22, 180);
      floatText(ev.x, ev.y - 10, `+$${ev.v}`);
      feed(`${ev.n} slew a ${ev.f} (+$${ev.v})`, '#ffa8a8');
      break;
    case 'hit': burst(ev.x, ev.y, '#ff6b6b', 6, 90); break;
    case 'hurt':
      burst(ev.x, ev.y, '#ffffff', 8, 100);
      if (ev.id === myId) { shake = 10; hurtFlash = 0.35; navigator.vibrate?.(40); }
      break;
    case 'sunk':
      burst(ev.x, ev.y, '#adb5bd', 30, 160);
      feed(`${ev.n} was sunk by a ${ev.by}${ev.lose ? ` (lost $${ev.lose})` : ''}`, '#ff8787');
      break;
    case 'boss': banner('A LEVIATHAN has surfaced in The Deep!', '#b197fc'); feed('⚠ Leviathan spotted in The Deep', '#b197fc'); break;
    case 'bossdown':
      burst(ev.x, ev.y, '#b197fc', 60, 260);
      banner('The Leviathan has been slain!', '#b197fc');
      for (const [n, v] of ev.r) feed(`${n} earned $${v} from the Leviathan`, '#d0bfff');
      break;
    case 'join': feed(`${ev.n} set sail`, '#8ce99a'); break;
    case 'leave': feed(`${ev.n} docked for the day`, '#adb5bd'); break;
    case 'splash': burst(ev.x, ev.y, '#d0ebff', 8, 60); break;
    case 'bite': navigator.vibrate?.([60, 40, 60]); break;
    case 'hooked': tip(`Hooked a ${ev.f}!`); break;
    case 'tip': tip(ev.m); break;
  }
}

function addChat(n, color, text) {
  const d = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = n + ': '; b.style.color = color;
  d.append(b, document.createTextNode(text));
  $('chatlog').appendChild(d);
  while ($('chatlog').children.length > 6) $('chatlog').firstChild.remove();
}

function renderLb(top) {
  const ol = $('lblist');
  ol.replaceChildren();
  for (const [n, s, on] of top) {
    const li = document.createElement('li');
    if (!on) li.className = 'off';
    const a = document.createElement('span'); a.textContent = n;
    const b = document.createElement('span'); b.className = 's'; b.textContent = '$' + s;
    li.append(a, b); ol.appendChild(li);
  }
}

// ---------- shop ----------
function renderShop() {
  $('shopcoins').textContent = `Coins: $${me.coins}`;
  const list = $('shoplist');
  list.replaceChildren();
  const harbor = inHarbor(local.x, local.y);
  for (const k of Object.keys(UPGRADES)) {
    const U = UPGRADES[k], lv = me.lv[k];
    const row = document.createElement('div'); row.className = 'item';
    const info = document.createElement('div'); info.className = 'info';
    const t = document.createElement('div');
    t.textContent = `${U.name} `;
    const pips = document.createElement('span'); pips.className = 'pips';
    pips.textContent = '●'.repeat(lv) + '○'.repeat(MAX_LV - lv);
    t.appendChild(pips);
    const d = document.createElement('div'); d.className = 'desc'; d.textContent = U.desc;
    info.append(t, d);
    const btn = document.createElement('button');
    if (lv >= MAX_LV) { btn.textContent = 'MAX'; btn.disabled = true; }
    else {
      const cost = upgradeCost(k, lv);
      btn.textContent = `$${cost}`;
      btn.disabled = !harbor || me.coins < cost;
      btn.onclick = () => send({ t: 'buy', k });
    }
    row.append(info, btn);
    list.appendChild(row);
  }
  const st = playerStats(me.lv);
  $('shopstats').textContent = harbor
    ? `HP ${st.maxHp} · Speed ${st.speed} · Reel ${st.reel} · Harpoon ${st.harpoonDmg} dmg · Catches ${me.catches} · Kills ${me.kills}` +
      (me.best ? ` · Best: ${me.best.kg}kg ${me.best.n} ($${me.best.v})` : '')
    : 'Return to the harbor to buy upgrades.';
}
function toggleShop(force) {
  const open = force ?? $('shop').hidden;
  if (open && !inHarbor(local.x, local.y)) { tip('The shop is in the harbor (left side).'); return; }
  $('shop').hidden = !open;
  if (open) renderShop();
}
$('shopclose').onclick = () => toggleShop(false);

// ---------- input ----------
const myPlayer = () => players.get(myId);
const myLine = () => myPlayer()?.line || null;
const worldMouse = () => ({ x: input.mouseX - W / 2 + cam.x, y: input.mouseY - H / 2 + cam.y });

function castTarget() {
  if (isTouch) return { x: local.x + Math.cos(local.a) * 220, y: local.y + Math.sin(local.a) * 220 };
  const m = worldMouse();
  return m;
}
function fishPress() {
  const p = myPlayer();
  if (!p || p.dead) return;
  const L = p.line;
  if (!L) { const t = castTarget(); send({ t: 'cast', x: Math.round(t.x), y: Math.round(t.y) }); return; }
  if (L.s === 3) { send({ t: 'hook' }); input.reelOn = true; return; }
  if (L.s === 4) { send({ t: 'reel', on: true }); input.reelOn = true; return; }
  send({ t: 'cancel' });
}
function fishRelease() {
  if (input.reelOn) { send({ t: 'reel', on: false }); input.reelOn = false; }
}
function harpoon() {
  const p = myPlayer();
  if (!p || p.dead) return;
  let a;
  if (isTouch) {
    let best = null, bd = 520;
    for (const f of fish.values()) {
      if (f.k !== 1) continue;
      const d = Math.hypot(f.x - local.x, f.y - local.y);
      if (d < bd) { bd = d; best = f; }
    }
    a = best ? Math.atan2(best.y - local.y, best.x - local.x) : local.a;
  } else {
    const m = worldMouse();
    a = Math.atan2(m.y - local.y, m.x - local.x);
  }
  send({ t: 'harpoon', a: Math.round(a * 1000) / 1000 });
}

const chatin = $('chatin');
addEventListener('keydown', (e) => {
  if (!joined) return;
  if (document.activeElement === chatin) {
    if (e.key === 'Enter') {
      const v = chatin.value.trim();
      if (v) send({ t: 'chat', m: v });
      chatin.value = ''; chatin.blur();
    } else if (e.key === 'Escape') chatin.blur();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'enter') { chatin.focus(); e.preventDefault(); return; }
  if (e.repeat) return;
  input.keys.add(k);
  if (k === ' ') { fishPress(); e.preventDefault(); }
  if (k === 'f') harpoon();
  if (k === 'e') toggleShop();
  if (k === 'q') send({ t: 'cancel' });
  if (k === 'escape') toggleShop(false);
});
addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  input.keys.delete(k);
  if (k === ' ') fishRelease();
});
addEventListener('blur', () => { input.keys.clear(); fishRelease(); });
cv.addEventListener('mousemove', (e) => { input.mouseX = e.clientX; input.mouseY = e.clientY; });
cv.addEventListener('mousedown', (e) => {
  if (!joined || isTouch) return;
  input.mouseX = e.clientX; input.mouseY = e.clientY;
  if (e.button === 0) fishPress();
  if (e.button === 2) harpoon();
});
addEventListener('mouseup', (e) => { if (e.button === 0) fishRelease(); });
cv.addEventListener('contextmenu', (e) => e.preventDefault());

// touch controls
const stick = $('stick'), knob = $('knob');
let stickPid = null;
function stickMove(e) {
  const r = stick.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy), max = r.width / 2;
  if (d > max) { dx = dx / d * max; dy = dy / d * max; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  input.stickX = dx / max; input.stickY = dy / max;
}
stick.addEventListener('pointerdown', (e) => { stickPid = e.pointerId; stick.setPointerCapture(e.pointerId); stickMove(e); });
stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickPid) stickMove(e); });
const stickEnd = (e) => {
  if (e.pointerId !== stickPid) return;
  stickPid = null; input.stickX = input.stickY = 0; knob.style.transform = '';
};
stick.addEventListener('pointerup', stickEnd);
stick.addEventListener('pointercancel', stickEnd);
const bFish = $('bFish');
bFish.addEventListener('pointerdown', (e) => { e.preventDefault(); bFish.setPointerCapture(e.pointerId); fishPress(); });
bFish.addEventListener('pointerup', fishRelease);
bFish.addEventListener('pointercancel', fishRelease);
$('bHarpoon').addEventListener('pointerdown', (e) => { e.preventDefault(); harpoon(); });
$('bShop').addEventListener('pointerdown', (e) => { e.preventDefault(); toggleShop(); });

setInterval(() => send({ t: 'ping', ts: performance.now() }), 2000);

// ---------- update ----------
function update(dt) {
  time += dt;
  let mx = 0, my = 0;
  const K = input.keys;
  if (document.activeElement !== chatin) {
    if (K.has('a') || K.has('arrowleft')) mx -= 1;
    if (K.has('d') || K.has('arrowright')) mx += 1;
    if (K.has('w') || K.has('arrowup')) my -= 1;
    if (K.has('s') || K.has('arrowdown')) my += 1;
  }
  mx += input.stickX; my += input.stickY;
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  mx = Math.round(mx * 20) / 20; my = Math.round(my * 20) / 20;
  if (mx !== input.sentX || my !== input.sentY) { input.sentX = mx; input.sentY = my; send({ t: 'input', x: mx, y: my }); }

  const p = myPlayer();
  if (p && !p.dead && local.ready) stepBoat(local, mx, my, playerStats(me.lv).speed, dt);
  else if (p) { local.x = p.tx; local.y = p.ty; }

  const k = 1 - Math.exp(-dt * 12);
  for (const q of players.values()) {
    if (q.id === myId) { q.x = local.x; q.y = local.y; q.a = lerpA(q.a, local.a, Math.min(1, dt * 10)); }
    else { q.x += (q.tx - q.x) * k; q.y += (q.ty - q.y) * k; q.a = lerpA(q.a, q.ta, k); }
    if (q.bob && q.line) { q.bob.x += (q.line.x - q.bob.x) * k; q.bob.y += (q.line.y - q.bob.y) * k; }
  }
  for (const f of fish.values()) { f.x += (f.tx - f.x) * k; f.y += (f.ty - f.y) * k; f.a = lerpA(f.a, f.ta, k); }
  for (const s of shots) { s.x += Math.cos(s.a) * 720 * dt; s.y += Math.sin(s.a) * 720 * dt; }

  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= 0.94; f.vy *= 0.94; f.life -= dt;
    if (f.life <= 0) fx.splice(i, 1);
  }
  for (let i = texts.length - 1; i >= 0; i--) { texts[i].y -= 30 * dt; texts[i].life -= dt; if (texts[i].life <= 0) texts.splice(i, 1); }

  cam.x += (local.x - cam.x) * Math.min(1, dt * 8);
  cam.y += (local.y - cam.y) * Math.min(1, dt * 8);
  shake = Math.max(0, shake - dt * 30);
  hurtFlash = Math.max(0, hurtFlash - dt);
  tipT -= dt;
  updateHud(false);
}

let hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
function setStyle(id, prop, v) { const key = id + prop; if (hudCache[key] !== v) { hudCache[key] = v; $(id).style[prop] = v; } }
function setHidden(id, v) { const key = id + 'h'; if (hudCache[key] !== v) { hudCache[key] = v; $(id).hidden = v; } }

function updateHud(force) {
  if (force) hudCache = {};
  const p = myPlayer();
  setText('coins', '$' + me.coins);
  setText('zone', inHarbor(local.x, local.y) ? 'Harbor (safe)' : ZONES[zoneAt(local.x)].name);
  setText('ping', ping ? ping + 'ms' : '');
  if (p) {
    setStyle('hpfill', 'width', Math.max(0, p.hp / p.mh * 100) + '%');
    setText('hptext', `${p.hp} / ${p.mh}`);
    setHidden('dead', !p.dead);
  }
  setHidden('boss', bossHp < 0);
  if (bossHp >= 0) setStyle('bossfill', 'width', bossHp + '%');

  const L = p?.line;
  const reeling = L && L.s === 4;
  setHidden('reel', !reeling);
  if (reeling) {
    setStyle('tensionfill', 'width', L.tension + '%');
    setStyle('tensionfill', 'background', L.tension > 80 ? '#ef4444' : L.tension > 55 ? '#f59e0b' : '#22c55e');
    setStyle('progressfill', 'width', L.progress + '%');
    setStyle('thrash', 'visibility', L.burst ? 'visible' : 'hidden');
  }
  const t = isTouch;
  let hint = '';
  let alert = false;
  if (tipT > 0) hint = tipText;
  else if (!p || p.dead) hint = '';
  else if (!L) hint = inHarbor(local.x, local.y)
    ? (t ? 'Sail out to fish · 🛒 for upgrades' : 'Sail out of the harbor to fish · E for shop')
    : (t ? 'Tap 🎣 to cast ahead' : 'Click or Space to cast at the cursor');
  else if (L.s <= 1) hint = 'Waiting for a bite…';
  else if (L.s === 2) hint = 'Something is circling your bait…';
  else if (L.s === 3) { hint = t ? 'BITE! Tap 🎣!' : 'BITE! Click / Space!'; alert = true; }
  else if (L.s === 4) hint = L.tension > 75 ? 'Ease off! Let go!' : (t ? 'Hold 🎣 to reel' : 'Hold to reel. Let go if tension spikes');
  setText('hint', hint);
  const h = $('hint');
  if (h.classList.contains('alert') !== alert) h.classList.toggle('alert', alert);
  if (!$('shop').hidden && !inHarbor(local.x, local.y)) $('shop').hidden = true;
}

// ---------- drawing ----------
let waterGrad = null;
function drawWorld() {
  if (!waterGrad) {
    waterGrad = cx.createLinearGradient(0, 0, WORLD.w, 0);
    waterGrad.addColorStop(0, '#62c9c3');
    waterGrad.addColorStop(0.3, '#2b93b6');
    waterGrad.addColorStop(0.62, '#1a5a8c');
    waterGrad.addColorStop(1, '#0b2a52');
  }
  const vx0 = cam.x - W / 2 - 50, vy0 = cam.y - H / 2 - 50, vx1 = cam.x + W / 2 + 50, vy1 = cam.y + H / 2 + 50;
  // land outside the world
  cx.fillStyle = '#3d6b35';
  cx.fillRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
  cx.fillStyle = '#e9d8a6';
  cx.fillRect(-40, -40, WORLD.w + 80, WORLD.h + 80);
  cx.fillStyle = waterGrad;
  cx.fillRect(0, 0, WORLD.w, WORLD.h);

  // waves
  cx.strokeStyle = 'rgba(255,255,255,0.09)';
  cx.lineWidth = 2;
  const step = 90;
  for (let gx = Math.floor(vx0 / step) * step; gx < vx1; gx += step) {
    for (let gy = Math.floor(vy0 / step) * step; gy < vy1; gy += step) {
      if (gx < 0 || gy < 0 || gx > WORLD.w || gy > WORLD.h) continue;
      const o = Math.sin(time * 1.3 + gx * 0.013 + gy * 0.021) * 10;
      const ox = gx + ((gy / step) % 2) * 45 + o;
      cx.beginPath();
      cx.arc(ox, gy + 6, 12, Math.PI * 1.15, Math.PI * 1.85);
      cx.stroke();
    }
  }
  // zone lines
  cx.setLineDash([14, 16]);
  cx.strokeStyle = 'rgba(255,255,255,0.12)';
  for (const x of [800, 1600]) { cx.beginPath(); cx.moveTo(x, 0); cx.lineTo(x, WORLD.h); cx.stroke(); }
  cx.setLineDash([]);
  cx.fillStyle = 'rgba(255,255,255,0.18)';
  cx.font = 'bold 28px system-ui';
  cx.textAlign = 'center';
  for (const Z of ZONES) cx.fillText(Z.name.toUpperCase(), (Z.x0 + Z.x1) / 2, 50);

  // harbor
  cx.fillStyle = '#8d6e4c';
  for (let i = 0; i < 3; i++) cx.fillRect(-40, HARBOR.y - 70 + i * 55, HARBOR.x - 20, 26);
  cx.fillStyle = '#6d4c33';
  for (let i = 0; i < 3; i++) for (let x = 0; x < HARBOR.x - 40; x += 34) cx.fillRect(x, HARBOR.y - 72 + i * 55, 4, 30);
  cx.strokeStyle = 'rgba(255,255,255,0.35)';
  cx.setLineDash([8, 10]);
  cx.lineWidth = 3;
  cx.beginPath(); cx.arc(HARBOR.x, HARBOR.y, HARBOR.r, 0, TAU); cx.stroke();
  cx.setLineDash([]);
  cx.fillStyle = 'rgba(255,255,255,0.7)';
  cx.font = 'bold 16px system-ui';
  cx.fillText('HARBOR · SAFE · SHOP', HARBOR.x, HARBOR.y - HARBOR.r - 10);

  // islands
  for (const I of ISLANDS) {
    cx.fillStyle = 'rgba(0,0,0,0.15)';
    cx.beginPath(); cx.arc(I.x + 8, I.y + 10, I.r + 4, 0, TAU); cx.fill();
    cx.fillStyle = 'rgba(255,255,255,0.25)';
    cx.beginPath(); cx.arc(I.x, I.y, I.r + 6 + Math.sin(time * 2 + I.x) * 2, 0, TAU); cx.fill();
    cx.fillStyle = '#e9d8a6';
    cx.beginPath(); cx.arc(I.x, I.y, I.r, 0, TAU); cx.fill();
    cx.fillStyle = '#5a9e4b';
    cx.beginPath(); cx.arc(I.x - I.r * 0.08, I.y - I.r * 0.05, I.r * 0.72, 0, TAU); cx.fill();
    cx.fillStyle = '#3f7d36';
    for (let t = 0; t < 4; t++) {
      const a = t * 1.7 + I.x, d = I.r * 0.35;
      cx.beginPath(); cx.arc(I.x + Math.cos(a) * d, I.y + Math.sin(a) * d, I.r * 0.17, 0, TAU); cx.fill();
    }
  }
}

function fishShape(len, wid) {
  cx.beginPath();
  cx.ellipse(0, 0, len, wid, 0, 0, TAU);
  cx.moveTo(-len * 0.8, 0);
  cx.lineTo(-len * 1.5, -wid * 1.1);
  cx.lineTo(-len * 1.5, wid * 1.1);
  cx.closePath();
}

function drawFish(f) {
  const wig = Math.sin(time * 8 + f.id) * 0.12;
  cx.save();
  cx.translate(f.x, f.y);
  cx.rotate(f.a + wig);
  if (f.k === 0) {
    const sp = FISH[f.sp];
    const s = sp.size;
    const fade = Math.min(1, (time - f.born) * 2);
    cx.globalAlpha = (f.busy ? 0.9 : 0.5) * fade;
    cx.fillStyle = f.busy ? sp.color : 'rgba(5,25,45,0.55)';
    if (sp.rare) { cx.shadowColor = '#ffd700'; cx.shadowBlur = 16; cx.fillStyle = sp.color; cx.globalAlpha = 0.85 * fade; }
    fishShape(s, s * 0.45);
    cx.fill();
  } else {
    const Hd = HOSTILE[f.sp];
    const s = Hd.size;
    if (Hd.boss) drawLeviathan(f, s);
    else if (f.sp === 1) {
      cx.fillStyle = Hd.color;
      fishShape(s * 1.4, s * 0.45); cx.fill();
      cx.fillStyle = '#495057';
      cx.beginPath(); cx.moveTo(4, 0); cx.lineTo(-10, -s * 0.55); cx.lineTo(-14, 0); cx.closePath(); cx.fill();
      cx.fillStyle = '#fff';
      cx.beginPath(); cx.arc(s * 1.05, -4, 2.5, 0, TAU); cx.arc(s * 1.05, 4, 2.5, 0, TAU); cx.fill();
    } else {
      cx.fillStyle = Hd.color;
      fishShape(s, s * 0.6); cx.fill();
      cx.fillStyle = '#fff';
      cx.beginPath();
      for (let i = 0; i < 3; i++) { cx.moveTo(s * 0.55 + i * 3, 1); cx.lineTo(s * 0.7 + i * 3, 5); cx.lineTo(s * 0.85 + i * 3, 1); }
      cx.fill();
      cx.fillStyle = '#ffe066';
      cx.beginPath(); cx.arc(s * 0.45, -3, 2, 0, TAU); cx.fill();
    }
  }
  cx.restore();
  if (f.k === 1 && f.hp < 100 && !HOSTILE[f.sp].boss) {
    const s = HOSTILE[f.sp].size;
    cx.fillStyle = 'rgba(0,0,0,0.5)'; cx.fillRect(f.x - 16, f.y - s - 12, 32, 4);
    cx.fillStyle = '#ff6b6b'; cx.fillRect(f.x - 16, f.y - s - 12, 32 * f.hp / 100, 4);
  }
}

function drawLeviathan(f, s) {
  // body segments trail behind the head, in local (rotated) space
  for (let i = 6; i >= 1; i--) {
    const off = -i * s * 0.55;
    const wy = Math.sin(time * 3 - i * 0.7) * s * 0.25;
    const r = s * (0.6 - i * 0.06);
    cx.fillStyle = i % 2 ? '#4c2ea8' : '#5f3dc4';
    cx.beginPath(); cx.arc(off, wy, r, 0, TAU); cx.fill();
    cx.fillStyle = '#9775fa';
    cx.beginPath(); cx.moveTo(off - r * 0.3, wy - r); cx.lineTo(off, wy - r * 1.5); cx.lineTo(off + r * 0.3, wy - r); cx.fill();
  }
  cx.fillStyle = '#5f3dc4';
  cx.beginPath(); cx.ellipse(0, 0, s * 0.75, s * 0.55, 0, 0, TAU); cx.fill();
  cx.fillStyle = '#ff6b6b';
  cx.shadowColor = '#ff6b6b'; cx.shadowBlur = 14;
  cx.beginPath(); cx.arc(s * 0.4, -s * 0.22, 5, 0, TAU); cx.arc(s * 0.4, s * 0.22, 5, 0, TAU); cx.fill();
  cx.shadowBlur = 0;
}

function drawBoat(p) {
  const info = names.get(p.id) || { name: '?', color: '#ccc' };
  if (p.dead) {
    cx.fillStyle = 'rgba(255,255,255,0.4)';
    for (let i = 0; i < 5; i++) {
      const t = (time * 0.8 + i * 0.2) % 1;
      cx.beginPath(); cx.arc(p.x + Math.sin(i * 7) * 12, p.y - t * 20, 3 + t * 3, 0, TAU); cx.fill();
    }
    return;
  }
  cx.save();
  cx.translate(p.x, p.y);
  cx.rotate(p.a);
  // wake
  cx.fillStyle = 'rgba(255,255,255,0.15)';
  cx.beginPath(); cx.ellipse(-24, 0, 12, 8 + Math.sin(time * 6) * 2, 0, 0, TAU); cx.fill();
  // hull
  cx.fillStyle = info.color;
  cx.strokeStyle = 'rgba(0,0,0,0.5)';
  cx.lineWidth = 2;
  cx.beginPath();
  cx.moveTo(24, 0);
  cx.quadraticCurveTo(10, -13, -16, -11);
  cx.lineTo(-18, 11);
  cx.quadraticCurveTo(10, 13, 24, 0);
  cx.closePath();
  cx.fill(); cx.stroke();
  cx.fillStyle = '#f1e3c8';
  cx.beginPath();
  cx.moveTo(16, 0); cx.quadraticCurveTo(6, -7, -11, -6); cx.lineTo(-12, 6); cx.quadraticCurveTo(6, 7, 16, 0);
  cx.fill();
  cx.fillStyle = '#343a40';
  cx.beginPath(); cx.arc(-3, 0, 5, 0, TAU); cx.fill();
  cx.restore();

  cx.textAlign = 'center';
  cx.font = 'bold 13px system-ui';
  cx.fillStyle = 'rgba(0,0,0,0.5)';
  cx.fillText(info.name, p.x + 1, p.y - 31);
  cx.fillStyle = p.id === myId ? '#fff' : info.color;
  cx.fillText(info.name, p.x, p.y - 32);
  if (p.hp < p.mh) {
    cx.fillStyle = 'rgba(0,0,0,0.5)'; cx.fillRect(p.x - 18, p.y - 27, 36, 4);
    cx.fillStyle = '#51cf66'; cx.fillRect(p.x - 18, p.y - 27, 36 * p.hp / p.mh, 4);
  }
}

function drawLine(p) {
  const L = p.line, b = p.bob;
  if (!L || !b || p.dead) return;
  const rx = p.x + Math.cos(p.a) * 8, ry = p.y + Math.sin(p.a) * 8;
  const taut = L.s === 4 ? L.tension / 100 : 0;
  const mx = (rx + b.x) / 2, my = (ry + b.y) / 2 + 22 * (1 - taut);
  cx.strokeStyle = taut > 0.75 ? '#ff6b6b' : 'rgba(255,255,255,0.75)';
  cx.lineWidth = 1.3;
  cx.beginPath(); cx.moveTo(rx, ry); cx.quadraticCurveTo(mx, my, b.x, b.y); cx.stroke();
  if (L.s >= 1) {
    const rr = 10 + ((time * 30) % 14);
    cx.strokeStyle = `rgba(255,255,255,${0.4 - (rr - 10) / 40})`;
    cx.beginPath(); cx.arc(b.x, b.y, rr, 0, TAU); cx.stroke();
  }
  const bobY = b.y + (L.s === 1 ? Math.sin(time * 4) * 1.5 : L.s === 2 ? Math.sin(time * 18) * 2.5 : L.s === 3 ? 3 : 0);
  cx.fillStyle = '#fff';
  cx.beginPath(); cx.arc(b.x, bobY, 5, 0, TAU); cx.fill();
  cx.fillStyle = '#e03131';
  cx.beginPath(); cx.arc(b.x, bobY, 5, Math.PI, TAU); cx.fill();
  if (L.s === 3) {
    const jump = Math.abs(Math.sin(time * 10)) * 6;
    cx.font = '900 30px system-ui'; cx.textAlign = 'center';
    cx.fillStyle = '#000'; cx.fillText('!', b.x + 1, b.y - 13 - jump);
    cx.fillStyle = '#ffd43b'; cx.fillText('!', b.x, b.y - 14 - jump);
  }
}

function drawMinimap() {
  const mw = Math.min(170, W * 0.32), mh = mw * WORLD.h / WORLD.w;
  const x0 = 12, y0 = 64;
  const s = mw / WORLD.w;
  cx.fillStyle = 'rgba(8,24,44,0.6)';
  cx.fillRect(x0 - 2, y0 - 2, mw + 4, mh + 4);
  const g = cx.createLinearGradient(x0, 0, x0 + mw, 0);
  g.addColorStop(0, 'rgba(98,201,195,0.6)'); g.addColorStop(1, 'rgba(11,42,82,0.8)');
  cx.fillStyle = g; cx.fillRect(x0, y0, mw, mh);
  cx.fillStyle = '#e9d8a6';
  for (const I of ISLANDS) { cx.beginPath(); cx.arc(x0 + I.x * s, y0 + I.y * s, I.r * s, 0, TAU); cx.fill(); }
  cx.strokeStyle = 'rgba(255,255,255,0.6)'; cx.lineWidth = 1;
  cx.beginPath(); cx.arc(x0 + HARBOR.x * s, y0 + HARBOR.y * s, HARBOR.r * s, 0, TAU); cx.stroke();
  for (const f of fish.values()) {
    if (f.k !== 1) continue;
    const boss = HOSTILE[f.sp].boss;
    cx.fillStyle = boss ? '#b197fc' : '#ff6b6b';
    cx.fillRect(x0 + f.x * s - (boss ? 3 : 1), y0 + f.y * s - (boss ? 3 : 1), boss ? 6 : 2, boss ? 6 : 2);
  }
  for (const p of players.values()) {
    if (p.dead) continue;
    const c = (names.get(p.id) || {}).color || '#fff';
    cx.fillStyle = p.id === myId ? '#fff' : c;
    cx.beginPath(); cx.arc(x0 + p.x * s, y0 + p.y * s, p.id === myId ? 3.5 : 2.5, 0, TAU); cx.fill();
  }
}

function draw() {
  cx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
  cx.save();
  cx.translate(Math.round(W / 2 - cam.x + sx), Math.round(H / 2 - cam.y + sy));
  drawWorld();
  const vis = (x, y, m = 120) => Math.abs(x - cam.x) < W / 2 + m && Math.abs(y - cam.y) < H / 2 + m;
  for (const f of fish.values()) if (f.k === 0 && vis(f.x, f.y)) drawFish(f);
  for (const f of fish.values()) if (f.k === 1 && vis(f.x, f.y, 400)) drawFish(f);
  for (const p of players.values()) drawLine(p);
  for (const p of players.values()) if (vis(p.x, p.y)) drawBoat(p);

  // cast range ring + aim (desktop, when idle)
  const me_ = myPlayer();
  if (me_ && !me_.dead && !me_.line && !isTouch && !inHarbor(local.x, local.y)) {
    cx.strokeStyle = 'rgba(255,255,255,0.12)'; cx.setLineDash([4, 8]); cx.lineWidth = 1.5;
    cx.beginPath(); cx.arc(local.x, local.y, CAST_RANGE, 0, TAU); cx.stroke(); cx.setLineDash([]);
    const m = worldMouse();
    const d = Math.hypot(m.x - local.x, m.y - local.y);
    const k = d > CAST_RANGE ? CAST_RANGE / d : 1;
    const tx = local.x + (m.x - local.x) * k, ty = local.y + (m.y - local.y) * k;
    cx.strokeStyle = 'rgba(255,255,255,0.5)';
    cx.beginPath(); cx.arc(tx, ty, 8, 0, TAU); cx.moveTo(tx - 12, ty); cx.lineTo(tx + 12, ty); cx.moveTo(tx, ty - 12); cx.lineTo(tx, ty + 12); cx.stroke();
  }

  for (const s of shots) {
    cx.strokeStyle = '#dee2e6'; cx.lineWidth = 3;
    cx.beginPath(); cx.moveTo(s.x - Math.cos(s.a) * 26, s.y - Math.sin(s.a) * 26); cx.lineTo(s.x, s.y); cx.stroke();
    cx.fillStyle = '#adb5bd';
    cx.beginPath(); cx.arc(s.x, s.y, 3, 0, TAU); cx.fill();
  }
  for (const f of fx) {
    cx.globalAlpha = Math.max(0, f.life);
    cx.fillStyle = f.c;
    cx.beginPath(); cx.arc(f.x, f.y, f.r, 0, TAU); cx.fill();
  }
  cx.globalAlpha = 1;
  cx.textAlign = 'center';
  cx.font = '800 18px system-ui';
  for (const t of texts) {
    cx.globalAlpha = Math.min(1, t.life);
    cx.fillStyle = '#000'; cx.fillText(t.text, t.x + 1, t.y + 1);
    cx.fillStyle = t.c; cx.fillText(t.text, t.x, t.y);
  }
  cx.globalAlpha = 1;
  cx.restore();

  if (hurtFlash > 0) {
    const g = cx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.7);
    g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(1, `rgba(255,0,0,${hurtFlash})`);
    cx.fillStyle = g; cx.fillRect(0, 0, W, H);
  }
  if (joined) drawMinimap();
}

let last = performance.now();
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
