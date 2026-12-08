// Durable Object: one instance per room. Holds the live game and every player's WebSocket.
import { Game } from './game.js';
import { TICK_HZ, SNAP_EVERY, COLORS, GAME_VERSION } from '../public/shared.js';

const TOKEN_RE = /^[a-z0-9]{16,40}$/i;
const cleanName = (s) => String(s || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16) || 'Angler';

export class Lake {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.game = new Game();
    this.conns = new Map(); // conn id -> conn
    this.nextId = 1;
    this.loop = null;
    this.tickN = 0;
    this.last = Date.now();
    this.lb = [];
    ctx.blockConcurrencyWhile(async () => {
      this.lb = (await ctx.storage.get('lb')) || [];
    });
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    const conn = { id: this.nextId++, ws: server, joined: false, token: null, rate: 0, rateT: Date.now(), lastChat: 0, needSave: false };
    this.conns.set(conn.id, conn);
    server.addEventListener('message', (ev) => this.onMessage(conn, ev.data).catch((e) => console.error('message', e)));
    const closed = () => this.onClose(conn).catch((e) => console.error('close', e));
    server.addEventListener('close', closed);
    server.addEventListener('error', closed);
    return new Response(null, { status: 101, webSocket: client });
  }

  send(conn, obj) {
    try { conn.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch { /* socket gone */ }
  }

  broadcast(obj) {
    const data = JSON.stringify(obj);
    for (const c of this.conns.values()) if (c.joined) this.send(c, data);
  }

  async onMessage(conn, data) {
    if (typeof data !== 'string' || data.length > 2000) return;
    const now = Date.now();
    if (now - conn.rateT > 1000) { conn.rate = 0; conn.rateT = now; }
    if (++conn.rate > 80) return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (!conn.joined) {
      if (msg.t !== 'join' || !TOKEN_RE.test(String(msg.token || ''))) return;
      if (msg.v !== GAME_VERSION) {
        // Page from a different version of the game: ask it to reload instead of letting it play out of sync.
        // (Pages from before version checks ignore 'outdated', so they also get a chat line.)
        this.send(conn, { t: 'outdated', v: GAME_VERSION });
        this.send(conn, { t: 'chat', n: 'Server', c: 0, m: 'The game was updated. Please refresh the page.' });
        try { conn.ws.close(4001, 'Outdated'); } catch {}
        return;
      }
      if (conn.joining) return;
      conn.joining = true;
      const token = msg.token;
      const name = cleanName(msg.name);
      // Same profile open in another tab: kick the old one and save it first.
      for (const other of this.conns.values()) {
        if (other !== conn && other.joined && other.token === token) {
          other.joined = false;
          this.conns.delete(other.id);
          const op = this.game.removePlayer(other.id);
          if (op) await this.saveProfile(token, op);
          this.send(other, { t: 'kicked', m: 'Opened in another tab.' });
          try { other.ws.close(4000, 'Opened elsewhere'); } catch {}
        }
      }
      const profile = await this.ctx.storage.get('p:' + token);
      if (!this.conns.has(conn.id)) return; // disconnected while loading
      conn.joined = true;
      conn.token = token;
      const p = this.game.addPlayer(conn.id, name, profile);
      p.name = name;
      this.send(conn, { t: 'welcome', id: conn.id, v: GAME_VERSION });
      this.broadcastRoster();
      this.sendLeaderboard();
      this.ensureLoop();
      return;
    }

    if (msg.t === 'chat') {
      const text = String(msg.m || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!text || now - conn.lastChat < 800) return;
      conn.lastChat = now;
      const p = this.game.players.get(conn.id);
      if (p) this.broadcast({ t: 'chat', n: p.name, c: p.color, m: text });
      return;
    }
    if (msg.t === 'ping') return this.send(conn, { t: 'pong', ts: msg.ts });
    this.game.handle(conn.id, msg);
  }

  async onClose(conn) {
    if (!this.conns.has(conn.id)) return;
    this.conns.delete(conn.id);
    if (conn.joined) {
      conn.joined = false;
      const p = this.game.removePlayer(conn.id);
      this.broadcastRoster();
      if (p) await this.saveProfile(conn.token, p);
    }
    if (![...this.conns.values()].some((c) => c.joined)) this.stopLoop();
  }

  broadcastRoster() {
    const list = [];
    for (const p of this.game.players.values()) list.push([p.id, p.name, COLORS[p.color]]);
    this.broadcast({ t: 'roster', list });
  }

  async saveProfile(token, p) {
    if (!token) return;
    await this.ctx.storage.put('p:' + token, this.game.profileOf(p));
    this.lb = this.lb.filter((e) => e.k !== token);
    this.lb.push({ k: token, n: p.name, s: p.score });
    this.lb.sort((a, b) => b.s - a.s);
    this.lb = this.lb.slice(0, 10);
    await this.ctx.storage.put('lb', this.lb);
  }

  sendLeaderboard() {
    const rows = new Map();
    for (const e of this.lb) rows.set(e.k, { n: e.n, s: e.s, on: false });
    for (const c of this.conns.values()) {
      if (!c.joined) continue;
      const p = this.game.players.get(c.id);
      if (p) rows.set(c.token, { n: p.name, s: p.score, on: true });
    }
    const top = [...rows.values()].sort((a, b) => b.s - a.s).slice(0, 8).map((r) => [r.n, r.s, r.on ? 1 : 0]);
    this.broadcast({ t: 'lb', top });
  }

  ensureLoop() {
    if (this.loop) return;
    this.last = Date.now();
    this.loop = setInterval(() => {
      try { this.step(); } catch (e) { console.error('tick', e); }
    }, 1000 / TICK_HZ);
  }

  stopLoop() {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  step() {
    const now = Date.now();
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    const g = this.game;
    g.tick(dt);
    this.tickN++;

    // events
    const global = [];
    for (const ev of g.events) {
      if (ev.to !== undefined) {
        const c = this.conns.get(ev.to);
        if (c && c.joined) { const { to, ...rest } = ev; this.send(c, { t: 'ev', list: [rest] }); }
      } else global.push(ev);
    }
    g.events.length = 0;
    if (global.length) this.broadcast({ t: 'ev', list: global });

    // private stats
    for (const c of this.conns.values()) {
      if (!c.joined) continue;
      const p = g.players.get(c.id);
      if (p && p.dirty) {
        p.dirty = false; c.needSave = true;
        this.send(c, { t: 'me', coins: p.coins, score: p.score, lv: p.lv, best: p.best, catches: p.catches, kills: p.kills });
      }
    }

    if (this.tickN % SNAP_EVERY === 0) {
      for (const c of this.conns.values()) {
        if (c.joined) this.send(c, g.snapshotFor(g.players.get(c.id)));
      }
    }
    if (this.tickN % (TICK_HZ * 2) === 0) this.sendLeaderboard();
    if (this.tickN % (TICK_HZ * 30) === 0) {
      for (const c of this.conns.values()) {
        const p = c.joined && c.needSave && g.players.get(c.id);
        if (p) { c.needSave = false; this.saveProfile(c.token, p).catch((e) => console.error('save', e)); }
      }
    }
  }
}
