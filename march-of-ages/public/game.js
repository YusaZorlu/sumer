// Shared simulation. Runs in the browser (single player + smoothing between
// server snapshots) and in Node (LAN server). Must stay deterministic: no Math.random.
(function (root) {
  const W = 2000, BASE_X = [110, W - 110], BASE_W = 120, DT = 1 / 30;
  const BOOST = 1.33;            // per-age strength / income multiplier
  const MELEE = 8, GAP = 4;      // melee reach and spacing between friendly units
  const CLOSE_IN = 30;              // ranged units walk up this close to a castle before shooting it
  const RANGED_LINE = 3;         // only this many front-most ranged units per side can shoot at units
  const RANGED_TRAIN = 1.15;     // every ranged unit trains this much longer
  const INF_RANGED_ARMOR = 0.15; // melee foot soldiers shrug off part of ranged damage
  const LONG_RANGE = 170;       // `bonus.longrange` applies to targets that shoot at least this far (guns, marksmen)
  const AURA_GAP = 40;           // auras reach the unit directly in front / behind within this gap
  const CHEAPEST = 30;
  const INCOME = CHEAPEST / 15;  // gold per second in the first age
  const KILL_PAY = 0.6;          // kill reward as a multiple of the victim's cost
  const TOWER = { range: 260, dmg: 12 };
  // the tower hits a little softer every age so repairs + tower fire don't make castles too hard to crack:
  // 8% less in the Bronze Age, then 2% more each age (Iron 10%, Antiquity 12% ... Second World War 24%)
  const towerDmg = age => TOWER.dmg * Math.pow(BOOST, age) * (1 - (0.08 + 0.02 * age));
  const START_GOLD = 300, BASE_HP = 1200, QUEUE_MAX = 5;   // enough for an opening push, or to skip most of the Bronze Age
  // Single player difficulty, for the computer (player 1). earn: all its gold (income and kill rewards) is multiplied
  // by this. commit: it puts at least this share of what it has earned since its last age-up into units, which march
  // out at once, instead of only matching your army and banking the rest. Players without a level (you, both
  // two-player sides) get NO_LEVEL.
  const LEVELS = [
    { name: 'Easy', earn: 0.9, commit: 0.2, towerMax: 2 },
    { name: 'Normal', earn: 1.1, commit: 0.25, towerMax: 3 },
    { name: 'Hard', earn: 1.3, commit: 0.3, towerMax: 3 },
    { name: 'Very hard', earn: 1.6, commit: 0.4, towerMax: 3 },
  ];
  const NO_LEVEL = { earn: 1, commit: 0, towerMax: 3 };
  const level = P => LEVELS[P.lvl] || NO_LEVEL;
  const CAL_NEED = 600, CAL_DMG = 100; // calamity: gold worth of own units lost to charge it, total damage (both x BOOST per age)

  // 2x cost -> 1.5x training time
  const tt = cost => +(3 * Math.pow(cost / CHEAPEST, Math.log2(1.5))).toFixed(2);

  // From the Late Middle Ages on, Light Infantry always trains in LIGHT_TRAIN seconds (only its cost rises)
  // and every other unit's time is scaled from it with the same 2x cost -> 1.5x time rule.
  const LIGHT_TRAIN = tt(70);
  const ltt = (cost, lightCost) => +(LIGHT_TRAIN * Math.pow(cost / lightCost, Math.log2(1.5))).toFixed(2);
  const L4 = 86, L5 = 117; // Light Infantry cost in the Late Middle Ages and the Age of Discovery
  const L6 = 320, L7 = 381, L8 = 428, L9 = 470, L10 = 515, L11 = 560; // L7 on: each age's base Infantry
  const COVER = 0.4;
  const BAIL_OUT = 0.9;     // health the riders of a destroyed truck or carrier escape with
  // The Near Future's faction rules (each unit carries the flag):
  //  insured: share of its price its owner gets back when it is destroyed (AI-Optimized Capitalism)
  //  collective: extra damage for every friendly unit within COLLECTIVE_GAP, up to COLLECTIVE_MAX (AI-Controlled Socialism)
  //  zeal: trains in half the time (set in its train value) but the enemy castle tower hits it ZEAL_TOWER harder (AI Worshippers)
  const COLLECTIVE_GAP = 100, COLLECTIVE_MAX = 0.25, ZEAL_TOWER = 0.5, GUARD_GAP = 30;
  const SIEGE_SETUP = 1;    // seconds a siege engine needs, standing still, to set up; once set, friends walk past it
  const CASTLE_ARMOR = 0.04;  // per age from the Iron Age on: castles shrug off this much more of every non-siege hit (Iron 4% ... Great War 28%)        // extra ranged armor for a unit with `cover` standing in a friendly trench           // Industrial Age: National Infantry is the base unit for training times

  const KIND_W = { inf: 22, chariot: 64, cavalry: 44, elephant: 72, siege: 46, wagon: 62, cannon: 40, tank: 72, plane: 48, trench: 60, truck: 52, drone: 16, robot: 26 };
  // armor: fraction of damage blocked per attack type. All zero for now; the hook is in hit().
  const U = (name, info, cost, hp, dmg, speed, range, look, extra) => {
    const ranged = range > MELEE;
    const u = Object.assign({
      name, info, cost, hp, dmg, speed, range, rate: 1, train: tt(cost), w: KIND_W[look.kind],
      armor: look.kind !== 'inf' ? { melee: 0, ranged: 0 } : ranged ? { melee: ARCHER_MELEE_ARMOR, ranged: 0 } : { melee: 0, ranged: INF_RANGED_ARMOR }, look,
    }, extra);
    if (ranged) u.train = +(u.train * RANGED_TRAIN).toFixed(2);
    if (look.kind === 'cannon') u.noAir = 1;    // field guns cannot elevate to fire at aircraft
    if (look.kind === 'tank') u.airMult = 0.3;  // tanks can only use their machine guns on aircraft: 30% damage
    if (u.siege) { u.setup = u.setup || SIEGE_SETUP; u.hp = Math.round(u.hp * 1.2); }   // siege engines set up before firing; +20% health
    return u;
  };
  const inf = (weapon, o) => Object.assign({ kind: 'inf', weapon }, o);
  const ARCHER_MELEE_ARMOR = -0.1; // ranged foot soldiers take extra melee damage

  const UNITS = {
    // Bronze Age - Sumerians
    s_light:    U('Spearman', 'Cheap, quick levy infantry.', 30, 60, 14, 60, MELEE, inf('spear')),
    s_armored:  U('Royal Guard', 'Armored household troops. Tough and hard-hitting.', 75, 160, 22, 42, MELEE, inf('axe', { shield: 1, armor: 1 })),
    s_chariot:  U('Battle Wagon', 'Onager-drawn wagon. Soaks up damage, hits weakly.', 60, 240, 8, 95, MELEE, { kind: 'chariot', crew: 2, weapon: 'spear', heavy: 1 }),
    s_slinger:  U('Slinger', 'Heavy damage at short range. Fragile.', 50, 45, 22, 50, 110, inf('sling')),
    s_archer:   U('Archer', 'Long range, moderate damage.', 65, 55, 14, 50, 200, inf('bow')),
    // Iron Age - shared (Bronze tiers x1.33)
    i_inf:      U('Infantryman', 'Basic line infantry.', 32, 80, 19, 58, MELEE, inf('spear', { shield: 1 })),
    i_archer:   U('Archer', 'Mid-range archer.', 70, 75, 19, 50, 170, inf('bow')),
    i_armored:  U('Armored Infantry', 'Heavily armored, holds the line.', 79, 213, 19, 42, MELEE, inf('sword', { shield: 1, armor: 1 })),
    // Hittites
    h_vassal:   U('Vassal Infantry', 'Great value for its cost, but trains twice as long as armored infantry.', 65, 133, 29, 50, MELEE, inf('axe'), { train: +(2 * tt(79)).toFixed(2) }),
    h_chariot:  U('Heavy Chariot', 'Three-man chariot. Shoots at range and adds a spear attack up close.', 221, 240, 19, 78, 150, { kind: 'chariot', crew: 3, weapon: 'bow', heavy: 1 }, { melee: 19 }),
    // Egyptians
    e_mchariot: U('Light Chariot', 'Fastest unit of its age. Melee.', 57, 170, 19, 110, MELEE, { kind: 'chariot', crew: 2, weapon: 'spear' }),
    e_rchariot: U('Chariot Archer', 'Fast two-man chariot with a bow.', 104, 105, 19, 95, 160, { kind: 'chariot', crew: 2, weapon: 'bow' }),
    // Classical Antiquity - shared (Bronze tiers x1.77)
    a_inf:      U('Infantry', 'Basic line infantry.', 49, 106, 25, 55, MELEE, inf('sword', { shield: 1 })),
    a_archer:   U('Archer', 'Slow, with a longer reach than earlier archers.', 100, 100, 25, 45, 190, inf('bow')),
    a_aux:      U('Auxiliary', 'Weak fighter that inspires its neighbours.', 105, 300, 14, 55, MELEE, inf('spear', { shield: 1, standard: 1 }), { aura: { atk: 0.25, move: 0.2 } }),
    // Romans
    r_legion:   U('Legionary', 'Disciplined heavy infantry that steadies its neighbours.', 106, 195, 27, 55, MELEE, inf('sword', { shield: 1, armor: 1 }), { aura: { atk: 0.1, move: 0.1 } }),
    r_spear:    U('Heavy Spearman', 'Hurls heavy javelins: huge damage, slow rate of attack.', 140, 177, 66, 42, 120, inf('spear', { shield: 1, armor: 1 }), { rate: 2.5, train: +(0.85 * tt(140)).toFixed(2) }),
    // Chinese
    c_xbow:     U('Chu-ko-nu', 'Repeating crossbow: a second, weaker bolt with every shot.', 130, 106, 25, 45, 190, inf('bow'), { volley: 7 }),
    c_hun:      U('Hired Hun', 'Very fast horse archer with a short reach. Trains quickly.', 130, 177, 25, 115, 110, { kind: 'cavalry', weapon: 'bow' }, { train: +(0.85 * tt(130)).toFixed(2) }),
    // Indians
    n_elephant: U('War Elephant', 'Enormous health. Very slow to move and to train.', 150, 480, 25, 30, MELEE, { kind: 'elephant' }, { train: +(1.6 * tt(150)).toFixed(2) }),
    // Early Middle Ages - shared (Bronze tiers x2.35)
    m_inf:      U('Infantry', 'Basic line infantry.', 70, 141, 33, 55, MELEE, inf('sword', { shield: 1 })),
    m_archer:   U('Archer', 'Basic archer.', 135, 133, 33, 45, 190, inf('bow')),
    m_lcav:     U('Light Cavalry', 'As tough as infantry, but far faster and hits a little harder.', 76, 141, 36, 105, MELEE, { kind: 'cavalry', weapon: 'spear' }),
    // Byzantines
    b_viking:   U('Hired Viking', 'Varangian axeman. Charges in fast, then fights at infantry pace after his first strike.', 125, 235, 42, 55, MELEE, inf('axe', { shield: 1 }), { charge: 90 }),
    b_cata:     U('Kataphraktos', 'Heavy horseman who emboldens his neighbours. Trains quickly for his price.', 200, 300, 52, 90, MELEE, { kind: 'cavalry', weapon: 'spear', armor: 1, heavy: 1 }, { aura: { atk: 0.1, move: 0 }, train: +(0.85 * tt(200)).toFixed(2) }),
    // Caliphate
    k_bedcav:   U('Bedouin Horseman', 'Very cheap raider on horseback. Fragile and a little slow to train.', 63, 130, 33, 100, MELEE, { kind: 'cavalry', weapon: 'sword' }, { train: +(1.3 * tt(63)).toFixed(2) }),
    k_bedinf:   U('Bedouin Swordsman', 'Duelist: heavy melee armor and high damage, but little protection from missiles.', 125, 155, 52, 55, MELEE, inf('sword', { shield: 1 }), { armor: { melee: 0.4, ranged: 0.05 } }),
    // Sasanids
    p_immortal: U('Immortal', 'Elite infantry. When one falls, an Immortal directly behind him gains attack.', 150, 376, 33, 55, MELEE, inf('spear', { shield: 1, armor: 1 }), { avenge: 0.15 }),
    p_savaran:  U('Savaran', 'The heaviest horseman of the age, and the most expensive.', 230, 380, 52, 90, MELEE, { kind: 'cavalry', weapon: 'spear', armor: 1, heavy: 1 }, { train: +(0.85 * tt(200)).toFixed(2) }),
    // Late Middle Ages - shared (Bronze tiers x3.13). Training times follow ltt().
    l_inf:      U('Light Infantry', 'Basic line infantry. Always trains in the same time; only its cost rises.', L4, 188, 44, 55, MELEE, inf('sword', { shield: 1 }), { train: LIGHT_TRAIN }),
    l_armored:  U('Armored Infantry', 'Tougher and better armored than light infantry, a little slower.', 140, 300, 50, 48, MELEE, inf('sword', { shield: 1, armor: 1 }), { train: ltt(140, L4), armor: { melee: 0.2, ranged: 0.3 } }),
    l_archer:   U('Archer', 'Basic archer.', 180, 190, 46, 45, 190, inf('bow'), { train: ltt(180, L4) }),
    l_onager:   U('Onager', 'Siege engine. Hurls a huge stone at the enemy castle from mid-field every 5 seconds. Never targets units and is very fragile.', 220, 70, 330, 30, 800, { kind: 'siege', weapon: 'stone' }, { siege: 1, rate: 5, train: ltt(220, L4) }),
    // Mongols
    g_harcher:  U('Horse Archer', 'Short-ranged and hard-hitting. Falls back toward its castle when the enemy closes in, if nothing blocks its way back: foot soldiers cannot catch it, but other horsemen can.', 150, 200, 50, 65, 100, { kind: 'cavalry', weapon: 'bow' }, { retreat: 1, rate: 1.15, train: ltt(150, L4) }),
    g_lancer:   U('Mongol Lancer', 'Heavy lancer. The long lance strikes from further away, so it lands the first blow on other melee units.', 168, 330, 62, 100, MELEE, { kind: 'cavalry', weapon: 'spear', armor: 1 }, { reach: 22, train: ltt(168, L4) }),
    // Franks
    f_levy:     U("Noble's Levy", 'Weaker than light infantry, but cheap and quick to raise. Good for defending the castle.', 54, 150, 36, 55, MELEE, inf('spear', { shield: 1 }), { train: +(0.6 * LIGHT_TRAIN).toFixed(2) }),
    f_knight:   U('Noble Knight', 'Enormous health and a heavy charge. Slower than other cavalry and slow to train.', 300, 520, 70, 75, MELEE, { kind: 'cavalry', weapon: 'spear', armor: 1, heavy: 1 }, { armor: { melee: 0.15, ranged: 0.15 }, train: +(1.4 * ltt(300, L4)).toFixed(2) }),
    // Aztecs
    z_thrower:  U('Spear Thrower', 'Hurls darts with an atlatl: heavy damage at the archer\'s pace, quicker and tougher than an archer.', 195, 210, 52, 55, 150, inf('spear'), { train: ltt(195, L4) }),
    z_jaguar:   U('Jaguar Warrior', 'Elite warrior, faster than other foot soldiers. Every enemy he kills is sacrificed and charges your calamity.', 165, 300, 58, 65, MELEE, inf('sword', { shield: 1, armor: 1 }), { armor: { melee: 0.2, ranged: 0.3 }, sacrifice: 0.5, train: ltt(165, L4) }),
    // Age of Discovery - shared (Bronze tiers x4.16)
    d_inf:      U('Infantry', 'Line infantry with a little extra armor against blades and shot alike.', L5, 250, 58, 55, MELEE, inf('sword', { shield: 1 }), { train: LIGHT_TRAIN, armor: { melee: 0.1, ranged: 0.25 } }),
    d_musket:   U('Musketeer', 'A heavy ball at medium range. Hits very hard but reloads slowly.', 240, 230, 150, 45, 140, inf('musket'), { rate: 2.5, train: ltt(240, L5) }),
    d_wagon:    U('War Wagon', 'A rolling fort of planks and handguns. Huge health and double a musket volley, but crawls and trains slowly.', 579, 600, 300, 25, 140, { kind: 'wagon', weapon: 'musket' }, { rate: 2.5, train: +(1.5 * ltt(579, L5)).toFixed(2) }),
    d_cannon:   U('Siege Cannon', 'Pounds the enemy castle from mid-field every 8 seconds. Never targets units and is very fragile.', 290, 90, 792, 25, 800, { kind: 'cannon', weapon: 'ball' }, { siege: 1, rate: 8, train: ltt(290, L5) }),
    // Industrial Age - shared (Bronze tiers x5.53). National Infantry is the base for training times
    // and, as the base, skips the usual ranged training penalty.
    j_raider:   U('Horseman Raider', 'Cheap, fast and expendable. Rides down gun crews and marksmen: triple damage against cannons, artillery and other long-range shooters.', 100, 200, 75, 125, MELEE, { kind: 'cavalry', weapon: 'sword' }, { bonus: { longrange: 2 }, train: ltt(100, L6) }),
    j_inf:      U('National Infantry', 'Rifle-armed line infantry. The base unit of the age.', L6, 306, 200, 45, 150, inf('musket'), { rate: 2.5, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    j_officer:  U('Officer', 'Leads from the front: tougher, well protected from fire, and speeds up and strengthens every friendly unit around him.', 470, 380, 200, 45, 150, inf('musket', { officer: 1 }), { rate: 2.5, armor: { melee: -0.1, ranged: 0.4 }, aura: { atk: 0.15, move: 0.15, range: 150 }, train: ltt(470, L6) }),
    j_cannon:   U('Cannon', 'Field gun: heavy shot at enemy units, a little longer reach than rifles. Slow and fragile. No bonus against castles.', 244, 120, 330, 30, 175, { kind: 'cannon', weapon: 'ball', small: 1 }, { rate: 3.5, train: ltt(244, L6) }),
    j_artillery: U('Artillery', 'Siege guns: shell the enemy castle from mid-field. Faster and tougher than older siege engines, and fire a little faster.', 380, 140, 792, 40, 800, { kind: 'cannon', weapon: 'ball' }, { siege: 1, rate: 7, train: ltt(380, L6) }),
    // The Great War - shared (Bronze tiers x7.36). Infantry is the base unit.
    // cover: can take cover in a friendly trench. builder: digs a trench once, when the enemy first comes within its range.
    // plane: flies in its own lane above the field; highAlt: ground units cannot shoot at it.
    q_inf:      U('Infantry', 'Rifleman: digs in behind trenches for extra protection from fire.', L7, 420, 200, 45, 150, inf('musket'), { rate: 2.5, cover: 1, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    q_eng:      U('Engineer', 'Digs a trench the first time the enemy comes within his range, then fights from it. Weaker shot than infantry.', 469, 420, 140, 45, 150, inf('musket', { shovel: 1 }), { rate: 2.5, cover: 1, builder: 1, train: ltt(469, L7) }),
    q_at:       U('Anti-Armor Infantry', 'Armor-piercing rifles and grenades: six times the damage against tanks, but short-ranged and pricey for the rest.', 420, 460, 150, 45, 130, inf('musket'), { rate: 2.5, bonus: { tank: 5 }, train: ltt(420, L7) }),
    q_hsa:      U('Heavy Siege Artillery', 'Shells trenches and the enemy castle from far behind the lines. Never targets troops.', 450, 160, 900, 35, 840, { kind: 'cannon', weapon: 'ball' }, { siege: 1, trenchFire: 1, rate: 7, train: ltt(450, L7) }),
    q_scout:    U('Scout Plane', 'Flies over everything on the ground: melee troops cannot reach it, but riflemen, gunners, castles and other planes can shoot it down. Immune to disease. Double damage to tanks; expensive for its punch against the rest.', 480, 300, 120, 140, 90, { kind: 'plane', weapon: 'musket' }, { plane: 1, rate: 1.5, bonus: { tank: 1 }, train: ltt(480, L7) }),
    // British (Great War)
    B_col:      U('Colonial Expedition', 'Two colonial infantrymen leave the gate together. Both can take cover in trenches.', 658, 380, 200, 45, 150, inf('musket'), { spawns: ['B_colinf', 'B_colinf'], train: ltt(658, L7) }),
    B_colinf:   U('Colonial Infantryman', 'A little less tough than regular infantry.', 329, 380, 200, 45, 150, inf('musket'), { rate: 2.5, cover: 1 }),
    B_mk1:      U('Mark I', 'The first battle tank: enormous armor and health, crawls forward and crushes trenches: its hits ignore trench armor and deal double damage to them.', 1500, 1600, 400, 18, 140, { kind: 'tank', weapon: 'ball' }, { rate: 2.5, armor: { melee: 0.3, ranged: 0.35 }, bonus: { trench: 1 }, crush: 1, train: +(1.5 * ltt(1500, L7)).toFixed(2) }),
    // Germans (Great War)
    G_flame:    U('Flamethrower', 'Short jet of fire that also burns the enemy standing behind the target.', 365, 380, 160, 45, MELEE, inf('flame'), { reach: 24, splash: 1, train: ltt(365, L7) }),
    G_a7v:      U('A7V Sturmpanzerwagen', 'Heavy tank, a little weaker than the Mark I and worse at crossing trenches (it crushes them, but without the Mark I\'s double damage). Cheap for its strength but slow to build.', 1150, 1400, 340, 18, 140, { kind: 'tank', weapon: 'ball' }, { rate: 2.5, armor: { melee: 0.3, ranged: 0.35 }, crush: 1, train: +(1.8 * ltt(1150, L7)).toFixed(2) }),
    // Atomic Age - shared (Bronze tiers x13). Infantry is the base unit. jet: from this age on only anti-air units
    // (aa), other planes and castle towers can hit planes - not ordinary troops.
    C_inf:      U('Infantry', 'Riflemen of the Cold War. Take cover in trenches. Cannot hit jets.', L9, 1010, 450, 45, 150, inf('musket'), { rate: 2.5, cover: 1, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    C_at:       U('Anti-Armor Specialist', 'Rocket launchers: five times the damage against tanks and four times against trucks and personnel carriers. Cannot hit jets.', 640, 1000, 380, 45, 150, inf('bazooka'), { rate: 2.5, bonus: { tank: 4, truck: 3 }, train: ltt(640, L9) }),
    C_spec:     U('Spec Ops', 'Elite infantry with shoulder-fired anti-air missiles: the only ground troops that can hit jets, and they go for planes first. Half again as deadly against infantry.', 650, 950, 380, 50, 160, inf('musket', { aaKit: 1 }), { rate: 2, aa: 1, airFirst: 1, cover: 1, bonus: { inf: 0.5 }, train: ltt(650, L9) }),
    C_mech:     U('Mechanized Infantry', 'An armored personnel carrier that drops two Infantry near the front, like the trucks of the last war but much tougher.', 990, 900, 0, 110, MELEE, { kind: 'truck', apc: 1 }, { carry: ['C_inf', 'C_inf'], bounty: 300, train: ltt(990, L9) }),
    // Americans (Atomic Age)
    U_f16:      U('F-16 Fighting Falcon', 'Jet fighter: hunts enemy planes first, half damage against ground targets. Stronger than the MiG-29, a little slower.', 900, 800, 260, 230, 170, { kind: 'plane', weapon: 'musket', jet: 'f16' }, { plane: 1, jet: 1, airFirst: 1, groundMult: 0.5, rate: 1, train: ltt(900, L9) }),
    U_b52:      U('B-52 Stratofortress', 'Heavy jet bomber: enormous bomb loads, double damage to castles and trenches, half again against tanks. Very expensive. Cannot fight planes.', 3200, 1600, 1000, 140, 240, { kind: 'plane', weapon: 'bomb', bomber: 1, jet: 'b52' }, { plane: 1, jet: 1, noAir: 1, baseBonus: 1, bonus: { trench: 1, tank: 0.5 }, rate: 3.5, train: +(1.2 * ltt(3200, L9)).toFixed(2) }),
    U_m60:      U('M60 Patton', 'Heavily armored main battle tank: the most health and armor of the age. Rolls over trenches.', 1800, 2900, 650, 55, 150, { kind: 'tank', weapon: 'ball', m60: 1 }, { rate: 2.5, armor: { melee: 0.4, ranged: 0.4 }, crush: 1, bonus: { trench: 1 }, train: ltt(1800, L9) }),
    // Soviets (Atomic Age)
    V_mig29:    U('MiG-29', 'Jet fighter: faster than the F-16 but a little weaker. Hunts enemy planes first, half damage against ground targets.', 760, 700, 230, 260, 170, { kind: 'plane', weapon: 'musket', jet: 'mig29' }, { plane: 1, jet: 1, airFirst: 1, groundMult: 0.5, rate: 1, train: ltt(760, L9) }),
    V_tu16:     U('Tu-16 Badger', 'Jet bomber: the last war\'s bomber reborn with jet engines. Double damage to castles and trenches, half again against tanks. Cannot fight planes.', 1600, 930, 400, 170, 240, { kind: 'plane', weapon: 'bomb', bomber: 1, jet: 'tu16' }, { plane: 1, jet: 1, noAir: 1, baseBonus: 1, bonus: { trench: 1, tank: 0.5 }, rate: 3, train: +(1.2 * ltt(1600, L9)).toFixed(2) }),
    V_t62:      U('T-62', 'Economical tank with a quick-firing gun. Rolls over trenches.', 1350, 2300, 560, 58, 150, { kind: 'tank', weapon: 'ball', t62: 1 }, { rate: 1.8, armor: { melee: 0.3, ranged: 0.3 }, crush: 1, bonus: { trench: 1 }, train: ltt(1350, L9) }),
    // Information Age - shared (Bronze tiers x17.3). Regular Infantry is the base unit. Combat drones fly in the jet lane
    // (only anti-air units and aircraft can hit them); a Technical Infantryman's own small drone flies low, just ahead of him.
    // stay: a carrier that drops its riders behind it and keeps fighting.
    I_inf:      U('Regular Infantry', 'Professional soldiers in body armor: a better version of the last age\'s riflemen. Take cover in trenches. Cannot hit jets or combat drones.', L10, 1345, 600, 45, 150, inf('musket'), { rate: 2.5, armor: { melee: -0.1, ranged: 0.15 }, cover: 1, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    I_ins:      U('Insurgent Infantry', 'Irregular fighters: less health and much less protection than Regular Infantry, but they shoot from further away and train fast. Cannot hit jets or combat drones.', 420, 1000, 520, 45, 180, inf('musket', { insurgent: 1 }), { rate: 2.5, armor: { melee: -0.3, ranged: -0.25 }, train: +(0.7 * ltt(420, L10)).toFixed(2) }),
    I_tech:     U('Technical Infantry', 'A soldier with anti-air missiles who flies a small attack drone ahead of him. He can hit jets and combat drones and goes for aircraft first; his drone strikes ground targets only.', 620, 1200, 560, 45, 150, inf('musket', { aaKit: 1, antenna: 1, withDrone: 1 }), { spawns: ['I_drone', 'I_techinf'], train: ltt(620, L10) }),
    I_techinf:  U('Technical Infantry', 'Anti-air missiles: can hit jets and combat drones, and goes for aircraft first. A little weaker than Regular Infantry.', 460, 1200, 560, 45, 150, inf('musket', { aaKit: 1, antenna: 1 }), { rate: 2.5, aa: 1, airFirst: 1, cover: 1 }),
    I_drone:    U('Attack Drone', 'Flies low, just ahead of its operator: fragile, and strikes ground targets only. Friendly troops pass beneath it.', 160, 350, 300, 50, 120, { kind: 'drone', weapon: 'bomb' }, { rate: 2, noAir: 1, pass: 1 }),
    I_ifv:      U('Anti-Infantry Mechanized', 'An infantry fighting vehicle: drops two Regular Infantry behind it near the front, then stays to give covering fire with its autocannon, half again as deadly against infantry, while they move up past it. Cannot hit jets or combat drones.', 1650, 900, 300, 110, 170, { kind: 'truck', ifv: 1, weapon: 'musket' }, { rate: 1.5, carry: ['I_inf', 'I_inf'], stay: 1, pass: 1, bonus: { inf: 0.5 }, bounty: 1650 - 2 * L10, train: ltt(1650, L10) }),
    // ICBM: each hit is worth a little more (about 1.1x) than the launcher's price in castle repairs, with a very long reload
    I_icbm:     U('ICBM Launcher', 'Strategic missile launcher: from far behind the lines it fires a missile at the enemy castle every 90 seconds, each hit worth a little more than the launcher costs. The missiles fly too high for planes or anti-air to stop, so destroy the launcher. Takes 8 seconds to raise its missile; once set up, friendly units drive past it. Never targets units.', 1600, 1200, 2350, 40, 1200, { kind: 'truck', tel: 1, weapon: 'icbm' }, { siege: 1, setup: 8, rate: 90, train: ltt(1600, L10) }),
    // Americans (Information Age)
    N_f35:      U('F-35 Lightning II', 'Stealthy multirole jet: full damage against everything and the longest reach of any aircraft. Very strong and very expensive; two Technical Infantry can bring one down. Hunts aircraft first.', 2600, 1500, 480, 220, 240, { kind: 'plane', weapon: 'musket', jet: 'f35' }, { plane: 1, jet: 1, airFirst: 1, rate: 1.2, train: ltt(2600, L10) }),
    N_m1:       U('M1 Abrams', 'Heavily armored main battle tank: the most health and armor of the age. Rolls over trenches.', 2000, 3850, 860, 55, 150, { kind: 'tank', weapon: 'ball', m1: 1 }, { rate: 2.5, armor: { melee: 0.45, ranged: 0.45 }, crush: 1, bonus: { trench: 1 }, train: ltt(2000, L10) }),
    N_reaper:   U('MQ-9 Reaper', 'Combat drone in the jet lane: only anti-air units, aircraft and castle towers can hit it. Like a jet fighter but weaker and cheaper: hunts aircraft first, half damage against ground targets.', 650, 700, 240, 150, 170, { kind: 'plane', weapon: 'rocket', jet: 'reaper' }, { plane: 1, jet: 1, uav: 1, airFirst: 1, groundMult: 0.5, rate: 1, train: ltt(650, L10) }),
    // Russians (Information Age)
    K_su57:     U('Su-57', 'Multirole jet: full damage against everything and long reach; the fastest and cheapest of the three, but the lightest. Very strong and very expensive; two Technical Infantry can bring one down. Hunts aircraft first.', 2200, 1400, 460, 260, 220, { kind: 'plane', weapon: 'musket', jet: 'su57' }, { plane: 1, jet: 1, airFirst: 1, rate: 1.2, train: ltt(2200, L10) }),
    K_t90:      U('T-90', 'Economical tank with an autoloader: fires faster than any other tank of the age. Rolls over trenches.', 1500, 3050, 740, 58, 150, { kind: 'tank', weapon: 'ball', t90: 1 }, { rate: 1.8, armor: { melee: 0.3, ranged: 0.3 }, crush: 1, bonus: { trench: 1 }, train: ltt(1500, L10) }),
    K_orion:    U('Orion', 'Combat drone in the jet lane: only anti-air units, aircraft and castle towers can hit it. Like a jet fighter but weaker and cheaper: hunts aircraft first, half damage against ground targets.', 650, 700, 240, 150, 170, { kind: 'plane', weapon: 'rocket', jet: 'orion' }, { plane: 1, jet: 1, uav: 1, airFirst: 1, groundMult: 0.5, rate: 1, train: ltt(650, L10) }),
    // Chinese (Information Age)
    H_j20:      U('J-20', 'Multirole jet: full damage against everything and long reach; the toughest of the three. Very strong and very expensive; two Technical Infantry can bring one down. Hunts aircraft first.', 2500, 1600, 460, 230, 220, { kind: 'plane', weapon: 'musket', jet: 'j20' }, { plane: 1, jet: 1, airFirst: 1, rate: 1.2, train: ltt(2500, L10) }),
    H_type99:   U('Type 99', 'Main battle tank with the hardest-hitting gun and the longest reach of the age. Rolls over trenches.', 1800, 3400, 1000, 55, 165, { kind: 'tank', weapon: 'ball', type99: 1 }, { rate: 2.8, armor: { melee: 0.35, ranged: 0.35 }, crush: 1, bonus: { trench: 1 }, train: ltt(1800, L10) }),
    H_wingloong: U('Wing Loong II', 'Combat drone in the jet lane: only anti-air units, aircraft and castle towers can hit it. Like a jet fighter but weaker and cheaper: hunts aircraft first, half damage against ground targets.', 650, 700, 240, 150, 170, { kind: 'plane', weapon: 'rocket', jet: 'wingloong' }, { plane: 1, jet: 1, uav: 1, airFirst: 1, groundMult: 0.5, rate: 1, train: ltt(650, L10) }),
    // The Near Future - three AI-run factions with no units in common (Bronze tiers x23).
    // AI-Optimized Capitalism: good value, insured. replicate: builds a copy of itself after `every` seconds out of
    // combat (no enemy in reach, no hits taken), standing still for `build` seconds; up to `max` alive per player.
    // lease: leaves the battle after this many seconds. robot: Faraday trenches shield against it.
    M_con:      U('Security Contractor', 'Private soldier with a smart rifle: good stats for the price, no frills. Insured. Takes cover in trenches. Cannot hit jets or combat drones.', L11, 1790, 800, 45, 150, inf('musket', { contractor: 1 }), { rate: 2.5, armor: { melee: -0.1, ranged: 0.15 }, cover: 1, insured: 0.2, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    M_rep:      U('Self-Replicating Robot', 'Very weak, but after 15 seconds with no enemy in reach and no hits taken it stops and builds a copy of itself in 3 seconds, and the copies do the same: left alone, a few become a swarm (up to 24). A hit stops the building. Copies earn no kill reward, refund or calamity charge. Insured.', 300, 800, 350, 50, 110, { kind: 'robot', weapon: 'musket' }, { rate: 2, robot: 1, insured: 0.2, replicate: { every: 15, build: 3, max: 24 }, train: ltt(300, L11) }),
    M_int:      U('Interceptor Team', 'Anti-air missile troops: hit jets and combat drones and go for aircraft first; weaker against ground troops. Insured.', 540, 1700, 700, 45, 170, inf('musket', { aaKit: 1, contractor: 1 }), { rate: 2.5, aa: 1, airFirst: 1, cover: 1, groundMult: 0.85, insured: 0.2, train: ltt(540, L11) }),
    M_tank:     U('Driverless Tank', 'A tank with no crew to pay: close to the strongest tanks for less gold. Rolls over trenches. Insured.', 2000, 4700, 1050, 58, 150, { kind: 'tank', weapon: 'ball', driverless: 1 }, { rate: 2.5, armor: { melee: 0.4, ranged: 0.4 }, crush: 1, bonus: { trench: 1 }, robot: 1, insured: 0.2, train: ltt(2000, L11) }),
    M_gun:      U('Leased Gunship', 'Heavy attack aircraft at about half a jet\'s price, but the lease runs out: it flies away after 60 seconds (no refund for that). Only anti-air units, aircraft and castle towers can hit it. Insured while it fights.', 1400, 1300, 300, 140, 210, { kind: 'plane', weapon: 'rocket', jet: 'gunship' }, { plane: 1, jet: 1, rate: 1.2, lease: 60, insured: 0.2, train: ltt(1400, L11) }),
    M_hyp:      U('Hypersonic Battery', 'From far behind the lines it fires a hypersonic missile at the enemy castle every 75 seconds; nothing can intercept it, so destroy the battery. Takes 6 seconds to set up; once set, friendly units drive past it. Never targets units. Insured.', 1800, 1500, 3100, 40, 1250, { kind: 'truck', tel: 1, hyper: 1, weapon: 'icbm' }, { siege: 1, setup: 6, rate: 75, insured: 0.2, train: ltt(1800, L11) }),
    // AI-Controlled Socialism: collective. batch: queued back to back, up to this many train together in the time of
    // one. builds: the trench a builder digs. guard: share of the damage aimed at the units right next to it that it
    // takes instead. sync: fires this much faster for each other battery of its kind beside it (up to three).
    P_guard:    U("People's Guard", 'Riflemen: a little weaker alone than other soldiers, stronger packed together. Click again while one is queued to train up to three at once in the time of one. Take cover in trenches. Cannot hit jets or combat drones.', 520, 1650, 720, 45, 150, inf('musket', { people: 1 }), { rate: 2.5, armor: { melee: -0.1, ranged: 0.15 }, cover: 1, collective: 0.05, batch: 3, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    P_node:     U('Command Node Officer', 'Barely armed, but every friendly unit within reach of his command node fights 25% harder and moves 20% faster. Cannot hit jets or combat drones.', 750, 1500, 300, 45, 150, inf('musket', { people: 1, node: 1 }), { rate: 2.5, cover: 1, collective: 0.05, aura: { atk: 0.25, move: 0.2, range: 150 }, train: ltt(750, L11) }),
    P_def:      U('Defence Brigade', 'The first time the enemy comes in range, digs a trench with a Faraday cage and fights from it: the trench and everyone inside take half damage from drones, aircraft and robots, and any infantry in it gets trench cover. Enemies must destroy it to get past. Cannot hit jets or combat drones.', 720, 1600, 560, 45, 150, inf('musket', { people: 1, shovel: 1 }), { rate: 2.5, cover: 1, builder: 1, builds: 'T_faraday', collective: 0.05, train: ltt(720, L11) }),
    T_faraday:  U('Faraday Trench', 'A trench under a Faraday cage: the trench and everyone inside take half damage from drones, aircraft and robots, and infantry in it get trench cover. Enemies must destroy it to get past.', 0, 1600, 0, 0, 0, { kind: 'trench', faraday: 1 }, { structure: 1, pass: 1, faraday: 0.5, armor: { melee: 0, ranged: 0.8 } }),
    P_bulwark:  U('Bulwark Tank', 'Heavy tank with shield panels: takes 30% of the damage aimed at the units right next to it. Rolls over trenches.', 2300, 5600, 950, 50, 150, { kind: 'tank', weapon: 'ball', bulwark: 1 }, { rate: 2.5, armor: { melee: 0.45, ranged: 0.45 }, crush: 1, bonus: { trench: 1 }, guard: 0.3, collective: 0.05, train: ltt(2300, L11) }),
    P_swarm:    U('Swarm Drones', 'Four small combat drones in the jet lane: only anti-air units, aircraft and castle towers can hit them. They hunt aircraft first, grow stronger together and do little damage to ground targets.', 1200, 480, 220, 150, 150, { kind: 'plane', weapon: 'musket', jet: 'swarm' }, { spawns: ['P_drone', 'P_drone', 'P_drone', 'P_drone'], plane: 1, jet: 1, uav: 1, train: ltt(1200, L11) }),
    P_drone:    U('Swarm Drone', 'One of a swarm: hunts aircraft first, stronger with its swarm around it, a quarter damage against ground targets. Only anti-air units, aircraft and castle towers can hit it.', 300, 480, 220, 150, 150, { kind: 'plane', weapon: 'musket', jet: 'swarm' }, { plane: 1, jet: 1, uav: 1, airFirst: 1, groundMult: 0.25, collective: 0.05, rate: 1, w: 26 }),
    P_rail:     U('Railgun Battery', 'Shells the enemy castle from far behind the lines, firing faster for each other Railgun Battery beside it (up to three). Takes 4 seconds to set up; once set, friendly units drive past it. Never targets units.', 1600, 1300, 2300, 40, 1050, { kind: 'truck', rail: 1, weapon: 'rail' }, { siege: 1, setup: 4, rate: 50, sync: 0.25, collective: 0.05, train: ltt(1600, L11) }),
    // AI Worshippers: zeal. charge: speed until its first blow. rage: up to this much extra damage as it loses health.
    // blast: explodes when killed, hurting enemies within r (and the castle). once: blows up with its first strike.
    // hover: levitates above the battle like a low aircraft: melee troops cannot reach it, any shooter can.
    Z_aco:      U('Acolyte', 'Cheap and quick to raise: rushes in until its first shot. Trains in half the time; the enemy castle hits it 50% harder. Cannot hit jets or combat drones.', 340, 1300, 560, 45, 130, inf('musket', { robe: 1 }), { rate: 2.5, charge: 95, zeal: 1, train: +(0.5 * LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    Z_psycho:   U('Cyberpsycho', 'Twice a soldier\'s health, and the more it is hurt the harder it hits: near death, about twice as hard. Trains in half the time; the enemy castle hits it 50% harder.', 900, 3600, 700, 52, MELEE, inf('sword', { psycho: 1 }), { rate: 1.6, armor: { melee: 0.1, ranged: 0.1 }, rage: 1, zeal: 1, train: +(0.5 * ltt(900, L11)).toFixed(2) }),
    Z_martyr:   U('Martyr', 'Carries an overloaded power core: when killed it explodes, hurting every enemy close by, and the enemy castle if it is near. Trains in half the time; the enemy castle hits it 50% harder.', 600, 1300, 260, 55, MELEE, inf('spear', { robe: 1, core: 1 }), { rate: 1.5, blast: { dmg: 2000, r: 70 }, zeal: 1, train: +(0.5 * ltt(600, L11)).toFixed(2) }),
    Z_asc:      U('Ascended', 'A levitating cyborg: hovers above the battle, so melee troops cannot reach it, but any shooter can. Heavy and long-ranged; cannot hit aircraft. Its kills help charge your calamity. Trains in half the time; the enemy castle hits it 50% harder.', 1950, 2600, 650, 40, 190, inf('beam', { ascended: 1 }), { plane: 1, hover: 1, noAir: 1, rate: 2.2, sacrifice: 0.5, zeal: 1, train: +(0.5 * ltt(1950, L11)).toFixed(2) }),
    Z_seraph:   U('Seraph Drone', 'Kamikaze drone in the jet lane: dives into an aircraft (its first choice) or a ground target and blows up with one huge hit. Only anti-air units, aircraft and castle towers can hit it. Trains in half the time; the enemy castle hits it 50% harder.', 500, 650, 2400, 170, 30, { kind: 'plane', weapon: 'bomb', jet: 'seraph' }, { plane: 1, jet: 1, uav: 1, airFirst: 1, once: 1, zeal: 1, rate: 1, train: +(0.5 * ltt(500, L11)).toFixed(2) }),
    // Second World War - shared (Bronze tiers x9.8). Infantry is the base unit.
    // carry: units a truck drops; groundMult: damage factor against ground targets; airFirst: fighters go for planes;
    // noAir: cannot attack planes; setup: must stand still this long before firing.
    W_inf:      U('Infantry', 'Riflemen, tougher than the last war\'s. Take cover in trenches.', L8, 760, 340, 45, 150, inf('musket'), { rate: 2.5, cover: 1, train: +(LIGHT_TRAIN / RANGED_TRAIN).toFixed(4) }),
    W_lart:     U('Light Artillery', 'Mobile field gun: lobs heavy shells over its own lines at troops and vehicles, and hits castles half again as hard. Tougher and faster than older field guns.', 415, 330, 520, 45, 220, { kind: 'cannon', weapon: 'ball', small: 1, modern: 1 }, { rate: 3.5, baseBonus: 0.5, train: ltt(415, L8) }),
    W_motor:    U('Motorized Infantry', 'A fast, fragile truck that drops two Infantry: where it dies, when the enemy blocks the road, or near the middle of the field (it drives on until they can hit an enemy siege gun if there is one).', 970, 150, 0, 125, MELEE, { kind: 'truck' }, { carry: ['W_inf', 'W_inf'], bounty: 150, train: ltt(970, L8) }),
    W_fighter:  U('Light Fighter', 'Hunts enemy planes first; a quarter less damage against ground targets. Expensive.', 560, 400, 150, 160, 130, { kind: 'plane', weapon: 'musket', mono: 1 }, { plane: 1, airFirst: 1, groundMult: 0.75, rate: 1.2, train: ltt(560, L8) }),
    W_bomber:   U('Bomber', 'Air artillery: bombs targets from well back, with double damage to trenches and castles and half again against tanks. Cannot fight other planes. Slow and costly.', 1350, 700, 300, 110, 220, { kind: 'plane', weapon: 'bomb', bomber: 1 }, { plane: 1, noAir: 1, baseBonus: 1, bonus: { trench: 1, tank: 0.5 }, rate: 3.4, train: +(1.2 * ltt(1350, L8)).toFixed(2) }),
    // Americans
    A_sherman:  U('Sherman', 'The best tank for its price this age: solid armor, a good gun, and a little quicker than infantry. Rolls over old trenches.', 1080, 1500, 480, 55, 140, { kind: 'tank', weapon: 'ball', sherman: 1 }, { rate: 2.5, armor: { melee: 0.3, ranged: 0.25 }, crush: 1, bonus: { trench: 1 }, train: ltt(1080, L8) }),
    A_p51:      U('P-51 Mustang', 'Elite fighter: longer reach and a little tougher than a Light Fighter, trains just as fast. A quarter less damage against ground targets.', 680, 470, 150, 170, 150, { kind: 'plane', weapon: 'musket', mono: 1, p51: 1 }, { plane: 1, airFirst: 1, groundMult: 0.75, rate: 1.2, train: ltt(560, L8) }),
    // Soviets
    R_katyusha: U('Katyusha', 'Rocket truck: one huge salvo (three times a heavy shell) that also hits the man behind. Must stop and aim first; cannot fire at planes. Weak against tanks.', 984, 500, 780, 100, 230, { kind: 'truck', weapon: 'rocket', rockets: 1 }, { rate: 7, setup: 1.5, noAir: 1, splash: 1, train: ltt(984, L8) }),
    R_t34:      U('T-34', 'The cheapest and fastest-built tank of the age; a little weaker than the Sherman, just as fast. Rolls over old trenches.', 1050, 1400, 450, 55, 140, { kind: 'tank', weapon: 'ball', t34: 1 }, { rate: 2.5, armor: { melee: 0.3, ranged: 0.23 }, crush: 1, bonus: { trench: 1 }, train: +(0.8 * ltt(1050, L8)).toFixed(2) }),
    // Germans (Second World War)
    D_panzer:   U('Panzer IV', 'The heaviest tank of the age: most health and firepower, a little slower than other tanks. Rolls over old trenches.', 1750, 1800, 560, 48, 140, { kind: 'tank', weapon: 'ball', panzer: 1 }, { rate: 2.5, armor: { melee: 0.3, ranged: 0.25 }, crush: 1, bonus: { trench: 1 }, train: ltt(1750, L8) }),
    D_stg:      U('StG 44 Infantry', 'Assault rifles: rapid light shots, half again as deadly against infantry. A little quicker on foot.', 477, 760, 80, 50, 150, inf('musket'), { rate: 0.5, cover: 1, bonus: { inf: 0.5 }, train: ltt(477, L8) }),
    // Trench (dug by engineers; not trainable)
    T_trench:   U('Trench', 'Sandbags and dugouts. Shrugs off gunfire but infantry can storm it; enemies must destroy it to pass.', 0, 700, 0, 0, 0, { kind: 'trench' }, { structure: 1, pass: 1, armor: { melee: 0, ranged: 0.8 } }),
    // French
    v_mitr:     U('Mitrailleuse', 'Volley gun: very light hits at a very high rate, more damage over time than a rifle.', 270, 306, 22, 45, 150, { kind: 'cannon', weapon: 'musket', small: 1, mitr: 1 }, { rate: 0.2, train: ltt(270, L6) }),
    // British
    w_sharp:    U('Sharpshooter', 'Outranges every other rifle and gun crew, and hits harder than line infantry, but has less protection. Easy prey for raiders.', 480, 306, 210, 45, 210, inf('musket', { long: 1 }), { rate: 3, armor: { melee: -0.15, ranged: -0.1 }, train: ltt(480, L6) }),
    // Prussians
    u_fcannon:  U('Fast Field Cannon', 'Horse-drawn light gun: moves and fires much faster than a cannon.', 329, 120, 330, 50, 175, { kind: 'cannon', weapon: 'ball', small: 1 }, { rate: 2, train: ltt(329, L6) }),
    // Spanish
    x_conq:     U('Conquistador', 'Armored musketeer: fires a little faster, a little tougher and quicker on his feet.', 260, 260, 150, 60, 140, inf('musket', { armor: 1 }), { rate: 2.2, train: ltt(260, L5) }),
    x_pike:     U('Pikeman', 'The long pike strikes first and deals double damage to cavalry, chariots and elephants.', 123, 250, 70, 55, MELEE, inf('pike', { armor: 1 }), { reach: 26, bonus: { cavalry: 1, chariot: 1, elephant: 1 }, train: ltt(123, L5) }),
    // Ottomans
    o_jan:      U('Janissary', 'Elite musketeer: fires faster, tougher, and trains a little quicker than his cost suggests.', 280, 290, 150, 45, 140, inf('musket'), { rate: 2, train: +(0.85 * ltt(280, L5)).toFixed(2) }),
    o_sipahi:   U('Sipahi', 'Fast horseman, very cheap for his strength, but trains very, very slowly.', 155, 420, 70, 110, MELEE, { kind: 'cavalry', weapon: 'sword', armor: 1 }, { train: +(2.5 * ltt(155, L5)).toFixed(2) }),
    // Ming
    y_tribute:  U('Tribute Soldiers', 'One levy, three men: two Tribute Infantry and one Barrel Gunner leave the gate together.', 165, 140, 29, 55, MELEE, inf('spear', { shield: 1 }), { spawns: ['y_tinf', 'y_tinf', 'y_tgun'], train: ltt(165, L5) }),
    y_tinf:     U('Tribute Infantry', 'Half an infantryman: half the attack, health and armor.', 55, 140, 29, 55, MELEE, inf('spear', { shield: 1 }), { armor: { melee: 0.05, ranged: 0.125 } }),
    y_tgun:     U('Barrel Gunner', 'Half a musketeer: half the attack and health, the same range.', 55, 128, 75, 45, 140, inf('handgun'), { rate: 2.5 }),
    y_cannon:   U('Small Cannon', 'Light field gun: very heavy shot at units from beyond archer range, slow to reload. Very fragile; friends can walk past it.', 258, 80, 220, 35, 210, { kind: 'cannon', weapon: 'ball', small: 1 }, { rate: 4, pass: 1, train: ltt(258, L5) }),
    n_bamboo:   U('Bamboo Archer', 'Longbow of bamboo: reaches as far as a defence tower.', 140, 90, 25, 45, TOWER.range, inf('bow', { long: 1 })),
  };

  const CIVS = {
    sumer:   { name: 'Sumerians', units: ['s_light', 's_armored', 's_chariot', 's_slinger', 's_archer'] },
    hittite: { name: 'Hittites', units: ['i_inf', 'i_archer', 'i_armored', 'h_vassal', 'h_chariot'],
               blurb: 'Vassal Infantry (cheap, strong, slow to train) and the 3-man Heavy Chariot.' },
    egypt:   { name: 'Egyptians', units: ['i_inf', 'i_archer', 'i_armored', 'e_mchariot', 'e_rchariot'],
               blurb: 'Fast 2-man chariots: one melee, one with a bow.' },
    rome:    { name: 'Romans', units: ['a_inf', 'a_archer', 'a_aux', 'r_legion', 'r_spear'],
               blurb: 'Legionaries that boost their neighbours, and javelin-throwing Heavy Spearmen.' },
    china:   { name: 'Chinese', units: ['a_inf', 'a_archer', 'a_aux', 'c_xbow', 'c_hun'],
               blurb: 'Repeating crossbows and very fast hired Hun horse archers.' },
    byz:     { name: 'Byzantines', units: ['m_inf', 'm_archer', 'm_lcav', 'b_viking', 'b_cata'],
               blurb: 'Charging Hired Vikings and Kataphraktoi that boost their neighbours.' },
    caliph:  { name: 'Caliphate', units: ['m_inf', 'm_archer', 'm_lcav', 'k_bedcav', 'k_bedinf'],
               blurb: 'Very cheap Bedouin Horsemen and melee-armored Bedouin Swordsmen.' },
    sasan:   { name: 'Sasanids', units: ['m_inf', 'm_archer', 'm_lcav', 'p_immortal', 'p_savaran'],
               blurb: 'Immortals that avenge each other and the mighty Savaran horseman.' },
    mongol:  { name: 'Mongols', units: ['l_inf', 'l_archer', 'l_armored', 'l_onager', 'g_harcher', 'g_lancer'],
               blurb: 'Horse archers that fall back to the castle, and lancers that strike first.' },
    frank:   { name: 'Franks', units: ['l_inf', 'l_archer', 'l_armored', 'l_onager', 'f_levy', 'f_knight'],
               blurb: "Cheap, fast-training Noble's Levy and the mighty Noble Knight." },
    aztec:   { name: 'Aztecs', units: ['l_inf', 'l_archer', 'l_armored', 'l_onager', 'z_thrower', 'z_jaguar'],
               blurb: 'Atlatl Spear Throwers and Jaguar Warriors whose kills charge your calamity.' },
    france:  { name: 'French', units: ['j_inf', 'j_raider', 'j_officer', 'j_cannon', 'j_artillery', 'v_mitr'],
               blurb: 'The Mitrailleuse volley gun: tiny hits at a furious rate.' },
    britain: { name: 'British', units: ['j_inf', 'j_raider', 'j_officer', 'j_cannon', 'j_artillery', 'w_sharp'],
               blurb: 'Sharpshooters with the longest reach on the field.' },
    prussia: { name: 'Prussians', units: ['j_inf', 'j_raider', 'j_officer', 'j_cannon', 'j_artillery', 'u_fcannon'],
               blurb: 'Fast Field Cannons that move and fire far quicker than ordinary guns.' },
    us9:     { name: 'Americans', units: ['C_inf', 'C_at', 'C_spec', 'C_mech', 'U_f16', 'U_b52', 'U_m60'],
               blurb: 'The F-16 Fighting Falcon, the devastating B-52 and the heavily armored M60 Patton.' },
    su9:     { name: 'Soviets', units: ['C_inf', 'C_at', 'C_spec', 'C_mech', 'V_mig29', 'V_tu16', 'V_t62'],
               blurb: 'The fast MiG-29, the Tu-16 jet bomber and the economical, quick-firing T-62.' },
    us10:    { name: 'Americans', units: ['I_inf', 'I_ins', 'I_tech', 'I_ifv', 'I_icbm', 'N_f35', 'N_m1', 'N_reaper'],
               blurb: 'The F-35 multirole jet, the heavily armored M1 Abrams and the MQ-9 Reaper drone.' },
    ru10:    { name: 'Russians', units: ['I_inf', 'I_ins', 'I_tech', 'I_ifv', 'I_icbm', 'K_su57', 'K_t90', 'K_orion'],
               blurb: 'The fast Su-57 multirole jet, the economical, quick-firing T-90 and the Orion drone.' },
    cn10:    { name: 'Chinese', units: ['I_inf', 'I_ins', 'I_tech', 'I_ifv', 'I_icbm', 'H_j20', 'H_type99', 'H_wingloong'],
               blurb: 'The tough J-20 multirole jet, the hard-hitting Type 99 and the Wing Loong II drone.' },
    cap11:   { name: 'AI-Optimized Capitalism', units: ['M_con', 'M_rep', 'M_int', 'M_tank', 'M_gun', 'M_hyp'],
               blurb: 'Insured: a fifth of a unit\'s price comes back when it is destroyed. Self-Replicating Robots, Leased Gunships and Hypersonic Batteries.' },
    soc11:   { name: 'AI-Controlled Socialism', units: ['P_guard', 'P_node', 'P_def', 'P_bulwark', 'P_swarm', 'P_rail'],
               blurb: 'Collective: units hit harder with friends close by, and People\'s Guards train three at a time. Command Node Officers, Faraday trenches and Bulwark Tanks.' },
    cult11:  { name: 'AI Worshippers', units: ['Z_aco', 'Z_psycho', 'Z_martyr', 'Z_asc', 'Z_seraph'],
               blurb: 'Zeal: everything trains in half the time, but the enemy castle hits them 50% harder. Cyberpsychos, Martyrs and the levitating Ascended.' },
    usa:     { name: 'Americans', units: ['W_inf', 'W_lart', 'W_motor', 'W_fighter', 'W_bomber', 'A_sherman', 'A_p51'],
               blurb: 'The Sherman, best tank for its price, and the P-51 Mustang fighter.' },
    ussr:    { name: 'Soviets', units: ['W_inf', 'W_lart', 'W_motor', 'W_fighter', 'W_bomber', 'R_katyusha', 'R_t34'],
               blurb: 'Katyusha rocket salvos and the cheap, quickly built T-34.' },
    wehr:    { name: 'Germans', units: ['W_inf', 'W_lart', 'W_motor', 'W_fighter', 'W_bomber', 'D_panzer', 'D_stg'],
               blurb: 'The heavy Panzer IV and StG 44 assault infantry.' },
    tommy:   { name: 'British', units: ['q_inf', 'q_eng', 'q_at', 'q_hsa', 'q_scout', 'B_col', 'B_mk1'],
               blurb: 'Colonial Expeditions of two riflemen, and the trench-crushing Mark I tank.' },
    kaiser:  { name: 'Germans', units: ['q_inf', 'q_eng', 'q_at', 'q_hsa', 'q_scout', 'G_flame', 'G_a7v'],
               blurb: 'Flamethrowers that burn two men at once, and the cheap but slow-built A7V tank.' },
    spain:   { name: 'Spanish', units: ['d_inf', 'd_musket', 'd_wagon', 'd_cannon', 'x_conq', 'x_pike'],
               blurb: 'Armored Conquistadors and long Pikemen that wreck cavalry.' },
    ottoman: { name: 'Ottomans', units: ['d_inf', 'd_musket', 'd_wagon', 'd_cannon', 'o_jan', 'o_sipahi'],
               blurb: 'Fast-firing Janissaries and cheap but slow-to-train Sipahi horsemen.' },
    ming:    { name: 'Ming', units: ['d_inf', 'd_musket', 'd_wagon', 'd_cannon', 'y_tribute', 'y_cannon'],
               blurb: 'Tribute Soldiers that come three at a time, and Small Cannons.' },
    india:   { name: 'Indians', units: ['a_inf', 'a_archer', 'a_aux', 'n_elephant', 'n_bamboo'],
               blurb: 'War Elephants and Bamboo Archers with double range.' },
  };

  // cost = gold to enter the age: 3 minutes of the previous age's passive income.
  // cal = the age's calamity: a disease cast on every enemy unit on the field.
  const AGES = [
    { name: 'Bronze Age', civs: ['sumer'], cost: 0,
      cal: { name: 'Marsh Fever', dur: 5, info: 'Fever from the river marshes sickens every enemy unit.' } },
    { name: 'Iron Age', civs: ['hittite', 'egypt'], cost: 420,
      cal: { name: 'Pestilence', dur: 6, slow: 0.6, info: 'Sickens every enemy unit and slows them.' } },
    { name: 'Classical Antiquity', civs: ['rome', 'china', 'india'], cost: 480,
      cal: { name: 'Great Plague', dur: 7, weak: 0.7, info: 'Sickens every enemy unit and weakens their attacks.' } },
    { name: 'Early Middle Ages', civs: ['byz', 'caliph', 'sasan'], cost: 640,
      cal: { name: 'Plague of Justinian', dur: 8, slow: 0.75, weak: 0.8, info: 'Sickens every enemy unit, slowing them and weakening their attacks.' } },
    { name: 'Late Middle Ages', civs: ['mongol', 'frank', 'aztec'], cost: 850,
      note: `From this age on, Light Infantry's training time no longer grows with its cost, only with the age speed-up. Every other unit's time is worked out from it: twice the cost takes 1.5 times as long.`,
      cal: { name: 'Black Death', dur: 9, slow: 0.7, weak: 0.75, info: 'The great pestilence: sickens every enemy unit, slowing them and weakening their attacks.' } },
    { name: 'Age of Discovery', civs: ['spain', 'ottoman', 'ming'], cost: 1130,
      cal: { name: 'Smallpox', dur: 10, slow: 0.7, weak: 0.7, info: 'Carried across oceans: sickens every enemy unit, slowing them and weakening their attacks.' } },
    { name: 'Industrial Age', civs: ['france', 'britain', 'prussia'], cost: 1500, trainMult: 1.2,   // slower production on top of the age speed-up
      note: 'National Infantry is now the base unit: every other unit\'s training time is worked out from it.',
      cal: { name: 'Cholera', dur: 10, slow: 0.7, weak: 0.7, info: 'Spread through crowded cities and camps: sickens every enemy unit, slowing them and weakening their attacks.' } },
    { name: 'The Great War', civs: ['tommy', 'kaiser'], cost: 2000,
      note: 'A new front opens in the air: planes fly over the battle and ignore ground troops in their way. Engineers dig trenches that riflemen take cover in; the enemy must destroy a trench to get past it.',
      cal: { name: 'Spanish Flu', dur: 10, slow: 0.7, weak: 0.7, info: 'The great pandemic: sickens every enemy soldier on the ground (planes are spared), slowing them and weakening their attacks.' } },
    { name: 'Second World War', civs: ['usa', 'ussr', 'wehr'], cost: 2650,
      note: 'Fighters hunt other planes; bombers cannot, but hit trenches and tanks hard. Motorized Infantry trucks drop two riflemen near the front.',
      cal: { name: 'Typhus', dur: 10, slow: 0.7, weak: 0.7, info: 'Lice-borne fever in the camps and lines: sickens every enemy soldier on the ground (planes are spared), slowing them and weakening their attacks.' } },
    { name: 'Atomic Age', civs: ['us9', 'su9'], cost: 3530,
      note: 'Jets fly too high and fast for ordinary troops: from this age on only anti-air units (Spec Ops), other planes and castle towers can hit planes. The plague is replaced by the atomic bomb, which also wrecks part of the enemy castle.',
      cal: { name: 'Atomic Bomb', dur: 3, nuke: 0.15, info: 'Blast and radiation strike every enemy unit on the ground (planes are spared), and the enemy castle loses 15% of its health.' } },
    { name: 'Information Age', civs: ['us10', 'ru10', 'cn10'], cost: 4690,
      note: 'Combat drones join the jets: only anti-air units (Technical Infantry), aircraft and castle towers can hit them. Technical Infantry also fly a small drone just ahead of them that ground troops can shoot down. The Anti-Infantry Mechanized drops two soldiers behind it and stays to fight. ICBM Launchers hit the enemy castle from far behind the lines with missiles nothing can intercept: destroy the launcher to stop them.',
      cal: { name: 'Hydrogen Bomb', dur: 3, nuke: 0.15, info: 'A thermonuclear warhead: blast and radiation strike every enemy unit on the ground (aircraft are spared), and the enemy castle loses 15% of its health.' } },
    { name: 'The Near Future', civs: ['cap11', 'soc11', 'cult11'], cost: 6240,
      note: 'Three AI-run factions take the place of nations, with no units in common.',
      cal: { name: 'Hydrogen Bomb', dur: 3, nuke: 0.15, info: 'A thermonuclear warhead: blast and radiation strike every enemy unit on the ground (aircraft are spared), and the enemy castle loses 15% of its health.' } },
  ];
  const AVENGE_MAX = 0.45;
  // Each new age trains every unit AGE_TRAIN times as long as the age before it, so advancing pays off in units too.
  const AGE_TRAIN = 0.95;
  AGES.forEach((a, i) => {
    const done = new Set();
    for (const c of a.civs) for (const k of CIVS[c].units) for (const m of [k, ...(UNITS[k].spawns || [])])
      if (!done.has(m)) { done.add(m); UNITS[m].train = +(UNITS[m].train * Math.pow(AGE_TRAIN, i) * (a.trainMult || 1)).toFixed(2); }
  });
  // Catch-up: advancing costs CATCH_UP less while your rival is already in a later age.
  const CATCH_UP = 0.3;
  // sandbox: s.opt.last caps the ages; s.opt.all gives each age's full roster (civ 'all<age>') instead of a choice of civilizations
  const nextAge = (s, P) => P.age < (s.opt && s.opt.last !== undefined ? s.opt.last : AGES.length - 1) ? AGES[P.age + 1] : null;
  AGES.forEach((a, i) => { CIVS['all' + i] = { name: a.name + ' units', all: 1, units: [...new Set([].concat(...a.civs.map(c => CIVS[c].units)))], blurb: 'Every unit of the age.' }; });
  const ageCost = (s, p) => { const P = s.players[p], next = nextAge(s, P); return next ? Math.round(next.cost * (s.players[1 - p].age > P.age ? 1 - CATCH_UP : 1)) : Infinity; };
  const CAL_RISE = 0.25;
  // Castle repair: REPAIR of max health for REPAIR_PRICE of the next age's full price (the last age uses its own price x BOOST).
  const REPAIR = 0.2, REPAIR_PRICE = 0.5;
  // Tower upgrades: from the Iron Age on, up to TOWER_LEVELS levels of +TOWER_STEP damage each, kept through the ages.
  // Level n costs n times the current age's base unit (the first unit of the civilization the player leads).
  // Kept to three levels of +15%: five levels of +20% made computer-vs-computer games about 8 minutes longer.
  const TOWER_LEVELS = 3, TOWER_STEP = 0.15;
  const towerCost = (s, p) => { const P = s.players[p], n = P.tw || 0; return n >= TOWER_LEVELS || P.age < 1 ? Infinity : (n + 1) * UNITS[CIVS[P.civ].units[0]].cost; };
  const repairCost = (s, p) => { const a = s.players[p].age; return Math.round(REPAIR_PRICE * (AGES[a + 1] ? AGES[a + 1].cost : AGES[a].cost * BOOST)); };
  const calDamage = age => Math.round(CAL_DMG * Math.pow(BOOST, age));
  const NUKE_PRICE = 1.2;   // an atomic bomb needs 20% more losses to charge than a plague of the same age
  const calNeed = age => Math.round(CAL_NEED * Math.pow(BOOST, age) * (AGES[age].cal.nuke ? NUKE_PRICE : 1));

  function newState(lvl, opt) {
    const pl = () => ({ gold: START_GOLD, age: 0, civ: 'sumer', hp: BASE_HP, max: BASE_HP, queue: [], cd: 0, tx: 0, n: 0, cal: calNeed(0), calT: -9 }) // cal = losses still needed, calT = last cast time;
    const s = { t: 0, id: 1, speed: 1, players: [pl(), pl()], units: [], dead: [], over: -1 };
    if (LEVELS[lvl]) s.players[1].lvl = lvl;   // single player: the computer's difficulty
    if (opt) {   // sandbox: start in a later age (gold, castle and calamity scaled to it)
      const a = Math.max(0, Math.min(AGES.length - 1, opt.start | 0));
      s.opt = { start: a, last: Math.max(a, Math.min(AGES.length - 1, opt.last === undefined ? AGES.length - 1 : opt.last | 0)), all: opt.all ? 1 : 0 };
      s.players.forEach(P => { P.age = a; P.civ = s.opt.all ? 'all' + a : AGES[a].civs[0]; P.max = P.hp = Math.round(BASE_HP * Math.pow(BOOST, a)); P.gold = Math.round(START_GOLD * Math.pow(BOOST, a)); P.cal = calNeed(a); });
    }
    return s;
  }

  // The only way players change the state. Input is untrusted (comes off the network).
  function command(s, p, c) {
    const P = s.players[p];
    if (!P || !c || s.over >= 0) return;
    if (c.t === 'train') {
      if (!CIVS[P.civ].units.includes(c.k)) return;
      const u = UNITS[c.k], last = P.queue[P.queue.length - 1];
      if (P.gold < u.cost) return;
      // batch units (People's Guard) stack onto the last queue entry of their kind and train together in the time of one
      if (u.batch && last && last.k === c.k && (last.n || 1) < u.batch) { P.gold -= u.cost; last.n = (last.n || 1) + 1; return; }
      if (P.queue.length >= QUEUE_MAX) return;
      P.gold -= u.cost;
      P.queue.push({ k: c.k, left: u.train });
    } else if (c.t === 'age') {
      const next = nextAge(s, P), price = ageCost(s, p);
      if (!next || !(s.opt && s.opt.all) && !next.civs.includes(c.civ) || P.gold < price) return;
      if (s.opt && s.opt.all) c = { civ: 'all' + (P.age + 1) };
      P.gold -= price;
      P.age++;
      P.civ = c.civ;
      // the first to reach an age gets two of its base unit (each civilization's first unit) for free: a reward for
      // advancing first, set against the catch-up discount the second player gets. They leave the gate right away.
      if (s.players[1 - p].age < P.age) { const k = CIVS[P.civ].units[0]; P.queue.unshift({ k, left: 0 }, { k, left: 0 }); P.firstTo = P.age; }
      P.calUses = 0;
      if (next.cal.nuke && !AGES[P.age - 1].cal.nuke) P.cal = Math.round(P.cal * NUKE_PRICE);   // the charge carried over buys the pricier bomb
      P.max = Math.round(P.max * BOOST);
      P.hp = Math.round(P.hp * BOOST);
    } else if (c.t === 'calamity') {
      if (P.cal > 0) return;
      const cal = AGES[P.age].cal;
      P.calUses = (P.calUses || 0) + 1;   // every use in the same age needs 25% more losses than the first
      P.cal = Math.round(calNeed(P.age) * (1 + CAL_RISE * P.calUses));
      P.calT = s.t;
      if (cal.nuke) { const E = s.players[1 - p]; E.hp -= cal.nuke * E.max; P.nukeT = s.t; }   // ignores castle armor
      for (const u of s.units) if (u.p !== p && !UNITS[u.k].plane && !UNITS[u.k].structure) { u.sick = cal.dur; u.sk = P.age; u.sd = calDamage(P.age) / cal.dur; }
    } else if (c.t === 'tower') {
      const price = towerCost(s, p);
      if (P.gold < price) return;
      P.gold -= price;
      P.tw = (P.tw || 0) + 1;
    } else if (c.t === 'repair') {
      const price = repairCost(s, p);
      if (P.hp >= P.max || P.gold < price) return;
      P.gold -= price;
      P.hp = Math.min(P.max, P.hp + REPAIR * P.max);
    } else if (c.t === 'speed') {
      if ([1, 2, 3].includes(c.v)) s.speed = c.v;
    }
  }

  const dirOf = p => (p ? -1 : 1);
  const gap = (a, b) => Math.abs(a.x - b.x) - (a.w + b.w) / 2;
  // type is 'melee' or 'ranged'; calamity damage bypasses armor
  // by = attacker's unit key (none for towers), remembered for on-kill effects
  const hurt = (u, dmg, type, by) => { u.hp -= dmg * (1 - Math.min(0.9, UNITS[u.k].armor[type] + (type === 'ranged' && u.cv ? COVER : 0))); u.by = by || null; };
  // this step's bodyguards: unit -> the unit (a Bulwark Tank) taking part of the damage aimed at it
  let GUARD = new Map();
  const electronic = d => !!d && (!!d.plane || !!d.robot || d.look.kind === 'drone');
  const hit = (u, dmg, type, by) => {
    const fc = u.fc || UNITS[u.k].faraday;
    if (fc && electronic(UNITS[by])) dmg *= 1 - fc;   // a Faraday trench and everyone in it: drones, aircraft and robots do less
    const g = GUARD.get(u);
    if (g && g.hp > 0) { hurt(g, dmg * UNITS[g.k].guard, type, by); dmg *= 1 - UNITS[g.k].guard; }
    hurt(u, dmg, type, by);
  };

  function step(s) {
    if (s.over >= 0) return;
    s.t += DT;
    s.dead = s.dead.filter(d => s.t - d.t < 1.5);
    const bases = s.players.map((P, p) => ({ x: BASE_X[p], w: BASE_W, P }));
    const live = s.units.map(u => ({ u, d: UNITS[u.k], x: u.x, w: UNITS[u.k].w, atk: 0, move: 0 }));
    const side = [live.filter(o => o.u.p === 0), live.filter(o => o.u.p === 1)];   // each player's units, for the searches below
    const enter = o => { live.push(o); side[o.u.p].push(o); };
    GUARD = new Map();
    // Ground units ignore planes (they neither block nor get attacked by them here); planes see every enemy,
    // fly over ground units, and line up behind friendly planes in the air lane.
    const nearest = (from, p, same) => {
      let best = null, bg = Infinity;
      const fd = from.d, flying = fd.plane;
      for (const o of side[same ? p : 1 - p]) {
        const od = o.d;
        if (o.u === from.u || o.u.hp <= 0) continue;
        if (same && flying && !od.plane) continue;   // planes queue behind friendly planes only
        if (od.plane && (!flying || fd.noAir)) continue;   // bombers ignore planes
        if (!same && od.siege && fd.siege) continue;      // opposing siege engines roll past each other
        // friends only block when they are ahead of us
        // `pass` units and siege engines that have set up never block friends (siege engines still queue behind each other)
        if (same && ((o.x - from.x) * dirOf(p) <= 0 || od.pass || (od.siege && o.u.still >= od.setup && !fd.siege))) continue;
        const g = gap(from, o);
        if (g < bg) { bg = g; best = o; }
      }
      return best && { o: best, g: bg };
    };

    s.players.forEach((P, p) => {
      P.gold += INCOME * Math.pow(BOOST, P.age) * DT * level(P).earn;

      // training: finished units wait inside the base until the gate is clear
      // a unit with `spawns` turns into its members, which then leave one after another
      // and so does a finished batch
      const q0 = P.queue[0];
      if (q0 && q0.left <= DT && (UNITS[q0.k].spawns || q0.n > 1)) P.queue.splice(0, 1, ...(UNITS[q0.k].spawns || Array(q0.n).fill(q0.k)).map(k => ({ k, left: 0 })));
      const q = P.queue[0];
      if (q) {
        q.left = Math.max(0, q.left - DT);
        const d = UNITS[q.k], x = BASE_X[p] + dirOf(p) * (BASE_W + d.w) / 2;
        const me = { x, w: d.w };
        if (q.left === 0 && (d.plane || !live.some(o => o.u.p === p && !UNITS[o.u.k].plane && !UNITS[o.u.k].structure && gap(me, o) < GAP))) {
          P.queue.shift();
          const u = { id: s.id++, p, k: q.k, x, hp: d.hp, cd: 0, tx: x };
          s.units.push(u);
          enter({ u, d, x, w: d.w, atk: 0, move: 0 });
        }
      }

      // defence tower
      P.cd -= DT;
      let target = null, tg = Infinity;
      for (const o of live) {
        if (o.u.p === p || o.u.hp <= 0) continue;
        const g = gap(bases[p], o);
        if (g < tg) { tg = g; target = o; }
      }
      if (target && tg <= TOWER.range && P.cd <= 0) {
        hit(target.u, towerDmg(P.age) * (1 + TOWER_STEP * (P.tw || 0)) * (UNITS[target.u.k].zeal ? 1 + ZEAL_TOWER : 1), 'ranged');
        P.cd = 1;
        P.tx = target.x;
        P.ta = UNITS[target.u.k].plane ? (UNITS[target.u.k].hover ? 2 : 1) : 0;   // 2: a hovering unit, lower than the air lane
      }

      // auras: boost the friendly unit directly in front and behind, or everyone within aura.range
      const row = live.filter(o => o.u.p === p).sort((a, b) => a.x - b.x);
      row.forEach((o, i) => {
        const a = UNITS[o.u.k].aura;
        if (a) for (const n of a.range ? row : [row[i - 1], row[i + 1]]) if (n && n !== o && gap(o, n) <= (a.range || AURA_GAP)) { n.atk += a.atk; n.move += a.move; }
      });
      // collective: extra damage for every friendly unit close by
      for (const o of row) if (o.d.collective) { let n = 0; for (const f of row) if (f !== o && !f.d.structure && f.u.hp > 0 && gap(o, f) <= COLLECTIVE_GAP) n++; o.atk += Math.min(COLLECTIVE_MAX, o.d.collective * n); }
      // bodyguards: a guard takes part of the damage aimed at the units right next to it
      for (const o of row) if (o.d.guard) for (const f of row) if (f !== o && !f.d.structure && gap(o, f) <= GUARD_GAP && !GUARD.has(f.u)) GUARD.set(f.u, o.u);
      // cover: riflemen standing in one of their own trenches (any infantry in a Faraday trench), and the cage's shielding
      const trenches = row.filter(o => UNITS[o.u.k].structure);
      for (const o of row) {
        const t = trenches.find(t => Math.abs(t.x - o.x) <= t.w / 2), fd = t && t.d.faraday;
        o.u.cv = t && (o.d.cover || (fd && o.d.look.kind === 'inf')) ? 1 : 0;
        if (fd && !o.d.structure) o.u.fc = fd; else if (o.u.fc) o.u.fc = 0;
      }
      // firing line: number the ranged units from the front
      let rank = 0;
      // field guns (cannon), bombers and small drones fire over their own lines, so they neither take nor need a firing-line place
      (p ? row : row.reverse()).forEach(o => { const d = UNITS[o.u.k]; if (d.range > MELEE && !d.siege && d.look.kind !== 'cannon' && d.look.kind !== 'drone' && !d.plane) o.rank = rank++; });
    });

    for (const me of live) {
      const u = me.u, d = UNITS[u.k], dir = dirOf(u.p), enemyBase = bases[1 - u.p];
      const ill = u.sick > 0 ? AGES[u.sk].cal : null;
      u.cd -= DT;
      u.b = me.atk || me.move ? 1 : 0;
      if (ill) { u.hp -= u.sd * DT; u.sick -= DT; }
      if (u.hp <= 0 || d.structure) continue;
      if (d.lease && (u.life = (u.life || 0) + DT) >= d.lease) { u.hp = 0; u.gone = 1; continue; }   // the lease is up: it flies home
      me.x0 = u.x;

      const ranged = d.range > MELEE, type = ranged ? 'ranged' : 'melee';
      let e = nearest(me, u.p, false), eg = e ? e.g : Infinity;
      const bg = gap(me, enemyBase);
      // heavy siege artillery (trenchFire) also shells trenches in range; otherwise siege engines only shell the castle
      if (d.trenchFire) {
        let best = null;
        for (const o of live) if (o.u.p !== u.p && o.u.hp > 0 && UNITS[o.u.k].structure) { const g = gap(me, o); if (g <= d.range && (!best || g < best.g)) best = { o, g }; }
        if (best) { e = best; eg = best.g; }
      }
      // ground riflemen and gunners fire at low-flying planes in range when nothing on the ground is in reach
      // fighters go for enemy planes in range first
      if (d.airFirst) for (const o of live) if (o.u.p !== u.p && o.u.hp > 0 && UNITS[o.u.k].plane) { const g = gap(me, o); if (g <= d.range && (!e || !UNITS[e.o.u.k].plane || g < eg)) { e = { o, g }; eg = g; } }
      // trucks (carry) drop their riflemen where an enemy siege gun is in reach, when blocked (or, for a vehicle that
      // fights, when an enemy comes in range), or near the middle. A truck then drives off; a fighting vehicle (stay)
      // drops them behind it and fights on.
      if (d.carry && !u.unloaded) {
        let sg = Infinity;
        for (const o of live) if (o.u.p !== u.p && o.u.hp > 0 && UNITS[o.u.k].siege) sg = Math.min(sg, gap(me, o));
        if (sg <= 130 || (sg === Infinity && dir * (u.x - W / 2) >= 0) || eg <= Math.max(40, d.range)) {
          if (!d.stay) { u.dropped = 1; u.hp = 0; continue; }
          u.unloaded = 1;
          d.carry.forEach((k, i) => s.units.push({ id: s.id++, p: u.p, k, x: u.x - dir * (d.w / 2 + 14 + i * 26), hp: UNITS[k].hp, cd: 0, tx: u.x }));
        }
      }
      if (ranged && !d.siege && !d.plane && !d.noAir && !(eg <= d.range)) {
        for (const o of side[1 - u.p]) if (o.d.plane && o.u.hp > 0 && !o.d.highAlt && (!o.d.jet || d.aa)) { const g = gap(me, o); if (g <= d.range && g < eg) { e = { o, g }; eg = g; } }
      }
      // engineers dig in the first time the enemy comes within their range
      if (d.builder && !u.built && e && !UNITS[e.o.u.k].plane && eg <= d.range) {
        u.built = 1;
        const tk = d.builds || 'T_trench', t = { id: s.id++, p: u.p, k: tk, x: u.x, hp: UNITS[tk].hp, cd: 0, tx: u.x };
        s.units.push(t); enter({ u: t, d: UNITS[tk], x: t.x, w: UNITS[tk].w, atk: 0, move: 0 });
        u.cv = 1;
      }
      // self-replicators: out of combat for long enough, stand still and build a copy (a hit or an enemy in reach stops it)
      if (d.replicate) {
        const R = d.replicate;
        if (u.hp < (u.lh === undefined ? u.hp : u.lh) || eg <= d.range + 40) u.calm = u.bt = 0; else u.calm = (u.calm || 0) + DT;
        u.lh = u.hp;
        if (u.calm >= R.every) {
          u.bt = (u.bt || 0) + DT;
          if (u.bt >= R.build) {
            if (side[u.p].filter(o => o.u.k === u.k && o.u.hp > 0).length < R.max) {
              const c = { id: s.id++, p: u.p, k: u.k, x: u.x - dir * (d.w + 6), hp: d.hp, cd: 0, tx: u.x, copy: 1 };
              s.units.push(c); enter({ u: c, d, x: c.x, w: d.w, atk: 0, move: 0 });
            }
            u.calm = u.bt = 0;
          }
          u.still = (u.still || 0) + DT;
          continue;
        }
      }
      const f = nearest(me, u.p, true), baseReach = d.siege ? d.range : ranged ? CLOSE_IN : MELEE;
      // siege engines (siege: 1) bombard the castle from d.range and never target units;
      // d.reach lets a melee unit (a lance) strike from a little further than MELEE
      const er = d.reach || d.range, reach = d.siege ? MELEE : er;
      const speed = (d.charge && !u.hit ? d.charge : d.speed) * (1 + me.move) * (ill && ill.slow || 1);
      // riflemen in a trench hold it while the enemy approaches
      const hold = u.cv && e && !UNITS[e.o.u.k].plane && eg <= 2 * d.range;
      // chasing a unit that is falling back: close in past reach by its step, so its next step back still leaves it in reach
      const chase = e && e.o.u.rt ? UNITS[e.o.u.k].speed * DT : 0;
      const room = hold ? 0 : Math.min(speed * DT, eg - reach + 0.01 + chase, bg - baseReach + 0.01, f ? f.g - GAP : Infinity);
      // ranged units behind the firing line hold their fire against units, but everyone in reach hits a castle
      const onUnit = (d.siege ? !!e && !!UNITS[e.o.u.k].structure && eg <= d.range : eg <= er) && !(me.rank >= RANGED_LINE && !UNITS[e.o.u.k].plane);   // shooting up at aircraft isn't blocked by friends in front
      // horse archers (retreat: 1) fall back toward their own tower when an enemy closes in,
      // as long as no friendly unit blocks the way back; they keep shooting as they go
      let back = 0;
      if (d.retreat && eg < d.range * 0.5) {
        let bb = Infinity;
        for (const o of live) if (o.u.p === u.p && o.u !== u && o.u.hp > 0 && !UNITS[o.u.k].pass && (o.x - me.x) * dir < 0) bb = Math.min(bb, gap(me, o));
        back = Math.min(speed * DT, bb - GAP, gap(me, bases[u.p]) - TOWER.range * 0.5);
      }
      u.rt = back > 0 ? 1 : 0;
      if (u.rt) { u.x -= dir * back; me.x = u.x; }
      // ranged units close in on a castle, but shoot from where they stand if the way is blocked
      const onBase = !onUnit && (bg <= baseReach || (bg <= d.range && room <= 0));
      if (onUnit || onBase) {
        if (u.cd <= 0 && (!d.setup || u.still >= d.setup)) {   // setup: rocket trucks must stand still before firing
          const tgt = onUnit && UNITS[e.o.u.k];   // bonus damage, e.g. pikes against horses, raiders against guns
          const vs = tgt && d.bonus ? d.bonus[tgt.look.kind] || (tgt.range >= LONG_RANGE && d.bonus.longrange) || 0 : 0;
          const vsBase = !onUnit && d.baseBonus || 0;   // e.g. bombers hit castles twice as hard, field artillery half again
          const mult = (1 + me.atk + (u.av || 0)) * (ill && ill.weak || 1) * (1 + vs + vsBase) * (d.groundMult && !(tgt && tgt.plane) ? d.groundMult : 1) * (d.airMult && tgt && tgt.plane ? d.airMult : 1) * (d.rage ? 1 + d.rage * (1 - Math.max(0, u.hp) / d.hp) : 1), g = onUnit ? eg : bg;
          const strikes = [[d.dmg, type]];
          if (d.volley) strikes.push([d.volley, type]);
          u.m = d.melee && g <= MELEE ? 1 : 0;
          if (u.m) strikes.push([d.melee, 'melee']);
          for (const [dmg, ty] of strikes) {
            const crushing = d.crush && onUnit && UNITS[e.o.u.k].structure;   // tanks roll over trenches instead of shooting at them
            if (onUnit) hit(e.o.u, dmg * mult, crushing ? 'melee' : ty, u.k); else enemyBase.P.hp -= dmg * mult * (d.siege ? 1 : 1 - CASTLE_ARMOR * enemyBase.P.age);
          }
          if (onUnit && d.splash) {   // flame or rockets also reach the enemy standing right behind the target
            let nb = null, ng = Infinity;
            for (const o of live) if (o.u.p !== u.p && o.u !== e.o.u && o.u.hp > 0 && !UNITS[o.u.k].plane && (o.x - e.o.x) * dir > 0) { const g = gap(e.o, o); if (g < ng) { ng = g; nb = o; } }
            if (nb && ng <= 30) hit(nb.u, d.dmg * mult, type, u.k);
          }
          u.ta = onUnit && UNITS[e.o.u.k].plane ? (UNITS[e.o.u.k].hover ? 2 : 1) : 0;   // shooting up at a plane or a hovering unit (for drawing)
          // batteries that fire together reload faster: each other one of its kind beside it (up to three)
          u.cd = d.sync ? d.rate / (1 + d.sync * Math.min(3, side[u.p].filter(o => o !== me && o.u.k === u.k && o.u.hp > 0 && gap(me, o) <= 120).length)) : d.rate;
          if (d.once) { u.hp = 0; u.boom = 1; }   // a kamikaze drone is spent on its first strike
          u.hit = 1;
          u.tx = onUnit ? e.o.x : enemyBase.x - dir * BASE_W / 2;
        }
      } else if (room > 0 && !u.rt) { u.x += dir * room; me.x = u.x; }
      u.still = u.x === me.x0 ? (u.still || 0) + DT : 0;
    }

    const dropped = [];
    s.units = s.units.filter(u => {
      if (u.hp > 0) return true;
      const cr = UNITS[u.k].carry;   // a truck's riflemen climb out where it stops; if it is destroyed they bail out wounded
      if (cr && !u.unloaded) cr.forEach((k, i) => dropped.push({ id: s.id++, p: u.p, k, x: u.x - dirOf(u.p) * i * 26, hp: UNITS[k].hp * (u.dropped ? 1 : BAIL_OUT), cd: 0, tx: u.x }));
      if (u.dropped || u.gone) return false;   // an emptied truck simply drives back, a leased gunship flies home: no loss
      if (u.boom) { s.dead.push({ p: u.p, k: u.k, x: u.tx || u.x, t: s.t, boom: 1, air: u.ta === 1 ? 1 : 0 }); return false; }   // a kamikaze drone goes off on its target
      const D = UNITS[u.k], worth = D.bounty || D.cost;
      if (D.blast) {   // an overloaded core goes off: every enemy close by, and the castle if it is near
        const B = D.blast, E = bases[1 - u.p];
        for (const o of s.units) if (o.p !== u.p && o.hp > 0 && !UNITS[o.k].plane && Math.abs(o.x - u.x) - UNITS[o.k].w / 2 <= B.r) hit(o, B.dmg, 'ranged', u.k);
        if (gap({ x: u.x, w: D.w }, E) <= B.r) E.P.hp -= B.dmg * (1 - CASTLE_ARMOR * E.P.age);
      }
      if (!u.copy) {   // a self-replicator's copies cost nothing: no reward, refund or calamity charge
        s.players[1 - u.p].gold += Math.round(worth * KILL_PAY * level(s.players[1 - u.p]).earn);
        s.players[u.p].cal = Math.max(0, s.players[u.p].cal - worth); // losses charge the calamity
        if (D.insured) s.players[u.p].gold += Math.round(D.cost * D.insured);   // the insurance pays out
        const killer = UNITS[u.by];                                               // sacrifices charge it too
        if (killer && killer.sacrifice) s.players[1 - u.p].cal = Math.max(0, s.players[1 - u.p].cal - UNITS[u.k].cost * killer.sacrifice);
      }
      if (UNITS[u.k].avenge) { // the same kind of unit directly behind inherits the fury
        const behind = s.units.filter(o => o.p === u.p && o.hp > 0 && (o.x - u.x) * dirOf(u.p) < 0)
          .sort((a, b) => Math.abs(a.x - u.x) - Math.abs(b.x - u.x))[0];
        if (behind && behind.k === u.k) behind.av = Math.min(AVENGE_MAX, (behind.av || 0) + UNITS[u.k].avenge);
      }
      s.dead.push({ p: u.p, k: u.k, x: u.x, t: s.t });
      return false;
    });
    s.units.push(...dropped);
    s.players.forEach((P, p) => { if (P.hp <= 0 && s.over < 0) { P.hp = 0; s.over = 1 - p; } });
  }

  // Computer opponent. Builds a melee front with ranged support, saves for the next age
  // while it is ahead, and uses its calamity on large or threatening enemy groups (an atomic bomb as soon as it is charged).
  // Can a unit of type k (or the men it brings: truck riders, tribute members) attack a unit of type t?
  function canHit(k, t) {
    const a = UNITS[k], b = UNITS[t];
    if (a.spawns || (a.carry && a.dmg <= 0)) return (a.spawns || a.carry).some(m => canHit(m, t));
    if (a.carry && canHit(a.carry[0], t)) return true;
    if (a.siege || a.dmg <= 0) return false;
    if (b.plane) return a.plane ? !a.noAir : a.range > MELEE && !a.noAir && !b.highAlt && (!b.jet || !!a.aa);
    return true;
  }
  // a unit's marching speed (trucks and levies: the vehicle or the men it brings)
  const speedOf = k => UNITS[k].spawns ? Math.min(...UNITS[k].spawns.map(m => UNITS[m].speed)) : UNITS[k].speed;

  // How close (to the castle wall) an enemy of type k may come before the computer, playing civ, treats it as an
  // emergency. For siege engines: early enough that its fastest unit able to hit the engine can reach the engine's
  // firing position (about its range from the wall) before the engine gets there, plus 2 s, and never less than
  // SIEGE_WARNING seconds. Slow armies (the Great War's infantry) therefore get a longer warning than fast ones.
  const SIEGE_WARNING = 8;
  const propeller = k => UNITS[k].plane && !UNITS[k].jet && !UNITS[k].hover;   // the planes before the Atomic Age
  const PLANE_SHARE = 0.2;   // the computer keeps propeller planes to at most this share of its army's worth
  const alarmRange = (k, civ) => {
    const d = UNITS[k];
    let r = Math.max(d.range, MELEE) + 20;
    if (d.siege) {
      const hitters = civ ? CIVS[civ].units.filter(m => canHit(m, k)) : [], sent = hitters.filter(m => !propeller(m));
      const fastest = civ ? Math.max(1, ...(sent.length ? sent : hitters).map(speedOf)) : 0;
      r += d.speed * Math.max(SIEGE_WARNING, fastest ? d.range / fastest + 2 : 0);
    }
    return r;
  };

  function ai(s, p) {
    const P = s.players[p], next = nextAge(s, P), cost = k => UNITS[k].cost;
    const mine = s.units.filter(u => u.p === p), theirs = s.units.filter(u => u.p !== p);
    const threat = theirs.some(u => Math.abs(u.x - BASE_X[p]) < 600);
    const value = ks => ks.reduce((a, k) => a + cost(k), 0);
    if (P.cal <= 0 && (AGES[P.age].cal.nuke || theirs.length >= 4 || (threat && theirs.length >= 2))) command(s, p, { t: 'calamity' });   // a bomb always pays: it hits the castle too

    // Emergency: anything in position to hit the castle (bombers, troops at the walls), and siege engines a little
    // before that: within SIEGE_WARNING seconds of reaching their firing range, judged from each engine's own range
    // and speed. If not enough of our units that can hit them are on the way, train the fastest unit that can,
    // before repairing, aging up or saving.
    const fromWall = u => Math.abs(u.x - BASE_X[p]) - (BASE_W + UNITS[u.k].w) / 2;
    const raiders = theirs.filter(u => !UNITS[u.k].structure && UNITS[u.k].dmg > 0 && fromWall(u) <= alarmRange(u.k, P.civ));
    if (raiders.length) {
      // units fight whatever is nearest, so to reach a siege engine our troops must first beat every enemy in front of it
      const reach = Math.max(-1, ...raiders.filter(u => UNITS[u.k].siege).map(fromWall));
      const foes = theirs.filter(u => raiders.includes(u) || (!UNITS[u.k].structure && UNITS[u.k].dmg > 0 && !UNITS[u.k].plane && fromWall(u) < reach));
      const answer = [...mine.map(u => u.k), ...P.queue.map(q => q.k)].filter(k => foes.some(t => canHit(k, t.k)));
      const need = foes.reduce((t, u) => t + cost(u.k) * (UNITS[u.k].siege ? 0.5 : 1.2), 0);   // siege engines can't fight back
      if (!answer.length || value(answer) < need) {
        // against planes alone: whatever shoots them directly (a truck would drop its riflemen far from them);
        // otherwise ground troops: propeller planes are dear for their punch and get shot down by the escort
        const airRaid = foes.every(u => UNITS[u.k].plane);
        let opts = CIVS[P.civ].units.filter(k => foes.some(t => canHit(k, t.k)) && !(airRaid && UNITS[k].carry));
        if (!airRaid && opts.some(k => !propeller(k))) opts = opts.filter(k => !propeller(k));
        // fastest first; between equally fast troops, shooters when the enemy's strength is in shooters
        // (melee troops walking into rifle fire die before they strike), then the cheapest
        const worth = f => value(foes.filter(f).map(u => u.k)), vsShooters = worth(u => UNITS[u.k].range > MELEE && !UNITS[u.k].siege) > worth(u => UNITS[u.k].range <= MELEE);
        const shoots = k => vsShooters && UNITS[k].range > MELEE ? 1 : 0;
        opts.sort((a, b) => speedOf(b) - speedOf(a) || shoots(b) - shoots(a) || cost(a) - cost(b));
        // the best one, or what it can afford now if the best is more than a few seconds of income away
        const income = INCOME * Math.pow(BOOST, P.age) * level(P).earn;
        const k = opts.find(k => cost(k) <= P.gold + 4 * income);
        if (k && cost(k) <= P.gold && P.queue.length < QUEUE_MAX) { command(s, p, { t: 'train', k }); P.spent = (P.spent || 0) + cost(k); P.n++; }
        return;
      }
    }
    if (P.hp < P.max * 0.45 && P.gold >= repairCost(s, p)) command(s, p, { t: 'repair' });
    const besieged = theirs.some(u => Math.abs(u.x - BASE_X[p]) - BASE_W / 2 <= TOWER.range + 60);
    if (besieged && (P.tw || 0) < level(P).towerMax && P.gold >= towerCost(s, p)) command(s, p, { t: 'tower' });
    if (next && P.gold >= ageCost(s, p)) {
      P.spent = 0;
      return command(s, p, { t: 'age', civ: next.civs[(Math.floor(s.t) + p) % next.civs.length] });
    }
    if (P.queue.length >= (P.gold > 400 ? 4 : 2)) return; // rich: keep the barracks busy
    const army = [...mine.map(u => u.k), ...P.queue.map(q => q.k)];
    // Match the enemy army and bank the rest for the next age. It goes on the attack with a limited strike force
    // (4 of its cheapest unit on top of matching the enemy, never a full commitment):
    //  - while it is an age ahead;
    //  - for 12 s after either side's plague, if it has not attacked in the last minute;
    //  - for 12 s once it has held more gold than its reserve (half its next age-up, or a castle repair in the
    //    last age) for 2 minutes straight.
    const O = s.players[1 - p], ageLead = P.age > O.age;
    if (P.lastStrike === undefined) P.lastStrike = -1e9;
    const reserve = next ? 0.5 * ageCost(s, p) : repairCost(s, p);
    if (P.gold > reserve) { if (P.richSince === undefined || P.richSince === null) P.richSince = s.t; } else P.richSince = null;
    const plague = Math.max(P.calT, O.calT), quiet = s.t - P.lastStrike > 60;
    const plagueWindow = plague >= 0 && s.t - plague < 12 && plague > P.lastStrike && quiet;   // calT starts at -9: no plague yet
    const richWindow = P.richSince !== null && P.richSince !== undefined && s.t - P.richSince >= 120;
    if (!(s.t < P.strikeUntil) && (plagueWindow || richWindow)) { P.strikeUntil = s.t + 12; P.lastStrike = s.t; if (richWindow) P.richSince = s.t; }
    if (ageLead) P.lastStrike = s.t;
    const attacking = ageLead || s.t < P.strikeUntil;
    const strike = attacking ? 4 * Math.min(...CIVS[P.civ].units.map(cost)) : 0;
    // enemy aircraft: keep anti-air worth at least as much as they are (from the Atomic Age on, ordinary troops can't
    // shoot jets, so the cheapest unit that can is trained)
    const air = theirs.filter(u => UNITS[u.k].plane && UNITS[u.k].dmg > 0);
    if (air.length && value(army.filter(k => air.some(t => canHit(k, t.k)))) < value(air.map(u => u.k))) {
      const aa = CIVS[P.civ].units.filter(k => cost(k) <= P.gold && air.some(t => canHit(k, t.k))).sort((a, b) => cost(a) - cost(b));
      if (aa.length) { command(s, p, { t: 'train', k: aa[0] }); P.spent = (P.spent || 0) + cost(aa[0]); P.n++; return; }
    }
    // our own siege engines can't fight units, so they don't count towards matching the enemy army;
    // at every level it also keeps sending out units until it has put its level's share of its earnings into them
    const spent = P.spent || 0;
    if (next && !threat && value(army.filter(k => !UNITS[k].siege)) >= value(theirs.map(u => u.k)) + strike && spent >= level(P).commit * (P.gold + spent)) return;
    const melee = army.filter(k => UNITS[k].range <= MELEE).length, shooters = army.filter(k => UNITS[k].range > MELEE && !UNITS[k].siege).length;
    const wantRanged = melee > 0 && shooters < melee * 1.5;
    const engine = CIVS[P.civ].units.find(k => UNITS[k].siege);
    // a siege engine every fourth unit, saving up for it only while that is safe: not under attack, army a match for theirs
    const safe = !threat && value(army) >= value(theirs.map(u => u.k));
    const wantSiege = engine && P.n % 4 === 3 && !army.some(k => UNITS[k].siege) && (cost(engine) <= P.gold || safe) && (safe || cost(engine) <= P.gold && !threat);
    // the mix it wants; if this civilization has no unit of that kind (e.g. no melee troops), take the other kind
    // propeller planes stay a small part of the army: dear for their punch, they mainly hit tanks and dodge plagues
    const planesFull = value(army.filter(propeller)) >= PLANE_SHARE * value(army);
    // support units (auras) once it has four other units for each
    const supportFull = army.length < 4 * (army.filter(k => UNITS[k].aura).length + 1);
    const pick = ranged => CIVS[P.civ].units.filter(k => wantSiege ? k === engine : !UNITS[k].siege && (UNITS[k].range > MELEE) === ranged && !(propeller(k) && planesFull) && !(UNITS[k].aura && supportFull));
    // a unit that trains in batches (People's Guard) is judged as the full batch it will fill
    const batch = k => cost(k) * (UNITS[k].batch || 1);
    const can = (pick(wantRanged).length ? pick(wantRanged) : pick(!wantRanged))
      .filter(k => cost(k) <= P.gold)
      .sort((a, b) => batch(b) - batch(a));
    // flush with gold: always the strongest; otherwise alternate the two best affordable
    if (!can.length) return;
    const k = can[P.gold >= 2 * batch(can[0]) ? 0 : P.n % Math.min(2, can.length)];
    // Always bank a share of this age's earnings, so constant pressure can't keep the AI
    // from ever advancing. P.spent = gold put into units since the last age-up.
    const siege = theirs.some(u => Math.abs(u.x - BASE_X[p]) < TOWER.range + BASE_W);
    const share = siege ? 0.85 : 0.6;
    if (next && spent + cost(k) > share * (P.gold + spent)) return;
    command(s, p, { t: 'train', k });
    P.spent = spent + cost(k);
    P.n++;
    // fill the batch while it can afford to: the extra ones cost no training time
    for (let i = 1; i < (UNITS[k].batch || 1) && P.gold >= cost(k) && !(next && P.spent + cost(k) > share * (P.gold + P.spent)); i++) { command(s, p, { t: 'train', k }); P.spent += cost(k); }
  }

  const api = { TOWER_LEVELS, TOWER_STEP, towerCost, nextAge, canHit, LEVELS, START_GOLD, W, BASE_X, BASE_W, DT, BOOST, MELEE, TOWER, towerDmg, COVER, CASTLE_ARMOR, LIGHT_TRAIN, AGE_TRAIN, CATCH_UP, ageCost, REPAIR, REPAIR_PRICE, CAL_RISE, repairCost, alarmRange, QUEUE_MAX, KILL_PAY, UNITS, CIVS, AGES, tt, calDamage, calNeed, newState, command, step, ai };
  if (typeof module !== 'undefined') module.exports = api; else root.Game = api;
})(this);
