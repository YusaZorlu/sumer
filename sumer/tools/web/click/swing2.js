// With the club in hand: a quick tap that takes the mouse back must not swing; quick taps while
// playing must. The browser is kept from handing the mouse back until the tap (headless Chromium
// would otherwise hand it over at once). Test build on port 8123.
const { RUN, launch, open, waitFor, sleep } = require('../lib.js');
const PORT = process.argv[2] || 8123, W = 800, H = 450;
(async () => {
  const browser = await launch();
  const p = await open(browser, 'Swing' + RUN, 'about:blank', false, { viewport: { width: W, height: H } });
  p.on('console', m => { if (m.text().startsWith('EV')) console.log(m.text()); });
  await p.addInitScript(() => {
    const t0 = performance.now();
    const log = s => console.log(`EV ${(performance.now() - t0).toFixed(0)} ${s}`);
    document.addEventListener('pointerlockchange', () => log('pointerlockchange locked=' + !!document.pointerLockElement));
    window.addEventListener('mousedown', () => log('mousedown'), true);
  });
  await p.goto(`http://localhost:${PORT}/?auto=solo&gfx=classic`);
  await waitFor(p, 'playing alone', i => i.lobby === 0 && i.day > 0, 60000);
  await sleep(2000);
  const info = () => p.evaluate(() => { const i = JSON.parse(Module.ccall('TestInfo', 'string', [], [])); return { panel: i.panel, captured: i.captured, swing: i.cool, equip: i.equip }; });
  // Before each tap: the last swing's cooldown has run out, so any cooldown seen after the tap is a new swing.
  const settle = async () => { const t0 = Date.now(); while (Date.now() - t0 < 8000 && (await info()).swing > 0) await sleep(50); };
  const watch = async ms => { let most = 0; const t0 = Date.now(); while (Date.now() - t0 < ms) { most = Math.max(most, (await info()).swing); await sleep(25); } return most; };
  const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
  console.log('frames a second:', fps);
  await p.keyboard.press('2');
  await sleep(800);
  console.log('club in hand:', JSON.stringify(await info()));

  // The first click only gives the game the mouse.
  await p.mouse.click(W / 2, H / 2);
  await sleep(1500);
  const inPlay = [];
  for (let k = 0; k < 3; k++) {
    await settle();
    await p.mouse.click(W / 2, H / 2);
    inPlay.push(await watch(1500));
  }
  console.log('quick taps while playing, longest swing after each:', inPlay.join(', '));

  await p.evaluate(() => { Module.canvas.requestPointerLock = function () {}; document.exitPointerLock(); });
  await sleep(1000);
  console.log('mouse let go:', JSON.stringify(await info()));
  await p.keyboard.press('Escape');
  await sleep(1000);
  console.log('resumed, waiting for a click:', JSON.stringify(await info()));
  await settle();
  console.log('before the tap:', JSON.stringify(await info()));
  await p.evaluate(() => { delete Module.canvas.requestPointerLock; });
  await p.mouse.click(W / 2, H / 2);
  const onCapture = await watch(1500);
  console.log('after the tap that takes the mouse back:', JSON.stringify(await info()), 'longest swing', onCapture);
  await settle();
  await p.mouse.click(W / 2, H / 2);
  const after = await watch(1500);
  console.log('the next quick tap: longest swing', after);
  const ok = inPlay.every(s => s > 0) && onCapture === 0 && after > 0;
  console.log(ok ? 'PASS' : 'FAIL');
  await browser.close();
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
