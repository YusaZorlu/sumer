// Browser client: menu, HUD, input, music. Drawing lives in art.js, the rules in game.js.
const G = Game, $ = id => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
const { H, GY } = Art;

let state = G.newState(), running = false, lan = false, me = 0, token = null, waiting = false, addrs = [];
let camX = 0, scale = 1, viewW = 0, panelKey = null, hudKey = null, queueKey = null, bannerAge = -1, firstSeen = [];

const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const set = (id, v) => { const e = $(id); if (e.textContent !== String(v)) e.textContent = v; };
// still picture of a unit, drawn by the game's own renderer
function pic(w, ht, k, civ, team) {
  const c = document.createElement('canvas'), d = Math.min(2, devicePixelRatio || 1);
  c.width = w * d; c.height = ht * d; c.style.width = w + 'px'; c.style.height = ht + 'px';
  Art.portrait(c, k, civ, team);
  return c;
}

// ---------- menu / dialogs ----------
function panel(key, build, wide) {
  if (panelKey === key) return;
  panelKey = key;
  $('overlay').hidden = !key;
  if (!key) return;
  const p = $('panel');
  p.className = 'sheet' + (wide ? ' wide' : '');
  p.replaceChildren();
  build(p);
  const first = p.querySelector('button');
  if (first) first.focus();
}
function heading(p, kicker, title, text) {
  p.append(h('p', 'kicker', kicker), h('h1', null, title));
  if (text) p.append(h('p', 'lede', text));
}
function choice(label, sub, fn) {
  const b = h('button', 'choice');
  b.append(h('b', null, label), h('span', null, sub));
  b.onclick = fn;
  return b;
}

// Two players: online at three tables where Sumer's server offers them, or on a local network with this game's
// own server (server.js); on a plain web host only single player. Served as a mode of Sumer (its game one folder
// up), the menu also leads back there.
let lanOk = false, tablesOk = false, inSumer = false;
const remenu = () => { if (panelKey === 'menu') { panelKey = null; menu(); } };
if (location.protocol !== 'file:') {
  fetch('tables').then(r => r.ok, () => false).then(ok => {
    tablesOk = ok; if (ok) remenu();
    else fetch('lan').then(r => r.ok, () => false).then(ok => { lanOk = ok; if (ok) remenu(); });
  });
  fetch('../index.wasm', { method: 'HEAD' }).then(r => r.ok, () => false).then(ok => { inSumer = ok; if (ok) remenu(); });
}
function menu() {
  const saved = readSave();
  panel('menu', p => {
    heading(p, 'From the Bronze Age onward', 'March of Ages', 'Raise an army, outlast your rival, and lead your people from one age into the next.');
    if (saved) p.append(choice('Continue', describeSave(saved), () => startSaved(saved)));
    p.append(choice('Single player', saved ? 'A new game against the computer' : 'Against the computer', pickLevel));
    if (tablesOk) p.append(choice('Two players online', 'Three tables of two: sit down and play whoever joins you', pickTable));
    else if (lanOk || location.protocol === 'file:') p.append(choice('Two players', 'Two devices on the same local network', startLan));
    if (inSumer) p.append(choice('Back to Sumer', 'Return to the Sumer title screen', () => { location.href = '../'; }));
    p.append(h('p', 'fine', 'Backdrops are paintings from The Metropolitan Museum of Art (Open Access) and painted public-domain photographs from NASA and the Library of Congress. Textures from ambientCG. Full list in CREDITS.md.'));
  });
}

// ---------- saving (single player): one slot, kept in this browser ----------
const SAVE_KEY = 'march-of-ages-save';
function readSave() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVE_KEY)), s = d && d.s;
    // a save from an older version may name units or civilizations that no longer exist: ignore it rather than break
    if (s && Array.isArray(s.units) && s.players.every(P => G.AGES[P.age] && G.CIVS[P.civ] && P.queue.every(q => G.UNITS[q.k])) && s.units.every(u => G.UNITS[u.k])) return d;
  } catch (e) { /* storage blocked, or nothing usable saved */ }
  return null;
}
function describeSave(d) {
  const P = d.s.players[0], F = d.s.players[1], m = Math.floor(d.s.t / 60), sec = String(Math.floor(d.s.t % 60)).padStart(2, '0');
  return `${G.AGES[P.age].name}, ${G.CIVS[P.civ].name} against the ${G.CIVS[F.civ].name}${levelName(d.s) && ' (' + levelName(d.s) + ')'} · ${m}:${sec} into the game · saved ${new Date(d.at).toLocaleString()}`;
}
function saveGame(quiet) {
  if (lan || net || !running || state.over >= 0) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ at: Date.now(), cam: camX, s: state })); if (!quiet) toast('Game saved'); }
  catch (e) { if (!quiet) toast('Could not save: this browser is not allowing the game to store data'); }
}
// autosave whenever the page is hidden (tab switched, window minimized, phone locked) or closed
document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(true); else catchUp(RETURN_STEPS); });
addEventListener('pagehide', () => saveGame(true));
function startSaved(d) { if (!musicTimer) toggleMusic(); state = d.s; begin(); camX = d.cam || 0; }
function toast(text, ms = 1800) { const t = h('div', 'sheet toast', text); document.body.append(t); setTimeout(() => t.remove(), ms); }
const ageRef = i => { const n = G.AGES[i].name; return /^The /.test(n) ? 'the' + n.slice(3) : /^Classical/.test(n) ? n : 'the ' + n; };   // "the Iron Age", "the Great War", "Classical Antiquity"
const plural = n => /Infantry$/.test(n) ? n : /man$/.test(n) ? n.replace(/man$/, 'men') : n + 's';   // "Infantrymen", "Regular Infantry", "Acolytes"
const baseName = civ => plural(G.UNITS[G.CIVS[civ].units[0]].name);
const notice = (key, kicker, title, text) => panel(key, p => { heading(p, kicker, title, text); p.append(choice('Back', 'Return to the main menu', () => location.reload())); });

