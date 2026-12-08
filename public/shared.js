// Shared between the Worker (server) and the browser (client).
// Bump this whenever the game changes, so an old page and a new server (or the reverse) notice each other.
export const GAME_VERSION = 4;
export const WORLD = { w: 6400, h: 4000 };

// Seven areas. Every zone is a rectangle; together they cover the whole world.
// water = surface colour, hostile = how many enemies may crowd around one player there.
export const ZONES = [
  { name: 'Shallows', x0: 0, x1: 1400, y0: 0, y1: 4000, water: '#5cc4c0', hostile: 0, tag: 'Safe waters' },
  { name: 'Open Water', x0: 1400, x1: 2800, y0: 0, y1: 4000, water: '#2b8fb3', hostile: 4, tag: 'Piranha packs roam here' },
  { name: 'Coral Reef', x0: 2800, x1: 4400, y0: 0, y1: 2000, water: '#1fb2c4', hostile: 5, tag: 'Beware the barracuda' },
  { name: 'Murky Marsh', x0: 2800, x1: 4400, y0: 2000, y1: 4000, water: '#4d6a47', hostile: 5, tag: 'Something lurks in the reeds' },
  { name: 'Frozen Fjord', x0: 4400, x1: 6400, y0: 0, y1: 1300, water: '#5b8db5', hostile: 5, tag: 'Cold water, big fish' },
  { name: 'The Deep', x0: 4400, x1: 6400, y0: 1300, y1: 2700, water: '#123a6b', hostile: 6, tag: 'Home of the Leviathan' },
  { name: 'Volcanic Rift', x0: 4400, x1: 6400, y0: 2700, y1: 4000, water: '#2b1b33', hostile: 7, tag: 'The most dangerous water' },
];
export function zoneAt(x, y) {
  for (let i = 0; i < ZONES.length; i++) {
    const Z = ZONES[i];
    if (x >= Z.x0 && x < Z.x1 && y >= Z.y0 && y < Z.y1) return i;
  }
  return x < 1400 ? 0 : x < 2800 ? 1 : 5;
}

// Safe spots with a shop. The first one is the main harbor where everyone starts.
export const HARBORS = [
  { name: 'Harbor', x: 260, y: 2000, r: 180, main: true },
  { name: 'Reef Outpost', x: 2800, y: 2000, r: 140 },
  { name: 'Deep Outpost', x: 4400, y: 2000, r: 140 },
];
export const HARBOR = HARBORS[0];

// Islands come from a seeded generator, so the server and every browser build the same map.
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const seeded = mulberry32;
export const ISLANDS = (() => {
  const rnd = mulberry32(20261208);
  const out = [];
  for (let tries = 0; tries < 4000 && out.length < 46; tries++) {
    const r = 55 + rnd() * 120;
    const x = r + 80 + rnd() * (WORLD.w - 2 * r - 160);
    const y = r + 80 + rnd() * (WORLD.h - 2 * r - 160);
    if (HARBORS.some((h) => Math.hypot(x - h.x, y - h.y) < h.r + r + 160)) continue;
    if (x < 700 && Math.abs(y - HARBOR.y) < 500) continue; // keep the harbor mouth open
    if (out.some((o) => Math.hypot(x - o.x, y - o.y) < o.r + r + 150)) continue;
    out.push({ x: Math.round(x), y: Math.round(y), r: Math.round(r) });
  }
  return out;
})();

export const BOAT_R = 18;
export const TICK_HZ = 30;
export const SNAP_EVERY = 2; // snapshot every N ticks (15 Hz)
export const CAST_RANGE = 320;
export const MAX_LV = 7;
export const VIEW = { w: 1500, h: 1000 }; // half-size of the area each player receives updates for
export const COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac', '#e599f7', '#ced4da'];
export const LINE_STATES = ['fly', 'wait', 'nibble', 'bite', 'reel'];

