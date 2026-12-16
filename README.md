# Reel Rumble

A multiplayer fishing game where the fish fight back. It runs entirely on Cloudflare: a Worker serves the game, and a Durable Object runs each room in real time over WebSockets.

## Deploy

You need Node.js 18 or newer and a Cloudflare account. The Workers Free plan is enough, because the game uses SQLite-backed Durable Objects.

```bash
npm install
npx wrangler login      # opens the browser once
npx wrangler deploy
```

Wrangler prints your URL, for example `https://reel-rumble.<you>.workers.dev`. Share that link and everyone who opens it lands on the same lake.

- **Private rooms:** add `?room=anything` to the link, or type a room name on the start screen. Each room is its own lake with its own leaderboard.
- **Custom domain:** in the Cloudflare dashboard, open Workers & Pages → reel-rumble → Settings → Domains & Routes.
- **Test locally:** run `npx wrangler dev`, then open http://localhost:8787 in two tabs.

## 3D version

Open `/3d` (for example `https://reel-rumble.<you>.workers.dev/3d/`) for **Reel Rumble 3D**. It's the same game and the same lake, so 3D and 2D players see each other, fish together and share accounts, rooms and leaderboards. Controls are the same; scroll to zoom. Each start screen links to the other version.

The 3D view uses [Three.js](https://threejs.org) (MIT licence), bundled in `public/3d/three.min.js`. Everything except drawing (networking, input, HUD, prediction) comes from the 2D client in `public/game.js`, which exposes a few hooks for other renderers.

## How to play

| | Desktop | Phone |
|---|---|---|
| Sail | WASD / arrows | Left joystick |
| Cast, hook, reel | Click or Space (hold to reel) | 🎣 (hold to reel) |
| Harpoon | Right-click or F, aimed at the cursor | 🔱 (aims at the nearest enemy) |
| Shop (harbor or outpost) | E | 🛒 |
| Reel in the line | Q | 🎣 while waiting |
| Chat | Enter | Chat box |

- **Fishing:** cast near the fish shadows. When the **!** appears, hook quickly, then hold to reel. Ease off when the fish is **thrashing** or the tension bar turns red. The line only snaps if it stays at full tension, and the fish slips back only a little while you wait. Fish tire as you reel them in, so the end of the fight is easier than the start. Every fish can be landed with the starting rod; a better rod makes big fish much quicker.
- **Map:** the lake is 6400 × 4000 with seven areas, each with its own fish, enemies and mini-boss:

  | Area | Highlights | Enemies | Mini-boss |
  |---|---|---|---|
  | Shallows | Minnow, Bluegill, Perch | none (safe) | none |
  | Open Water | Bass, Pike, Salmon | Piranha packs | **Old Snapjaw** (charges) |
  | Coral Reef | Clownfish, Parrotfish, Lionfish, Mahi-mahi | Barracuda | **Reef Tyrant** (summons barracuda) |
  | Murky Marsh | Catfish, Gar, Snakehead | Piranha, Electric Eel, Gator | **Marsh King** (dives, then bursts up) |
  | Frozen Fjord | Arctic Char, Cod, Halibut, King Crab | Leopard Seal, Orca | **Frostfang** (charges) |
  | The Deep | Tuna, Swordfish, Marlin, Oarfish | Shark, Giant Squid | **Leviathan** (the big boss: slams and summons sharks) |
  | Volcanic Rift | Lanternfish, Fangtooth, Gulper Eel, Coelacanth | Anglerfish, Magma Eel, Giant Squid | **Magma Wyrm** (telegraphed area slam) |

  Rare glowing fish: Golden Koi (anywhere), Ancient Sturgeon (Marsh, Fjord) and Coelacanth (Deep, Rift).
- **Bosses:** mini-bosses appear every few minutes in their area and the Leviathan every five. Everyone who damages a boss shares its reward. Get out of the red circle before a slam lands.
- **Outposts:** besides the main harbor there are two outposts on the way out (Reef Outpost and Deep Outpost). They're safe, heal you and have the full shop. If you sink, you respawn at the nearest one and lose 10% of your coins.
- **Danger:** enemies stay in their own areas, so sailing back into safer water shakes them off. You heal in harbors and outposts, where no fish can follow.
- **Upgrades:** buy Rod, Harpoon, Hull and Engine upgrades at any shop, up to level 7 each.
- **Saving:** progress is saved per browser and per room. Coins, upgrades and best catch are kept when you come back.

## Files

```
wrangler.toml        Cloudflare config (assets + Durable Object)
src/index.js         Worker entry: /ws → room Durable Object, everything else → static files
src/lake.js          Durable Object: sockets, 30 Hz game loop, saving, leaderboard
src/game.js          The game simulation (fish AI, fishing, combat, spawning)
public/shared.js     Shared constants: fish list, upgrades, map, boat physics
public/index.html    Page + HUD
public/style.css     Styling
public/game.js       Client: input, prediction, 2D rendering (+ hooks for the 3D view)
public/3d/           Reel Rumble 3D: index.html, game3d.js (Three.js renderer), three.min.js
```

## Tuning

Most of the balance lives in `public/shared.js`: the zones, outposts, fish values and spawn weights per zone, enemies and bosses (HP, damage, abilities), upgrade prices and stats. Islands come from a seeded generator there, so change the seed for a different map. Add a fish by adding a line to `FISH` and it spawns, renders and can be caught automatically. Boss timers (`BOSS_FIRST`, `BOSS_RESPAWN`) and the reeling formulas are in `src/game.js`.

## Costs

The Durable Object only runs while someone is connected and stops its loop when the room empties. A few friends playing casually fit comfortably within the free tier. If the game gets popular, check the Durable Objects usage page in your dashboard.