function begin() {
  running = true;
  $('hud').hidden = false;
  set('foeName', lan || net ? 'Opponent' : 'Computer');
  $('myHp').style.background = Art.TEAM[me]; $('foeHp').style.background = Art.TEAM[1 - me];
  camX = me ? G.W : 0;
  bannerAge = -1;
  firstSeen = state.players.map(Q => Q.firstTo);   // only announce bonuses earned from now on
  $('saveBtn').hidden = lan || !!net;   // a two-player game lives on a server or in the host's browser
  panel(null);
}

function pickLevel() {
  panel('level', p => {
    heading(p, 'Single player', 'Choose the difficulty', 'At every level the computer keeps sending part of its gold into battle instead of only saving it.');
    G.LEVELS.forEach((L, i) => p.append(choice(L.name, `It earns ${Math.round(Math.abs(L.earn - 1) * 100)}% ${L.earn < 1 ? 'less' : 'more'} gold than you and spends at least ${Math.round(L.commit * 100)}% of it on attacks`, () => startSingle(i, sandbox()))));
    // sandbox: first and last age, every unit of the age instead of a civilization
    const n = G.AGES.length - 1, box = h('details', 'sandbox'), sum = h('summary', null, 'Sandbox');
    const slider = (label, v) => { const l = h('label', null), out = h('b', null, G.AGES[v].name), r = h('input'); r.type = 'range'; r.min = 0; r.max = n; r.value = v; l.append(h('span', null, label), r, out); r.oninput = () => { out.textContent = G.AGES[+r.value].name; fix(r); }; return [l, r]; };
    const [l1, from] = slider('Start in', 0), [l2, to] = slider('Last age', n);
    const fix = r => { if (+from.value > +to.value) { (r === from ? to : from).value = r.value; l1.lastChild.textContent = G.AGES[+from.value].name; l2.lastChild.textContent = G.AGES[+to.value].name; } };
    const all = h('input'); all.type = 'checkbox'; const l3 = h('label', 'check'); l3.append(all, h('span', null, 'All units of each age (no civilization choice)'));
    box.append(sum, l1, l2, l3);
    sandbox = () => +from.value || +to.value !== n || all.checked ? { start: +from.value, last: +to.value, all: all.checked } : undefined;
    p.querySelector('.choice').before(box);   // set it up before picking the difficulty
    p.append(choice('Back', 'Return to the main menu', menu));
  });
}
let sandbox = () => undefined;
const levelName = s => !lan && !net && G.LEVELS[s.players[1].lvl] ? G.LEVELS[s.players[1].lvl].name : '';   // none in saves from before difficulty levels
function startSingle(lvl, opt) { if (!musicTimer) toggleMusic(); state = G.newState(lvl, opt); begin(); buildUnits(state.players[me].civ); }

function startLan() {
  if (location.protocol === 'file:') return notice('nofile', 'Two players', 'Start the server first', 'Run "node server.js" in the game folder, then open the address it prints.');
  if (!musicTimer) toggleMusic();
  panel('connecting', p => heading(p, 'Two players', 'Connecting…'));
  const es = new EventSource('/events');
  es.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.full) { es.close(); notice('full', 'Two players', 'The match is full', 'Two players are already connected.'); }
    if ('you' in m) { me = m.you; token = m.token; addrs = m.addrs; lan = true; }
    if (m.s) {
      state = m.s; waiting = m.waiting; acc = 0;
      if (!running) begin();
    }
  };
}

function act(c) {
  if (net && net.seat === 1) net.ws.send(JSON.stringify({ c }));   // online guest: the host's browser runs the game
  else if (lan) fetch('/cmd', { method: 'POST', body: JSON.stringify({ token, c }) });
  else if (c.t === 'restart') { state = net ? G.newState() : G.newState(state.players[1].lvl, state.opt); share(); }   // same difficulty
  else G.command(state, me, c);
}

