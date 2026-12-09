// Self-check: node test.js
const assert = require('assert');
const G = require('./public/game.js');

// 2x cost -> 1.5x training time
assert(Math.abs(G.tt(60) / G.tt(30) - 1.5) < 0.01);
// vassal: cheaper than armored infantry, trains twice as long
assert(G.UNITS.h_vassal.cost < G.UNITS.i_armored.cost);
assert(Math.abs(G.UNITS.h_vassal.train - 2 * G.UNITS.i_armored.train) < 0.02);
// every civ has 5 known units
for (const c of Object.values(G.CIVS).filter(c => !c.all)) assert(c.units.length >= 5 && c.units.length <= 8 && c.units.every(k => G.UNITS[k]));

// commands are validated
let s = G.newState();
G.command(s, 0, { t: 'train', k: 'h_chariot' });   // wrong civ
G.command(s, 0, { t: 'train', k: '__proto__' });
G.command(s, 0, { t: 'age', civ: 'egypt' });        // can't afford
G.command(s, 5, { t: 'train', k: 's_light' });      // no such player
assert(s.players[0].queue.length === 0 && s.players[0].age === 0 && s.players[0].gold === 300 && G.START_GOLD === 300);

// rushing the age-up with zero spending takes 1 minute (300 starting gold, 420 for the Iron Age)
for (let i = 0; i < 60 * 30 - 30; i++) G.step(s);
assert(s.players[0].gold < G.AGES[1].cost);
for (let i = 0; i < 60; i++) G.step(s);
G.command(s, 0, { t: 'age', civ: 'egypt' });
assert(s.players[0].age === 1 && s.players[0].civ === 'egypt');

// kill reward is 1.1x cost; units never pass through each other
s = G.newState();
G.command(s, 0, { t: 'train', k: 's_light' });
G.command(s, 1, { t: 'train', k: 's_light' });
G.command(s, 1, { t: 'train', k: 's_light' });
let paid = false;
for (let i = 0; i < 60 * 30 && !paid; i++) {
  const g = s.players[1].gold;
  G.step(s);
  const a = s.units.filter(u => u.p === 0).map(u => u.x), b = s.units.filter(u => u.p === 1).map(u => u.x);
  assert(!a.length || !b.length || Math.max(...a) < Math.min(...b), 'units crossed');
  if (s.players[1].gold - g > 5) { assert(Math.round(s.players[1].gold - g) === Math.round(30 * G.KILL_PAY)); paid = true; }
}
assert(paid, 'no kill happened');

// calamity: sickens enemies only, then goes on cooldown; speed is validated
s = G.newState();
s.units.push({ id: 1, p: 1, k: 's_archer', x: 1000, hp: 55, cd: 0, tx: 0 }, { id: 2, p: 0, k: 's_light', x: 300, hp: 60, cd: 0, tx: 0 });
G.command(s, 0, { t: 'calamity' });
assert(!s.units[0].sick, 'calamity must not be ready at the start');
s.players[0].cal = 0;
G.command(s, 0, { t: 'calamity' });
assert(s.units[0].sick > 0 && !s.units[1].sick && s.players[0].cal === Math.round(G.calNeed(0) * 1.25));
for (let i = 0; i < 6 * 30; i++) G.step(s);
assert(!s.units.some(u => u.p === 1), 'fever should kill a bronze archer');
assert(s.players[1].cal === G.calNeed(0) - G.UNITS.s_archer.cost, 'losing a unit charges the calamity');
G.command(s, 0, { t: 'speed', v: 9 }); assert(s.speed === 1);
G.command(s, 0, { t: 'speed', v: 3 }); assert(s.speed === 3);

// a lone ranged unit walks right up to the enemy castle; an aura boosts its neighbour
s = G.newState();
s.units.push({ id: 1, p: 0, k: 's_archer', x: 1500, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 20 * 30; i++) G.step(s);
assert(G.BASE_X[1] - G.BASE_W / 2 - s.units[0].x < 50 && s.players[1].hp < 1200, 'archer should close in on the castle');
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'a_aux', x: 500, hp: 177, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'a_inf', x: 530, hp: 106, cd: 0, tx: 0 }, { id: 3, p: 0, k: 'a_inf', x: 900, hp: 106, cd: 0, tx: 0 });
G.step(s);
assert(s.units[1].b === 1 && s.units[2].b === 0);

// Viking charges until his first strike; a fallen Immortal empowers the Immortal behind him
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'b_viking', x: 900, hp: 235, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'm_inf', x: 1000, hp: 1e6, cd: 0, tx: 0 });
G.step(s);
assert(Math.abs(s.units[0].x - 900 - G.UNITS.b_viking.charge * G.DT) < 1e-6);
for (let i = 0; i < 90; i++) G.step(s);
assert(s.units[0].hit === 1);
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'p_immortal', x: 900, hp: 1, cd: 5, tx: 0 }, { id: 2, p: 0, k: 'p_immortal', x: 860, hp: 376, cd: 5, tx: 0 }, { id: 3, p: 1, k: 'm_inf', x: 925, hp: 1e6, cd: 0, tx: 0 });
G.step(s);
assert(s.units.find(u => u.id === 2).av === 0.15);

// siege engines (foundation for later ages): hit the castle from afar, ignore units
G.UNITS.t_siege = { ...G.UNITS.m_archer, range: 800, siege: 1 };
s = G.newState();
s.units.push({ id: 1, p: 0, k: 't_siege', x: 900, hp: 1e6, cd: 0, tx: 0, still: 9 }, { id: 2, p: 1, k: 'm_inf', x: 1500, hp: 141, cd: 99, tx: 0 });
for (let i = 0; i < 20 * 30; i++) G.step(s);
assert(s.players[1].hp < 1200 && s.units[1].hp === 141 && s.units[0].x < 1100, 'siege should shell the castle only, from range');
delete G.UNITS.t_siege;

// the AI still advances when a player keeps it under constant pressure
s = G.newState();
for (let i = 0; i < 12 * 60 * 30 && s.over < 0 && s.players[1].age < 1; i++) {
  s.players[0].gold = 500;
  G.command(s, 0, { t: 'train', k: 's_light' });
  G.ai(s, 1); G.step(s);
}
console.log(`pressured AI: age ${s.players[1].age} at ${(s.t / 60).toFixed(1)} min`);
assert(s.players[1].age === 1 || s.over === 0, 'AI was kept in the Bronze Age');