// Catchable fish. zones = spawn weight in
// [Shallows, Open Water, Coral Reef, Murky Marsh, Frozen Fjord, The Deep, Volcanic Rift].
// pull = how hard it fights, stamina = how long it takes to reel in.
export const FISH = [
  { name: 'Minnow', zones: [10, 2, 0, 1, 0, 0, 0], value: 4, pull: 0.3, stamina: 10, size: 7, color: '#a5d8c7', kg: [0.05, 0.2] },
  { name: 'Bluegill', zones: [7, 2, 0, 2, 0, 0, 0], value: 6, pull: 0.4, stamina: 14, size: 8, color: '#74c0fc', kg: [0.1, 0.6] },
  { name: 'Perch', zones: [7, 4, 0, 1, 0, 0, 0], value: 9, pull: 0.5, stamina: 18, size: 9, color: '#c9e265', kg: [0.2, 1.1] },
  { name: 'Bass', zones: [3, 7, 0, 3, 0, 0, 0], value: 16, pull: 0.75, stamina: 28, size: 11, color: '#7fb069', kg: [0.8, 4] },
  { name: 'Pike', zones: [0, 5, 0, 2, 1, 0, 0], value: 28, pull: 1.0, stamina: 40, size: 14, color: '#a3b18a', kg: [2, 9] },
  { name: 'Salmon', zones: [0, 3, 0, 0, 5, 1, 0], value: 45, pull: 1.15, stamina: 52, size: 14, color: '#ff8c69', kg: [3, 14] },
  { name: 'Clownfish', zones: [0, 0, 8, 0, 0, 0, 0], value: 14, pull: 0.45, stamina: 16, size: 8, color: '#ff922b', kg: [0.1, 0.3] },
  { name: 'Parrotfish', zones: [0, 0, 6, 0, 0, 0, 0], value: 30, pull: 0.85, stamina: 34, size: 12, color: '#63e6be', kg: [1, 6] },
  { name: 'Lionfish', zones: [0, 0, 3, 0, 0, 0, 0], value: 55, pull: 1.1, stamina: 45, size: 12, color: '#e8590c', kg: [0.5, 1.4] },
  { name: 'Mahi-mahi', zones: [0, 1, 3, 0, 0, 1, 0], value: 70, pull: 1.35, stamina: 60, size: 15, color: '#94d82d', kg: [5, 20] },
  { name: 'Catfish', zones: [0, 1, 0, 6, 0, 0, 0], value: 24, pull: 0.9, stamina: 38, size: 13, color: '#8d7b68', kg: [1, 12] },
  { name: 'Gar', zones: [0, 0, 0, 4, 0, 0, 0], value: 42, pull: 1.1, stamina: 48, size: 15, color: '#a9a16b', kg: [3, 18] },
  { name: 'Snakehead', zones: [0, 0, 0, 2, 0, 0, 0], value: 65, pull: 1.3, stamina: 58, size: 14, color: '#5c5f3a', kg: [2, 9] },
  { name: 'Arctic Char', zones: [0, 0, 0, 0, 7, 0, 0], value: 32, pull: 0.9, stamina: 36, size: 12, color: '#ff8787', kg: [1, 7] },
  { name: 'Cod', zones: [0, 0, 0, 0, 6, 1, 0], value: 26, pull: 0.85, stamina: 34, size: 13, color: '#bfae8f', kg: [2, 12] },
  { name: 'Halibut', zones: [0, 0, 0, 0, 3, 1, 0], value: 95, pull: 1.55, stamina: 75, size: 18, color: '#9c8f7a', kg: [10, 120] },
  { name: 'King Crab', zones: [0, 0, 0, 0, 1.5, 0, 0], value: 140, pull: 1.6, stamina: 70, size: 13, color: '#e03131', kg: [2, 8] },
  { name: 'Tuna', zones: [0, 0, 1, 0, 0, 5, 0], value: 80, pull: 1.45, stamina: 70, size: 18, color: '#5c7fa3', kg: [20, 90] },
  { name: 'Swordfish', zones: [0, 0, 0, 0, 0, 2, 0], value: 140, pull: 1.75, stamina: 85, size: 21, color: '#8ecae6', kg: [50, 180] },
  { name: 'Marlin', zones: [0, 0, 0, 0, 0, 1.4, 0], value: 190, pull: 1.95, stamina: 95, size: 23, color: '#3b5bdb', kg: [80, 400] },
  { name: 'Lanternfish', zones: [0, 0, 0, 0, 0, 0, 8], value: 38, pull: 0.8, stamina: 30, size: 9, color: '#ffe066', kg: [0.05, 0.3] },
  { name: 'Fangtooth', zones: [0, 0, 0, 0, 0, 0, 5], value: 80, pull: 1.4, stamina: 60, size: 12, color: '#862e9c', kg: [0.2, 1] },
  { name: 'Gulper Eel', zones: [0, 0, 0, 0, 0, 0, 3], value: 130, pull: 1.7, stamina: 80, size: 17, color: '#495057', kg: [1, 9] },
  { name: 'Oarfish', zones: [0, 0, 0, 0, 0, 0.5, 0.8], value: 320, pull: 2.2, stamina: 110, size: 26, color: '#dee2e6', kg: [40, 270] },
  { name: 'Golden Koi', zones: [0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4], value: 250, pull: 1.3, stamina: 45, size: 12, color: '#ffd700', kg: [1, 6], rare: true },
  { name: 'Ancient Sturgeon', zones: [0, 0, 0, 0.5, 0.5, 0, 0], value: 450, pull: 2.3, stamina: 115, size: 24, color: '#ced4da', kg: [60, 300], rare: true },
  { name: 'Coelacanth', zones: [0, 0, 0, 0, 0, 0.2, 0.6], value: 650, pull: 2.5, stamina: 120, size: 20, color: '#4dabf7', kg: [30, 90], rare: true },
];

