// LAN server: serves the game and runs the 2-player match. No dependencies.
// Server -> browser: Server-Sent Events. Browser -> server: POST /cmd.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const G = require('./public/game.js');

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain' };
// written for old Node versions too (no Array.flat / crypto.randomUUID before Node 11 / 14.17)
const addrs = [].concat(...Object.values(os.networkInterfaces()))
  .filter(a => a.family === 'IPv4' && !a.internal).map(a => `http://${a.address}:${PORT}`);

// shortcut: one match per server, start a second server on another PORT for more
let state = G.newState();
const seats = [null, null]; // seats[p] = { res, token }
const both = () => seats[0] && seats[1];
const send = (res, o) => res.write(`data: ${JSON.stringify(o)}\n\n`);

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/lan') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"lan":true}'); }   // the page asks: is two-player possible here?
  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const p = seats.findIndex(x => !x);
    if (p < 0) { send(res, { full: true }); return res.end(); }
    const seat = seats[p] = { res, token: crypto.randomBytes(16).toString('hex') };
    if (both()) state = G.newState(); // fresh match whenever the second seat fills
    send(res, { you: p, token: seat.token, addrs });
    req.on('close', () => { if (seats[p] === seat) seats[p] = null; });
    res.on('error', () => { if (seats[p] === seat) seats[p] = null; });   // a dropped connection must not take the server down
    return;
  }

  if (url.pathname === '/cmd' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      try {
        const m = JSON.parse(body), p = seats.findIndex(x => x && x.token === m.token);
        if (p >= 0 && both() && m.c) {
          if (m.c.t === 'restart') { if (state.over >= 0) state = G.newState(); }
          else G.command(state, p, m.c);
        }
      } catch { /* malformed command: ignore */ }
      res.end();
    });
    return;
  }

  const file = path.join(PUBLIC, path.normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => {
  console.log(`March of Ages running.\n  This computer: http://localhost:${PORT}`);
  addrs.forEach(a => console.log(`  Other devices on your network: ${a}`));
});

let last = Date.now(), acc = 0, ticks = 0;
setInterval(() => {
  const now = Date.now();
  acc = Math.min(acc + (now - last) * state.speed, 250);
  last = now;
  for (; acc >= G.DT * 1000; acc -= G.DT * 1000) {
    try {
      if (both()) G.step(state);
      if (++ticks % 3 === 0) seats.forEach(x => x && send(x.res, { s: state, waiting: !both() }));
    } catch (e) { console.error('Skipped a game tick after an error:', e); }   // keep the match alive, but log it
  }
}, 15);
