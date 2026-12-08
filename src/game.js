// Authoritative game simulation for one lake (room). Pure JS, no Cloudflare APIs.
import {
  WORLD, HARBOR, ZONES, FISH, HOSTILE, UPGRADES, MAX_LV, CAST_RANGE, BOAT_R, COLORS,
  LINE_STATES, zoneAt, inHarbor, inWater, playerStats, stepBoat, upgradeCost,
} from '../public/shared.js';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const r0 = (n) => Math.round(n);
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const PASSIVE_TARGET = [16, 14, 12];

function pickWeighted(items, weightOf) {
  let total = 0;
  for (const it of items) total += weightOf(it);
  let r = Math.random() * total;
  for (const it of items) { r -= weightOf(it); if (r <= 0) return it; }
  return items[items.length - 1];
}

export class Game {
  constructor() {
    this.players = new Map();
    this.fish = new Map();
    this.shots = [];
    this.events = [];
    this.time = 0;
    this.nextFish = 1;
    this.spawnT = 0;
    this.hostileT = 0;
    this.bossTimer = 120;
    for (let z = 0; z < 3; z++) for (let i = 0; i < PASSIVE_TARGET[z]; i++) this.spawnPassive(z);
  }

  emit(ev) { this.events.push(ev); }
  tell(p, ev) { this.events.push({ ...ev, to: p.id }); }

  // ---------- players ----------
  addPlayer(id, name, profile) {
    const lv = { rod: 1, harpoon: 1, hull: 1, engine: 1 };
    if (profile && profile.lv) for (const k in lv) lv[k] = clamp(profile.lv[k] | 0 || 1, 1, MAX_LV);
    const p = {
      id, name, lv,
      x: HARBOR.x + rand(-60, 60), y: HARBOR.y + rand(-60, 60), vx: 0, vy: 0, a: 0, mx: 0, my: 0,
      coins: Math.max(0, profile?.coins | 0), score: Math.max(0, profile?.score | 0),
      catches: profile?.catches | 0, kills: profile?.kills | 0, best: profile?.best || null,
      color: typeof profile?.color === 'number' ? profile.color % COLORS.length : Math.floor(Math.random() * COLORS.length),
      hp: 0, dead: 0, line: null, reeling: false, harpoonCd: 0, lastHit: -99, dirty: true,
    };
    p.hp = playerStats(lv).maxHp;
    this.players.set(id, p);
    this.emit({ e: 'join', n: name });
    return p;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return null;
    this.clearLine(p);
    this.players.delete(id);
    this.emit({ e: 'leave', n: p.name });
    return p;
  }

  profileOf(p) {
    return { name: p.name, coins: p.coins, score: p.score, lv: p.lv, best: p.best, color: p.color, catches: p.catches, kills: p.kills };
  }

  handle(id, msg) {
    const p = this.players.get(id);
    if (!p || !msg || typeof msg.t !== 'string') return;
    const st = playerStats(p.lv);
    switch (msg.t) {
      case 'input': {
        p.mx = clamp(num(msg.x) ?? 0, -1, 1);
        p.my = clamp(num(msg.y) ?? 0, -1, 1);
        break;
      }
      case 'cast': {
        if (p.dead || p.line) return;
        if (inHarbor(p.x, p.y)) return this.tell(p, { e: 'tip', m: 'No fishing in the harbor. Sail out first!' });
        let tx = num(msg.x), ty = num(msg.y);
        if (tx === null || ty === null) return;
        let dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
        if (d < 40) { dx = Math.cos(p.a); dy = Math.sin(p.a); d = 1; tx = p.x + dx * 60; ty = p.y + dy * 60; }
        else if (d > CAST_RANGE) { tx = p.x + (dx / d) * CAST_RANGE; ty = p.y + (dy / d) * CAST_RANGE; }
        if (!inWater(tx, ty, 6) || inHarbor(tx, ty, 10)) return this.tell(p, { e: 'tip', m: "Can't cast there." });
        p.line = {
          sx: p.x, sy: p.y, x: p.x, y: p.y, tx, ty, ax: tx, ay: ty, s: 'fly', t: 0,
          wait: rand(1.5, 4) * st.biteMul, bt: 0, fish: null, tension: 0, progress: 0, burst: 0, burstT: rand(1, 2),
        };
        break;
      }
      case 'hook': {
        const L = p.line;
        if (!L || L.s !== 'bite') return;
        L.s = 'reel'; L.progress = 25; L.tension = 10; p.reeling = true;
        const f = this.fish.get(L.fish);
        if (f) this.tell(p, { e: 'hooked', f: FISH[f.sp].name });
        break;
      }
      case 'reel': p.reeling = !!msg.on; break;
      case 'cancel': this.clearLine(p); break;
      case 'harpoon': {
        const a = num(msg.a);
        if (p.dead || p.harpoonCd > 0 || a === null) return;
        p.harpoonCd = st.harpoonCd;
        this.shots.push({
          o: p.id, x: p.x + Math.cos(a) * 22, y: p.y + Math.sin(a) * 22, a,
          vx: Math.cos(a) * 720, vy: Math.sin(a) * 720, life: 0.62, dmg: st.harpoonDmg,
        });
        break;
      }
      case 'buy': {
        const k = msg.k;
        if (!Object.prototype.hasOwnProperty.call(UPGRADES, k) || p.dead) return;
        if (!inHarbor(p.x, p.y)) return this.tell(p, { e: 'tip', m: 'Visit the harbor to shop.' });
        if (p.lv[k] >= MAX_LV) return;
        const cost = upgradeCost(k, p.lv[k]);
        if (p.coins < cost) return this.tell(p, { e: 'tip', m: 'Not enough coins.' });
        p.coins -= cost; p.lv[k]++; p.dirty = true;
        if (k === 'hull') p.hp = Math.min(playerStats(p.lv).maxHp, p.hp + 30);
        this.tell(p, { e: 'tip', m: `${UPGRADES[k].name} upgraded to level ${p.lv[k]}!` });
        break;
      }
    }
  }