// Fish that fight back. zones = where they may swim (and spawn).
// Bosses (boss: true) appear on a timer; mini-bosses also have mini: true.
// ab = special abilities: charge (rush at the target), summon (call minions),
// dive (vanish underwater, then burst up), slam (telegraphed area attack).
export const HOSTILE = [
  { name: 'Piranha', zones: [1, 3], hp: 22, dmg: 6, speed: 165, value: 8, size: 11, color: '#d9480f', cd: 0.7, aggro: 360, pack: 3, shape: 'piranha' },
  { name: 'Barracuda', zones: [2], hp: 34, dmg: 9, speed: 205, value: 14, size: 14, color: '#adb5bd', cd: 0.9, aggro: 400, pack: 2, shape: 'barracuda' },
  { name: 'Electric Eel', zones: [3], hp: 50, dmg: 12, speed: 120, value: 22, size: 16, color: '#fcc419', cd: 1.2, aggro: 330, pack: 1, shape: 'eel' },
  { name: 'Gator', zones: [3], hp: 110, dmg: 16, speed: 115, value: 45, size: 24, color: '#5c7f3a', cd: 1.2, aggro: 380, pack: 1, shape: 'gator' },
  { name: 'Leopard Seal', zones: [4], hp: 85, dmg: 13, speed: 175, value: 36, size: 20, color: '#9aa5b1', cd: 1.0, aggro: 420, pack: 1, shape: 'seal' },
  { name: 'Orca', zones: [4], hp: 160, dmg: 20, speed: 150, value: 70, size: 30, color: '#212529', cd: 1.2, aggro: 460, pack: 1, shape: 'orca' },
  { name: 'Shark', zones: [5], hp: 130, dmg: 18, speed: 125, value: 60, size: 26, color: '#6c7a89', cd: 1.1, aggro: 420, pack: 1, shape: 'shark' },
  { name: 'Giant Squid', zones: [5, 6], hp: 180, dmg: 20, speed: 105, value: 85, size: 28, color: '#c2255c', cd: 1.2, aggro: 400, pack: 1, shape: 'squid' },
  { name: 'Anglerfish', zones: [6], hp: 70, dmg: 15, speed: 140, value: 35, size: 16, color: '#343a40', cd: 1.0, aggro: 380, pack: 2, shape: 'angler' },
  { name: 'Magma Eel', zones: [6], hp: 60, dmg: 14, speed: 155, value: 30, size: 15, color: '#fd7e14', cd: 1.0, aggro: 380, pack: 2, shape: 'eel' },
  // mini-bosses
  { name: 'Old Snapjaw', zones: [1], hp: 650, dmg: 22, speed: 70, value: 350, size: 40, color: '#5c7f3a', cd: 1.2, aggro: 520, shape: 'turtle',
    boss: true, mini: true, ab: [{ k: 'charge', every: 6, dur: 1.1, mult: 3.4 }] },
  { name: 'Reef Tyrant', zones: [2], hp: 800, dmg: 24, speed: 120, value: 450, size: 38, color: '#2f9e44', cd: 1.1, aggro: 540, shape: 'moray',
    boss: true, mini: true, ab: [{ k: 'summon', every: 9, sp: 'Barracuda', n: 3 }] },
  { name: 'Marsh King', zones: [3], hp: 950, dmg: 28, speed: 105, value: 500, size: 42, color: '#3d5a2a', cd: 1.2, aggro: 540, shape: 'gator',
    boss: true, mini: true, ab: [{ k: 'dive', every: 8, dur: 2.2 }] },
  { name: 'Frostfang', zones: [4], hp: 1100, dmg: 30, speed: 150, value: 600, size: 44, color: '#e7f5ff', cd: 1.1, aggro: 580, shape: 'orca',
    boss: true, mini: true, ab: [{ k: 'charge', every: 5, dur: 1.0, mult: 3 }] },
  { name: 'Magma Wyrm', zones: [6], hp: 1400, dmg: 32, speed: 100, value: 750, size: 46, color: '#e8590c', cd: 1.2, aggro: 600, shape: 'wyrm',
    boss: true, mini: true, ab: [{ k: 'slam', every: 7, r: 210, dmg: 30, warn: 1.4 }] },
  // the big one
  { name: 'Leviathan', zones: [5], hp: 3000, dmg: 35, speed: 88, value: 1500, size: 64, color: '#5f3dc4', cd: 1.3, aggro: 650, shape: 'leviathan',
    boss: true, ab: [{ k: 'slam', every: 9, r: 260, dmg: 35, warn: 1.6 }, { k: 'summon', every: 14, sp: 'Shark', n: 2 }] },
];
export const HOSTILE_ID = Object.fromEntries(HOSTILE.map((h, i) => [h.name, i]));

