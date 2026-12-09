# March of Ages

A 2D lane-battle strategy game for the browser: raise an army, outlast your rival, and lead your people from the
Bronze Age through twelve ages to the near future. Single player against the computer (four difficulty levels and
a sandbox to start in any age), or two players: online on Sumer's server, or on a local network.

## Play

- **As part of Sumer:** `python3 server.py` in `../sumer` serves this game at `/march-of-ages/`; the Sumer title has a
  button for it. **Two players online** there offers three tables of two seats: the first to sit down waits, and the
  game starts when someone joins. The game runs in the first player's browser, which sends it to the other ten times
  a second; the server only passes messages between the two seats and keeps nothing (no accounts, no results). If
  the second player leaves, the first waits for someone to take the seat; if the first leaves, the game ends.
- **On its own, with two players:** `node server.js` here (Node.js 10 or newer), then open the address it prints on
  both devices (same network) and choose **Two players**. `PORT=9000 node server.js` picks another port.
- **Anywhere else:** `public/` is plain static files; any web host serves the single-player game.

Saves are kept in the browser (the game also saves itself when the tab is hidden or closed).

## Work on it

| What | Command |
|---|---|
| Rules and computer-player checks | `node test.js` |
| Repaint the backdrops, textures and fonts (Python 3, Pillow, fontTools) | `python3 tools/assets.py` |

`public/game.js` holds every rule and the computer player (deterministic, shared by the browser and `server.js`),
`public/art.js` draws everything on a canvas, `public/main.js` is the page: menus, HUD, input, saving.
`CREDITS.md` lists where every picture, texture and font comes from (all public domain, CC0 or the SIL Open Font
License).