// Late Middle Ages: Light Infantry keeps a fixed training time, the rest scale from it
assert(Math.abs(G.UNITS.l_inf.train - G.LIGHT_TRAIN * Math.pow(G.AGE_TRAIN, 4)) < 0.01 && G.UNITS.l_inf.cost > G.UNITS.m_inf.cost);
// every age trains 5% faster than the one before; Bronze Age is untouched
assert(Math.abs(G.UNITS.d_inf.train / G.UNITS.l_inf.train - G.AGE_TRAIN) < 0.01 && G.UNITS.s_light.train === 3);
assert(Math.abs(G.UNITS.l_armored.train / G.UNITS.l_inf.train - Math.pow(140 / 86, Math.log2(1.5))) < 0.01);
// lancer lands the first blow on melee
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'g_lancer', x: 900, hp: 300, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'l_inf', x: 1100, hp: 188, cd: 0, tx: 0 });
for (let i = 0; i < 90 && s.units[1].hp === 188; i++) G.step(s);
assert(s.units[1].hp < 188 && s.units[0].hp === 300, 'lancer should strike first');
// jaguar kills charge the calamity
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'z_jaguar', x: 900, hp: 300, cd: 0, tx: 0 }, { id: 2, p: 1, k: 's_light', x: 940, hp: 1, cd: 9, tx: 0 });
const cal0 = s.players[0].cal;
for (let i = 0; i < 60 && s.units.length > 1; i++) G.step(s);
assert(s.players[0].cal === cal0 - 30 * 0.5, 'sacrifice should charge the calamity');
// horse archer falls back toward its tower when melee closes in and the way back is clear
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'g_harcher', x: 1000, hp: 1e6, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'l_inf', x: 1060, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 4 * 30; i++) G.step(s);
assert(s.units[0].x < 900, 'horse archer should retreat');
// ...which keeps it away from foot soldiers, but other horsemen are faster: they catch it and win one on one
for (const [k, caught] of [['g_lancer', true], ['f_knight', true], ['o_sipahi', true], ['l_inf', false], ['z_jaguar', false]]) {
  s = G.newState(); s.players.forEach(P => { P.age = 4; });
  s.units.push({ id: 1, p: 0, k: 'g_harcher', x: 1000, hp: G.UNITS.g_harcher.hp, cd: 0, tx: 0 }, { id: 2, p: 1, k, x: 1200, hp: G.UNITS[k].hp, cd: 0, tx: 0 });
  for (let i = 0; i < 30 * 30 && s.units.length === 2; i++) G.step(s);
  assert(s.units.length === 1 && (s.units[0].k === k) === caught, `${k} against a horse archer: ${s.units.map(u => u.k)}`);
}
// onager shells the castle from mid-field and ignores units
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'l_onager', x: 1000, hp: 70, cd: 0, tx: 0 });
for (let i = 0; i < 12 * 30; i++) G.step(s);
assert(s.players[1].hp <= 1200 - 2 * 330 && s.units[0].x < 1100, 'onager should bombard from range');

// Age of Discovery: siege cannon has 1.5x the onager's damage per second
assert(Math.abs(G.UNITS.d_cannon.dmg / G.UNITS.d_cannon.rate / (G.UNITS.l_onager.dmg / G.UNITS.l_onager.rate) - 1.5) < 0.01);
// tribute soldiers: one queue entry becomes two infantry and a gunner
s = G.newState();
s.players[0].civ = 'ming'; s.players[0].gold = 1000;
G.command(s, 0, { t: 'train', k: 'y_tribute' });
G.command(s, 0, { t: 'train', k: 'y_tinf' }); // members can't be trained on their own
for (let i = 0; i < 20 * 30; i++) G.step(s);
assert(s.units.map(u => u.k).sort().join() === 'y_tgun,y_tinf,y_tinf', 'tribute should field three men');
// friends walk past a small cannon; pikes hit cavalry twice as hard
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'y_cannon', x: 500, hp: 80, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'd_inf', x: 440, hp: 250, cd: 0, tx: 0 });
for (let i = 0; i < 3 * 30; i++) G.step(s);
assert(s.units[1].x > 520, 'infantry should pass the small cannon');
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'x_pike', x: 900, hp: 1e6, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'o_sipahi', x: 950, hp: 1e6, cd: 9, tx: 0 }, { id: 3, p: 1, k: 'd_inf', x: 1300, hp: 1e6, cd: 9, tx: 0 });
for (let i = 0; i < 40 && s.units[1].hp === 1e6; i++) G.step(s);
assert(1e6 - s.units[1].hp === 140, 'pike should deal double damage to cavalry');

// catch-up: advancing is 30% cheaper while the rival is already an age ahead
s = G.newState();
s.players[1].age = 1;
s.players[0].gold = 300;
G.command(s, 0, { t: 'age', civ: 'egypt' });
assert(s.players[0].age === 1 && Math.round(s.players[0].gold) === 300 - 294, 'catch-up discount');
assert(G.ageCost(s, 1) === G.AGES[2].cost, 'no discount for the leader');

// Industrial Age: National Infantry is the base (no ranged penalty); artillery fires faster than the siege cannon for the same damage
assert(Math.abs(G.UNITS.j_inf.train / G.UNITS.d_inf.train - G.AGE_TRAIN * G.AGES[6].trainMult) < 0.01);
assert(G.UNITS.j_artillery.dmg === G.UNITS.d_cannon.dmg && G.UNITS.j_artillery.rate < G.UNITS.d_cannon.rate && G.UNITS.j_artillery.speed > G.UNITS.d_cannon.speed);
assert(G.UNITS.v_mitr.dmg / G.UNITS.v_mitr.rate > G.UNITS.j_inf.dmg / G.UNITS.j_inf.rate && !G.UNITS.j_cannon.siege);

