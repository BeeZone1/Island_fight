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
| WASD: run, Shift: sprint, Space: jump | Mouse or WASD: aim (sensitivity in the Esc menu) |
| Mouse: camera | Hold LMB: charge (power goes up and down), release: fire |
| E: get on the cannon (in the centre of the island) | RMB: scope, E: get off |

G: ghost mode (fly freely around the map, your body stays where it is) · M: mute music · Esc: menu · Tab: help.

## Playing on a phone (iPhone and Android)

Phones play in the same rooms as PCs. Landscape only (in portrait the game asks you to rotate).
- Left side of the screen: joystick (push it to the edge to sprint). Right side: swipe to turn the camera, or to aim when at the cannon.
- Buttons: ⤒ jump · 🎯 get on the cannon / ⬇ get off · hold ОГОНЬ (fire) to charge, release to shoot · 🔭 scope · 👻 ghost mode (⤒/⤓ up and down) · 🎵 music · ☰ menu.
- Graphics are set automatically (low on phones, medium on tablets) and can be changed in the main menu.
- For full screen, choose "Add to Home Screen" in the browser menu. On iPhone this is the only way to hide the address bar.
- Touch mode can be forced with `?touch=1` in the address (or turned off with `?touch=0`).

## Rules

- 2 or 3 players per room. With 2, press "Начать бой" (Start battle) and the third island stays empty; with 3, the battle starts on its own.
- The cannon fires only in an arc: the barrel can't go below 30°, so no direct fire.
- Day and night alternate every minute (shared by all players in the match). At night there are stars, a moon and dim light.
- 100 HP and 3 lives each. Respawn after 4 s with brief invulnerability. The last player alive wins.
- An explosion damages players within its radius; damage falls off with distance. Lead your target: there is no landing indicator, so watch the shells (the mini-map shows them too).
- Explosions dig large holes, and holes below sea level fill with water. Only about 9 m around the cannon is indestructible. Deep water costs 25 HP and returns you to land.
- Crates hold 9 kinds of upgrades: cluster bomb, homing missile, mega bomb, triple shot, rapid fire, sniper shell, bouncer, napalm, digger.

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

## Music

Background music is the "Pirate Music Pack" (6 tracks, licensed for use in the game). Tracks play in random order: the shuffle is remembered between page reloads, every track plays once per round, and the same track never plays twice in a row. The finished mp3s are in `client/music/` (~15 MB) and are committed, so a hosted copy (e.g. on Render) plays them too. The raw unpacked pack (`Music/`, 2 GB) is not committed; `tools/build-music.sh` rebuilds the mp3s from `Music/<Track>/` folders (needs ffmpeg). The cannon shot sound is `client/sounds/kurlik.mp3`.

## Deploying (Render and similar)

Start command `npm start`, build command `npm install`, Node 20+. The server listens on the `PORT` that the host provides, and WebSocket works over wss automatically. Everything the game needs (models, music, sounds) is in git. The browser only starts the music after the first tap/click ("Играть"), which is a browser rule.

## Tests

```bash
npm test                  # simulation (aiming, damage, respawn, full bot match) + WebSocket integration
node test/screenshot.js   # screenshots in headless Chrome -> /tmp/islandfight-shots
DUMMIES=1 CLOSEUPS=1 node test/screenshot.js   # passive players instead of bots + close-ups
```
