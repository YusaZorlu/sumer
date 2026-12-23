// The production build played by real mouse clicks and typing, in windows that are not 1280x720. It has no
// test hooks, so what happened is read from the page and the server: Cem makes an account by typing (the
// browser does the server's proof of work), taps the language button, plays alone and saves by quitting; Ann
// and Bob meet in Survival 1, and Bob, whose page is reloaded, comes straight back in.
//   python3 server.py --port 8124 --data <empty folder>      (without --test: the proof of work is real)
//   node tools/web/click/play.js [port]
// (Three accounts a run: with the same data folder the server's daily limit for one address soon refuses more.)
const { chromium } = require('../lib.js');
const PORT = process.argv[2] || 8124, BASE = `http://localhost:${PORT}/`, RUN = Math.random().toString(36).slice(2, 6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok, w) => { console.log((ok ? 'PASS: ' : 'FAIL: ') + w); if (!ok) fails++; };
const dir = __dirname + '/play';
require('fs').mkdirSync(dir, { recursive: true });
const until = async (f, ms) => { const t0 = Date.now(); let v; do { v = await f(); if (v) return v; await sleep(300); } while (Date.now() - t0 < ms); return v; };

// Each player in a browser of their own, as on separate computers (one mouse to lock per browser).
async function open(name, W, H, gfx) {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  Object.assign(p, { W, H, name: name + RUN, close: () => browser.close() });
  await p.goto(`${BASE}?gfx=${gfx}`);
  await p.waitForSelector('#acctName', { state: 'visible', timeout: 60000 });
  await sleep(500);
  return p;
}
// Offsets in the title's panel (720 wide), an instant tap: down and up in the same moment.
const tap = async (p, dx, dy) => { await p.mouse.click(p.W / 2 - 360 + dx, (p.H - 530) / 2 + dy); await sleep(1200); };
async function create(p) {
  await tap(p, 465, 136);   // the Create account tab
  for (const [id, text] of [['#acctName', p.name], ['#acctPass', 'secret-one'], ['#acctPass2', 'secret-one']]) {
    await p.click(id);
    await p.keyboard.type(text, { delay: 30 });
  }
  await tap(p, 360, 346);
  const t0 = Date.now();
  const me = await until(() => p.evaluate(() => fetch('/api/me').then(r => r.ok ? r.text() : '')), 40000);
  await sleep(1500);
  return me && me.startsWith(p.name) ? (Date.now() - t0) / 1000 : 0;
}
const players = p => p.evaluate(() => fetch('/api/rooms').then(r => r.text())).then(t => +(t.split('\n').find(l => l.startsWith('survival-1\t')) || '').split('\t')[2]);
const saves = p => p.evaluate(() => fetch('/api/saves').then(r => r.arrayBuffer()).then(b => b.byteLength));
const locked = p => p.evaluate(() => !!document.pointerLockElement);

async function alone() {
  const cem = await open('Cem', 1600, 900, 'classic');
  const strip = () => cem.screenshot({ clip: { x: cem.W / 2 - 340, y: (cem.H - 530) / 2 + 60, width: 680, height: 200 } });
  const english = await strip();
  await tap(cem, 606, 25);
  check(!english.equals(await strip()), 'an instant tap on the language button changes the language');
  await tap(cem, 606, 25);
  const took = await create(cem);
  check(took > 0, `Cem's account made by typing, the proof of work done by the page (${took.toFixed(1)} s)`);
  await tap(cem, 165, 142);   // Sumer Survival
  await sleep(1500);
  const before = await saves(cem);
  await tap(cem, 165, 142);   // Singleplayer
  await sleep(9000);
  await cem.keyboard.press('Enter', { delay: 300 });   // a new player chooses a look first: Done
  await sleep(1500);
  await cem.mouse.click(cem.W / 2, cem.H / 2);
  check(await until(() => locked(cem), 8000), 'in the game alone: a click gives it the mouse');
  await cem.screenshot({ path: dir + '/alone.png' });
  await cem.keyboard.down('w');
  await sleep(3000);
  await cem.keyboard.up('w');
  await cem.screenshot({ path: dir + '/walked.png' });
  await cem.evaluate(() => document.exitPointerLock());
  await sleep(2500);
  await cem.screenshot({ path: dir + '/paused.png' });
  await cem.mouse.click((cem.W - 620) / 2 + 450, (cem.H - 530) / 2 + 494);   // Save & quit
  const after = await until(async () => { const n = await saves(cem); return n > before ? n : 0; }, 20000);
  check(after > before, `Save & quit keeps the game with the account (${before} -> ${after} bytes)`);
  await sleep(1500);
  await cem.screenshot({ path: dir + '/title.png' });
  check(cem.errors.length === 0, `no errors in Cem's page ${cem.errors}`);
  await cem.close();
}

async function together() {
  const [ann, bob] = await Promise.all([open('Ann', 1366, 768, 'classic'), open('Bob', 1920, 1080, 'classic')]);
  check((await Promise.all([create(ann), create(bob)])).every(t => t > 0), 'Ann and Bob make theirs');
  const join = async p => { await tap(p, 165, 142); await sleep(1500); await tap(p, 165, 218); };   // Sumer Survival > Survival 1
  await join(ann);
  check(await until(async () => await players(ann) === 1, 30000), 'Ann is in Survival 1');
  await join(bob);
  check(await until(async () => await players(bob) === 2, 30000), 'Bob joins her there');
  await sleep(3000);
  await bob.screenshot({ path: dir + '/bob.png' });
  await bob.reload();
  await until(async () => await players(ann) === 1, 15000);
  await sleep(6000);
  await join(bob);
  check(await until(async () => await players(bob) === 2, 30000), 'Bob, whose page was reloaded, comes straight back in');
  await sleep(2000);
  await bob.screenshot({ path: dir + '/bob-back.png' });
  check(!ann.errors.length && !bob.errors.length, `no errors in their pages ${ann.errors}${bob.errors}`);
  await ann.close();
  await bob.close();
}

(async () => {
  await Promise.all([alone(), together()]);
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