// repair: 20% of max health for 50% of the next age's full price, never above max
s = G.newState();
s.players[0].hp = 500; s.players[0].gold = 1000;
G.command(s, 0, { t: 'repair' });
assert(s.players[0].hp === 740 && s.players[0].gold === 1000 - Math.round(0.5 * 420));
s.players[0].hp = 1100; G.command(s, 0, { t: 'repair' });
assert(s.players[0].hp === 1200, 'repair is capped at max health');
// plague: each use in an age needs 25% more losses; the count resets on age-up
s = G.newState();
s.players[0].cal = 0; G.command(s, 0, { t: 'calamity' }); assert(s.players[0].cal === Math.round(G.calNeed(0) * 1.25));
s.players[0].cal = 0; G.command(s, 0, { t: 'calamity' }); assert(s.players[0].cal === Math.round(G.calNeed(0) * 1.5));
s.players[0].gold = 1000; G.command(s, 0, { t: 'age', civ: 'egypt' }); s.players[0].cal = 0; G.command(s, 0, { t: 'calamity' });
assert(s.players[0].cal === Math.round(G.calNeed(1) * 1.25));
// siege engines ignore enemy siege engines, set up for a second before firing, and then let friends walk past
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'j_artillery', x: 1000, hp: 168, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'l_onager', x: 1300, hp: 84, cd: 9, tx: 0 }, { id: 3, p: 0, k: 'j_inf', x: 900, hp: 1e6, cd: 0, tx: 0 });
G.UNITS.l_onager.speed = 0;
for (let i = 0; i < 20; i++) G.step(s);
assert(s.players[1].hp === 1200, 'no shot before setting up');
for (let i = 0; i < 90; i++) G.step(s);
G.UNITS.l_onager.speed = 30;
assert(s.units.some(u => u.k === 'l_onager') && s.players[1].hp < 1200, 'shells the castle, not the enemy onager');
assert(s.units.find(u => u.k === 'j_inf').x > 1000, 'infantry walks past the set-up gun');
// officer aura reaches units well beyond its direct neighbours
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'j_officer', x: 500, hp: 420, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'j_inf', x: 450, hp: 306, cd: 0, tx: 0 }, { id: 3, p: 0, k: 'j_inf', x: 400, hp: 306, cd: 0, tx: 0 }, { id: 4, p: 0, k: 'j_inf', x: 350, hp: 306, cd: 0, tx: 0 });
G.step(s);
assert(s.units.filter(u => u.k === 'j_inf').every(u => u.b === 1), 'officer should boost all three riflemen');

// The Great War: planes fly past ground units; scout planes can't be shot from the ground; disease spares planes
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'q_scout', x: 1100, hp: 300, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'G_flame', x: 1120, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 2 * 30; i++) G.step(s);
const sc = s.units.find(u => u.k === 'q_scout');
assert(sc.hp === 300, 'melee troops must not reach a scout plane');
s.units.push({ id: 3, p: 1, k: 'q_inf', x: 1180, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 2 * 30; i++) G.step(s);
assert(sc.hp < 300, 'riflemen should shoot at the scout plane');
s.players[1].cal = 0; G.command(s, 1, { t: 'calamity' }); assert(!sc.sick, 'disease spares planes');
// engineers dig a trench when the enemy first comes within range; riflemen in it take less gunfire
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'q_eng', x: 800, hp: 420, cd: 9, tx: 0 }, { id: 2, p: 1, k: 'q_inf', x: 1200, hp: 1e6, cd: 9, tx: 0 });
for (let i = 0; i < 3 * 30 && !s.units.some(u => u.k === 'T_trench'); i++) G.step(s);
const tr = s.units.find(u => u.k === 'T_trench');
assert(tr && tr.p === 0 && Math.abs(tr.x - s.units[0].x) < 1, 'engineer should dig in');
G.step(s);
assert(s.units[0].cv === 1, 'engineer should be in cover');
// a Mark I crushes a trench far faster than rifle fire
s = G.newState();
s.units.push({ id: 1, p: 1, k: 'T_trench', x: 1000, hp: 840, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'B_mk1', x: 800, hp: 2400, cd: 0, tx: 0 });
for (let i = 0; i < 5 * 30 && s.units.some(u => u.k === 'T_trench'); i++) G.step(s);
assert(!s.units.some(u => u.k === 'T_trench'), 'Mark I should crush the trench within a few seconds');
// flamethrower burns the man behind the target too
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'G_flame', x: 900, hp: 1e6, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'q_inf', x: 935, hp: 1e6, cd: 9, tx: 0 }, { id: 3, p: 1, k: 'q_inf', x: 962, hp: 1e6, cd: 9, tx: 0 });
for (let i = 0; i < 20; i++) G.step(s);
assert(s.units[1].hp < 1e6 && s.units[2].hp < 1e6, 'flame should hit two men');

// castle armor: 4% per age from the Iron Age on against everything but siege engines
s = G.newState(); s.players[1].age = 2;
s.units.push({ id: 1, p: 0, k: 's_archer', x: 1700, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 2 * 30 && s.players[1].hp === 1200; i++) G.step(s);
assert(Math.abs(1200 - s.players[1].hp - 14 * (1 - 2 * G.CASTLE_ARMOR)) < 1e-6, 'castle armor');

// the computer keeps building in every age, for every civilization (the British Great War army has no melee units)
for (const civ of Object.keys(G.CIVS)) {
  const age = G.AGES.findIndex(a => a.civs.includes(civ));
  s = G.newState(); s.players[1].age = age; s.players[1].civ = civ; s.players[1].gold = 5000; s.players[1].spent = 0;
  if (!G.AGES[age + 1]) { for (let i = 0; i < 30; i++) { G.ai(s, 1); G.step(s); } }
  else { s.players[0].age = age; for (let i = 0; i < 30; i++) { s.players[1].gold = Math.min(s.players[1].gold, G.ageCost(s, 1) - 1); G.ai(s, 1); G.step(s); } }
  assert(s.players[1].queue.length + s.units.filter(u => u.p === 1).length > 0 || G.AGES[age + 1], 'AI built nothing as ' + civ);
}

// the computer attacks first when an age ahead, with a limited strike force
s = G.newState(); s.players[1].age = 1; s.players[1].civ = 'egypt'; s.players[1].gold = 400;
for (let i = 0; i < 20 * 30; i++) { s.players[1].gold = Math.min(s.players[1].gold, 400); G.ai(s, 1); G.step(s); }
const wave = s.units.filter(u => u.p === 1).concat(s.players[1].queue).reduce((t, u) => t + G.UNITS[u.k].cost, 0);
assert(wave > 0 && wave <= 4 * 40 + 210, 'age leader should send a small wave, got ' + wave);
// holding gold above its reserve (half the next age-up) for 2 minutes opens an attack window
s = G.newState(); s.players[1].gold = 300;
// (the test hands it 300 gold at once, above the 210 reserve, so the window opens at 120 s)
for (let i = 0; i < 115 * 30; i++) { s.players[1].gold = Math.min(s.players[1].gold, 300); G.ai(s, 1); G.step(s); }
assert(!s.units.some(u => u.p === 1) && !s.players[1].queue.length, 'no attack before 2 minutes of surplus');
for (let i = 0; i < 8 * 30; i++) { s.players[1].gold = Math.min(s.players[1].gold, 300); G.ai(s, 1); G.step(s); }
assert(s.players[1].queue.length || s.units.some(u => u.p === 1), 'attacks after 2 minutes of surplus');
// a plague (either side's) opens a window only if it has not attacked in the last minute
s = G.newState(); s.players[1].gold = 300; s.t = 100; s.players[1].lastStrike = 70; s.players[0].calT = 99.5;
G.ai(s, 1); assert(!s.players[1].queue.length, 'attacked within the last minute: no plague counterattack');
s = G.newState(); s.players[1].gold = 300; s.t = 100; s.players[1].lastStrike = 20; s.players[0].calT = 99.5;
G.ai(s, 1); assert(s.players[1].queue.length, 'counterattacks right after the opponent plague');

// Second World War: trucks drop two riflemen at the middle; bombers ignore planes; Katyusha waits before firing
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'W_motor', x: 600, hp: 150, cd: 0, tx: 0 });
for (let i = 0; i < 6 * 30; i++) G.step(s);
assert(s.units.filter(u => u.k === 'W_inf').length === 2 && !s.units.some(u => u.k === 'W_motor') && s.players[1].gold < G.START_GOLD + 20, 'truck drops two riflemen (no kill gold for the enemy)');
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'W_bomber', x: 900, hp: 700, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'W_fighter', x: 960, hp: 1e6, cd: 9, tx: 0 }, { id: 3, p: 1, k: 'A_sherman', x: 930, hp: 1e6, cd: 9, tx: 0 });
for (let i = 0; i < 10; i++) G.step(s);
assert(s.units[1].hp === 1e6 && s.units[2].hp < 1e6, 'bomber hits the tank, never the fighter');
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'R_katyusha', x: 900, hp: 500, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'W_inf', x: 1100, hp: 1e6, cd: 9, tx: 0 });
for (let i = 0; i < 20; i++) G.step(s);
assert(s.units[1].hp === 1e6, 'katyusha needs to stand still before firing');
for (let i = 0; i < 60; i++) G.step(s);
assert(s.units[1].hp < 1e6, 'katyusha fires after setting up');