  clearLine(p) {
    const L = p.line;
    if (L && L.fish) {
      const f = this.fish.get(L.fish);
      if (f) this.scare(f);
    }
    p.line = null;
    p.reeling = false;
  }

  scare(f) {
    f.state = 'flee'; f.owner = null; f.wt = 2;
    f.a = rand(0, Math.PI * 2);
  }

  damage(p, amount, f) {
    if (p.dead) return;
    p.hp -= amount;
    p.lastHit = this.time;
    const a = Math.atan2(p.y - f.y, p.x - f.x);
    p.vx += Math.cos(a) * 220; p.vy += Math.sin(a) * 220;
    if (p.line && p.line.s === 'reel') p.line.tension += 15;
    this.emit({ e: 'hurt', id: p.id, x: r0(p.x), y: r0(p.y) });
    if (p.hp <= 0) {
      p.hp = 0; p.dead = 3;
      const lose = Math.floor(p.coins * 0.1);
      p.coins -= lose; p.dirty = true;
      this.clearLine(p);
      this.emit({ e: 'sunk', n: p.name, by: HOSTILE[f.sp].name, lose, x: r0(p.x), y: r0(p.y) });
    }
  }

  // ---------- spawning ----------
  randomSpot(zone, pad, awayFromPlayers = 0) {
    const Z = ZONES[zone];
    for (let i = 0; i < 30; i++) {
      const x = rand(Z.x0 + pad, Z.x1 - pad), y = rand(pad, WORLD.h - pad);
      if (!inWater(x, y, pad) || inHarbor(x, y, 120)) continue;
      let ok = true;
      if (awayFromPlayers) for (const p of this.players.values()) if (dist(x, y, p.x, p.y) < awayFromPlayers) { ok = false; break; }
      if (ok) return { x, y };
    }
    return null;
  }

  spawnPassive(zone) {
    const spot = this.randomSpot(zone, 30);
    if (!spot) return;
    const sp = FISH.indexOf(pickWeighted(FISH, (s) => s.zones[zone]));
    const id = this.nextFish++;
    this.fish.set(id, { id, k: 0, sp, zone, x: spot.x, y: spot.y, a: rand(0, 6.28), state: 'wander', wt: 0, speed: rand(25, 45), owner: null });
  }

  spawnHostile(sp, zone, x, y) {
    const H = HOSTILE[sp];
    const id = this.nextFish++;
    const f = { id, k: 1, sp, zone, x, y, a: rand(0, 6.28), hp: H.hp, wt: 0, cd: 0, target: null, dmgBy: {} };
    this.fish.set(id, f);
    return f;
  }