export const UPGRADES = {
  rod: { name: 'Rod', base: 50, desc: 'Reel faster, less line tension, quicker bites' },
  harpoon: { name: 'Harpoon', base: 60, desc: 'More damage, faster reload' },
  hull: { name: 'Hull', base: 70, desc: '+30 max HP' },
  engine: { name: 'Engine', base: 55, desc: 'Sail faster' },
};
export const upgradeCost = (key, lv) => Math.round(UPGRADES[key].base * Math.pow(2.4, lv - 1));

export function playerStats(lv) {
  return {
    maxHp: 100 + 30 * (lv.hull - 1),
    speed: 200 + 30 * (lv.engine - 1),
    reel: 16 + 5 * (lv.rod - 1),
    drag: 1 - 0.06 * (lv.rod - 1), // multiplies how fast tension builds
    biteMul: 1 - 0.1 * (lv.rod - 1),
    hookWindow: 1.0 + 0.12 * (lv.rod - 1),
    harpoonDmg: 14 + 9 * (lv.harpoon - 1),
    harpoonCd: Math.max(0.25, 0.65 - 0.07 * (lv.harpoon - 1)),
  };
}

export const harborAt = (x, y, pad = 0) => HARBORS.find((h) => Math.hypot(x - h.x, y - h.y) < h.r + pad) || null;
export const inHarbor = (x, y, pad = 0) => harborAt(x, y, pad) !== null;
export function nearestHarbor(x, y) {
  let best = HARBOR, bd = Infinity;
  for (const h of HARBORS) { const d = Math.hypot(x - h.x, y - h.y); if (d < bd) { bd = d; best = h; } }
  return best;
}

export function inWater(x, y, pad = 0) {
  if (x < pad || y < pad || x > WORLD.w - pad || y > WORLD.h - pad) return false;
  for (const i of ISLANDS) if (Math.abs(x - i.x) < i.r + pad && Math.hypot(x - i.x, y - i.y) < i.r + pad) return false;
  return true;
}

export function collideBoat(b) {
  const R = BOAT_R;
  if (b.x < R) { b.x = R; b.vx = Math.max(0, b.vx); }
  if (b.y < R) { b.y = R; b.vy = Math.max(0, b.vy); }
  if (b.x > WORLD.w - R) { b.x = WORLD.w - R; b.vx = Math.min(0, b.vx); }
  if (b.y > WORLD.h - R) { b.y = WORLD.h - R; b.vy = Math.min(0, b.vy); }
  for (const i of ISLANDS) {
    if (Math.abs(b.x - i.x) > i.r + R) continue;
    const dx = b.x - i.x, dy = b.y - i.y, d = Math.hypot(dx, dy) || 1, min = i.r + R;
    if (d < min) {
      const nx = dx / d, ny = dy / d;
      b.x = i.x + nx * min; b.y = i.y + ny * min;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; }
    }
  }
}

export function stepBoat(b, mx, my, speed, dt) {
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  const k = 1 - Math.exp(-dt * 4);
  b.vx += (mx * speed - b.vx) * k;
  b.vy += (my * speed - b.vy) * k;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (Math.hypot(b.vx, b.vy) > 15) b.a = Math.atan2(b.vy, b.vx);
  collideBoat(b);
}