// ---------- two players online: three tables of two on Sumer's server ----------
// The first at a table (seat 0) runs the game in their browser and sends it to the other ten times a second; the
// other (seat 1) sends their orders. The server only passes the messages between the seats and keeps nothing.
let net = null, sharedAt = 0;
const round2 = (k, v) => typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v;   // a smaller message
function share() {
  if (!net || net.seat !== 0 || net.ws.readyState !== 1) return;
  net.ws.send(JSON.stringify({ s: state, waiting }, round2));
  sharedAt = performance.now();
}
function pickTable() {
  panel('tables', p => {
    heading(p, 'Two players online', 'Choose a table', 'Two players a table. Sit at an empty one and the game starts when someone joins you.');
    const list = h('div');
    p.append(list, choice('Back', 'Return to the main menu', menu));
    const draw = seats => list.replaceChildren(...seats.map((n, i) => {
      const b = choice(`Table ${i + 1}`, n === 0 ? 'Empty: sit down and wait for an opponent' : n === 1 ? 'One player waiting: join the game' : 'Full: a game is on', () => joinTable(i + 1));
      b.disabled = n >= 2;
      return b;
    }));
    const poll = () => fetch('tables').then(r => r.json()).then(seats => { if (panelKey === 'tables') { draw(seats); setTimeout(poll, 2000); } }, () => {});
    poll();
  });
}
function joinTable(n) {
  if (!musicTimer) toggleMusic();
  panel('connecting', p => heading(p, 'Two players online', 'Connecting…'));
  const ws = new WebSocket(location.href.replace(/^http/, 'ws').replace(/[?#].*$/, '').replace(/[^/]*$/, '') + 'ws?table=' + n);
  ws.binaryType = 'arraybuffer';
  net = { ws, seat: -1, table: n };
  ws.onmessage = ev => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data));
    if (m.full) { leaveTable(); notice('full', 'Two players online', `Table ${n} is full`, 'Two players are already playing there. Try another table.'); return; }
    if ('seat' in m) {
      net.seat = me = m.seat;
      waiting = true;
      if (m.seat === 0) { state = G.newState(); begin(); }   // the host waits for an opponent
      else lan = true;                                     // the guest waits for the host's game
      return;
    }
    if (m.joined && net.seat === 0) { waiting = false; acc = 0; last = performance.now(); share(); return; }   // an opponent sat down: on with the game
    if (m.left) {
      if (net.seat === 0) { waiting = true; share(); }   // the host keeps the game and waits for someone to take the seat
      else { leaveTable(); notice('left', 'Two players online', 'The other player left', 'The game was running in their browser, so it has ended.'); }
      return;
    }
    if (m.s && net.seat === 1) { state = m.s; waiting = m.waiting; acc = 0; if (!running) begin(); }   // the host's game
    if (m.c && net.seat === 0 && typeof m.c === 'object') {                                            // the guest's order
      if (m.c.t === 'restart') { if (state.over >= 0) act({ t: 'restart' }); }
      else G.command(state, 1, m.c);
    }
  };
  ws.onclose = () => { if (net && net.ws === ws) { net = null; notice('lost', 'Two players online', 'The connection was lost', 'The table could not be reached. Try again from the main menu.'); } };
}
function leaveTable() {
  if (!net) return;
  const ws = net.ws;
  net = null;
  ws.close();
}

// ---------- placeholder music ----------
// Generated in the browser (no audio files, so nothing to license): drone, frame drum
// and a repeating 32-beat plucked phrase in a D double-harmonic scale.
const SCALE = [146.83, 155.56, 185, 196, 220, 233.08, 277.18, 293.66];
const rnd = i => { const x = Math.sin(i * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); };
let audio = null, musicTimer = null, beat = 0;
function tone(freq, t, dur, type, vol) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audio.destination);
  o.onended = () => { o.disconnect(); g.disconnect(); };   // let finished notes go (some browsers hold on to them otherwise)
  o.start(t); o.stop(t + dur);
}
function toggleMusic() {
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  else {
    audio = audio || new AudioContext();
    audio.resume();
    musicTimer = setInterval(() => {
      const t = audio.currentTime + 0.05, i = beat++, j = i % 32;
      if (i % 8 === 0) { tone(73.42, t, 3.6, 'sawtooth', 0.025); tone(110, t, 3.6, 'sine', 0.05); }
      if (i % 4 === 0 || i % 8 === 3) tone(62, t, 0.25, 'sine', 0.25);
      if (rnd(j) > 0.3) tone(SCALE[Math.floor(rnd(j + 0.5) * 8)] * (rnd(j + 0.1) > 0.8 ? 2 : 1), t, 0.9, 'triangle', 0.07);
    }, 400);
  }
  $('musicBtn').setAttribute('aria-pressed', !!musicTimer);
}
$('musicBtn').onclick = toggleMusic;
$('saveBtn').onclick = saveGame;
// Full screen (and landscape lock where the browser allows it) for phones and tablets
const fsBtn = $('fsBtn');
fsBtn.hidden = !(document.fullscreenEnabled && matchMedia('(pointer: coarse)').matches);
fsBtn.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else { await document.documentElement.requestFullscreen(); if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape').catch(() => {}); }
  } catch (e) { /* the browser refused: keep playing in the page */ }
};
document.addEventListener('fullscreenchange', () => fsBtn.setAttribute('aria-pressed', !!document.fullscreenElement));
for (const b of $('speed').children) b.onclick = () => act({ t: 'speed', v: +b.dataset.v });