  spawning(dt) {
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 0.5;
      const counts = [0, 0, 0];
      for (const f of this.fish.values()) if (f.k === 0) counts[f.zone]++;
      for (let z = 0; z < 3; z++) if (counts[z] < PASSIVE_TARGET[z]) this.spawnPassive(z);
    }
    const n = this.players.size;
    if (!n) return;
    this.hostileT -= dt;
    if (this.hostileT <= 0) {
      this.hostileT = 3;
      let pir = 0, sharks = 0;
      for (const f of this.fish.values()) if (f.k === 1) { if (f.sp === 0) pir++; else if (f.sp === 1) sharks++; }
      if (pir < Math.min(14, 4 + 2 * n)) {
        const spot = this.randomSpot(Math.random() < 0.5 ? 1 : 2, 60, 380);
        if (spot) for (let i = 0; i < 3; i++) this.spawnHostile(0, zoneAt(spot.x), spot.x + rand(-30, 30), spot.y + rand(-30, 30));
      }
      if (sharks < Math.min(5, 1 + n)) {
        const spot = this.randomSpot(2, 60, 420);
        if (spot) this.spawnHostile(1, 2, spot.x, spot.y);
      }
    }
    let boss = false;
    for (const f of this.fish.values()) if (f.k === 1 && HOSTILE[f.sp].boss) { boss = true; break; }
    if (!boss) {
      this.bossTimer -= dt;
      if (this.bossTimer <= 0) {
        const spot = this.randomSpot(2, 100, 500) || { x: 2150, y: 300 };
        this.spawnHostile(2, 2, spot.x, spot.y);
        this.bossTimer = 300;
        this.emit({ e: 'boss' });
      }
    }
  }

  // ---------- simulation ----------
  tick(dt) {
    this.time += dt;
    this.spawning(dt);

    for (const p of this.players.values()) {
      if (p.dead > 0) {
        p.dead -= dt;
        if (p.dead <= 0) {
          p.dead = 0; p.vx = p.vy = 0;
          p.x = HARBOR.x + rand(-50, 50); p.y = HARBOR.y + rand(-50, 50);
          p.hp = playerStats(p.lv).maxHp;
        }
        continue;
      }
      const st = playerStats(p.lv);
      stepBoat(p, p.mx, p.my, st.speed, dt);
      p.harpoonCd = Math.max(0, p.harpoonCd - dt);
      if (inHarbor(p.x, p.y)) p.hp += 8 * dt;
      else if (this.time - p.lastHit > 6) p.hp += 1 * dt;
      p.hp = Math.min(st.maxHp, p.hp);
      if (p.line) this.updateLine(p, st, dt);
    }

    for (const f of this.fish.values()) {
      if (f.k === 0) this.updatePassive(f, dt);
      else this.updateHostile(f, dt);
    }

    this.updateShots(dt);
  }

  updateLine(p, st, dt) {
    const L = p.line;
    if (L.s !== 'fly' && dist(p.x, p.y, L.x, L.y) > CAST_RANGE * 1.35) {
      this.clearLine(p);
      return this.tell(p, { e: 'tip', m: 'Line snapped. You sailed too far!' });
    }
    const f = L.fish ? this.fish.get(L.fish) : null;
    switch (L.s) {
      case 'fly': {
        L.t += dt;
        const k = Math.min(1, L.t / 0.45);
        L.x = L.sx + (L.tx - L.sx) * k; L.y = L.sy + (L.ty - L.sy) * k;
        if (k >= 1) { L.s = 'wait'; this.emit({ e: 'splash', x: r0(L.x), y: r0(L.y) }); }
        break;
      }
      case 'wait': {
        L.wait -= dt;
        if (L.wait <= 0) {
          let best = null, bd = 290;
          for (const c of this.fish.values()) {
            if (c.k !== 0 || c.owner) continue;
            const d = dist(c.x, c.y, L.x, L.y);
            if (d < bd) { bd = d; best = c; }
          }
          if (best) { best.owner = p.id; best.state = 'approach'; L.fish = best.id; L.s = 'nibble'; }
          else L.wait = 1;
        }
        break;
      }
      case 'nibble': {
        if (!f || f.owner !== p.id) { L.s = 'wait'; L.wait = 1; L.fish = null; break; }
        if (dist(f.x, f.y, L.x, L.y) < 10) {
          L.s = 'bite'; L.bt = st.hookWindow; f.state = 'hooked';
          this.tell(p, { e: 'bite' });
        }
        break;
      }
      case 'bite': {
        L.bt -= dt;
        if (!f) { L.s = 'wait'; L.wait = 1; L.fish = null; break; }
        f.x = L.x + Math.sin(this.time * 20) * 2; f.y = L.y;
        if (L.bt <= 0) {
          this.scare(f);
          L.fish = null; L.s = 'wait'; L.wait = rand(1.5, 3) * st.biteMul;
          this.tell(p, { e: 'tip', m: 'It got away. Hook faster!' });
        }
        break;
      }
      case 'reel': {
        if (!f) { this.clearLine(p); break; }
        const sp = FISH[f.sp];
        L.burstT -= dt;
        if (L.burstT <= 0) { L.burst = L.burst ? 0 : 1; L.burstT = L.burst ? rand(0.6, 1.4) : rand(1.0, 2.5); }
        const pull = sp.pull * (L.burst ? 2.2 : 0.6);
        if (p.reeling) {
          L.tension += (18 + 32 * pull) * dt;
          L.progress += st.reel * dt * (40 / (sp.stamina + 10)) * (L.burst ? 0.4 : 1);
        } else {
          L.tension -= 40 * dt;
          L.progress -= (3 + 6 * pull) * dt;
        }
        L.tension = clamp(L.tension, 0, 100);
        if (L.tension >= 100) {
          this.clearLine(p);
          return this.tell(p, { e: 'tip', m: `Snap! The ${sp.name} broke your line.` });
        }
        if (L.progress <= 0) {
          this.clearLine(p);
          return this.tell(p, { e: 'tip', m: `The ${sp.name} swam off with your bait.` });
        }
        const k = Math.min(1, L.progress / 100) * 0.85;
        L.x = L.ax + (p.x - L.ax) * k + Math.sin(this.time * 14) * L.burst * 7;
        L.y = L.ay + (p.y - L.ay) * k + Math.cos(this.time * 11) * L.burst * 7;
        f.x = L.x; f.y = L.y; f.a = Math.atan2(L.y - p.y, L.x - p.x);
        if (L.progress >= 100) this.catchFish(p, f);
        break;
      }
    }
  }

  catchFish(p, f) {
    const sp = FISH[f.sp];
    const t = Math.random();
    const kg = Math.round((sp.kg[0] + (sp.kg[1] - sp.kg[0]) * t * t) * 100) / 100;
    const v = Math.round(sp.value * (0.8 + 0.6 * t * t));
    p.coins += v; p.score += v; p.catches++; p.dirty = true;
    if (!p.best || v > p.best.v) p.best = { n: sp.name, kg, v };
    this.fish.delete(f.id);
    p.line = null; p.reeling = false;
    this.emit({ e: 'catch', id: p.id, n: p.name, f: sp.name, kg, v, x: r0(f.x), y: r0(f.y), rare: !!sp.rare });
  }

  updatePassive(f, dt) {
    if (f.state === 'hooked') {
      const p = this.players.get(f.owner);
      if (!p || !p.line || p.line.fish !== f.id) this.scare(f);
      return;
    }
    if (f.state === 'approach') {
      const p = this.players.get(f.owner);
      const L = p && p.line;
      if (!L || L.fish !== f.id) { this.scare(f); return; }
      const a = Math.atan2(L.y - f.y, L.x - f.x);
      f.a = a;
      const step = Math.min(75 * dt, dist(f.x, f.y, L.x, L.y));
      f.x += Math.cos(a) * step; f.y += Math.sin(a) * step;
      return;
    }
    f.wt -= dt;
    if (f.wt <= 0) {
      if (f.state === 'flee') f.state = 'wander';
      f.wt = rand(1.5, 4);
      f.a += rand(-1.2, 1.2);
    }
    const Z = ZONES[f.zone];
    if (f.x < Z.x0 + 20) f.a = 0; else if (f.x > Z.x1 - 20) f.a = Math.PI;
    const sp = f.state === 'flee' ? 140 : f.speed;
    const nx = f.x + Math.cos(f.a) * sp * dt, ny = f.y + Math.sin(f.a) * sp * dt;
    if (!inWater(nx, ny, 8) || inHarbor(nx, ny, 40)) { f.a += Math.PI + rand(-0.6, 0.6); return; }
    f.x = nx; f.y = ny;
  }

  updateHostile(f, dt) {
    const H = HOSTILE[f.sp];
    f.cd = Math.max(0, f.cd - dt);
    let target = null, td = H.aggro;
    for (const p of this.players.values()) {
      if (p.dead || inHarbor(p.x, p.y, 30)) continue;
      const d = dist(p.x, p.y, f.x, f.y);
      if (d < td) { td = d; target = p; }
    }
    let speed;
    if (target) {
      const want = Math.atan2(target.y - f.y, target.x - f.x);
      const diff = Math.atan2(Math.sin(want - f.a), Math.cos(want - f.a));
      f.a += clamp(diff, -6 * dt, 6 * dt);
      speed = H.speed;
    } else {
      f.wt -= dt;
      if (f.wt <= 0) { f.wt = rand(1.5, 3.5); f.a += rand(-1.5, 1.5); }
      speed = H.speed * 0.4;
    }
    let nx = f.x + Math.cos(f.a) * speed * dt, ny = f.y + Math.sin(f.a) * speed * dt;
    const pad = Math.min(f.sp === 2 ? 30 : H.size, 30);
    if (!inWater(nx, ny, pad * 0.5) || inHarbor(nx, ny, H.size + 40)) {
      // slide along obstacles: try only x, then only y, otherwise turn
      if (inWater(nx, f.y, pad * 0.5) && !inHarbor(nx, f.y, H.size + 40)) ny = f.y;
      else if (inWater(f.x, ny, pad * 0.5) && !inHarbor(f.x, ny, H.size + 40)) nx = f.x;
      else { f.a += Math.PI * 0.5 + rand(-0.5, 0.5); return; }
    }
    if (nx < H.minX) { nx = H.minX; if (!target) f.a = rand(-0.8, 0.8); }
    f.x = nx; f.y = ny;
    if (target && td < H.size + BOAT_R + 4 && f.cd <= 0) {
      f.cd = H.cd;
      this.damage(target, H.dmg, f);
    }
  }

  updateShots(dt) {
    const keep = [];
    outer: for (const s of this.shots) {
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (s.life <= 0 || !inWater(s.x, s.y)) continue;
      for (const f of this.fish.values()) {
        if (f.k !== 1) continue;
        const H = HOSTILE[f.sp];
        if (dist(s.x, s.y, f.x, f.y) < H.size + 6) {
          f.hp -= s.dmg;
          f.dmgBy[s.o] = (f.dmgBy[s.o] || 0) + s.dmg;
          this.emit({ e: 'hit', x: r0(s.x), y: r0(s.y) });
          if (f.hp <= 0) this.killFish(f, s.o);
          continue outer;
        }
      }
      keep.push(s);
    }
    this.shots = keep;
  }

  killFish(f, killerId) {
    const H = HOSTILE[f.sp];
    this.fish.delete(f.id);
    const killer = this.players.get(killerId);
    if (H.boss) {
      let total = 0;
      for (const id in f.dmgBy) if (this.players.has(+id)) total += f.dmgBy[id];
      const rewards = [];
      for (const id in f.dmgBy) {
        const p = this.players.get(+id);
        if (!p || !total) continue;
        const v = Math.max(50, Math.round(H.value * f.dmgBy[id] / total));
        p.coins += v; p.score += v; p.kills++; p.dirty = true;
        rewards.push([p.name, v]);
      }
      this.emit({ e: 'bossdown', r: rewards, x: r0(f.x), y: r0(f.y) });
      this.bossTimer = 300;
      return;
    }
    if (killer) {
      killer.coins += H.value; killer.score += H.value; killer.kills++; killer.dirty = true;
      this.emit({ e: 'kill', id: killer.id, n: killer.name, f: H.name, v: H.value, x: r0(f.x), y: r0(f.y) });
    }
  }

  snapshot() {
    const P = [];
    for (const p of this.players.values()) {
      const L = p.line;
      P.push([p.id, r0(p.x), r0(p.y), r2(p.a), Math.ceil(p.hp), playerStats(p.lv).maxHp, p.dead > 0 ? 1 : 0,
        L ? [r0(L.x), r0(L.y), LINE_STATES.indexOf(L.s), r0(L.tension), r0(L.progress), L.burst] : 0]);
    }
    const F = [];
    let boss = -1;
    for (const f of this.fish.values()) {
      const hp = f.k === 1 ? Math.ceil((f.hp / HOSTILE[f.sp].hp) * 100) : 0;
      if (f.k === 1 && HOSTILE[f.sp].boss) boss = hp;
      F.push([f.id, f.k, f.sp, r0(f.x), r0(f.y), r2(f.a), hp, f.k === 0 && f.state !== 'wander' && f.state !== 'flee' ? 1 : 0]);
    }
    const S = this.shots.map((s) => [r0(s.x), r0(s.y), r2(s.a)]);
    return { t: 's', P, F, S, b: boss };
  }
}
