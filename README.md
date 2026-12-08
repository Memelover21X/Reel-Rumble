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

## How to play

| | Desktop | Phone |
|---|---|---|
| Sail | WASD / arrows | Left joystick |
| Cast, hook, reel | Click or Space (hold to reel) | 🎣 (hold to reel) |
| Harpoon | Right-click or F, aimed at the cursor | 🔱 (aims at the nearest enemy) |
| Shop (in the harbor) | E | 🛒 |
| Reel in the line | Q | 🎣 while waiting |
| Chat | Enter | Chat box |

- **Fishing:** cast near the fish shadows. When the **!** appears, hook quickly, then hold to reel. Let go when the tension bar turns red or the fish is thrashing, or the line snaps. If you let go for too long, the fish escapes.
- **Zones:** the Shallows are safe, with cheap fish. Open Water has better fish and piranha packs. The Deep has tuna, swordfish, sharks and the **Leviathan** boss, which surfaces every few minutes. Everyone who damages the Leviathan gets a share of $1,500.
- **Danger:** hostile fish ram your boat. If you sink, you respawn at the harbor and lose 10% of your coins. You heal in the harbor, where no fish can follow.
- **Upgrades:** buy Rod, Harpoon, Hull and Engine upgrades at the harbor shop, up to level 5 each.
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
public/game.js       Client: input, prediction, rendering
```

## Tuning

Most of the balance lives in `public/shared.js`: fish values, rarity per zone, enemy HP and damage, upgrade prices, and map layout. Add a fish by adding a line to `FISH`, and it spawns, renders and can be caught automatically. The Leviathan's timer (`bossTimer`) is in `src/game.js`.

## Costs

The Durable Object only runs while someone is connected and stops its loop when the room empties. A few friends playing casually fit comfortably within the free tier. If the game gets popular, check the Durable Objects usage page in your dashboard.