// WWII light artillery right behind a friendly Panzer reaches the enemy tank it is fighting, and riflemen
// further back don't take its firing-line place
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'D_panzer', x: 900, hp: 1e6, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'W_inf', x: 790, hp: 1e6, cd: 0, tx: 0 }, { id: 3, p: 0, k: 'W_inf', x: 760, hp: 1e6, cd: 0, tx: 0 },
  { id: 4, p: 0, k: 'W_lart', x: 840, hp: 1e6, cd: 0, tx: 0 }, { id: 5, p: 1, k: 'A_sherman', x: 1112, hp: 1e9, cd: 9, tx: 0 });
G.UNITS.D_panzer.speed = 0; G.UNITS.W_inf.speed = 0; G.UNITS.W_lart.speed = 0;
for (let i = 0; i < 30; i++) G.step(s);
G.UNITS.D_panzer.speed = 48; G.UNITS.W_inf.speed = 45; G.UNITS.W_lart.speed = 45;
assert(s.units[3].tx === 1112, 'artillery should fire over its own tanks');

// tower damage: 8% lower in the Bronze Age, 2% more off each age after
assert(Math.abs(G.towerDmg(0) - 12 * 0.92) < 1e-9 && Math.abs(G.towerDmg(1) - 12 * 1.33 * 0.9) < 1e-9 && Math.abs(G.towerDmg(2) - 12 * 1.33 * 1.33 * 0.88) < 1e-9);

// the computer defends its castle against a lone siege engine, even after spending its usual share for the age
s = G.newState();
s.players.forEach((P, i) => { P.age = 4; P.civ = i ? 'mongol' : 'frank'; P.gold = 400; });
s.players[1].spent = 900;
s.units.push({ id: 1, p: 0, k: 'l_onager', x: G.BASE_X[1] - 60 - 23 - 795, hp: 84, cd: 0, tx: 0, still: 5 });
for (let i = 0; i < 10; i++) { G.ai(s, 1); G.step(s); }
assert(s.players[1].queue.length && !G.UNITS[s.players[1].queue[0].k].siege, 'computer should train a defender against the siege engine');
// ...and already a few seconds before the engine reaches its firing range, but not while it is still far off
for (const [extra, expect] of [[150, true], [700, false]]) {
  s = G.newState();
  s.players.forEach((P, i) => { P.age = 4; P.civ = i ? 'mongol' : 'frank'; P.gold = 400; });
  s.players[1].spent = 900;
  s.units.push({ id: 1, p: 0, k: 'l_onager', x: G.BASE_X[1] - 60 - 23 - 800 - extra, hp: 84, cd: 0, tx: 0 });
  for (let i = 0; i < 10; i++) { G.ai(s, 1); G.step(s); }
  assert(!!s.players[1].queue.length === expect, `onager ${extra} beyond range: defend expected ${expect}`);
}
// ...and against a bomber it trains something that can hit planes
s = G.newState();
s.players.forEach((P, i) => { P.age = 8; P.civ = i ? 'ussr' : 'usa'; P.gold = 1500; });
s.units.push({ id: 1, p: 0, k: 'W_bomber', x: G.BASE_X[1] - 60 - 24 - 215, hp: 700, cd: 0, tx: 0 });
G.ai(s, 1);
const d0 = G.UNITS[s.players[1].queue[0].k];
assert(d0.plane ? !d0.noAir : d0.range > G.MELEE && !d0.noAir, 'anti-air defender expected, got ' + s.players[1].queue[0].k);
// opposing siege engines roll past each other instead of locking up
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'j_artillery', x: 600, hp: 168, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'j_artillery', x: 1400, hp: 168, cd: 0, tx: 0 });
for (let i = 0; i < 20 * 30; i++) G.step(s);
assert(s.units[0].x > 1000 && s.units[1].x < 1000 && s.players[0].hp < 1200 && s.players[1].hp < 1200, 'siege engines should pass each other and both shell');

