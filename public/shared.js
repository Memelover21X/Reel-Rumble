// Shared between the Worker (server) and the browser (client).
export const WORLD = { w: 2400, h: 1600 };
export const HARBOR = { x: 230, y: 800, r: 170 };
export const ISLANDS = [
  { x: 960, y: 470, r: 115 },
  { x: 1520, y: 1130, r: 140 },
  { x: 1880, y: 420, r: 95 },
  { x: 1080, y: 1260, r: 80 },
  { x: 2150, y: 1000, r: 110 },
];
export const ZONES = [
  { name: 'Shallows', x0: 0, x1: 800 },
  { name: 'Open Water', x0: 800, x1: 1600 },
  { name: 'The Deep', x0: 1600, x1: 2400 },
];
export const zoneAt = (x) => (x < 800 ? 0 : x < 1600 ? 1 : 2);

export const BOAT_R = 18;
export const TICK_HZ = 30;
export const SNAP_EVERY = 2; // snapshot every N ticks (15 Hz)
export const CAST_RANGE = 320;
export const MAX_LV = 5;
export const COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac', '#e599f7', '#ced4da'];
export const LINE_STATES = ['fly', 'wait', 'nibble', 'bite', 'reel'];

// Catchable fish. zones = spawn weight in [Shallows, Open Water, Deep].
export const FISH = [
  { name: 'Minnow', zones: [10, 2, 0], value: 4, pull: 0.3, stamina: 10, size: 7, color: '#a5d8c7', kg: [0.05, 0.2] },
  { name: 'Perch', zones: [7, 4, 0], value: 9, pull: 0.5, stamina: 18, size: 9, color: '#c9e265', kg: [0.2, 1.1] },
  { name: 'Bass', zones: [3, 7, 1], value: 16, pull: 0.75, stamina: 28, size: 11, color: '#7fb069', kg: [0.8, 4] },
  { name: 'Pike', zones: [0, 5, 2], value: 28, pull: 1.0, stamina: 40, size: 14, color: '#a3b18a', kg: [2, 9] },
  { name: 'Salmon', zones: [0, 3, 5], value: 45, pull: 1.15, stamina: 52, size: 14, color: '#ff8c69', kg: [3, 14] },
  { name: 'Tuna', zones: [0, 0, 5], value: 75, pull: 1.45, stamina: 70, size: 18, color: '#5c7fa3', kg: [20, 90] },
  { name: 'Swordfish', zones: [0, 0, 2], value: 130, pull: 1.75, stamina: 85, size: 21, color: '#8ecae6', kg: [50, 180] },
  { name: 'Golden Koi', zones: [0.4, 0.4, 0.4], value: 250, pull: 1.3, stamina: 45, size: 12, color: '#ffd700', kg: [1, 6], rare: true },
];

// Fish that fight back.
export const HOSTILE = [
  { name: 'Piranha', hp: 22, dmg: 6, speed: 165, value: 8, size: 11, color: '#d9480f', cd: 0.7, aggro: 360, minX: 720 },
  { name: 'Shark', hp: 130, dmg: 18, speed: 125, value: 60, size: 26, color: '#6c7a89', cd: 1.1, aggro: 420, minX: 1450 },
  { name: 'Leviathan', hp: 2600, dmg: 35, speed: 88, value: 1500, size: 64, color: '#5f3dc4', cd: 1.3, aggro: 650, minX: 1500, boss: true },
];

export const UPGRADES = {
  rod: { name: 'Rod', base: 50, desc: 'Reel faster, quicker bites, longer hook window' },
  harpoon: { name: 'Harpoon', base: 60, desc: 'More damage, faster reload' },
  hull: { name: 'Hull', base: 70, desc: '+30 max HP' },
  engine: { name: 'Engine', base: 55, desc: 'Sail faster' },
};
export const upgradeCost = (key, lv) => Math.round(UPGRADES[key].base * Math.pow(2.4, lv - 1));

export function playerStats(lv) {
  return {
    maxHp: 100 + 30 * (lv.hull - 1),
    speed: 180 + 28 * (lv.engine - 1),
    reel: 16 + 5 * (lv.rod - 1),
    biteMul: 1 - 0.12 * (lv.rod - 1),
    hookWindow: 1.0 + 0.12 * (lv.rod - 1),
    harpoonDmg: 14 + 9 * (lv.harpoon - 1),
    harpoonCd: Math.max(0.28, 0.65 - 0.08 * (lv.harpoon - 1)),
  };
}

export const inHarbor = (x, y, pad = 0) => Math.hypot(x - HARBOR.x, y - HARBOR.y) < HARBOR.r + pad;

export function inWater(x, y, pad = 0) {
  if (x < pad || y < pad || x > WORLD.w - pad || y > WORLD.h - pad) return false;
  for (const i of ISLANDS) if (Math.hypot(x - i.x, y - i.y) < i.r + pad) return false;
  return true;
}

export function collideBoat(b) {
  const R = BOAT_R;
  if (b.x < R) { b.x = R; b.vx = Math.max(0, b.vx); }
  if (b.y < R) { b.y = R; b.vy = Math.max(0, b.vy); }
  if (b.x > WORLD.w - R) { b.x = WORLD.w - R; b.vx = Math.min(0, b.vx); }
  if (b.y > WORLD.h - R) { b.y = WORLD.h - R; b.vy = Math.min(0, b.vy); }
  for (const i of ISLANDS) {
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