// ---------- tooltip ----------
function tip(html, x, y) {
  const el = $('tip');
  el.hidden = !html;
  if (!html) return;
  if (el.innerHTML !== html) el.innerHTML = html;
  el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, x - el.offsetWidth / 2)) + 'px';
  el.style.top = Math.max(8, y - el.offsetHeight - 14) + 'px';
}
function unitTip(k, u) {
  const d = G.UNITS[k], ranged = d.range > G.MELEE;
  const pct = v => Math.round(v * 100) + '%';
  if (d.spawns) return `<b>${d.name}</b><i>${d.info}</i><table>${d.spawns.filter((m, i, a) => a.indexOf(m) === i).map(m => { const e = G.UNITS[m]; return `<tr><td>${d.spawns.filter(x => x === m).length} × ${e.name}</td><td>${e.hp} health, ${e.dmg} ${e.range > G.MELEE ? 'ranged, range ' + e.range : 'melee'}</td></tr>`; }).join('')}
    <tr><td>Cost</td><td>${d.cost} gold for ${d.spawns.length === 2 ? 'both' : 'all ' + d.spawns.length} · trains in ${d.train.toFixed(1)}s</td></tr></table>`;
  return `<b>${d.name}</b><i>${d.info}</i><table>
    <tr><td>Health</td><td>${u ? Math.max(0, Math.ceil(u.hp)) + ' / ' : ''}${d.hp}</td></tr>
    <tr><td>Attack</td><td>${d.dmg}${d.volley ? ' + ' + d.volley : ''} ${ranged ? 'ranged' : 'melee'}${d.melee ? ', +' + d.melee + ' melee up close' : ''}, every ${d.rate}s</td></tr>
    <tr><td>Range</td><td>${ranged ? d.range : 'melee'}</td></tr>
    <tr><td>Speed</td><td>${d.charge ? d.charge + ' until the first strike, then ' : ''}${d.speed}</td></tr>
    <tr><td>Armor</td><td>${pct(d.armor.melee)} melee · ${pct(d.armor.ranged)} ranged</td></tr>
    <tr><td>Cost</td><td>${d.cost} gold · trains in ${d.train.toFixed(1)}s</td></tr>
    ${'lgfzdxoyjvwuqBGWARDCUVINKHMPZ'.includes(k[0]) && !G.UNITS[k].structure ? `<tr><td>Training</td><td>${/^(l|d|j|q|W|C|I)_inf$|^(M_con|P_guard|Z_aco)$/.test(k) ? 'The base for its age' : `Scaled from ${'jvwu'.includes(k[0]) ? 'National Infantry' : 'INKH'.includes(k[0]) ? 'Regular Infantry' : 'MPZ'.includes(k[0]) ? { M: 'Security Contractor', P: "People's Guard", Z: 'Acolyte' }[k[0]] : 'qBGWARDCUV'.includes(k[0]) ? 'Infantry' : 'Light Infantry'}`}</td></tr>` : ''}
    ${d.bonus ? `<tr><td>Bonus</td><td>${Object.entries(d.bonus).map(([t, v]) => `+${pct(v)} damage against ${{ cavalry: 'cavalry', chariot: 'chariots', elephant: 'elephants', longrange: 'cannons and long-range shooters', tank: 'tanks', trench: 'trenches', truck: 'trucks and personnel carriers', inf: 'infantry' }[t]}`).join(', ')}</td></tr>` : ''}
    ${d.range > G.MELEE && !d.plane && !d.siege && !d.structure ? `<tr><td>Planes</td><td>${d.noAir ? 'Cannot fire at planes' : d.aa ? 'Anti-air: can hit every aircraft, jets' + (/^[INKHMPZ]_/.test(k) ? ' and combat drones' : '') + ' included' : (d.airMult ? Math.round(d.airMult * 100) + '% damage against planes' : 'Can fire at planes in range') + (/^[CUV]_/.test(k) ? ', but not jets' : /^[INKHMPZ]_/.test(k) ? ', but not jets or combat drones' : '')}</td></tr>` : ''}
    ${d.plane ? `<tr><td>Air</td><td>${d.hover ? 'Levitates: melee troops cannot reach it; shooters, castle towers and aircraft can' : d.jet ? (d.uav ? 'Combat drone' : 'Jet') + ': only anti-air troops, other aircraft and castle towers can hit it' : d.highAlt ? 'Flies too high for ground troops: only planes can hit it' : 'Ranged ground troops, castle towers and planes can hit it'}</td></tr>` : ''}
    ${d.reach ? '<tr><td>Reach</td><td>Long weapon: strikes before other melee units</td></tr>' : ''}
    ${d.pass ? '<tr><td>Note</td><td>Friendly units walk past it</td></tr>' : ''}
    ${d.aura ? `<tr><td>Aura</td><td>+${pct(d.aura.atk)} attack, +${pct(d.aura.move)} speed to ${d.aura.range ? 'every friendly unit within ' + d.aura.range : 'the unit directly in front and behind'}</td></tr>` : ''}
    ${d.insured && !(u && u.copy) ? `<tr><td>Insured</td><td>${pct(d.insured)} of its price comes back when it is destroyed</td></tr>` : ''}
    ${d.lease ? `<tr><td>Lease</td><td>Flies away after ${d.lease}s${u && u.life ? ' (' + Math.max(0, Math.ceil(d.lease - u.life)) + 's left)' : ''}</td></tr>` : ''}
    ${d.replicate ? `<tr><td>Replicates</td><td>After ${d.replicate.every}s out of combat, builds a copy in ${d.replicate.build}s (up to ${d.replicate.max})${u && u.copy ? ' · this one is a copy' : ''}</td></tr>` : ''}
    ${d.collective ? `<tr><td>Collective</td><td>+${pct(d.collective)} damage for each friendly unit close by, up to +25%</td></tr>` : ''}
    ${d.batch ? `<tr><td>Batch</td><td>Click again while one is queued: up to ${d.batch} train together in the time of one</td></tr>` : ''}
    ${d.guard ? `<tr><td>Bodyguard</td><td>Takes ${pct(d.guard)} of the damage aimed at the units right next to it</td></tr>` : ''}
    ${d.faraday ? `<tr><td>Faraday cage</td><td>It and everyone inside take ${pct(d.faraday)} less damage from drones, aircraft and robots</td></tr>` : ''}
    ${d.sync ? `<tr><td>Battery</td><td>Fires ${pct(d.sync)} faster for each other one beside it (up to three)</td></tr>` : ''}
    ${d.zeal ? '<tr><td>Zeal</td><td>Trains in half the time; the enemy castle hits it 50% harder</td></tr>' : ''}
    ${d.rage ? `<tr><td>Rage</td><td>Up to double damage as it loses health${u ? ' (now +' + pct(1 - Math.max(0, u.hp) / d.hp) + ')' : ''}</td></tr>` : ''}
    ${d.blast ? `<tr><td>Blast</td><td>Explodes for ${d.blast.dmg} damage when killed</td></tr>` : ''}
    ${d.once ? '<tr><td>Kamikaze</td><td>Blows up with its first strike</td></tr>' : ''}
    ${d.avenge ? `<tr><td>Avenge</td><td>+${pct(d.avenge)} attack to the ${d.name} directly behind when this one dies${u && u.av ? ' (now +' + pct(u.av) + ')' : ''}</td></tr>` : ''}
    ${u && u.sick > 0 ? `<tr><td>Status</td><td>Sick (${G.AGES[u.sk].cal.name})</td></tr>` : ''}
    ${u && u.b ? '<tr><td>Status</td><td>Boosted by a neighbour</td></tr>' : ''}</table>`;
}
let tipTimer = 0;
function hoverTip(el, html) { // html is a function so the text is current when shown
  const show = () => { const r = el.getBoundingClientRect(); tip(html(), r.left + r.width / 2, r.top); };
  // mouse hover and keyboard focus only: touch fires focus and compatibility mouse events that would fight the tap handling below
  el.onpointerenter = e => { if (e.pointerType === 'mouse') show(); };
  el.onpointerleave = e => { if (e.pointerType === 'mouse') tip(null); };
  let byFocus = false;
  el.onfocus = () => { byFocus = el.matches(':focus-visible'); if (byFocus) show(); };
  el.onblur = () => { if (byFocus) tip(null); byFocus = false; };
  // touch: press and hold shows the card's details instead of pressing the button
  let hold = 0, held = false;
  el.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    held = false;
    hold = setTimeout(() => { held = true; show(); clearTimeout(tipTimer); tipTimer = setTimeout(() => tip(null), 3500); }, 450);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => clearTimeout(hold));
  el.addEventListener('click', e => { if (held) { held = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  el.oncontextmenu = e => e.preventDefault();
}
hoverTip($('calBtn'), () => {
  const P = state.players[me], c = G.AGES[P.age].cal;
  return `<b>${c.name}</b><i>${c.info}</i><table>
    <tr><td>Damage</td><td>${G.calDamage(P.age)} over ${c.dur}s, ignores armor</td></tr>
    ${c.slow ? `<tr><td>Also</td><td>Speed reduced to ${c.slow * 100}%</td></tr>` : ''}
    ${c.weak ? `<tr><td>Also</td><td>Attack reduced to ${c.weak * 100}%</td></tr>` : ''}
    <tr><td>Charge</td><td>Fills as you lose units: ${G.calNeed(P.age)} gold worth for the first use in an age, +${Math.round(G.CAL_RISE * 100)}% of that for each further use${P.calUses ? ` (used ${P.calUses}× this age)` : ''}</td></tr></table>`;
});

// ---------- HUD ----------
function buildUnits(civ) {
  $('units').classList.toggle('many', G.CIVS[civ].units.length >= 8);   // eight units: slimmer buttons so the bar keeps to one row
  $('units').replaceChildren(...G.CIVS[civ].units.map((k, i) => {
    const d = G.UNITS[k], b = h('button', 'unit sheet'), cost = h('span', 'cost');
    cost.append(h('i', 'coin'), d.cost, h('em', null, d.train.toFixed(1) + 's'));
    b.append(pic(114, 66, k, civ, me), h('span', 'no', i + 1), h('b', null, d.name), cost);
    b.onclick = () => act({ t: 'train', k });
    hoverTip(b, () => unitTip(k));
    return b;
  }));
}
function bigButton(id, label, title, status, fill) {
  const html = `<small>${label}</small><b>${title}</b><span>${status}</span><i class="fill" style="width:${Math.round(fill * 100)}%"></i>`;
  if ($(id).innerHTML !== html) $(id).innerHTML = html;
}

function ageUp() {
  const P = state.players[me], next = G.nextAge(state, P);
  if (!next) return;
  if (next.civs.length === 1 || state.opt && state.opt.all) return act({ t: 'age', civ: next.civs[0] });
  panel('civ', p => {
    const bases = [...new Set(next.civs.map(baseName))], factions = next.civs.every(c => G.CIVS[c].units.every(k => next.civs.filter(o => G.CIVS[o].units.includes(k)).length === 1));
    heading(p, 'Advance to the', next.name, factions ? 'Choose the faction you will lead. No two factions share a unit.' : 'Choose the civilization you will lead. Units marked in red are its own; the others are shared.');
    const first = state.players[1 - me].age <= P.age ? ` Get there before your rival and two free ${bases.length === 1 ? bases[0] : 'base units of your faction'} join your army.` : '';
    p.append(h('p', 'note', `Every unit of this age trains ${Math.round((1 - G.AGE_TRAIN) * 100)}% faster than the last age's.` + first + (next.note ? ' ' + next.note : '')));
    const row = h('div', 'civs');
    for (const id of next.civs) {
      const civ = G.CIVS[id], card = h('button', 'civ'), line = h('div', 'lineup');
      civ.units.forEach(k => { const f = h('figure', next.civs.every(o => G.CIVS[o].units.includes(k)) ? '' : 'own'); f.append(pic(72, 58, k, id, me), h('figcaption', null, G.UNITS[k].name)); line.append(f); });
      card.append(h('b', null, civ.name), h('span', null, civ.blurb), line);
      card.onclick = () => { act({ t: 'age', civ: id }); panel(null); };
      row.append(card);
    }
    p.append(row, choice('Not yet', 'Stay in ' + ageRef(P.age) + ' for now', () => panel(null)));
  }, true);
}
$('ageBtn').onclick = ageUp;
$('calBtn').onclick = () => act({ t: 'calamity' });
$('repBtn').onclick = () => act({ t: 'repair' });
hoverTip($('repBtn'), () => `<b>Repair the castle</b><i>Masons and timber at a steep price.</i><table>
  <tr><td>Restores</td><td>${Math.round(G.REPAIR * 100)}% of the castle's health</td></tr>
  <tr><td>Cost</td><td>${G.repairCost(state, me)} gold: ${Math.round(G.REPAIR_PRICE * 100)}% of ${G.nextAge(state, state.players[me]) ? "the next age's full price" : 'what another age would cost'}</td></tr></table>`);

function updateHud() {
  const P = state.players[me], F = state.players[1 - me], next = G.nextAge(state, P), cal = G.AGES[P.age].cal;
  if (hudKey !== P.civ + me) { hudKey = P.civ + me; buildUnits(P.civ); }
  set('myCiv', G.CIVS[P.civ].name); set('foeCiv', G.CIVS[F.civ].name);
  $('myHp').style.width = 100 * P.hp / P.max + '%'; $('foeHp').style.width = 100 * F.hp / F.max + '%';
  set('myHpNum', `${Math.ceil(P.hp)} / ${P.max}`); set('foeHpNum', `${Math.ceil(F.hp)} / ${F.max}`);
  set('age', G.AGES[P.age].name); set('gold', Math.floor(P.gold));
  set('income', `+${(2 * Math.pow(G.BOOST, P.age)).toFixed(1)} a second`);
  for (const b of $('speed').children) { const on = String(+b.dataset.v === state.speed); if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); }   // only touch the page when it changes

  const full = P.queue.length >= G.QUEUE_MAX;
  const last = P.queue[P.queue.length - 1];
  [...$('units').children].forEach((b, i) => {
    const k = G.CIVS[P.civ].units[i], d = G.UNITS[k], stack = d.batch && last && last.k === k && (last.n || 1) < d.batch;
    b.disabled = (full && !stack) || P.gold < d.cost;
  });
  const qk = P.queue.map(q => q.k + (q.n || '')).join();
  if (qk !== queueKey) {
    queueKey = qk;
    $('queue').replaceChildren(...P.queue.map(q => { const s = h('span', 'chip sheet'); s.title = G.UNITS[q.k].name + (q.n > 1 ? ' × ' + q.n : ''); s.append(pic(34, 32, q.k, P.civ, me)); if (q.n > 1) s.append(h('b', 'stack', '×' + q.n)); s.append(h('i')); return s; }));
  }
  if (P.queue[0]) $('queue').firstChild.lastChild.style.height = 100 * (1 - P.queue[0].left / G.UNITS[P.queue[0].k].train) + '%';

  const need = Math.round(G.calNeed(P.age) * (1 + G.CAL_RISE * (P.calUses || 0)));   // the charge this use needs
  bigButton('calBtn', 'Calamity · Q', cal.name, P.cal > 0 ? `${Math.ceil(P.cal)} more gold of losses` : 'Ready to unleash', 1 - Math.min(1, P.cal / need));
  $('calBtn').disabled = P.cal > 0;
  const rep = G.repairCost(state, me);
  bigButton('repBtn', 'Repair · R', `+${Math.round(G.REPAIR * 100)}% castle`, `<i class="coin"></i>${rep} gold`, Math.min(1, P.gold / rep));
  $('repBtn').disabled = P.gold < rep || P.hp >= P.max;
  $('ageBtn').hidden = !next;
  if (next) {
    const price = G.ageCost(state, me), off = price < next.cost;
    bigButton('ageBtn', 'Advance to', next.name, `<i class="coin"></i>${price} gold${off ? ` <s>${next.cost}</s> catch-up` : ''}`, Math.min(1, P.gold / price));
    $('ageBtn').disabled = P.gold < price;
  }

  // the first to reach an age gets two free base units: say so
  state.players.forEach((Q, i) => {
    if (Q.firstTo === firstSeen[i]) return;
    firstSeen[i] = Q.firstTo;
    toast(i === me ? `First to ${ageRef(Q.firstTo)}: two free ${baseName(Q.civ)} join your army` : `${lan || net ? 'Your opponent' : 'The computer'} reached ${ageRef(Q.firstTo)} first: two free ${baseName(Q.civ)} for them`, 3500);
  });

  // title card the first time either side reaches a new age (the backdrop changes with it)
  const top = Math.max(P.age, F.age);
  if (top !== bannerAge) {
    bannerAge = top;
    const b = $('banner');
    b.children[0].textContent = top ? 'A new age' : 'The march begins';
    b.children[1].textContent = G.AGES[top].name;
    b.children[2].textContent = Art.BACKDROPS[Math.min(top, Art.BACKDROPS.length - 1)].credit;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }
}

// ---------- input ----------
const keys = new Set();
addEventListener('keydown', e => {
  keys.add(e.key);
  if (!running) return;
  const k = G.CIVS[state.players[me].civ].units[e.key - 1];
  if (e.key >= '1' && e.key <= '9' && k) act({ t: 'train', k });
  if (e.key === 'q') act({ t: 'calamity' });
  if (e.key === 'r') act({ t: 'repair' });
  if (e.key === 's') saveGame();
});
addEventListener('keyup', e => keys.delete(e.key));
// Canvas pixels per CSS pixel. Capped at 2: phones with 3x screens would otherwise draw 2.25x the pixels for no visible gain.
// res: on a machine that can't keep up (frames slower than about 22 per second for 2 s) the field is drawn at 70%
// resolution, which roughly halves the drawing work; full resolution returns after 8 s of smooth frames.
let res = 1, avgDt = 16, slowFor = 0, fastFor = 0;
const DPR = () => Math.min(2, devicePixelRatio || 1) * res;
function adapt(dt) {
  avgDt += (dt - avgDt) * 0.05;
  if (res === 1) { slowFor = avgDt > 45 ? slowFor + dt : 0; if (slowFor > 2000) { res = 0.7; slowFor = 0; resize(); } }
  else { fastFor = avgDt < 20 ? fastFor + dt : 0; if (fastFor > 8000) { res = 1; fastFor = 0; resize(); } }
}
let dragX = null, downX = 0, downY = 0;
const unitAt = (cx, cy) => {
  const x = camX + cx * DPR() / scale, y = cy * DPR() / scale;
  if (!running) return null;
  const air = Math.abs(y - (GY + Art.ALT - 8)) < 24, ground = y > GY - 95 && y < GY + 20;   // planes fly in their own lane
  const hover = y > GY + Art.HOVER - 75 && y < GY + Art.HOVER + 8;                          // levitating units float in between
  return state.units.find(u => { const d = G.UNITS[u.k]; return (d.hover ? hover : d.plane ? air : ground) && Math.abs(u.x - x) < d.w / 2 + 3; });
};
cv.onpointerdown = e => { dragX = downX = e.clientX; downY = e.clientY; cv.setPointerCapture(e.pointerId); tip(null); };
cv.onpointermove = e => {
  if (dragX !== null) { camX -= (e.clientX - dragX) * DPR() / scale; dragX = e.clientX; return; }
  if (e.pointerType === 'touch') return;
  const u = unitAt(e.clientX, e.clientY);                 // hovering a unit on the field shows its stats
  tip(u ? unitTip(u.k, u) : null, e.clientX, e.clientY - 30);
};
cv.onpointerup = e => {
  dragX = null;
  // touch: a tap (not a drag) on a unit shows its stats for a moment
  if (e.pointerType === 'touch' && Math.hypot(e.clientX - downX, e.clientY - downY) < 10) {
    const u = unitAt(e.clientX, e.clientY);
    tip(u ? unitTip(u.k, u) : null, e.clientX, e.clientY - 30);
    clearTimeout(tipTimer); tipTimer = setTimeout(() => tip(null), 3000);
  }
};
cv.onpointercancel = () => { dragX = null; };
cv.onpointerleave = e => { if (e.pointerType !== 'touch') tip(null); };   // a lifted finger also 'leaves': keep the tapped unit's details
cv.onwheel = e => { camX += e.deltaX + e.deltaY; };

function resize() {
  cv.width = Math.round(innerWidth * DPR());
  cv.height = Math.round(innerHeight * DPR());
  scale = cv.height / H;
  viewW = cv.width / scale;
}
addEventListener('resize', resize);
resize();

// ---------- main loop ----------
let last = performance.now(), acc = 0;
const MAX_STEPS = 8;
let errors = 0;
function frame(now) {
  requestAnimationFrame(frame);
  try { tick(now); } catch (e) {
    // one bad frame must not freeze the game: log it, reset the canvas and carry on
    if (errors++ < 5) console.error('March of Ages: skipped a frame after an error. Please report this:', e);
    if (!window.lastGameError) {   // say so on screen too, so it can be reported
      const box = h('div', 'sheet errbox', 'Something went wrong: ' + (e && e.message || e) + (e && e.stack ? ' (' + String(e.stack).split('\n').slice(1, 3).map(x => x.trim()).join(' ') + ')' : '') + '. Please send this message; the game will try to carry on.');
      box.onclick = () => box.remove(); document.body.append(box);
    }
    window.lastGameError = e;
    if (ctx.reset) ctx.reset();
  }
}
// ---------- the game goes on in a background tab ----------
// Browsers stop drawing frames while the tab is hidden. A timer, which they still run (about once a second, once
// a minute after a while), advances the game by the time that has passed, and so does coming back to the tab.
// Single player only: a two-player game is played on the server anyway.
// The most one catch-up runs: in the background (unseen) over three minutes of play at 1x; on coming back, where it
// holds the page, under a minute, about half a second even in a big battle.
const BACKGROUND_STEPS = 6000, RETURN_STEPS = 1500;
let savedAway = 0;
function catchUp(most = BACKGROUND_STEPS) {
  const now = performance.now();
  if (running && !lan && !waiting && state.over < 0) {
    let n = 0;
    for (acc += (now - last) * state.speed; acc >= G.DT * 1000 && n < most; acc -= G.DT * 1000, n++) { if (!net) G.ai(state, 1); G.step(state); }
    if (n >= most) acc = 0;
    share();
    if (document.hidden && now - savedAway > 30000) { savedAway = now; saveGame(true); }   // in case the browser closes the tab
  }
  last = now;
}
setInterval(() => { if (document.hidden) catchUp(); }, 1000);

function tick(now) {
  if (document.hidden) return;   // the timer above plays on while the tab is hidden
  const dt = Math.min(now - last, 250);
  last = now;
  if (running && !document.hidden) adapt(dt);
  const pan = (keys.has('ArrowRight') || keys.has('d') ? 1 : 0) - (keys.has('ArrowLeft') || keys.has('a') ? 1 : 0);
  camX += pan * dt * 0.9;
  if (running) {
    if (!waiting) {
      // In LAN mode (and for an online guest) this only smooths motion between snapshots. At most MAX_STEPS per frame:
      // on a machine that can't keep up at 2x/3x the game runs slower instead of piling up work until the page freezes.
      let n = 0;
      for (acc += dt * state.speed; acc >= G.DT * 1000 && n < MAX_STEPS; acc -= G.DT * 1000, n++) {
        if (!lan && !net) G.ai(state, 1);
        G.step(state);
      }
      if (n >= MAX_STEPS) acc = 0;
      if (net && now - sharedAt > 100) share();   // the online host sends the game ten times a second
    }
    updateHud();
    if (state.over >= 0) {
      const won = state.over === me;
      panel('end', p => {
        heading(p, 'The match is over', won ? 'Victory' : 'Defeat', won ? 'The enemy stronghold has fallen.' : 'Your stronghold has fallen.');
        p.append(choice('Play again', 'Start over from the Bronze Age' + (levelName(state) && ' on ' + levelName(state)), () => act({ t: 'restart' })), choice('Main menu', 'Choose another mode', () => location.reload()));
      });
    } else if (net && waiting) {
      panel('wait', p => { heading(p, 'Two players online', `Waiting at table ${net.table}`, 'The game starts when someone joins you at this table.'); p.append(choice('Leave the table', 'Back to the main menu', () => { leaveTable(); location.reload(); })); });
    } else if (lan && waiting) {
      panel('wait', p => { heading(p, 'Two players', 'Waiting for player two', 'On the other device, open:'); p.append(h('p', 'mono', addrs.join('\n') || location.origin)); });
    } else if (panelKey === 'end' || panelKey === 'wait') panel(null);
  }
  camX = viewW >= G.W ? (G.W - viewW) / 2 : Math.max(-30, Math.min(G.W - viewW + 30, camX));   // a little margin behind each castle
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  Art.frame(ctx, state, camX, viewW, scale, dt / 1000);
}
menu();
requestAnimationFrame(frame);