// Atomic Age: only anti-air units, planes and castle towers can hit jets
s = G.newState();
s.players.forEach(P => { P.age = 9; });
s.units.push({ id: 1, p: 0, k: 'V_tu16', x: 1500, hp: 930, cd: 9, tx: 0 }, { id: 2, p: 1, k: 'C_inf', x: 1560, hp: 1e6, cd: 0, tx: 0 });
G.UNITS.V_tu16.speed = 0;
for (let i = 0; i < 60; i++) G.step(s);
assert(s.units[0].hp === 930, 'ordinary infantry must not hit a jet');
s.units.push({ id: 3, p: 1, k: 'C_spec', x: 1560, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 60; i++) G.step(s);
G.UNITS.V_tu16.speed = 170;
assert(s.units.find(u => u.id === 1).hp < 930, 'spec ops should hit the jet');
// ...but a castle tower does shoot a jet in its range
s = G.newState();
s.players.forEach(P => { P.age = 9; });
s.units.push({ id: 1, p: 0, k: 'U_f16', x: G.BASE_X[1] - 60 - 24 - 200, hp: 800, cd: 99, tx: 0 });
G.UNITS.U_f16.speed = 0;
for (let i = 0; i < 45; i++) G.step(s);
G.UNITS.U_f16.speed = 230;
assert(s.units[0].hp < 800 && s.players[1].ta === 1, 'the tower must hit a jet in range');
// the atomic bomb strikes ground units (not planes) and takes 15% off the enemy castle
s = G.newState();
s.players.forEach(P => { P.age = 9; P.max = P.hp = 10000; });
s.units.push({ id: 1, p: 1, k: 'C_inf', x: 1000, hp: 1010, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'U_f16', x: 1000, hp: 800, cd: 0, tx: 0 });
s.players[0].cal = 0; G.command(s, 0, { t: 'calamity' });
assert(s.players[1].hp === 8500 && s.units[0].sick > 0 && !s.units[1].sick, 'atomic bomb');
// mechanized infantry drops two Atomic Age riflemen
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'C_mech', x: 600, hp: 900, cd: 0, tx: 0 });
for (let i = 0; i < 6 * 30; i++) G.step(s);
assert(s.units.filter(u => u.k === 'C_inf').length === 2 && !s.units.some(u => u.k === 'C_mech'), 'APC drops two riflemen');
// if the APC is destroyed first, its riders bail out with 90% health
s = G.newState();
s.units.push({ id: 1, p: 0, k: 'C_mech', x: 600, hp: 1, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'C_at', x: 700, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 90 && s.units.some(u => u.k === 'C_mech'); i++) G.step(s);
assert(s.units.filter(u => u.k === 'C_inf' && Math.round(u.hp) === 909).length === 2, 'riders bail out at 90% health');
// the computer drops a charged atomic bomb at once, even on an empty field
s = G.newState();
s.players.forEach((P, i) => { P.age = 9; P.civ = i ? 'su9' : 'us9'; P.max = P.hp = 10000; });
s.players[1].cal = 0; G.ai(s, 1);
assert(s.players[0].hp === 8500, 'computer uses a charged atomic bomb');
// a computer facing a jet bomber trains anti-air: spec ops or a fighter, never plain infantry
s = G.newState();
s.players.forEach((P, i) => { P.age = 9; P.civ = i ? 'su9' : 'us9'; P.gold = 2000; });
s.units.push({ id: 1, p: 0, k: 'U_b52', x: G.BASE_X[1] - 60 - 24 - 235, hp: 1600, cd: 0, tx: 0 });
G.ai(s, 1);
assert(['C_spec', 'V_mig29'].includes(s.players[1].queue[0].k), 'anti-air defender expected, got ' + s.players[1].queue[0].k);

// Information Age
const info = s => s.players.forEach((P, i) => { P.age = 10; P.civ = ['us10', 'ru10'][i]; P.gold = 1e5; P.max = P.hp = 20787; });
// a Technical Infantry squad sends its drone out first, ahead of the soldier
s = G.newState(); info(s);
G.command(s, 0, { t: 'train', k: 'I_tech' });
for (let i = 0; i < 20 * 30; i++) G.step(s);
const dr = s.units.find(u => u.k === 'I_drone'), tech = s.units.find(u => u.k === 'I_techinf');
assert(dr && tech && dr.x > tech.x, 'the drone flies ahead of its operator');
// the fighting vehicle drops two Regular Infantry behind it when an enemy comes in range, and stays to fight
s = G.newState(); info(s);
s.units.push({ id: 1, p: 0, k: 'I_ifv', x: 700, hp: 1e6, cd: 0, tx: 0 }, { id: 2, p: 1, k: 'I_ins', x: 1100, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 6 * 30 && !s.units[0].unloaded; i++) G.step(s);
const ifv = s.units.find(u => u.id === 1);
assert(ifv && ifv.unloaded && s.units.filter(u => u.k === 'I_inf' && u.x < ifv.x).length === 2, 'IFV drops two soldiers behind it');
for (let i = 0; i < 4 * 30; i++) G.step(s);
assert(s.units.includes(ifv) && s.units.some(u => u.k === 'I_inf' && u.x > ifv.x), 'the IFV stays, and its soldiers move up past it');
// only anti-air (Technical Infantry) and aircraft can hit jets and combat drones
s = G.newState(); info(s);
G.UNITS.N_reaper.speed = 0;
s.units.push({ id: 1, p: 1, k: 'N_reaper', x: 1000, hp: 700, cd: 99, tx: 0 }, { id: 2, p: 0, k: 'I_inf', x: 900, hp: 1e6, cd: 0, tx: 0 }, { id: 3, p: 0, k: 'I_ins', x: 880, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 90; i++) G.step(s);
assert(s.units[0].hp === 700, 'ordinary troops must not hit a combat drone');
s.units.push({ id: 4, p: 0, k: 'I_techinf', x: 900, hp: 1e6, cd: 0, tx: 0 });
for (let i = 0; i < 90; i++) G.step(s);
G.UNITS.N_reaper.speed = 150;
assert(!s.units.some(u => u.id === 1) || s.units.find(u => u.id === 1).hp < 700, 'Technical Infantry hit the drone');
// two Technical Infantry squads bring down any multirole jet
for (const j of ['N_f35', 'K_su57', 'H_j20']) {
  s = G.newState(); info(s);
  let id = 1;
  for (let n = 0; n < 2; n++) for (const k of G.UNITS.I_tech.spawns) s.units.push({ id: id++, p: 0, k, x: 850 - n * 60 - (k === 'I_drone' ? 0 : 30), hp: G.UNITS[k].hp, cd: 0, tx: 0 });
  s.units.push({ id: id++, p: 1, k: j, x: 1150, hp: G.UNITS[j].hp, cd: 0, tx: 0 });
  for (let i = 0; i < 40 * 30 && s.units.some(u => u.p === 1); i++) G.step(s);
  assert(!s.units.some(u => u.p === 1) && s.units.some(u => u.k === 'I_techinf'), 'two Technical Infantry should beat ' + j);
}
// the ICBM launcher sets up in its own half, hits the castle from far away every 90 s, and friends drive past it
s = G.newState(); info(s);
G.command(s, 0, { t: 'train', k: 'I_icbm' });
const hits = []; let chp = s.players[1].hp;
for (let i = 0; i < 130 * 30; i++) { G.step(s); if (s.players[1].hp < chp - 1) { hits.push(s.t); chp = s.players[1].hp; } }
const tel = s.units.find(u => u.k === 'I_icbm');
assert(tel && tel.x < G.W / 2 && hits.length === 2 && Math.abs(hits[1] - hits[0] - 90) < 0.5, 'ICBM: ' + JSON.stringify(hits));
assert(Math.abs(20787 - s.players[1].hp - 2 * G.UNITS.I_icbm.dmg) < 2, 'ICBM hits ignore castle armor');
s.units.push({ id: 99, p: 0, k: 'I_inf', x: tel.x - 80, hp: 1345, cd: 0, tx: 0 });
for (let i = 0; i < 5 * 30; i++) G.step(s);
assert(s.units.find(u => u.id === 99).x > tel.x, 'infantry drive past a set-up launcher');
// fighters and drones do reduced damage to castles too ("against ground targets")
s = G.newState(); info(s);
s.units.push({ id: 1, p: 0, k: 'N_reaper', x: G.BASE_X[1] - 60 - 24 - 25, hp: 700, cd: 0, tx: 0 });
G.step(s);
assert(Math.abs(20787 - s.players[1].hp - G.UNITS.N_reaper.dmg * 0.5 * (1 - G.CASTLE_ARMOR * 10)) < 1, 'drone castle damage ' + (20787 - s.players[1].hp));

// the first to reach an age gets two free base units; the second to arrive (with the catch-up discount) doesn't
s = G.newState();
s.players.forEach(P => { P.gold = 5000; });
G.command(s, 0, { t: 'age', civ: 'hittite' });
assert(s.players[0].queue.length === 2 && s.players[0].queue.every(q => q.k === 'i_inf' && q.left === 0), 'first to the Iron Age: two free infantry');
G.command(s, 1, { t: 'age', civ: 'egypt' });
assert(s.players[1].queue.length === 0 && s.players[1].gold === 5000 - Math.round(420 * (1 - G.CATCH_UP)), 'second to arrive: discount, no free units');
for (let i = 0; i < 4 * 30; i++) G.step(s);
assert(s.units.filter(u => u.p === 0 && u.k === 'i_inf').length === 2, 'the free infantry march out');

// AI vs AI plays a full match to a winner, and both reach the Iron Age
s = G.newState();
let maxAge = 0;
for (let i = 0; i < 55 * 60 * 30 && s.over < 0; i++) {
  G.ai(s, 0); G.ai(s, 1); G.step(s);
  maxAge = Math.max(maxAge, s.players[0].age, s.players[1].age);
  assert(s.units.every(u => u.x > 0 && u.x < G.W && isFinite(u.hp)));
}
// two identical AIs may stalemate (winner -1); what matters is that they keep advancing through the ages
console.log(`AI match: winner ${s.over} at ${(s.t / 60).toFixed(1)} min, max age ${maxAge}, ${s.units.length} units alive`);
assert(maxAge === G.AGES.length - 1 || (s.over >= 0 && maxAge >= 3), 'the match should be won or reach the last age');
// Great War: against riflemen escorting a siege gun the computer sends riflemen to fight through to it (shooters
// against shooters), not scout planes the escort would shoot down, and enough of them to beat the escort
s = G.newState();
s.players.forEach((P, i) => { P.age = 7; P.civ = i ? 'kaiser' : 'tommy'; P.gold = 2000; });
s.units.push({ id: 1, p: 0, k: 'q_hsa', x: 700, hp: 160, cd: 0, tx: 0 }, { id: 2, p: 0, k: 'q_inf', x: 900, hp: 420, cd: 0, tx: 0 }, { id: 3, p: 0, k: 'q_inf', x: 930, hp: 420, cd: 0, tx: 0 });
for (let i = 0; i < 3; i++) G.ai(s, 1);
assert(s.players[1].queue.map(q => q.k).join() === 'q_inf,q_inf,q_inf', 'three riflemen against the escorted gun, got ' + s.players[1].queue.map(q => q.k));
// ...and keeps propeller planes to a fifth of its army: with a scout plane already out, its next pick is a soldier
for (const [have, plane] of [[['q_inf', 'q_inf', 'q_inf'], true], [['q_scout', 'q_inf'], false]]) {
  s = G.newState();
  s.players.forEach((P, i) => { P.age = 7; P.civ = i ? 'tommy' : 'kaiser'; });
  s.players[1].gold = 1000; s.players[1].n = 1;
  have.forEach((k, i) => s.units.push({ id: 10 + i, p: 1, k, x: 1700 - 30 * i, hp: G.UNITS[k].hp, cd: 0, tx: 0 }));
  for (let i = 0; i < 4; i++) s.units.push({ id: 20 + i, p: 0, k: 'q_inf', x: 400 + 30 * i, hp: 420, cd: 0, tx: 0 });
  G.ai(s, 1);
  const got = s.players[1].queue.map(q => q.k);
  assert(got.length === 1 && !!G.UNITS[got[0]].plane === plane, `with ${have} the computer trained ${got}`);
}

// difficulty: the computer (player 1) gets its level's share of gold, and keeps marching out even with no enemy army in sight
s = G.newState(3);
assert(s.players[1].lvl === 3 && s.players[0].lvl === undefined && G.newState().players[1].lvl === undefined);
for (let i = 0; i < 10 * 30; i++) G.step(s);
assert(Math.abs(s.players[0].gold - (G.START_GOLD + 20)) < 0.01 && Math.abs(s.players[1].gold - (G.START_GOLD + 20 * G.LEVELS[3].earn)) < 0.01, 'Very hard computer earns more, you earn the normal rate');
s = G.newState(2); s.units.push({ id: 1, p: 0, k: 's_light', x: 600, hp: 0, cd: 0, tx: 0 });
G.step(s);
assert(Math.abs(s.players[1].gold - (G.START_GOLD + 2 * G.DT * G.LEVELS[2].earn + Math.round(G.UNITS.s_light.cost * G.KILL_PAY * G.LEVELS[2].earn))) < 0.01, 'kill rewards scale too');
for (const lvl of [0, 1]) {
  s = G.newState(lvl);
  for (let i = 0; i < 30 * 30; i++) { G.ai(s, 1); G.step(s); }
  assert(s.units.some(u => u.p === 1), `${G.LEVELS[lvl].name} computer attacks without being attacked`);
}
s = G.newState();
for (let i = 0; i < 30 * 30; i++) { G.ai(s, 1); G.step(s); }
assert(!s.units.some(u => u.p === 1) && s.players[1].gold > G.START_GOLD, 'no level: it only matches your army and banks the rest');
// ---------- The Near Future ----------
const nf = (c0, c1) => { const s = G.newState(); s.players.forEach((P, i) => { P.age = 11; P.civ = i ? c1 : c0; P.max = P.hp = 1e6; P.gold = 1e5; P.cal = 1e9; }); return s; };
const put = (s, p, k, x, o) => { const u = Object.assign({ id: s.id++, p, k, x, hp: G.UNITS[k].hp, cd: 0, tx: 0 }, o); s.units.push(u); return u; };
// three factions with no units in common
{ const lists = ['cap11', 'soc11', 'cult11'].map(c => G.CIVS[c].units); assert(lists[0].length === 6 && lists[1].length === 6 && lists[2].length === 5);
  assert(new Set([].concat(...lists)).size === 17, 'no shared units'); }
// People's Guard: clicks stack onto the last queued Guard (up to three), which then train in the time of one
s = nf('soc11', 'cap11');
for (let i = 0; i < 4; i++) G.command(s, 0, { t: 'train', k: 'P_guard' });
assert(s.players[0].queue.length === 2 && s.players[0].queue[0].n === 3 && !s.players[0].queue[1].n && s.players[0].gold === 1e5 - 4 * 520, 'batch of three, then a new one');
G.command(s, 0, { t: 'train', k: 'P_node' }); G.command(s, 0, { t: 'train', k: 'P_guard' });
assert(s.players[0].queue.length === 4 && !s.players[0].queue[3].n, 'another unit in between starts a new batch');
for (let i = 0; i < (G.UNITS.P_guard.train + 4) * 30; i++) G.step(s);
assert(s.units.filter(u => u.k === 'P_guard').length >= 3, 'the batch of three is out in the time of about one');
// Collective: +5% damage for each friendly unit close by
for (const [friends, want] of [[0, 720 * 0.85], [2, 720 * 1.1 * 0.85], [8, 720 * 1.25 * 0.85]]) {
  s = nf('soc11', 'cap11');
  put(s, 0, 'P_guard', 1000);
  for (let i = 0; i < friends; i++) put(s, 0, 'P_bulwark', 1000 - 20 - i * 8, { cd: 99 });
  const t = put(s, 1, 'M_con', 1000 + 150 + 22, { hp: 1e6, cd: 99 });
  G.step(s);
  assert(Math.abs(1e6 - t.hp - want) < 0.5, `collective with ${friends} friends: ${1e6 - t.hp} vs ${want}`);
}
// Insured: a fifth of the price back when destroyed; Leased Gunship flies home after 60 s with no reward to anyone
s = nf('cap11', 'soc11');
put(s, 0, 'M_con', 900, { hp: 0 });
G.step(s);
assert(Math.abs(s.players[0].gold - 1e5 - 2 * Math.pow(G.BOOST, 11) * G.DT - 0.2 * 560) < 0.01, 'insurance payout: ' + (s.players[0].gold - 1e5));
s = nf('cap11', 'soc11');
put(s, 0, 'M_gun', 300, { cd: 99 }); s.players[1].cd = 1e9;   // keep the castle tower out of it
for (let i = 0; i < 59 * 30; i++) G.step(s);
assert(s.units.some(u => u.k === 'M_gun'), 'still on lease at 59 s');
const g1 = s.players[1].gold;
for (let i = 0; i < 2 * 30; i++) G.step(s);
assert(!s.units.some(u => u.k === 'M_gun') && s.players[1].gold - g1 < 100, 'lease over: gone, no kill reward');
// Self-replicating robot: 15 s out of combat, 3 s building, copies cost nothing to lose and earn nothing; at most 24
s = nf('cap11', 'soc11');
put(s, 0, 'M_rep', 300);
for (let i = 0; i < 17.5 * 30; i++) G.step(s);
assert(s.units.filter(u => u.k === 'M_rep').length === 1, 'still building at 17.5 s');
for (let i = 0; i < 1 * 30; i++) G.step(s);
const reps = s.units.filter(u => u.k === 'M_rep');
assert(reps.length === 2 && reps.filter(u => u.copy).length === 1, 'one copy after 18 s');
const cal0b = s.players[0].cal, gold1 = s.players[1].gold;
reps.find(u => u.copy).hp = 0; G.step(s);
assert(s.players[0].cal === cal0b && s.players[1].gold - gold1 < 100, 'a destroyed copy: no reward, no calamity charge');
s = nf('cap11', 'soc11');
for (let i = 0; i < 24; i++) put(s, 0, 'M_rep', 200 + i * 30, { calm: 99, bt: 2.99 });
G.step(s);
assert(s.units.filter(u => u.k === 'M_rep').length === 24, 'no more than 24');
// ...and a hit or an enemy in reach stops the building
s = nf('cap11', 'soc11');
const rb = put(s, 0, 'M_rep', 700, { calm: 14 });
put(s, 1, 'P_guard', 700 + 110 + 30, { hp: 1e6, cd: 99 });
for (let i = 0; i < 2 * 30; i++) G.step(s);
assert(rb.calm === 0 && s.units.filter(u => u.k === 'M_rep').length === 1, 'no building with an enemy in reach');
// Bodyguard: a Bulwark Tank takes 30% of the damage aimed at the unit right next to it
s = nf('soc11', 'cap11');
const gd = put(s, 0, 'P_guard', 1000, { cd: 99 }), bw = put(s, 0, 'P_bulwark', 1000 - 11 - 36 - 10, { cd: 99 });
put(s, 1, 'M_con', 1000 + 150 + 22, { hp: 1e6 });
G.step(s);
assert(Math.abs(1650 - gd.hp - 800 * 0.7 * 0.85) < 0.5 && Math.abs(5600 - bw.hp - 800 * 0.3 * 0.55) < 0.5, `bodyguard split: guard ${1650 - gd.hp}, tank ${5600 - bw.hp}`);
// Faraday trench: dug on first contact; it and everyone in it take half damage from drones, aircraft and robots
s = nf('soc11', 'cap11');
put(s, 0, 'P_def', 1000, { cd: 99 });
put(s, 1, 'M_con', 1000 + 150 + 22 + 5, { hp: 1e6, cd: 99 });
for (let i = 0; i < 10; i++) G.step(s);
assert(s.units.some(u => u.k === 'T_faraday' && u.p === 0), 'Defence Brigade digs a Faraday trench');
for (const [k, half] of [['M_rep', true], ['Z_aco', false]]) {
  s = nf('soc11', k[0] === 'M' ? 'cap11' : 'cult11');
  const tr = put(s, 0, 'T_faraday', 1000);
  put(s, 1, k, 1000 + 30 + G.UNITS[k].w / 2 + G.UNITS[k].range - 5, { hp: 1e6 });
  G.step(s);
  const want = G.UNITS[k].dmg * (half ? 0.5 : 1) * (1 - 0.8);
  assert(Math.abs(1600 - tr.hp - want) < 0.5, `${k} against a Faraday trench: ${1600 - tr.hp} vs ${want}`);
}
// Zeal: half the training time, and the castle tower hits 50% harder
assert(Math.abs(G.UNITS.Z_aco.train - G.UNITS.P_guard.train / 2) < 0.02);
s = nf('cult11', 'cap11');
const ac = put(s, 0, 'Z_aco', G.BASE_X[1] - 60 - 11 - 100, { hp: 1e6, cd: 99 });
s.players[1].cd = 0; G.step(s);
assert(Math.abs(1e6 - ac.hp - G.towerDmg(11) * 1.5) < 0.5, 'the tower hits Worshippers 50% harder');
// Martyr: explodes when killed, hurting enemies close by (and the castle when near)
s = nf('cult11', 'cap11');
put(s, 0, 'Z_martyr', 1000, { hp: 0 });
const near = put(s, 1, 'M_con', 1000 + 60, { hp: 1e6, cd: 99 }), far = put(s, 1, 'M_con', 1000 + 120, { hp: 1e6, cd: 99 });
G.step(s);
assert(Math.abs(1e6 - near.hp - 2000 * 0.85) < 0.5 && far.hp === 1e6, 'blast hits only what is close');
s = nf('cult11', 'cap11');
put(s, 0, 'Z_martyr', G.BASE_X[1] - 60 - 11 - 40, { hp: 0 });
G.step(s);
assert(s.players[1].hp < 1e6, 'blast next to the castle damages it');
// Seraph Drone: one huge hit, then gone with no kill reward or calamity charge
s = nf('cult11', 'cap11');
put(s, 0, 'Z_seraph', 1000);
const sv = put(s, 1, 'M_con', 1000 + 30 + 24 + 11 - 5, { hp: 1e6, cd: 99 });
const g2 = s.players[1].gold, c2 = s.players[0].cal;
G.step(s); G.step(s);
assert(Math.abs(1e6 - sv.hp - 2400 * 0.85) < 0.5 && !s.units.some(u => u.k === 'Z_seraph') && s.players[0].cal === c2 && s.players[1].gold - g2 < 100, 'kamikaze');
// Cyberpsycho: the more hurt, the harder it hits
for (const [frac, want] of [[1, 700], [0.5, 1050], [0.01, 700 * 1.99]]) {
  s = nf('cult11', 'cap11');
  put(s, 0, 'Z_psycho', 1000, { hp: 3600 * frac });
  const v = put(s, 1, 'M_tank', 1000 + 13 + 36 + 4, { hp: 1e6, cd: 99 });
  G.step(s);
  assert(Math.abs(1e6 - v.hp - want * 0.6) < 0.5, `rage at ${frac}: ${1e6 - v.hp} vs ${want * 0.6}`);
}
// Ascended: hovers - melee can't reach it, shooters can; it can't hit aircraft
assert(!G.canHit('Z_psycho', 'Z_asc') && G.canHit('M_con', 'Z_asc') && G.canHit('Z_asc', 'M_con') && !G.canHit('Z_asc', 'M_gun'));
// Railgun Batteries side by side reload faster
s = nf('soc11', 'cap11');
const r1 = put(s, 0, 'P_rail', G.BASE_X[1] - 60 - 26 - 1000, { still: 9 }); put(s, 0, 'P_rail', G.BASE_X[1] - 60 - 26 - 1000 - 60, { still: 9, cd: 99 });
G.step(s);
assert(Math.abs(r1.cd - 50 / 1.25) < 0.05, 'two batteries: 25% faster');
// the computer stacks its Guards and keeps Command Node Officers to one per four other units
s = nf('cap11', 'soc11'); s.players[1].gold = 6000;
for (let i = 0; i < 12; i++) put(s, 0, 'M_con', 300 + i * 30, { cd: 99 });
let stacked = false;
for (let i = 0; i < 40 * 30 && !stacked; i++) { G.ai(s, 1); G.step(s); s.players[1].gold = Math.max(s.players[1].gold, 3000); stacked = s.players[1].queue.some(q => q.k === 'P_guard' && q.n === 3); }
assert(stacked, 'the computer trains People\'s Guards three at a time');
const nodes = () => s.units.concat(s.players[1].queue).filter(u => u.k === 'P_node').length;
assert(nodes() <= 1 + Math.floor(s.units.filter(u => u.p === 1).length / 4), 'Command Node Officers stay a small part of its army');
// sandbox: start in a later age, stop at a chosen one, every unit of the age
s = G.newState(1, { start: 7, last: 8, all: true });
assert(s.players.every(P => P.age === 7 && P.civ === 'all7' && P.hp > 1200) && G.CIVS.all7.units.includes('B_mk1') && G.CIVS.all7.units.includes('G_a7v'));
s.players[0].gold = 1e6; G.command(s, 0, { t: 'age', civ: 'usa' });
assert(s.players[0].age === 8 && s.players[0].civ === 'all8' && !G.nextAge(s, s.players[0]), 'stops at the last age');
G.command(s, 0, { t: 'age', civ: 'us9' }); assert(s.players[0].age === 8);
for (let i = 0; i < 60 * 30; i++) { G.ai(s, 1); G.step(s); }
// tower upgrades: from the Iron Age on, level n costs n x the age's base unit, +15% tower damage each (three levels), kept through the ages
s = G.newState(); s.players[0].gold = 1e5;
G.command(s, 0, { t: 'tower' }); assert(!s.players[0].tw, 'none in the Bronze Age');
s.players[0].age = 1; s.players[0].civ = 'egypt';
const base = G.UNITS[G.CIVS.egypt.units[0]].cost;
for (let n = 1; n <= 4; n++) G.command(s, 0, { t: 'tower' });
assert(s.players[0].tw === 3 && s.players[0].gold === 1e5 - base * 6 && G.towerCost(s, 0) === Infinity, 'three levels at 1x, 2x, 3x the base unit');
s.players[0].age = 0; G.command(s, 0, { t: 'age', civ: 'egypt' }); s.players[0].gold = 1e5; G.command(s, 0, { t: 'age', civ: 'rome' });
assert(s.players[0].tw === 3, 'levels stay through the ages');
s = G.newState(); s.players[1].tw = 1;
const tgt = { id: 1, p: 0, k: 's_light', x: G.BASE_X[1] - 60 - 11 - 100, hp: 1e6, cd: 99, tx: 0 }; s.units.push(tgt); s.players[1].cd = 0;
G.step(s);
assert(Math.abs(1e6 - tgt.hp - G.towerDmg(0) * 1.15 * (1 - G.UNITS.s_light.armor.ranged)) < 1e-6, 'level 1: +15% tower damage');
// the computer buys a level while its castle is under attack, Easy stops at two
for (const [lvl, want] of [[0, 2], [2, 3]]) {
  s = G.newState(lvl); s.players.forEach(P => { P.age = 3; P.civ = 'byz'; }); s.players[1].gold = 1e5;
  s.units.push({ id: 1, p: 0, k: 'm_inf', x: G.BASE_X[1] - 60 - 100, hp: 1e9, cd: 99, tx: 0 });
  for (let i = 0; i < 30; i++) G.ai(s, 1);
  assert(s.players[1].tw === want, `computer at ${G.LEVELS[lvl].name}: ${s.players[1].tw} tower levels`);
}
console.log('all checks passed');
