# 🏝️ Island Fight

3D browser game for 3 players over the network. Each player runs around their own island, dodges incoming shells and fires a giant cannon at the other players. Glowing crates with temporary weapons appear on the islands.

## Running

```bash
npm install
npm start
```

Open http://localhost:3000, enter a name and press "Играть" (Play). The server prints the room code and the local network address (`http://192.168.x.x:3000`). Friends open that address and enter the same room code, or use the "скопировать ссылку" (copy link) button. Missing players can be filled with bots ("+ Добавить бота"). The match starts automatically once there are 3 players.

## Controls

| On foot | At the cannon |
|---|---|
| WASD: run, Shift: sprint, Space: jump | Mouse or WASD: aim |
| Mouse: camera | Hold LMB: charge (power goes up and down), release: fire |
| E: get on the cannon (in the centre of the island) | RMB: scope, E: get off |

## Rules

- 100 HP and 3 lives each. Respawn after 4 s with brief invulnerability. The last player alive wins.
- An explosion damages players within its radius; damage falls off with distance and knocks you back. Lead your target: a shell flies for 3–6 s.
- About 1.6 s before an enemy shell lands, a **red circle** appears at the landing spot, plus a whistle and a "БЕГИ!" (run!) warning.
- Deep water costs 25 HP and returns you to the island.
- Every 12–20 s a crate appears on each island (3 shots / 30 s):
  - **Кассетная бомба** (cluster bomb): splits into 7 bomblets in the air
  - **Самонаводящаяся ракета** (homing missile): steers toward the nearest enemy and stops steering near the end of its flight, so it can still be dodged
  - **Мега-бомба** (mega bomb): 20 m radius, slow
  - **Тройной залп** (triple shot): a fan of 3 cannonballs

## Structure

- `server/index.js`: HTTP static files + WebSocket, rooms, lobby, 30 Hz loop
- `server/game.js`: authoritative simulation (shells, damage, pickups, respawn, victory)
- `server/bot.js`: AI bot
- `shared/`: constants, terrain, ballistics (shared by server and client)
- `client/`: Three.js rendering, input, interpolation, effects, HUD, WebAudio sound

## 3D models

The game uses models from free packs under the **CC0** licence (public domain):
- [Quaternius — Pirate Kit](https://quaternius.com/packs/piratekit.html): pirate characters with animations, palms, rocks, chest, cannonballs, bombs, ships, pier.
- [Quaternius — Stylized Nature MegaKit](https://quaternius.itch.io/stylized-nature-megakit): bushes, ferns, flowers, grass.

Only the models the game needs (about 13 MB, ~3–4 MB after gzip) live in `client/models/`. The full packs go in `assets/`, which is not committed. To rebuild `client/models/` from them, run `tools/build-assets.sh` (macOS, uses `sips` to shrink textures to 512 px).

The character is chosen in the menu or lobby: Captain Barbarossa, Anne, Henry, Mako, Sharky, Skeleton.

## Tests

```bash
npm test                  # simulation (aiming, damage, respawn, full bot match) + WebSocket integration
node test/screenshot.js   # screenshots in headless Chrome -> /tmp/islandfight-shots
DUMMIES=1 CLOSEUPS=1 node test/screenshot.js   # passive players instead of bots + close-ups
```
