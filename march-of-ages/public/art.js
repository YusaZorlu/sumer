// Rendering only: backdrops, ground, castles, units, effects. No game rules live here.
// Everything is drawn in "logical" units: the view is H tall, the battlefield horizon is at GY.
// Older browsers (Safari before 16, Firefox before 112) have no canvas roundRect: draw it with arcs instead.
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.max(0, Math.min(typeof r === 'number' ? r : (r && r[0]) || 0, Math.abs(w) / 2, Math.abs(h) / 2));
    this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
  };
}
const Art = (() => {
  'use strict';
  const G = Game, H = 440, GY = 318, ALT = -150, HOVER = -64;   // ALT: height of the air lane above the ground line; HOVER: where levitating units float
  const TEAM = ['#2d5fa3', '#b23a2b'];
  const INK = '#2a1b12', WOOD = '#7a5430', IVORY = '#efe6cf', GOLD = '#d2a544', DARK = '#1c120b';
  let c = null; // current drawing target (main canvas, a portrait, or a castle cache)

  // ---------- assets ----------
  const img = name => { const i = new Image(); i.src = 'assets/' + name; return i; };
  // One painting per age. `ground` = pixel row that sits on the horizon, `tone` = its average colour there
  // (both printed by tools/assets.py). The backdrop follows the most advanced player.
  const BACKDROPS = [
    { img: img('bg0.jpg'), ground: 1000, tone: '#bba78c', credit: 'Edward Lear, Mount Olympus from Larissa, Thessaly, 1850–85' },
    { img: img('bg1.jpg'), ground: 1000, tone: '#976d36', credit: 'Charles de Coubertin, Halt of Caravans at the Wells of Saba, 1850' },
    { img: img('bg2.jpg'), ground: 1000, tone: '#936c36', credit: 'Frederic Edwin Church, The Parthenon, 1871' },
    { img: img('bg3.jpg'), ground: 830, tone: '#876042', credit: 'Jules Coignet, View of Beirut, 1844' },
    { img: img('bg4.jpg'), ground: 1000, tone: '#765b29', credit: 'Jan van Goyen, Castle by a River, 1647' },
    { img: img('bg5.jpg'), ground: 1000, tone: '#584b34', credit: 'Claude Lorrain, The Trojan Women Setting Fire to Their Fleet, about 1643' },
    { img: img('bg6.jpg'), ground: 1000, tone: '#674a21', credit: 'George Inness, Delaware Water Gap, 1861' },
    { img: img('bg7.jpg'), ground: 1000, tone: '#2e2a1f', credit: "Painted after George N. Barnard's photograph Ruins of Mrs. Henry's House, Battlefield of Bull Run, 1862" },
    { img: img('bg8.jpg'), ground: 555, tone: '#301b10', credit: "Painted after Alexander Gardner's photograph Ruins of Gallego Flour Mills, Richmond, 1865" },
    { img: img('bg9.jpg'), ground: 1000, tone: '#5a6150', credit: 'Painted after a NASA photograph of the launch of Gemini 5, Cape Kennedy, 1965' },
    { img: img('bg10.jpg'), ground: 1000, tone: '#55505a', credit: "Painted after Carol M. Highsmith's photograph Skyline, Houston, Texas" },
    { img: img('bg11.jpg'), ground: 1000, tone: '#7d7266', credit: "Painted after Carol M. Highsmith's photograph Wind turbines in the California desert" },
  ];
  const TEX = {};
  for (const n of ['ground', 'wall_layered', 'wall_block', 'wall_ashlar', 'wall_rough', 'wall_mixed', 'paper']) TEX[n] = img(n + '.jpg');
  const ok = im => im.complete && im.naturalWidth > 0;
  const ready = () => Object.values(TEX).every(ok);

  // Repeating texture, resampled so one tile covers w x h logical units at k device pixels per unit.
  const tiles = {};
  function pattern(name, w, h, k) {
    if (!ok(TEX[name])) return null;
    const key = [name, w, h, k].join();
    if (!tiles[key] && Object.keys(tiles).length > 60) for (const old in tiles) delete tiles[old];
    if (!tiles[key]) {
      const t = document.createElement('canvas');
      t.width = Math.max(8, Math.round(w * k)); t.height = Math.max(8, Math.round(h * k));
      const x = t.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(TEX[name], 0, 0, t.width, t.height);
      tiles[key] = t;
    }
    const p = c.createPattern(tiles[key], 'repeat');
    p.setTransform(new DOMMatrix([1 / k, 0, 0, 1 / k, 0, 0]));
    return p;
  }

  // ---------- colour ----------
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const hex = v => '#' + v.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  const shades = {};
  const shade = (h, f) => shades[h + f] || (shades[h + f] = hex(rgb(h).map(v => v * f)));
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const alpha = (h, a) => `rgba(${rgb(h).join()},${a})`;
  const rnd = i => { const x = Math.sin(i * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x); };

  // ---------- primitives (all outlined in ink for a drawn look) ----------
  const paths = {};
  const P = d => paths[d] || (paths[d] = new Path2D(d));
  function trace(pts) { c.beginPath(); for (let i = 0; i < pts.length; i += 2) i ? c.lineTo(pts[i], pts[i + 1]) : c.moveTo(pts[i], pts[i + 1]); }
  function paint(fill, lw, path) {
    if (fill) { c.fillStyle = fill; path ? c.fill(path) : c.fill(); }
    if (lw) { c.strokeStyle = INK; c.lineWidth = lw; path ? c.stroke(path) : c.stroke(); }
  }
  const fp = (d, fill, lw = 0.9) => paint(fill, lw, P(d));                       // SVG path
  function pg(pts, fill, lw = 0.9) { trace(pts); c.closePath(); paint(fill, lw); } // polygon
  function ln(pts, w, color, edge = 1.5) {                                         // limb / pole
    trace(pts);
    if (edge) { c.strokeStyle = INK; c.lineWidth = w + edge; c.stroke(); }
    c.strokeStyle = color; c.lineWidth = w; c.stroke();
  }
  function el(x, y, rx, ry, fill, lw = 0.9) { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 7); paint(fill, lw); }
  function curve(x1, y1, qx, qy, x2, y2, w, color, edge = 1.4) {
    c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo(qx, qy, x2, y2);
    if (edge) { c.strokeStyle = INK; c.lineWidth = w + edge; c.stroke(); }
    c.strokeStyle = color; c.lineWidth = w; c.stroke();
  }
  // two-bone joint position; bend = -1 or 1 picks the side the joint folds to
  function ik(ax, ay, bx, by, l1, l2, bend) {
    const dx = bx - ax, dy = by - ay, d = Math.max(0.01, Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01));
    const a = Math.atan2(dy, dx) + bend * Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
    return [ax + Math.cos(a) * l1, ay + Math.sin(a) * l1];
  }
  const clamp = v => Math.max(0, Math.min(1, v));
  function star(x, y, r, fill, ring) {   // national star; `ring` adds the American circle
    const pts = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.4 : r; pts.push(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    if (ring) { c.beginPath(); c.arc(x, y, r * 1.15, 0, 7); c.strokeStyle = fill; c.lineWidth = 0.8; c.stroke(); }
    pg(pts, fill, 0.25);
  }

  // ---------- soldier styles ----------
  const CIV = {
    sumer:   { skin: '#b17a4d', cloth: '#e6dabb', bare: 1, legs: 'bare', helmet: 'cap', shield: 'rect', hair: '#1c130c', beard: 1, metal: '#c58b3f' },
    hittite: { skin: '#c08a5e', cloth: '#a8563c', legs: 'boots', helmet: 'plume', shield: 'waist', hair: '#1c130c', metal: '#b98f55' },
    egypt:   { skin: '#a8673b', cloth: '#f3ecd9', bare: 1, legs: 'bare', helmet: 'nemes', shield: 'arch', hair: '#15100b', metal: '#c9963f', blade: 'curved' },
    rome:    { skin: '#c9966b', cloth: '#a23a2e', legs: 'bare', helmet: 'crest', shield: 'scutum', hair: '#2b1b10', metal: '#b3bac0' },
    china:   { skin: '#d2a273', cloth: '#7a2e28', legs: 'trousers', trousers: '#33302d', helmet: 'knot', shield: 'round', hair: '#111111', metal: '#7f878d' },
    india:   { skin: '#8d5b37', cloth: '#e2b04a', bare: 1, legs: 'bare', helmet: 'turban', turban: '#e9dfc6', shield: 'round', hair: '#111111', beard: 1, metal: '#b3bac0', blade: 'curved' },
    byz:     { skin: '#c9966b', cloth: '#7b3b78', legs: 'trousers', trousers: '#b9a37c', helmet: 'nasal', shield: 'oval', hair: '#2b1b10', beard: 1, metal: '#aab1b8' },
    caliph:  { skin: '#b98557', cloth: '#f1ebdc', legs: 'trousers', trousers: '#e3dac6', helmet: 'turban', turban: '#f4eedf', shield: 'round', hair: '#17110c', beard: 1, metal: '#aab1b8', blade: 'curved' },
    mongol:  { skin: '#c99a6a', cloth: '#9c6b3a', legs: 'boots', trousers: '#5a4632', helmet: 'mongol', shield: 'round', hair: '#17110c', beard: 1, metal: '#9aa1a6', coat: '#a0835c', armorKind: 'lamellar' },
    frank:   { skin: '#e0b48f', cloth: '#d9cfb4', legs: 'trousers', trousers: '#8e9599', helmet: 'greathelm', shield: 'heater', hair: '#5a3a1e', beard: 1, metal: '#aab1b8', coat: '#5d3b22', armorKind: 'mail' },
    spain:   { skin: '#d9a87c', cloth: '#e0cfa2', legs: 'trousers', trousers: '#7a3b2e', helmet: 'morion', shield: 'round', hair: '#2b1b10', beard: 1, metal: '#b9c0c6', coat: '#3b2a1e', armorKind: 'plate' },
    ottoman: { skin: '#c99a6a', cloth: '#3f6e4f', legs: 'trousers', trousers: '#e6dcc4', helmet: 'turban', turban: '#f4eedf', shield: 'round', hair: '#17110c', beard: 1, metal: '#aab1b8', coat: '#e9e2d2', blade: 'curved', armorKind: 'mail' },
    tommy:   { skin: '#e2b996', cloth: '#8a7a4a', legs: 'trousers', trousers: '#7a6c44', helmet: 'brodie', hair: '#5a3a1e', metal: '#6f7552', coat: '#4a3020' },
    usa:     { skin: '#e2b996', cloth: '#7a7346', legs: 'trousers', trousers: '#6e6a48', helmet: 'm1', hair: '#5a3a1e', metal: '#5f6448', coat: '#3b2a1e', tank: '#5d6440' },
    ussr:    { skin: '#e0b48f', cloth: '#8a8458', legs: 'trousers', trousers: '#6f6b48', helmet: 'ssh', hair: '#5a3a1e', metal: '#4f5a3c', coat: '#3b2a1e', tank: '#4f5f3a' },
    wehr:    { skin: '#e0b48f', cloth: '#6a6e5c', legs: 'trousers', trousers: '#5a5e4e', helmet: 'stahlhelm', hair: '#5a3a1e', metal: '#555a4c', coat: '#3b2a1e', tank: '#6b6e66' },
    us9:     { skin: '#e2b996', cloth: '#6b6a45', legs: 'trousers', trousers: '#5d5c3e', helmet: 'm1', hair: '#5a3a1e', metal: '#55593f', coat: '#3b2a1e', tank: '#56603c', jet: '#a4abb1', beret: '#3f5f34' },
    su9:     { skin: '#e0b48f', cloth: '#8c8456', legs: 'trousers', trousers: '#6d6845', helmet: 'ssh', hair: '#5a3a1e', metal: '#4c5a3a', coat: '#3b2a1e', tank: '#4d5c38', jet: '#a9b6b9', beret: '#2a2a2e' },
    us10:    { skin: '#e2b996', cloth: '#8a8264', legs: 'trousers', trousers: '#7a735a', helmet: 'ach', hair: '#5a3a1e', metal: '#7d7558', coat: '#4a3b28', tank: '#a8996e', jet: '#8e979e', modern: 1 },
    ru10:    { skin: '#e0b48f', cloth: '#6b6f4d', legs: 'trousers', trousers: '#5d6145', helmet: 'ach', hair: '#5a3a1e', metal: '#585e43', coat: '#3b2a1e', tank: '#56603e', jet: '#9fb0b8', modern: 1 },
    cn10:    { skin: '#d6a77a', cloth: '#5f6c50', legs: 'trousers', trousers: '#515d45', helmet: 'ach', hair: '#151515', metal: '#525e46', coat: '#3b2a1e', tank: '#5f6b47', jet: '#858f96', modern: 1 },
    cap11:   { skin: '#e2b996', cloth: '#2f3a46', legs: 'trousers', trousers: '#3a3f46', helmet: 'contractor', hair: '#5a3a1e', metal: '#3a4048', coat: '#2a2f36', tank: '#b9bec4', jet: '#c9cdd2', modern: 1 },
    soc11:   { skin: '#e0b48f', cloth: '#5e6b5a', legs: 'trousers', trousers: '#4e5a4b', helmet: 'people', hair: '#3b2616', metal: '#4b5a48', coat: '#3b2a1e', tank: '#6c7a62', jet: '#9aa59a', modern: 1 },
    cult11:  { skin: '#d9ab84', cloth: '#ece5d3', legs: 'trousers', trousers: '#d9d0bb', helmet: 'hood', hair: '#2b1b10', metal: '#c9a24a', coat: '#d9d0bb', tank: '#e6dfcc', jet: '#f1ece0', modern: 1, robe: 1 },
    kaiser:  { skin: '#e0b48f', cloth: '#6e7262', legs: 'trousers', trousers: '#5d6152', helmet: 'stahlhelm', hair: '#5a3a1e', metal: '#5e6357', coat: '#3b2a1e' },
    france:  { skin: '#e0b48f', cloth: '#2b3a5c', legs: 'trousers', trousers: '#a83a2e', helmet: 'kepi', hair: '#3b2616', beard: 1, metal: '#9aa1a6', coat: '#4a3020' },
    britain: { skin: '#e2b996', cloth: '#a8322a', legs: 'trousers', trousers: '#2a2a33', helmet: 'shako', hair: '#5a3a1e', beard: 1, metal: '#9aa1a6', coat: '#2a1d14' },
    prussia: { skin: '#e0b48f', cloth: '#2a3550', legs: 'trousers', trousers: '#2a2a2a', helmet: 'pickelhaube', hair: '#5a3a1e', beard: 1, metal: '#9aa1a6', coat: '#3b2a1e' },
    ming:    { skin: '#d2a273', cloth: '#9a3a28', legs: 'trousers', trousers: '#3a3632', helmet: 'ming', shield: 'round', hair: '#111111', metal: '#8a9196', coat: '#6b4a2c', armorKind: 'lamellar' },
    aztec:   { skin: '#a86b40', cloth: '#efe6cf', bare: 1, legs: 'bare', helmet: 'feather', shield: 'chimalli', hair: '#111111', metal: '#2e2c33', blade: 'macuahuitl', armorKind: 'quilt' },
    sasan:   { skin: '#c08a5e', cloth: '#b58a2e', legs: 'trousers', trousers: '#8a3b2a', helmet: 'dome', shield: 'wicker', hair: '#17110c', beard: 1, metal: '#aab1b8' },
  };
  const UNIT = {
    s_light: { helmet: 'band' }, s_armored: { armor: 'cloak' }, s_slinger: { helmet: 'band' }, s_archer: { helmet: 'band' },
    h_vassal: { helmet: 'band', cloth: '#b98d5a' }, r_legion: { armor: 'bands' }, r_spear: { armor: 'mail' },
    c_xbow: { weapon: 'xbow' }, c_hun: { helmet: 'fur', cloth: '#8a6a45', coat: '#6b5237', beard: 0 },
    b_viking: { shield: 'round', hair: '#c9a04e', cloth: '#3f5d6e', armor: 'mail', skin: '#e0b48f' }, b_cata: { armor: 'lamellar', coat: '#3a2a20' },
    k_bedcav: { veil: 1, coat: '#d9cdb6' }, k_bedinf: { veil: 1 }, p_immortal: { armor: 'scale' }, p_savaran: { armor: 'mail', coat: '#8a5a34' },
    m_lcav: { coat: '#7d5231' },
    g_lancer: { armor: 'lamellar' }, f_levy: { helmet: 'kettle', cloth: '#b59a6a' }, f_knight: { caparison: '#ece4d2', coat: '#4a3020' },
    w_sharp: { cloth: '#2f4a2f' }, j_officer: { officer: 1 },
    o_jan: { helmet: 'bork', cloth: '#2c4f8c' }, o_sipahi: { helmet: 'mongol', cloth: '#b03a2e' }, x_pike: { helmet: 'morion' }, y_tgun: { helmet: 'band' }, y_tinf: { helmet: 'band' },
    C_spec: { helmet: 'beret' },
    I_ins: { helmet: 'shemagh', cloth: '#7d6c52', trousers: '#4b5160', metal: '#4a4d50' },
    z_jaguar: { helmet: 'jaguar', cloth: '#d9a441', armor: 'spots' }, z_thrower: { bare: 1 },
    P_node: { node: 1 }, Z_martyr: { core: 1 }, Z_asc: { helmet: 'halo', cloth: '#f4efe2' },
    Z_psycho: { helmet: 'psycho', robe: 0, cloth: '#2b2b30', trousers: '#34343a', blade: 'cyber' },
  };
  const PREFIX = { s: 'sumer', h: 'hittite', e: 'egypt', r: 'rome', c: 'china', n: 'india', b: 'byz', k: 'caliph', p: 'sasan', g: 'mongol', f: 'frank', z: 'aztec', x: 'spain', o: 'ottoman', y: 'ming', v: 'france', w: 'britain', u: 'prussia', B: 'tommy', G: 'kaiser', T: 'tommy', A: 'usa', R: 'ussr', D: 'wehr', U: 'us9', V: 'su9', N: 'us10', K: 'ru10', H: 'cn10', M: 'cap11', P: 'soc11', Z: 'cult11' };
  const SHARED = { i: 'hittite', a: 'rome', m: 'byz', l: 'frank', d: 'spain', j: 'france', q: 'tommy', W: 'usa', C: 'us9', I: 'us10' };
  const styles = {};
  // Shared units dress like the civilization that fields them.
  function style(k, civ) {
    const fields = G.CIVS[civ] && G.CIVS[civ].units.some(m => m === k || (G.UNITS[m].spawns || []).includes(k));
    const own = PREFIX[k[0]] || (fields ? civ : SHARED[k[0]]);
    const key = k + own;
    if (!styles[key]) {
      const look = G.UNITS[k].look, ranged = G.UNITS[k].range > G.MELEE;
      styles[key] = Object.assign({ civ: own, weapon: look.weapon, ranged, long: look.long }, CIV[own],
        ranged && look.kind === 'inf' && !/musket|handgun/.test(look.weapon) ? { helmet: 'band' } : null,   // bowmen go bareheaded; gunners keep their army's headgear
        look.armor ? { armor: CIV[own].armorKind || 'scale' } : null, look.shield ? null : { shield: null }, UNIT[k]);
    }
    return styles[key];
  }

  // ---------- soldier ----------
  function shield(type, px, py, T, metal) {
    c.save(); c.translate(px, py);
    const x = 0, y = 0, hi = shade(T, 1.35), lo = shade(T, 0.7);
    if (type === 'round') { el(x, y, 6.4, 6.8, T); el(x, y, 4.4, 4.7, null, 0.5); }
    else if (type === 'oval') { el(x, y, 5.4, 9, T); ln([x, y - 8, x, y + 8], 0.7, hi, 0); }
    else if (type === 'scutum') { fp(`M${x - 4.6},${y - 10.5} q4.6,-1.6 9.2,0 v21 q-4.6,1.6 -9.2,0 z`, T); ln([x - 3, y - 4, x + 3, y + 4], 0.7, GOLD, 0); ln([x - 3, y + 4, x + 3, y - 4], 0.7, GOLD, 0); }
    else if (type === 'rect') { pg([x - 4.6, y - 9, x + 4.6, y - 9, x + 4.6, y + 9, x - 4.6, y + 9], T); for (const dy of [-5.5, 5.5]) for (const dx of [-2.2, 2.2]) el(x + dx, y + dy, 0.8, 0.8, metal, 0.3); }
    else if (type === 'waist') fp(`M${x - 4.6},${y - 9.5} h9.2 q-3.2,9.5 0,19 h-9.2 q3.2,-9.5 0,-19 z`, T);
    else if (type === 'arch') { fp(`M${x - 4.8},${y + 8.5} v-11 q4.8,-10 9.6,0 v11 z`, T); el(x - 1, y - 1, 2.2, 3, IVORY, 0.3); }
    else if (type === 'heater') { fp('M-5,-9 H5 V-3 Q5,6 0,10 Q-5,6 -5,-3 Z', T); ln([0, -8.5, 0, 9], 0.8, IVORY, 0); ln([-4.6, -3, 4.6, -3], 0.8, IVORY, 0); }
    else if (type === 'chimalli') { el(x, y, 6.6, 7, T); el(x, y, 4.2, 4.5, null, 0.5); ln([-3.6, -1, 3.6, -1], 1, IVORY, 0); for (let i = -4; i <= 4; i += 2) curve(i, 6.4, i * 1.2, 9, i * 1.4, 12, 1.1, i % 4 ? '#2f8f6f' : GOLD, 0.4); }
    else if (type === 'wicker') { pg([x - 4.8, y - 10.5, x + 4.8, y - 10.5, x + 4.8, y + 10.5, x - 4.8, y + 10.5], T); for (let i = -8; i <= 8; i += 4) ln([x - 4.6, y + i, x + 4.6, y + i], 0.5, lo, 0); }
    if (!['rect', 'wicker', 'scutum', 'heater', 'chimalli'].includes(type)) el(x, y, 1.9, 1.9, metal, 0.6);
    else if (type === 'scutum') el(x, y, 1.7, 2.2, metal, 0.6);
    c.restore();
  }

  function headgear(st, T, px, py) {
    c.save(); c.translate(px, py);
    const x = 0, y = 0, m = st.metal, hair = st.hair;
    const cap = (fill, r = 4.9) => { c.beginPath(); c.arc(x - 0.2, y - 0.4, r, Math.PI * 0.96, Math.PI * 1.97); c.closePath(); paint(fill, 0.8); };
    const hairCap = () => { c.beginPath(); c.arc(x - 0.4, y - 0.3, 4.7, Math.PI * 0.72, Math.PI * 1.9); c.closePath(); paint(hair, 0.6); };
    switch (st.helmet) {
      case 'cap': cap(m); pg([x - 4.6, y - 0.6, x - 2.2, y - 0.6, x - 2.8, y + 3.4, x - 4.6, y + 2.6], m, 0.6); el(x, y - 5.4, 1, 1, m, 0.5); break;
      case 'plume': pg([x - 5, y - 0.8, x + 4.8, y - 0.8, x + 2.4, y - 6.5, x + 0.4, y - 9.8, x - 2.6, y - 6.5], m, 0.8);
        curve(x + 0.4, y - 9.6, x - 7, y - 11, x - 9.5, y + 3, 2.2, T); pg([x - 4.6, y - 0.8, x - 2.4, y - 0.8, x - 3, y + 3.2], m, 0.6); break;
      case 'nemes': pg([x + 4.4, y - 2.4, x + 1.6, y - 5.8, x - 3.4, y - 5.2, x - 6, y - 0.5, x - 6.2, y + 7.5, x - 2.2, y + 6.2, x - 2.6, y + 0.4], '#dcb43c', 0.8);
        for (let i = 0; i < 4; i++) ln([x - 5.8 + i * 0.3, y + 6 - i * 2.6, x - 2.6, y + 5 - i * 2.6], 0.8, '#2f548f', 0);
        ln([x - 2.4, y - 3.2, x + 4.2, y - 2.6], 1.3, T, 0.8); break;
      case 'crest': cap(m); pg([x - 4.8, y - 0.6, x - 6.4, y + 2.6, x - 4.6, y + 3], m, 0.6); pg([x + 1.2, y - 0.4, x + 3.4, y - 0.4, x + 2.6, y + 3.6, x + 1, y + 3], m, 0.6);
        fp(`M${x - 5.6},${y - 4.2} Q${x - 0.6},${y - 13.5} ${x + 5.2},${y - 5.2} L${x + 3.8},${y - 4.6} Q${x - 0.6},${y - 8.6} ${x - 4.2},${y - 3.9} Z`, T, 0.8); break;
      case 'knot': hairCap(); el(x - 1.2, y - 5.8, 2, 1.9, hair, 0.6); ln([x - 2.8, y - 4.4, x + 0.6, y - 4.6], 1.2, T, 0.6);
        if (st.armor) { cap('#4a4f54', 5); ln([x - 0.4, y - 5.2, x - 2, y - 9], 1.6, T, 0.8); } break;
      case 'turban': fp(`M${x - 5.4},${y - 1.2} C${x - 6.4},${y - 8.4} ${x + 5.6},${y - 9} ${x + 4.8},${y - 2.2} C${x + 1.6},${y - 3.4} ${x - 2.6},${y - 2.8} ${x - 5.4},${y - 1.2} Z`, st.turban || IVORY, 0.8);
        curve(x - 4.4, y - 4.6, x - 0.4, y - 5.4, x + 4.2, y - 3.6, 0.5, shade(st.turban || IVORY, 0.75), 0); el(x + 2.6, y - 4.6, 1.1, 1.1, T, 0.5);
        if (st.veil) pg([x + 0.2, y + 0.6, x + 4.8, y + 0.4, x + 4.2, y + 5.2, x - 1.4, y + 4.6], st.turban || IVORY, 0.7); break;
      case 'nasal': pg([x - 5, y - 0.8, x + 4.7, y - 0.8, x + 2.6, y - 6, x - 0.2, y - 8.6, x - 3, y - 6], m, 0.8); ln([x + 4.5, y - 0.8, x + 4.9, y + 2.4], 1, m, 0.7);
        pg([x - 4.8, y - 0.6, x - 5.6, y + 5.4, x - 1.6, y + 4.4, x - 2, y - 0.6], shade(m, 0.8), 0.6); ln([x - 0.2, y - 8.4, x - 0.6, y - 11], 1.6, T, 0.8); break;
      case 'fur': pg([x - 4.8, y - 1.6, x + 4.6, y - 1.6, x + 0.6, y - 9.6], st.cloth, 0.8); ln([x - 5, y - 1.4, x + 4.8, y - 1.6], 2.2, '#5a4028', 0.9); break;
      case 'dome': cap(m, 5.1); pg([x - 4.8, y - 0.6, x - 5.6, y + 5.4, x - 1.6, y + 4.4, x - 2, y - 0.6], shade(m, 0.8), 0.6); el(x - 0.2, y - 7, 2, 2, T, 0.7); break;
      case 'mongol': pg([x - 5, y - 1, x + 4.8, y - 1, x + 1, y - 8.5, x - 0.6, y - 9.2, x - 2.6, y - 7], m, 0.8); ln([x - 0.2, y - 9, x, y - 12.5], 1, m, 0.7);
        pg([x - 5, y - 0.4, x - 6.4, y + 5.6, x - 2.4, y + 4.4, x - 2.2, y - 0.4], '#6b4a2c', 0.6); ln([x - 5.2, y - 0.8, x + 5, y - 0.8], 2.4, '#6b4a2c', 0.9); break;
      case 'greathelm': pg([x - 4.8, y - 6.6, x + 5.2, y - 6.6, x + 5.4, y + 4.8, x - 4.8, y + 4.8], m, 0.9); ln([x + 1, y - 1.4, x + 5.3, y - 1.4], 1, INK, 0);
        ln([x + 3.2, y - 1, x + 3.2, y + 4.4], 0.7, shade(m, 0.6), 0); for (const d of [1.4, 3]) el(x + 4.3, y + d, 0.4, 0.4, INK, 0); ln([x - 1, y - 6.6, x - 1, y - 9.6], 1.6, T, 0.8); break;
      case 'm1': c.beginPath(); c.arc(x - 0.3, y - 1.8, 5.4, Math.PI * 1.02, Math.PI * 1.98); c.closePath(); paint(m, 0.8); ln([x - 6, y - 1.6, x + 5.6, y - 1.6], 1, shade(m, 0.8), 0.5); break;
      case 'ssh': c.beginPath(); c.arc(x - 0.3, y - 1.6, 5.2, Math.PI * 1.02, Math.PI * 1.98); c.closePath(); paint(m, 0.8); pg([x - 5.4, y - 1.6, x - 6.4, y + 1.6, x - 4, y + 1], m, 0.6); el(x + 1.6, y - 4.4, 0.9, 0.9, '#b8322a', 0); break;
      case 'brodie': el(x - 0.3, y - 3.4, 7.6, 1.7, m, 0.8); c.beginPath(); c.arc(x - 0.3, y - 3.6, 4.2, Math.PI, 0); c.closePath(); paint(m, 0.8); break;
      case 'stahlhelm': cap(m, 5.3); pg([x - 5.2, y - 0.8, x - 6.8, y + 4, x - 3.4, y + 3.2, x - 3.2, y - 0.6], m, 0.7); ln([x + 4.4, y - 1.6, x + 5.8, y - 0.4], 1.3, m, 0.6); break;
      case 'kepi': pg([x - 4.8, y - 2, x + 4.6, y - 2, x + 3.6, y - 9, x - 4.4, y - 8.4], '#b0322a', 0.8); ln([x - 4.8, y - 2.8, x + 4.6, y - 2.8], 2, '#2b3a5c', 0.6);
        pg([x + 3.4, y - 2.4, x + 7.6, y - 1.4, x + 3.6, y - 0.6], INK, 0); break;
      case 'shako': pg([x - 4.6, y - 2, x + 4.4, y - 2, x + 4, y - 11.5, x - 4.2, y - 12], '#1e1e22', 0.8); el(x + 2.6, y - 6.5, 1.6, 2, GOLD, 0.5); ln([x - 4.4, y - 11, x + 4, y - 10.6], 1, GOLD, 0);
        pg([x + 3.4, y - 2.4, x + 7.4, y - 1.2, x + 3.6, y - 0.6], INK, 0); break;
      case 'pickelhaube': cap('#1e1e22', 5); pg([x - 1.2, y - 5, x + 0.2, y - 13, x + 1.6, y - 5], '#c9a24a', 0.6); el(x + 2.4, y - 3, 1.4, 1.6, '#c9a24a', 0.4);
        pg([x + 3.4, y - 1.6, x + 7.4, y - 0.4, x + 3.6, y + 0.2], INK, 0); break;
      case 'morion': cap(m, 4.9); ln([x - 8, y - 0.2, x + 7.6, y - 0.6], 1.4, m, 0.8); fp('M-4,-4.2 Q0,-12 4,-4.6 Z', m, 0.8); break;
      case 'bork': fp('M-4.8,-1.2 L-3.2,-7 Q-4,-14 -12,-13 Q-8,-9 -9.4,-4.4 Q-7.8,-2.8 -4.8,-1.2 Z', '#f2ecdc', 0.8); pg([x - 4.8, y - 2.4, x + 4.4, y - 2.4, x + 3.8, y - 5.4, x - 4, y - 5.6], '#f2ecdc', 0.7);
        ln([x - 4.6, y - 2.6, x + 4.2, y - 2.6], 1.2, GOLD, 0.6); ln([x + 1, y - 5.6, x + 0.6, y - 9], 1.4, GOLD, 0.6); break;
      case 'ming': cap(m, 5); ln([x - 0.2, y - 5.4, x - 0.2, y - 10], 1, m, 0.7); el(x - 0.2, y - 11, 1.8, 1.4, '#c0392b', 0.5);
        pg([x - 4.8, y - 0.6, x - 5.4, y + 5, x - 1.8, y + 4.2, x - 2, y - 0.6], '#6b4a2c', 0.6); break;
      case 'beret': fp('M-5.2,-1.4 C-6.6,-6.6 -1.4,-8.8 3.6,-7.2 C6.6,-6.4 6.8,-4 4.6,-3.2 C1.6,-2.4 -2.4,-2 -5.2,-1.4 Z', st.beret, 0.8); el(3.2, -4.6, 0.9, 1, GOLD, 0.4); break;
      case 'ach': c.beginPath(); c.arc(x - 0.3, y - 1.4, 5.3, Math.PI * 0.98, Math.PI * 2.02); c.lineTo(x + 5, y - 0.4); c.lineTo(x - 5.6, y + 0.6); c.closePath(); paint(st.metal, 0.8);
        pg([x + 3.6, y - 3.4, x + 5.8, y - 3, x + 5.6, y - 1.4, x + 3.8, y - 1.6], '#2b2b2b', 0.4); ln([x - 4, y - 4.6, x + 2.4, y - 5.6], 0.6, shade(st.metal, 0.7), 0); break;
      case 'shemagh': fp(`M${x - 5.6},${y + 1} C${x - 6.6},${y - 8} ${x + 5.6},${y - 9} ${x + 4.8},${y - 2} L${x + 5},${y + 4.6} C${x + 2},${y + 6} ${x - 1.4},${y + 5.6} ${x - 2.4},${y + 3.4} Z`, '#a99872', 0.8);
        ln([x - 4.6, y - 4.6, x + 4, y - 5.2], 0.6, '#6e5a3c', 0); ln([x - 5.2, y + 2.4, x + 4.8, y + 2], 0.6, '#6e5a3c', 0);
        pg([x - 0.6, y - 2.2, x + 5, y - 2.4, x + 5, y + 0.4, x - 0.6, y + 0.4], st.skin, 0.4); el(x + 2.4, y - 0.9, 0.55, 0.65, INK, 0); break;   // eye slit
      case 'kettle': cap(m, 4.8); ln([x - 7.6, y - 0.6, x + 7.6, y - 0.6], 1.6, m, 0.8); break;
      case 'feather': for (let i = 0; i < 5; i++) curve(x - 1.5, y - 3.5, x - 3 - i * 1.6, y - 9, x - 6 - i * 2.6, y - 13 + i * 1.6, 1.8, ['#2f8f6f', T, GOLD, '#2f8f6f', T][i], 0.6);
        hairCap(); ln([x - 4.8, y - 2, x + 4.4, y - 2.4], 1.6, GOLD, 0.7); break;
      case 'jaguar': { const fur = '#d9a441'; c.beginPath(); c.arc(x - 0.6, y - 1, 5.6, Math.PI * 0.75, Math.PI * 1.95); c.closePath(); paint(fur, 0.8);
        pg([x + 0.6, y - 5.4, x + 7.6, y - 4.4, x + 7, y - 1.8, x + 1, y - 2.4], fur, 0.7); ln([x + 2, y - 2.2, x + 6.8, y - 1.8], 0.6, IVORY, 0); el(x + 6.8, y - 4.6, 0.7, 0.5, INK, 0);
        pg([x - 2.4, y - 5.8, x - 1.2, y - 8.6, x + 0.4, y - 5.6], fur, 0.6);
        for (const [dx, dy] of [[-3, -3], [-1, -5], [-4, 0.6], [1.6, -3.6]]) el(x + dx, y + dy, 0.7, 0.6, '#3a2510', 0); break; }
      case 'contractor': cap('#2b2f36', 4.9); pg([x + 2.4, y - 2.6, x + 8.4, y - 1.6, x + 2.6, y - 0.8], '#2b2f36', 0.5);   // cap with a long brim
        pg([x + 0.8, y - 1.6, x + 5.4, y - 1.7, x + 5.2, y + 0.2, x + 1.2, y + 0.3], '#111317', 0.3); break;                   // sunglasses
      case 'people': c.beginPath(); c.arc(x - 0.3, y - 1.6, 5.4, Math.PI * 1.02, Math.PI * 1.98); c.closePath(); paint(m, 0.8);
        ln([x - 5.6, y - 2.6, x + 5.2, y - 2.6], 1.3, '#b8322a', 0.4); el(x + 1.8, y - 4.8, 1, 1, GOLD, 0.3); break;          // red band, gold badge
      case 'hood': fp(`M${x - 6},${y + 5} C${x - 7.6},${y - 8.6} ${x + 4.6},${y - 10.2} ${x + 5.6},${y - 1.8} L${x + 4.4},${y + 1.2} C${x + 2.6},${y - 2.6} ${x - 0.4},${y - 2.4} ${x - 1.6},${y + 5.6} Z`, st.cloth, 0.8);
        ln([x + 1.4, y - 0.9, x + 4.4, y - 1.1], 0.9, 'rgba(120,230,255,.95)', 0); break;                                     // hood, glowing visor
      case 'psycho': for (let i = 0; i < 4; i++) pg([x - 3.6 + i * 2, y - 4.2, x - 2.6 + i * 2, y - 9 - (i % 2) * 2, x - 1.6 + i * 2, y - 4.2], '#c0392b', 0.4);   // spiked crest
        pg([x + 0.4, y - 2.2, x + 5.4, y - 2.2, x + 5.2, y + 0.4, x + 0.6, y + 0.4], '#1b1b1f', 0.4); ln([x + 0.9, y - 0.9, x + 5, y - 0.9], 1, 'rgba(255,60,60,.95)', 0);
        ln([x - 3.6, y + 0.8, x - 1, y + 2.8], 0.5, '#6fd3ff', 0); break;                                                    // red visor, cheek implant
      case 'halo': ln([x - 3.4, y - 2, x - 0.6, y - 3.8, x + 1.8, y - 3.4], 0.5, '#6fd3ff', 0);
        c.save(); c.translate(x - 0.4, y - 8.6); c.scale(1, 0.32); c.beginPath(); c.arc(0, 0, 6.2, 0, 7); c.strokeStyle = 'rgba(255,214,120,.95)'; c.lineWidth = 2.4; c.stroke(); c.restore(); break;
      default: hairCap(); curve(x - 4.6, y - 1.4, x - 0.2, y - 4, x + 4.2, y - 2.6, 1.3, T, 0.7); // headband
    }
    c.restore();
  }

  function weaponAt(kind, st, x, y, a) {
    const m = st.metal;
    c.save(); c.translate(x, y); c.rotate(a);
    if (kind === 'spear' || kind === 'javelin') { ln([-13, 0, 24, 0], 1.5, WOOD, 1.2); pg([23.5, -1.9, 31, 0, 23.5, 1.9], m, 0.7); }
    else if (kind === 'pike') { ln([-26, 0, 42, 0], 1.4, WOOD, 1.1); pg([41.5, -1.6, 48, 0, 41.5, 1.6], m, 0.6); }
    else if (kind === 'sword') {
      if (st.blade === 'macuahuitl') { pg([1, -1.8, 16.5, -2, 17.5, 0, 16.5, 2, 1, 1.8], '#8a6238', 0.7); for (let i = 5; i < 17; i += 2.6) { pg([i, -1.9, i + 1.2, -3.4, i + 2.2, -1.9], st.metal, 0); pg([i, 1.9, i + 1.2, 3.4, i + 2.2, 1.9], st.metal, 0); } }
      else if (st.blade === 'curved') fp('M2,-1.3 Q12,-3.4 17.5,1.8 Q11,0.2 2,1.2 Z', m, 0.7);
      else if (st.blade === 'cyber') { pg([2, -1, 16, -0.7, 19.5, 0, 16, 0.7, 2, 1], '#cfd6dc', 0.6); ln([4, 0, 17, 0], 0.6, 'rgba(255,70,70,.9)', 0); }
      else pg([2, -1.3, 14.5, -1, 17.4, 0, 14.5, 1, 2, 1.3], m, 0.7);
      ln([2, -2.8, 2, 2.8], 1.1, GOLD, 0.8); ln([-1.6, 0, 1.2, 0], 1.4, WOOD, 0.8);
    } else if (kind === 'axe') { ln([-2, 0, 16, 0], 1.6, WOOD, 1.2); fp('M10.6,-0.8 Q12.6,-6.4 17.8,-5 Q15.6,-1.6 17.8,2 Q13.4,2.2 10.6,0.8 Z', m, 0.7); }
    c.restore();
  }

  // One soldier, feet at (0,0), facing +x.
  // o: walk (stride phase), move (0..1), k (strike, 1 -> 0), wind (0..1 wind-up), draw (0..1 bow drawn),
  //    seat (riding), role (crew weapon override)
  function human(st, team, o) {
    const T = TEAM[team], skin = st.skin, fl = o.float, mv = fl ? 0 : o.move, weapon = o.role || st.weapon;   // fl: levitating, no steps
    const bob = o.seat ? 0 : -Math.abs(Math.sin(o.walk)) * 0.9 * mv, lean = o.k * 2 - o.wind * 0.8;
    const hx = 0, hy = -25 + bob, sx = 1 + lean, sy = -42 + bob;
    const legC = st.legs === 'bare' ? skin : st.trousers || shade(st.cloth, 0.8);
    const body = st.bare && !st.armor ? skin : st.cloth, sleeve = st.bare ? skin : st.cloth;
    const arm = (tx, ty, far) => {
      const [ex, ey] = ik(sx, sy + 1, tx, ty, 8.3, 8.3, 1), f = far ? 0.8 : 1;
      ln([sx, sy + 1, ex, ey], 3.4, shade(sleeve, f)); ln([ex, ey, tx, ty], 3, shade(skin, f)); el(tx, ty, 1.7, 1.7, shade(skin, f), 0.6);
    };

    if (o.antenna) { pg([sx - 9, sy + 1, sx - 4, sy + 1, sx - 4, sy + 10, sx - 9, sy + 10], '#3d4232', 0.6); ln([sx - 7.5, sy + 1, sx - 10, sy - 22], 0.5, '#2b2b2b', 0); }   // radio pack with a whip antenna
    if (o.aaKit) { c.save(); c.translate(sx - 5, sy + 6); c.rotate(-2.1); pg([-14, -1.9, 12, -1.9, 12, 1.9, -14, 1.9], '#4d5340', 0.8); pg([12, -2.5, 14.5, -2.5, 14.5, 2.5, 12, 2.5], '#33362b', 0.5); c.restore(); }   // anti-air missile tube slung on the back
    if (o.standard) { ln([-6, -20, -6, -74], 1.5, WOOD, 1.2); pg([-6, -74, -19, -72.5, -19, -61, -6, -62.5], T); el(-6, -75, 1.6, 1.6, GOLD, 0.6); }
    if (st.core) { el(sx - 7.5, sy + 7, 6.4, 6.4, 'rgba(120,230,255,.3)', 0); c.beginPath(); c.roundRect(sx - 11, sy + 1, 7, 12, 3); paint('#3a3f46', 0.7);   // overloaded power core on the back
      c.beginPath(); c.roundRect(sx - 9.6, sy + 3, 4.2, 8, 2); paint('rgba(170,245,255,.95)', 0); }
    if (st.node) { pg([sx - 10, sy, sx - 4, sy, sx - 4, sy + 12, sx - 10, sy + 12], '#3a3f3a', 0.6); ln([sx - 8, sy, sx - 10, sy - 18], 0.6, '#2b2b2b', 0);   // command node pack
      el(sx - 10, sy - 19, 2.2, 2.2, 'rgba(255,90,70,.95)', 0.4); el(sx - 7, sy + 5, 1.6, 1.6, 'rgba(120,230,255,.9)', 0); }

    for (const near of [0, 1]) {                               // legs
      if (o.seat && !near) continue;
      let fx, fy, kx, ky;
      if (o.seat) { kx = hx + 6.5; ky = hy + 8; fx = hx + 4.5; fy = hy + 18.5; }
      else if (fl) {   // levitating: the legs hang loose, toes down, and trail a little as it glides
        fx = hx + (near ? 1.8 : -1.2) - 2.5 * o.move + Math.sin(performance.now() / 650 + near * 1.7) * 0.7;
        fy = -2;
        [kx, ky] = ik(hx, hy, fx, fy, 12.2, 12.2, -1);
      } else {
        const ph = o.walk + (near ? 0 : Math.PI);
        fx = hx + Math.sin(ph) * 7.5 * mv + (near ? 2.6 : -2.6) * (1 - mv);
        fy = -Math.max(0, Math.cos(ph)) * 3.4 * mv;
        [kx, ky] = ik(hx, hy, fx, fy, 12.8, 12.8, -1);
      }
      const f = near ? 1 : 0.78;
      ln([hx, hy, kx, ky, fx, fy], 4.3, shade(legC, f));
      if (st.legs === 'boots') ln([(kx + fx) / 2, (ky + fy) / 2, fx, fy], 4.3, shade('#6a4426', f), 0);
      ln(fl ? [fx - 0.8, fy - 1, fx + 1.2, fy + 2.4] : [fx - 0.4, fy, fx + 3.2, fy + 0.2], 2.5, st.legs === 'bare' ? shade(skin, f * 0.85) : shade('#4a3120', f), 1.2);
    }

    // weapon arm (far side, shows behind the body)
    if ((weapon === 'spear' || weapon === 'pike') && !st.ranged) { const t = o.k * 10 - o.wind * 4; weaponAt(weapon, st, 8 + t, sy + 9 - o.k, -0.07); arm(8 + t, sy + 9 - o.k, 1); }
    else if (weapon === 'spear') { const t = o.wind * -5 + o.k * 12; weaponAt('javelin', st, -2 + t, sy - 7 + o.k * 5, -0.3 + o.k * 0.35); arm(-2 + t, sy - 7 + o.k * 5, 1); }
    else if (weapon === 'sword' || weapon === 'axe') {
      const a = -1 - 1.2 * o.wind + 1.6 * o.k, tx = sx + Math.cos(a) * 12, ty = sy + 1 + Math.sin(a) * 12;
      weaponAt(weapon, st, tx, ty, a); arm(tx, ty, 1);
    } else if (weapon === 'sling') {
      const a = o.wind || o.k ? performance.now() / 45 : 1.6, tx = sx + 4, ty = sy - 9;
      ln([tx, ty, tx + Math.cos(a) * 11, ty + Math.sin(a) * 11], 0.8, '#4a3423', 0); el(tx + Math.cos(a) * 11, ty + Math.sin(a) * 11, 1.7, 1.7, '#6d6a66', 0.5); arm(tx, ty, 1);
    } else if (weapon === 'bow') arm(sx + 10 - o.draw * 9, sy + 2.5, 1);           // string hand
    else if (weapon === 'xbow') arm(sx + 5, sy + 6, 1);
    else if (weapon === 'musket' || weapon === 'handgun' || weapon === 'beam') arm(sx + 2 - o.k * 2, sy + 6, 1);
    else if (weapon === 'bazooka') arm(sx + 9 - o.k * 2, sy + 0.5, 1);
    else if (weapon === 'flame') {   // twin fuel tanks on the back, hose to the lance
      for (const dx of [-10.5, -7.5]) { c.beginPath(); c.roundRect(sx + dx, sy + 1, 3.6, 15, 1.6); paint('#4d4f45', 0.7); }
      curve(sx - 7, sy + 15, sx - 2, hy + 6, sx + 6, sy + 9, 1.2, '#2b2b2b', 0.5); arm(sx + 4, sy + 9, 1);
    }
    if (st.shovel) { ln([sx - 7, sy - 4, sx - 3, hy + 7], 1.3, WOOD, 0.9); pg([sx - 4.4, hy + 6, sx - 1.2, hy + 6.6, sx - 2.2, hy + 11, sx - 5, hy + 10], st.metal, 0.6); }
    else if (weapon === 'reins') arm(sx + 9, sy + 9, 1);
    else arm(sx - 2 - Math.sin(o.walk) * 4 * mv, sy + 15, 1);

    // kilt / tunic skirt, then torso
    const sw = fl ? -1.8 * o.move + Math.sin(performance.now() / 520) * 0.5 : Math.sin(o.walk) * 1.3 * mv, skirt = st.robe ? 21 : 9.5, flare = st.robe ? 8.8 : 7.2;   // a robe falls almost to the feet
    pg([hx - 5.2, hy - 3.5, hx + 5.2, hy - 3.5, hx + flare + sw, hy + skirt, hx - flare + sw, hy + skirt], st.cloth);
    ln([hx - flare + 0.4 + sw, hy + skirt - 1.5, hx + flare - 0.4 + sw, hy + skirt - 1.5], 0.9, shade(st.cloth, 0.7), 0);
    c.beginPath(); c.moveTo(sx - 5.6, sy + 0.6); c.quadraticCurveTo(sx, sy - 2.6, sx + 5.6, sy + 0.6); c.lineTo(hx + 5, hy - 3); c.lineTo(hx - 5, hy - 3); c.closePath();
    const ar = st.armor;
    paint(ar === 'cloak' ? '#7b5636' : ar === 'plate' ? st.metal : ar === 'mail' ? shade(st.metal, 0.85) : ar === 'spots' || ar === 'quilt' ? st.cloth : ar ? st.metal : body, 0.9);
    c.save(); c.clip();
    if (ar === 'plate') { curve(sx + 3, sy + 1, sx + 6, sy + 9, sx + 3, hy - 4, 1.2, 'rgba(255,255,255,.45)', 0); ln([sx - 6, hy - 6, sx + 6, hy - 6], 0.6, shade(st.metal, 0.6), 0); }
    else if (ar === 'spots') for (let y = sy + 2, r = 0; y < hy; y += 3.6, r++) for (let x = -5 + (r % 2) * 1.8; x <= 6; x += 3.6) el(sx + x, y, 0.8, 0.7, '#3a2510', 0);
    else if (ar === 'quilt') for (let y = sy + 3; y < hy - 2; y += 2.6) ln([sx - 6, y, sx + 6, y], 0.5, shade(st.cloth, 0.75), 0);
    else if (ar === 'bands') for (let y = sy + 3; y < hy - 3; y += 3) ln([sx - 6, y, sx + 6, y], 0.6, shade(st.metal, 0.6), 0);
    else if (ar === 'lamellar') { for (let x = -5; x <= 6; x += 2.2) ln([sx + x, sy, hx + x, hy], 0.5, shade(st.metal, 0.6), 0); for (let y = sy + 5; y < hy - 3; y += 5) ln([sx - 6, y, sx + 6, y], 0.6, shade(st.metal, 0.55), 0); }
    else if (ar === 'cloak') for (let y = sy + 4; y < hy - 3; y += 4.2) for (let x = -3.5; x <= 4; x += 3.6) el(sx + x, y, 0.8, 0.8, st.metal, 0.3);
    else if (ar) for (let y = sy + 2.5, r = 0; y < hy - 2; y += 2.6, r++) for (let x = -6 + (r % 2) * 1.5; x <= 6; x += 3) { c.beginPath(); c.arc(sx + x, y, 1.5, 0, Math.PI); c.strokeStyle = shade(st.metal, 0.55); c.lineWidth = 0.5; c.stroke(); }
    else if (st.bare) curve(sx + 1.5, sy + 4, sx + 4.4, sy + 6, sx + 1.8, sy + 8, 0.5, shade(skin, 0.75), 0);
    c.fillStyle = 'rgba(30,15,0,.16)'; c.fillRect(sx - 7, sy - 3, 4.5, 24);       // shade the back
    c.restore();
    ln([hx - 5, hy - 3.2, hx + 5, hy - 3.2], 2, T, 1.1);                          // team sash
    if (st.officer) { el(sx - 3.6, sy + 0.8, 3, 1.3, GOLD, 0.6); for (let y = sy + 3; y < hy - 4; y += 3) el(sx + 4.4, y, 0.6, 0.6, GOLD, 0); }   // epaulette, buttons

    // head
    const cx = sx + 0.9, cy = sy - 6.6;
    ln([sx + 0.2, sy - 0.4, cx - 0.2, cy + 3], 3, skin, 1.2);
    el(cx, cy, 4.3, 4.6, skin);
    pg([cx + 3.9, cy - 0.8, cx + 5.5, cy + 0.9, cx + 3.8, cy + 1.4], skin, 0.6);
    el(cx + 2.3, cy - 0.8, 0.55, 0.65, INK, 0);
    if (st.beard) pg([cx - 0.6, cy + 1.6, cx + 4.3, cy + 1.9, cx + 3.3, cy + 6, cx - 1.2, cy + 4.6], st.hair, 0.6);
    headgear(st, T, cx, cy);

    // near arm: bow, crossbow, shield or free
    if (weapon === 'bow') {
      const bx = sx + 12, by = sy + 2.5, r = st.long ? 15 : 11, px = bx - 2 - o.draw * 7;
      c.beginPath(); c.moveTo(bx - 2, by - r); c.quadraticCurveTo(bx + 5 + o.draw, by, bx - 2, by + r);
      c.strokeStyle = INK; c.lineWidth = 2.6; c.stroke(); c.strokeStyle = st.long ? '#a79a4a' : WOOD; c.lineWidth = 1.5; c.stroke();
      ln([bx - 2, by - r, px, by, bx - 2, by + r], 0.5, '#f2ead8', 0);
      if (o.draw > 0.15) { ln([px, by, bx + 6, by], 0.8, WOOD, 0.6); pg([bx + 5.5, by - 1.2, bx + 9, by, bx + 5.5, by + 1.2], st.metal, 0.4); }
      arm(bx - 0.5, by, 0);
    } else if (weapon === 'xbow') {
      const bx = sx + 6 - o.k * 2, by = sy + 6;
      ln([bx - 5, by + 1, bx + 12, by - 1], 2, WOOD, 1.2); curve(bx + 11, by - 7, bx + 15, by - 1, bx + 12, by + 5.5, 1.4, '#3d2c1c', 1);
      ln([bx + 11, by - 7, bx + 4, by - 0.4, bx + 12, by + 5.5], 0.5, '#f2ead8', 0); arm(bx + 5, by + 0.6, 0);
    } else if (weapon === 'flame') {
      ln([sx + 4, sy + 9, sx + 20, sy + 6.5], 1.8, '#3d4144', 0.9); arm(sx + 12, sy + 7.8, 0);
      if (o.k > 0) {   // the jet of fire
        const L = 14 + o.k * 12, g = c.createLinearGradient(sx + 20, 0, sx + 20 + L, 0);
        g.addColorStop(0, 'rgba(255,240,170,.95)'); g.addColorStop(0.4, 'rgba(255,150,40,.9)'); g.addColorStop(1, 'rgba(160,40,10,0)');
        c.fillStyle = g; c.beginPath(); c.moveTo(sx + 20, sy + 6.5); c.quadraticCurveTo(sx + 20 + L * 0.6, sy - 1, sx + 20 + L, sy + 3); c.quadraticCurveTo(sx + 20 + L * 0.6, sy + 13, sx + 20, sy + 6.5); c.fill();
      }
    } else if (weapon === 'beam') {   // the Ascended fires from an open hand
      const gx = sx + 11 - o.k * 2;
      arm(gx, sy + 3, 0); el(gx + 1.6, sy + 3, 3.2, 3.2, 'rgba(120,230,255,.35)', 0); el(gx + 1.6, sy + 3, 1.8, 1.8, 'rgba(210,250,255,.95)', 0.4);
    } else if (weapon === 'musket' && st.modern) {   // modern assault rifle: stock, receiver with magazine and sight, short barrel
      const r = o.k * 2, gx = sx - r, gun = st.helmet === 'shemagh' ? '#5a4632' : '#2f3236';
      ln([gx - 4, sy + 7.6, gx + 3, sy + 5.2], 2.4, gun, 1); pg([gx + 2, sy + 3, gx + 13, sy + 2.2, gx + 13, sy + 5.4, gx + 2, sy + 6.2], '#2f3236', 0.7);
      pg([gx + 7, sy + 5.6, gx + 10, sy + 5.4, gx + 11, sy + 10, gx + 8, sy + 10.2], '#2f3236', 0.5); ln([gx + 13, sy + 3.2, gx + 22, sy + 2.6], 1.2, '#2b2b2b', 0.7);
      if (st.helmet !== 'shemagh') pg([gx + 5, sy + 0.8, gx + 9, sy + 0.6, gx + 9, sy + 2.4, gx + 5, sy + 2.6], '#1e1e1e', 0.3);   // optic
      arm(gx + 12, sy + 4.4, 0);
    } else if (weapon === 'musket') {      // matchlock at the shoulder, kicks back when fired
      const r = o.k * 2.5, gx = sx - r;
      ln([gx - 3, sy + 8, gx + 8, sy + 4], 2.8, WOOD, 1.1); ln([gx + 6, sy + 4.2, gx + 26, sy + 2], 1.5, '#4a4d50', 0.9); ln([gx + 3, sy + 6, gx + 5, sy + 9], 0.8, '#3a2a1a', 0);
      arm(gx + 13, sy + 3.6, 0);
    } else if (weapon === 'bazooka') {     // on the shoulder: the American bazooka is a long tube, the Soviet RPG shows its warhead when loaded
      const gx = sx - o.k * 2;
      if (st.civ === 'su9') {
        ln([gx - 12, sy - 0.4, gx + 12, sy - 2.2], 2.6, '#4a4b3c', 1); pg([gx - 15, sy - 2.6, gx - 11, sy - 1.6, gx - 11, sy + 0.8, gx - 15, sy + 1.8], '#33342a', 0.6);
        if (o.reload < 0.6) { el(gx + 15, sy - 2.5, 3.8, 2.5, '#5d6448', 0.8); pg([gx + 18.6, sy - 3.6, gx + 22.4, sy - 2.7, gx + 18.6, sy - 1.4], '#5d6448', 0.6); }
      } else {
        ln([gx - 14, sy - 0.2, gx + 17, sy - 2.7], 3, '#4d5340', 1); pg([gx - 17.5, sy - 2.4, gx - 13, sy - 1.6, gx - 13, sy + 1.3, gx - 17.5, sy + 2], '#33362b', 0.6);
        ln([gx + 6, sy - 4.3, gx + 6, sy - 6.6], 0.8, '#2b2b2b', 0);
      }
      ln([gx + 3, sy + 0.4, gx + 3.6, sy + 4.4], 1.2, '#3a2a1a', 0);
      arm(gx + 3.4, sy + 3.6, 0);
    } else if (weapon === 'handgun') {     // barrel gun: an iron tube on a pole
      const r = o.k * 2.5, gx = sx - r;
      ln([gx - 7, sy + 11, gx + 7, sy + 4.4], 1.6, WOOD, 1); ln([gx + 6, sy + 4.6, gx + 15, sy + 3.2], 3, '#3d4144', 1);
      arm(gx + 7, sy + 4.6, 0);
    } else if (st.shield) { arm(sx + 6, sy + 9.5, 0); shield(st.shield, sx + 6.5, sy + 10.5, T, st.metal); }
    else if (weapon === 'reins') arm(sx + 10, sy + 8, 0);
    else arm(sx + 3 + Math.sin(o.walk) * 4 * mv, sy + 15, 0);
  }

  // ---------- horse, chariot, elephant ----------
  const HORSE = 'M-19,-30 C-21,-36.5 -12,-38 -3,-36.5 C3,-35.6 8,-37.4 13,-35.4 C17.4,-33 18.4,-27 15.4,-22.4 C11,-18 3,-17 -4,-17.4 C-10,-17.8 -16,-19 -19,-23 C-21,-26 -20,-28 -19,-30 Z';
  const NECK = 'M8.6,-36 C12,-42 15,-47.5 19,-51.4 C21,-53 23.4,-52.4 24.4,-50.2 L30.4,-42.4 C31.4,-40.2 29.8,-38.4 27.6,-39.4 L22.4,-42.6 C20.4,-38.6 19.4,-32.6 16,-24.6 Z';
  function horse(coat, walk, mv, o = {}) {
    const far = shade(coat, 0.72), mane = o.mane || shade(coat, 0.38), bobY = Math.sin(walk * 2) * 0.9 * mv;
    const leg = (ax, ay, ph, fore, col) => {
      const fx = ax + (fore ? 1.5 : -2) + Math.sin(ph) * 8.5 * mv, fy = -Math.max(0, Math.cos(ph)) * 5.5 * mv;
      const [kx, ky] = ik(ax, ay + bobY, fx, fy, 11.2, 11.2, fore ? -1 : 1);
      ln([ax, ay + bobY, kx, ky], 3.7, col); ln([kx, ky, fx, fy], 2.4, col); ln([fx - 0.5, fy - 0.5, fx + 1.4, fy - 0.3], 2.6, '#2a1f17', 0);
    };
    leg(11.5, -21, walk + 2.6, 1, far); leg(-15.5, -21.5, walk + 0.5, 0, far);
    leg(13, -20.5, walk, 1, coat); leg(-13.5, -21, walk + 3.6, 0, coat);
    c.save(); c.translate(0, bobY);
    curve(-18.6, -31, -27.5, -30, -25 + Math.sin(walk) * 2.5 * mv, -12, 3, mane);
    fp(HORSE, coat);
    c.save(); c.clip(P(HORSE)); c.fillStyle = 'rgba(25,10,0,.2)'; c.beginPath(); c.ellipse(-2, -15.5, 21, 6, 0, 0, 7); c.fill(); c.restore();
    fp(NECK, coat);
    fp('M9,-37 C12.6,-43 15.4,-48 19.4,-52 L17,-50.4 C13.6,-46.4 11,-41.6 7.6,-36.6 Z', mane, 0.6);
    pg([19.6, -51.6, 20.8, -56.4, 22.6, -51.6], coat, 0.7);
    el(24.4, -47.2, 0.7, 0.8, INK, 0); el(29.2, -41.2, 0.5, 0.4, INK, 0);
    ln([24.6, -50, 27.2, -40.6], 0.6, DARK, 0); ln([22.6, -43, 28.6, -43.6], 0.6, DARK, 0);  // bridle
    if (o.barding) {
      fp('M-18.5,-34.5 C-10,-38 6,-37.5 13.5,-35.5 L15.5,-21.5 C6,-17.5 -10,-17.5 -18.5,-21 Z', o.barding, 0.9);
      c.save(); c.clip(P('M-18.5,-34.5 C-10,-38 6,-37.5 13.5,-35.5 L15.5,-21.5 C6,-17.5 -10,-17.5 -18.5,-21 Z'));
      for (let x = -18; x < 16; x += 3) ln([x, -38, x, -17], 0.5, shade(o.barding, 0.6), 0);
      for (let y = -33; y < -18; y += 4) ln([-19, y, 16, y], 0.5, shade(o.barding, 0.6), 0);
      c.restore(); ln([-18, -21.4, 15, -21.6], 1.4, o.cloth, 0.8); pg([22.8, -50.6, 26.4, -46, 29, -41.6, 26.6, -42.6, 22.4, -47.8], o.barding, 0.6);
    } else if (o.cloth) { pg([-10, -37.6, 4.6, -37.2, 5.6, -27, -11, -27.4], o.cloth); ln([-10.6, -28.6, 5.2, -28.2], 0.8, GOLD, 0); }
    c.restore();
  }

  function wheel(x, r, turn, solid) {
    if (solid) { el(x, -r, r, r, '#8a6238'); ln([x - r * 0.45, -r * 1.85, x - r * 0.45, -r * 0.15], 0.5, DARK, 0); ln([x + r * 0.45, -r * 1.85, x + r * 0.45, -r * 0.15], 0.5, DARK, 0); }
    else { c.beginPath(); c.arc(x, -r, r - 1, 0, 7); c.strokeStyle = INK; c.lineWidth = 3.2; c.stroke(); c.strokeStyle = '#8a6238'; c.lineWidth = 1.8; c.stroke(); }
    for (let i = 0; i < (solid ? 1 : 3); i++) { const a = turn + i * Math.PI / 3; ln([x - Math.cos(a) * (r - 1.6), -r - Math.sin(a) * (r - 1.6), x + Math.cos(a) * (r - 1.6), -r + Math.sin(a) * (r - 1.6)], solid ? 1.6 : 1, solid ? '#5d3f22' : '#8a6238', solid ? 0 : 0.7); }
    el(x, -r, 1.8, 1.8, GOLD, 0.6);
  }

  const DRAW = {
    inf(st, team, look, o) {
      human(st, team, Object.assign({ standard: look.standard, aaKit: look.aaKit, antenna: look.antenna, float: look.ascended }, o));
      if (look.withDrone) { c.save(); c.translate(17, -16); c.scale(0.8, 0.8); DRAW.drone(st, team, look, o); c.restore(); }   // the squad's picture shows his drone too
    },

    // self-replicating robot: a boxy body on two jointed legs, one sensor eye and a small gun; while it builds a copy,
    // the copy takes shape behind it
    robot(st, team, look, o) {
      const T = TEAM[team], body = st.tank || '#c9ccd0', mv = o.move, ph = o.walk * 1.4;
      const shell = (x, a) => { c.save(); c.globalAlpha *= a; c.beginPath(); c.roundRect(x - 11, -30, 22, 16, 4); paint(body, 1); ln([x - 11, -19, x + 11, -19], 1.4, T, 0.5); el(x + 5, -24.5, 3.4, 3.4, '#1e2226', 0.6); c.restore(); };
      if (o.build) { shell(-32, 0.2 + 0.5 * o.build); if (Math.floor(performance.now() / 90) % 2) ln([-12, -22, -20, -24 + 4 * Math.sin(performance.now() / 50)], 0.8, 'rgba(160,240,255,.95)', 0); }   // building a copy
      for (const near of [0, 1]) { const a = ph + (near ? 0 : Math.PI), fx = (near ? 3 : -3) + Math.sin(a) * 5 * mv, fy = -Math.max(0, Math.cos(a)) * 2.4 * mv; ln([near ? 2 : -2, -14, fx - 2.4, -7, fx, fy], 2.2, shade('#3d4144', near ? 1 : 0.8), 0.8); }
      shell(0, 1);
      el(5.6, -24.8, 1.5, 1.5, 'rgba(120,230,255,.95)', 0);
      ln([8, -17, 17 - o.k * 2, -18], 1.6, '#2f3236', 0.6);
    },

    // small quadcopter attack drone, hovering above its own shadow
    drone(st, team, look, o) {
      const T = TEAM[team], h = -46 + Math.sin(performance.now() / 260 + o.x) * 1.5, spin = performance.now() / 30;
      el(0, 0, 7, 1.6, 'rgba(25,12,0,.25)', 0);
      c.save(); c.translate(0, h); c.scale(1.5, 1.5);
      for (const x of [-7, 7]) { ln([x * 0.4, 0, x, -2], 1, '#2f3236', 0.4); c.save(); c.translate(x, -3); c.scale(1, 0.25); el(0, 0, 4.4 * Math.abs(Math.cos(spin + x)) + 1.4, 4.4, 'rgba(40,40,40,.45)', 0); c.restore(); }   // arms and spinning rotors
      fp('M-4,-1.6 Q0,-3.6 4,-1.6 L3.4,2 Q0,3.2 -3.4,2 Z', '#4a4d50', 0.7);                                           // body
      el(3.2, 1.4, 1.2, 1.2, '#1e1e1e', 0.3); ln([-3, 0, 3, 0], 0.8, T, 0);                                             // camera, team stripe
      if (o.reload < 0.5) el(0, 3.8, 1.1, 1.6, '#3a3d30', 0.4);                                                         // the grenade it drops
      c.restore();
    },

    cavalry(st, team, look, o) {
      const T = TEAM[team];
      horse(st.coat || '#6b4226', o.walk * 1.5, o.move, look.heavy ? { barding: st.caparison || st.metal, cloth: T } : { cloth: T });
      ln([27.4, -41, 5, -37], 0.6, DARK, 0);
      c.save(); c.translate(-3, -12 + Math.sin(o.walk * 3) * 0.9 * o.move); human(st, team, Object.assign({}, o, { seat: 1, move: 0 })); c.restore();
    },

    chariot(st, team, look, o) {
      const T = TEAM[team], wagon = st.civ === 'sumer', n = look.crew, turn = o.x / 10;
      const coat = wagon ? '#a39379' : st.civ === 'egypt' ? '#d9c7a8' : '#70492a';
      c.save(); c.translate(wagon ? 14 : 15, 0); if (wagon) c.scale(0.84, 0.84);   // onagers are smaller than horses
      c.save(); c.translate(3.5, -1.5); horse(shade(coat, 0.8), o.walk * 1.4 + 1, o.move); c.restore();
      c.restore();
      curve(-12, -13, 6, -16, 22, wagon ? -27 : -33, 1.6, WOOD, 1.2);                // pole
      for (let i = 0; i < n; i++) {
        const role = i === n - 1 ? 'reins' : i === 0 ? look.weapon : 'spear';
        const mine = i === 0 && !(o.melee && n === 3) || i === 1 && n === 3 && o.melee; // who is striking
        c.save(); c.translate((wagon ? -31 : -29) + i * (n === 3 ? 7.5 : 10.5), -13);
        human(Object.assign({}, st, { shield: role === 'spear' && n === 3 ? st.shield || 'waist' : null, ranged: role === 'bow' }), team,
          { walk: 0, move: 0, k: mine ? o.k : 0, wind: mine ? o.wind : 0, draw: role === 'bow' ? o.draw : 0, role });
        c.restore();
      }
      if (wagon) {  // four solid wheels, high front shield
        pg([-40, -12.5, -8, -12.5, -6.5, -34, -11.5, -35, -13, -24, -40, -24], '#8a6238'); pg([-12.6, -34, -6.8, -33, -7.6, -19, -12.6, -20], T, 0.7);
        for (let x = -36; x < -14; x += 5.5) ln([x, -23, x, -13.5], 0.5, DARK, 0);
        wheel(-33, 7.6, turn * 1.3, 1); wheel(-15, 7.6, turn * 1.3 + 1, 1);
      } else {
        fp('M-34,-13 H-11 C-9.5,-19 -10,-25 -13.5,-29.5 C-20,-28 -28,-26 -34,-25 Z', look.heavy ? '#7a5230' : '#a47c46');
        fp('M-31,-15.5 H-14 C-13.4,-20 -14,-23.6 -16,-26 C-21,-25 -26.6,-23.8 -31,-23 Z', T, 0.6);
        wheel(-23, look.heavy ? 11 : 10.2, turn, 0);
      }
      c.save(); c.translate(wagon ? 14 : 15, 0); if (wagon) c.scale(0.84, 0.84);
      horse(coat, o.walk * 1.4, o.move); ln([4, -35.5, 10, -33.5], 2, T, 1);        // yoke saddle in team colour
      c.restore();
      ln([wagon ? 37 : 42.4, wagon ? -34.4 : -41, -8, -43], 0.5, DARK, 0);         // reins
    },

    // Hussite-style war wagon: a plank fort on wheels with handguns at the loopholes
    wagon(st, team, look, o) {
      const T = TEAM[team], plank = '#8a6238', turn = o.x / 10, rec = o.k * 2;
      for (const x of [-18, 16]) wheel(x, 10, turn + x, 0);
      pg([-31, -12, 31, -12, 29, -44, -29, -44], plank, 1.2);
      for (let y = -18; y > -44; y -= 6.4) ln([-30, y, 30, y], 0.6, '#5d3f22', 0);
      pg([-29, -44, 29, -44, 26, -48, -26, -48], '#6b4826', 0.9);
      for (const x of [-16, 4, 20]) { pg([x, -36, x + 6, -36, x + 6, -30, x, -30], DARK, 0.5); }
      ln([10 - rec, -33, 36 - rec, -34], 2.4, '#3d4144', 1); ln([26 - rec, -33.4, 34 - rec, -33.6], 2.8, '#3d4144', 0);
      el(-8, -50, 3.4, 3.4, st.skin, 0.7); c.beginPath(); c.arc(-8, -50.4, 3.6, Math.PI, 0); paint(st.metal, 0.6);
      ln([-24, -48, -24, -74], 1.3, WOOD, 1); pg([-24, -74, -10, -71, -24, -66], T, 0.7);
      ln([-31, -24, 31, -24], 1.6, T, 0.8);
    },

    // bronze gun on a two-wheeled carriage; the siege gun is bigger and elevated, `small` is a light field gun
    cannon(st, team, look, o) {
      const s = look.small ? 0.8 : 1.05, rec = o.k * 5;
      c.save(); c.translate(-24, 0); human(st, team, { walk: 0, move: 0, k: 0, wind: 0, draw: 0, role: 'idle' }); c.restore();
      c.save(); c.scale(s, s);
      if (look.modern) {   // WWII field gun: steel split-trail carriage, armored shield, long barrel with muzzle brake, rubber tyres
        const steel = st.tank || '#5d6440';
        pg([-30, -1, -26, 1, 2, -10, 0, -14], shade(steel, 0.85), 1);
        c.save(); c.translate(4 - rec, -15); c.rotate(-0.14);
        pg([-10, -2, 30, -1.6, 30, 1.6, -10, 2], '#3d4144', 0.9); pg([28, -2.8, 33, -2.8, 33, 2.8, 28, 2.8], '#2f3236', 0.6);
        pg([-12, -3.6, -2, -3.6, -2, 3.6, -12, 3.6], shade(steel, 0.9), 0.8);                         // recoil cylinder
        c.restore();
        pg([4, -4, 9, -4, 7, -26, 2, -24], steel, 1);                                                   // gun shield
        el(2, -8, 8.5, 8.5, '#22231f', 1); el(2, -8, 4, 4, shade(steel, 0.9), 0.6); el(2, -8, 1.3, 1.3, '#22231f', 0);
        c.restore();
        return;
      }
      pg([-26, -2, -21, 0, 5, -14, 2, -19], '#7a5430', 1);
      c.save(); c.translate(3 - rec, -17); c.rotate(look.small ? -0.08 : -0.32);
      if (look.mitr) {   // a bundle of barrels in a square iron casing, with the crank at the back
        pg([-10, -4.6, 21, -4.6, 21, 4.6, -10, 4.6], '#4a4f54', 1); for (let y = -3; y <= 3; y += 1.5) ln([21, y, 24, y], 0.7, '#2b2e31', 0);
        ln([-10, 0, -15, 0], 1.2, '#2b2e31', 0.6); el(-15, 0, 2.4, 2.4, null, 0.8);
      } else {
        fp('M-12,-4.4 L23,-2.8 L23,2.8 L-12,4.4 Q-16.5,0 -12,-4.4 Z', /france|britain|prussia/.test(st.civ) ? '#3d4144' : '#a8843f', 1);   // iron guns from the Industrial Age on
        for (const x of [-6, 6, 20]) ln([x, -4 + x * 0.05, x, 4 - x * 0.05], 0.8, '#6e5528', 0);
        el(-15.5, 0, 2, 2, '#a8843f', 0.7);
      }
      c.restore();
      wheel(1, 11, o.x / 11, 0);
      c.restore();
    },

    // Mark I (British): the rhomboid with tracks running all the way round; A7V (German): a tall armored box
    tank(st, team, look, o) {
      const T = TEAM[team], rec = o.k * 3, tread = (o.x * 0.8) % 6;
      if (look.m1 || look.t90 || look.type99 || look.driverless || look.bulwark) {   // modern tanks behind side skirts: the M1's long flat angular turret, the T-90's low turret with armor blocks and "red eye" dazzlers, the Type 99's arrow-fronted turret
        const hull = st.tank, L = look.m1 ? 44 : look.t90 ? 40 : look.bulwark ? 45 : look.driverless ? 42 : 43, dark = shade(hull, 0.8), n = look.m1 || look.bulwark ? 7 : 6;
        fp(`M${-L},-4 Q${-L - 4},-9 ${-L + 2},-14 H${L - 4} Q${L + 4},-9 ${L},-4 Z`, '#2f302a', 1.1);
        for (let i = 0; i < n; i++) { const x = -L + 7 + i * (2 * L - 14) / (n - 1); el(x, -7.6, 4, 4, '#4a4b42', 0.5); el(x, -7.6, 1.3, 1.3, '#2a2a22', 0); }
        for (let x = -L + 2 + tread; x < L - 2; x += 6) ln([x, -3.2, x + 2, -3.2], 1.2, '#1e1e1a', 0);
        const body = [-L + 1, -10, L - 2, -10, L + 4, -17, L - 6, -24, -L + 2, -24];
        pg(body, hull, 1);
        if (st.civ === 'ru10' || st.civ === 'cn10') { c.save(); trace(body); c.closePath(); c.clip(); for (let i = 0; i < 5; i++) el(-L + 10 + i * 17, -17 + (i % 2) * 4, 7, 3, shade(hull, 0.72), 0); c.restore(); }   // camouflage blotches
        pg([-L + 3, -9, L - 6, -9, L - 4, -15, -L + 3, -15], dark, 0.7); for (let x = -L + 13; x < L - 6; x += 11) ln([x, -9.4, x, -14.6], 0.5, shade(hull, 0.6), 0);   // skirt panels
        if (look.m1) {
          pg([-27, -24, -27, -33, -6, -36, 18, -35, 28, -29, 22, -24], shade(hull, 1.06), 1);
          pg([-31, -26, -27, -26, -27, -32, -31, -31], dark, 0.6);                                                     // bustle rack
          pg([-12, -36, -2, -36, -2, -40, -12, -40], shade(hull, 0.9), 0.6); ln([-2, -39, 6, -39.6], 1, '#2f3236', 0.4);   // commander's weapon station
          c.save(); c.translate(24 - rec, -30); ln([0, 0, 36, 0], 2.8, '#3d4144', 0.9); c.restore();
        } else if (look.t90) {
          for (const x of [-L + 6, -L + 13]) el(x, -27, 3.2, 3.2, shade(hull, 0.85), 0.6);                             // fuel drums
          c.beginPath(); c.moveTo(-17, -24); c.bezierCurveTo(-15, -36, 12, -37, 17, -24); c.closePath(); paint(shade(hull, 1.05), 1);
          pg([4, -33, 15, -27, 16, -24, 5, -26], shade(hull, 0.9), 0.6);                                              // armor blocks
          pg([9, -35, 14, -35, 14, -32, 9, -32], '#2f3236', 0.4); el(13.4, -33.5, 0.9, 0.9, '#d0302a', 0);             // "red eye" dazzler
          c.save(); c.translate(15 - rec, -29); ln([0, 0, 38, 0], 2.7, '#3d4144', 0.9); el(14, 0, 2.4, 2, '#3d4144', 0.5); c.restore();
          pg([-4, -21, 2, -21, 2, -19, -4, -19], '#f2f2f2', 0.2); pg([-4, -19, 2, -19, 2, -17, -4, -17], '#2f5fa8', 0); pg([-4, -17, 2, -17, 2, -15.6, -4, -15.6], '#c0392b', 0);   // flag
        } else if (look.driverless) {   // no crew: a low wedge turret without hatches, a sensor mast with a camera ball
          pg([-24, -24, -22, -32, 10, -34, 26, -28, 20, -24], shade(hull, 1.06), 1);
          ln([-12, -33, -12, -45], 1.1, '#2f3236', 0.4); el(-12, -46, 2.6, 2.6, '#2b2f34', 0.6); el(-11.2, -46.3, 1.1, 1.1, 'rgba(120,230,255,.95)', 0);
          for (const x of [-4, 4]) el(x, -29.5, 1.2, 1.2, 'rgba(120,230,255,.9)', 0);
          c.save(); c.translate(22 - rec, -29); ln([0, 0, 36, 0], 2.8, '#3d4144', 0.9); c.restore();
        } else if (look.bulwark) {   // shield panels: a heavy slab across the bow, side shields along the turret
          pg([-26, -24, -26, -34, 8, -37, 22, -31, 18, -24], shade(hull, 1.05), 1);
          c.save(); c.translate(20 - rec, -30); ln([0, 0, 36, 0], 3, '#3d4144', 0.9); c.restore();
          pg([L - 6, -10, L + 5, -12, L + 7, -27, L - 3, -25], shade(hull, 0.9), 1); ln([L, -13, L + 2, -25], 0.6, shade(hull, 0.65), 0);
          for (const x of [-22, -9]) pg([x, -25, x + 11, -25, x + 11, -39, x, -39], shade(hull, 0.82), 0.7);
        } else {
          pg([-25, -24, -25, -33, -8, -36, 12, -36, 26, -30, 18, -24], shade(hull, 1.05), 1);
          pg([12, -36, 28, -30, 26, -28, 12, -33], shade(hull, 0.88), 0.6);                                           // arrow-shaped front armor
          c.save(); c.translate(22 - rec, -30); ln([0, 0, 38, 0], 2.8, '#3d4144', 0.9); el(15, 0, 2.4, 2, '#3d4144', 0.5); c.restore();
          star(-2, -18, 3.2, '#c8322a'); c.beginPath(); c.arc(-2, -18, 3.6, 0, 7); c.strokeStyle = GOLD; c.lineWidth = 0.6; c.stroke();
        }
        ln([-L + 8, -24, -L + 8, -46], 1, WOOD, 0.8); pg([-L + 8, -46, -L + 18, -43.5, -L + 8, -41], T, 0.5);
        return;
      }
      if (look.m60 || look.t62) {   // Cold War tanks: the M60's long needle-nosed turret with a big cupola and a searchlight over the gun; the T-62's round dome turret on five big road wheels
        const hull = st.tank, t62 = look.t62, L = t62 ? 40 : 43;
        fp(`M${-L},-4 Q${-L - 4},-9 ${-L + 2},-14 H${L - 4} Q${L + 4},-9 ${L},-4 Z`, '#2f302a', 1.1);                   // track
        if (t62) for (const x of [-L + 9, -L + 25, -L + 39, -L + 52, -L + 65]) { el(x, -8.6, 5, 5, '#4a4b42', 0.6); el(x, -8.6, 1.6, 1.6, '#2a2a22', 0); }   // wider gaps toward the back
        else { for (let x = -L + 7; x < L - 4; x += 12) { el(x, -8, 4.2, 4.2, '#4a4b42', 0.5); el(x, -8, 1.3, 1.3, '#2a2a22', 0); } for (const x of [-L + 13, -L + 37, L - 18]) el(x, -13.2, 1.5, 1.5, '#4a4b42', 0.4); }   // six road wheels and return rollers
        for (let x = -L + 2 + tread; x < L - 2; x += 6) ln([x, -3.2, x + 2, -3.2], 1.2, '#1e1e1a', 0);
        if (t62) pg([-L + 1, -14, L - 4, -14, L + 3, -19, L - 6, -25, -L + 2, -25], hull, 1);
        else pg([-L + 1, -14, L - 3, -14, L + 3, -20, L - 8, -26, -L + 2, -26], hull, 1);                             // wedge-fronted hull
        pg([-L, -14, L - 3, -14, L - 3, -16.4, -L, -16.4], shade(hull, 0.82), 0.6);                                 // fenders
        if (t62) {
          for (const x of [-L + 6, -L + 13]) { el(x, -28.4, 3.4, 3.4, shade(hull, 0.85), 0.7); el(x, -28.4, 1, 1, '#2a2a22', 0); }   // fuel drums
          c.beginPath(); c.moveTo(-17, -25); c.bezierCurveTo(-15, -40, 15, -40, 19, -25); c.closePath(); paint(shade(hull, 1.05), 1);
          c.save(); c.translate(16 - rec, -31); ln([0, 0, 38, 0], 2.6, '#3d4144', 0.9); el(12, 0, 2.6, 2.1, '#3d4144', 0.6); c.restore();   // long smoothbore, bore evacuator a third along
        } else {
          pg([-24, -26, -24, -36, -10, -40.5, 8, -39.5, 27, -31, 21, -26], shade(hull, 1.05), 1);
          pg([-12, -40, 0, -40, 0, -46, -12, -46], shade(hull, 0.92), 0.7); ln([0, -44.5, 8, -44.5], 1.1, '#3d4144', 0.5);   // commander's cupola and machine gun
          c.save(); c.translate(22 - rec, -30); ln([0, 0, 34, 0], 2.8, '#3d4144', 0.9); el(17, 0, 2.4, 1.9, '#3d4144', 0.6); c.restore();
          pg([14, -35.6, 22, -35.6, 22, -39.6, 14, -39.6], '#3d4144', 0.6); el(22, -37.6, 0.8, 1.6, '#cfd6d8', 0);   // searchlight
        }
        star(0, -20, 3.6, t62 ? '#b8322a' : '#e8e3d6', !t62);
        ln([-L + 8, -26, -L + 8, -46], 1, WOOD, 0.8); pg([-L + 8, -46, -L + 18, -43.5, -L + 8, -41], T, 0.5);
        return;
      }
      if (look.sherman || look.t34 || look.panzer) {   // Second World War tanks: hull on road wheels, turret with a long gun
        const hull = st.tank, L = look.panzer ? 40 : 37;
        fp(`M${-L},-4 Q${-L - 4},-9 ${-L + 2},-14 H${L - 4} Q${L + 4},-9 ${L},-4 Z`, '#2f302a', 1.1);                  // track
        for (let x = -L + 6; x < L - 2; x += 9) { el(x, -8.5, 3.6, 3.6, '#4a4b42', 0.5); el(x, -8.5, 1.2, 1.2, '#2a2a22', 0); }
        for (let x = -L + 2 + tread; x < L - 2; x += 6) ln([x, -3.2, x + 2, -3.2], 1.2, '#1e1e1a', 0);
        if (look.t34) pg([-L + 2, -14, L - 6, -14, L + 2, -20, L - 8, -27, -L + 4, -27], hull, 1);                  // sloped armor
        else pg([-L + 1, -14, L - 1, -14, L - 2, -27, -L + 2, -27], hull, 1);
        if (look.sherman) { c.beginPath(); c.moveTo(-14, -27); c.bezierCurveTo(-14, -40, 12, -40, 14, -27); c.closePath(); paint(shade(hull, 1.05), 1); }
        else if (look.t34) { c.beginPath(); c.moveTo(-12, -27); c.bezierCurveTo(-10, -37, 10, -37, 14, -27); c.closePath(); paint(shade(hull, 1.05), 1); }
        else { pg([-17, -27, 16, -27, 14, -38, -15, -38], shade(hull, 1.05), 1); pg([-20, -30, -14, -30, -14, -36, -20, -36], shade(hull, 0.9), 0.6); }
        c.save(); c.translate(12 - rec, -32); ln([0, 0, look.panzer ? 34 : 30, 0], look.panzer ? 2.6 : 2.4, '#3d4144', 0.9); c.restore();
        if (look.sherman) pg([-6, -24, 6, -24, 0, -18], '#e8e3d6', 0.4);          // white star
        if (look.t34) pg([-3, -24, 3, -24, 0, -19], '#b8322a', 0.3);              // red star
        if (look.panzer) { pg([-4, -24, 4, -24, 4, -18, -4, -18], '#e8e3d6', 0.3); ln([0, -23.5, 0, -18.5], 1.2, INK, 0); ln([-3.5, -21, 3.5, -21], 1.2, INK, 0); }
        ln([-L + 8, -27, -L + 8, -46], 1, WOOD, 0.8); pg([-L + 8, -46, -L + 18, -43.5, -L + 8, -41], T, 0.5);
        return;
      }
      if (st.civ === 'tommy') {
        fp('M-36,-2 L-40,-22 L-26,-40 L28,-40 L42,-18 L34,-2 Z', '#4a4a3c', 1.2);
        fp('M-31,-6 L-34,-22 L-23,-34 L25,-34 L35,-18 L29,-6 Z', st.metal, 0.9);
        for (let x = -30 + tread; x < 30; x += 6) ln([x, -2.5, x + 2, -2.5], 1.4, '#2a2a22', 0);
        pg([-12, -30, 12, -30, 14, -14, -12, -14], shade(st.metal, 0.85), 0.9);                      // side sponson
        c.save(); c.translate(12 - rec, -22); ln([0, 0, 15, -1], 2.6, '#3d4144', 0.9); c.restore();
        for (let x = -24; x <= 24; x += 8) el(x, -32, 0.7, 0.7, '#2a2a22', 0);
        ln([-20, -40, -20, -54], 1.2, WOOD, 0.9); pg([-20, -54, -9, -51, -20, -47], T, 0.6);
      } else {
        pg([-38, -8, 38, -8, 36, -36, -34, -36], st.metal, 1.2);
        for (let x = -30; x <= 30; x += 10) ln([x, -10, x, -34], 0.5, shade(st.metal, 0.7), 0);
        pg([-18, -36, 14, -36, 10, -44, -14, -44], shade(st.metal, 0.9), 1);                        // cupola
        pg([-36, -1, 36, -1, 38, -8, -38, -8], '#2f302a', 1);                                      // tracks
        for (let x = -32 + tread; x < 34; x += 6) el(x, -4.5, 1.8, 1.8, '#4a4b42', 0.4);
        c.save(); c.translate(36 - rec, -24); ln([0, 0, 12, 0], 3, '#3d4144', 0.9); c.restore();
        pg([-6, -30, 6, -30, 6, -22, -6, -22], '#e8e3d6', 0.4); ln([0, -29, 0, -23], 1.4, INK, 0); ln([-5, -26, 5, -26], 1.4, INK, 0);   // cross
        ln([-24, -36, -24, -52], 1.2, WOOD, 0.9); pg([-24, -52, -13, -49, -24, -45], T, 0.6);
      }
    },

    // biplane, flown along the air lane; drawn at its own origin (the frame lifts it to ALT)
    plane(st, team, look, o) {
      const T = TEAM[team], fab = st.civ === 'kaiser' ? '#8c8a6a' : '#9a8a5a', spin = (performance.now() / 18) % 6.28;
      const prop = (x, y, r) => { c.save(); c.translate(x, y); c.scale(0.22, 1); el(0, 0, 3, r * Math.abs(Math.cos(spin)) + 1, 'rgba(40,30,20,.5)', 0); c.restore(); };
      if (look.jet === 'gunship') {   // tiltrotor gunship: two rotors on the wing tips, a chin gun
        const skin = st.jet || '#c9cdd2', dark = shade(skin, 0.72);
        fp('M-30,-1 C-24,-5 -6,-7 10,-6.4 C18,-6 26,-3.4 30,0 C24,3 14,4.6 4,4.8 L-14,4.8 C-24,4.4 -29,2.6 -30,-1 Z', skin, 1);
        pg([-30, -1, -36, -11, -31, -11, -24, -3], shade(skin, 0.9), 0.8);
        fp('M14,-5.6 Q18,-9.4 24,-3.4 Z', 'rgba(150,190,210,.8)', 0.6);
        ln([-6, 0, 12, 0], 3, dark, 0.8);
        for (const x of [-4, 10]) { pg([x - 3, -2, x + 3, -2, x + 3, -12, x - 3, -12], dark, 0.7); c.save(); c.translate(x, -13); c.scale(1, 0.18); el(0, 0, 13, 13 * Math.abs(Math.sin(spin * 2 + x)) + 4, 'rgba(40,40,40,.35)', 0); c.restore(); }
        ln([20, 4, 28 - o.k * 2, 6], 1.4, '#2f3236', 0.5); ln([-20, 2.6, -8, 2.6], 1.3, T, 0.4);
        return;
      }
      if (look.jet === 'swarm') {   // one of a swarm: a small quadcopter
        const skin = st.jet || '#9aa59a';
        ln([-11, -2, 11, -2], 1.4, shade(skin, 0.7), 0.6);
        for (const x of [-11, 11]) { c.save(); c.translate(x, -4); c.scale(1, 0.25); el(0, 0, 7, 7 * Math.abs(Math.sin(spin * 3 + x)) + 2, 'rgba(40,40,40,.35)', 0); c.restore(); }
        c.beginPath(); c.roundRect(-5, -4.5, 10, 6.5, 2.4); paint(skin, 0.8); el(3, -1.4, 1.1, 1.1, '#d0302a', 0); ln([-3.6, 2, 0.4, 2], 1, T, 0);
        ln([0, 2, 5 - o.k, 4], 0.9, '#2f3236', 0.3);
        return;
      }
      if (look.jet === 'seraph') {   // kamikaze drone with swept, feathered wings and a halo
        const skin = st.jet || '#f1ece0';
        fp('M-16,-1 C-10,-4 4,-4.6 12,-2.6 L20,0 L12,2.4 C4,4 -10,3.6 -16,1.4 Z', skin, 0.9);
        fp('M-6,-2 C-11,-14 -3,-21 6,-19 C2,-13 2,-6 4,-2.6 Z', shade(skin, 0.95), 0.8);
        for (let i = 0; i < 3; i++) ln([-4 + i * 3, -6 - i * 3, -8 + i * 3, -11 - i * 3], 0.5, shade(skin, 0.75), 0);
        c.save(); c.translate(-2, -22); c.scale(1, 0.3); c.beginPath(); c.arc(0, 0, 5.4, 0, 7); c.strokeStyle = 'rgba(255,214,120,.95)'; c.lineWidth = 1.8; c.stroke(); c.restore();
        el(14, -0.2, 1.3, 1.3, 'rgba(120,230,255,.95)', 0); ln([-12, 1.6, -4, 1.8], 1.1, T, 0.3); el(-17.5, 0, 2.6, 1.3, 'rgba(255,190,90,.8)', 0);
        return;
      }
      if (look.jet === 'f35' || look.jet === 'su57' || look.jet === 'j20') {   // multirole stealth jets: F-35 (one big engine, bulky body), Su-57 (long, engine pods under the body), J-20 (canards, long body, ventral fins)
        const skin = st.jet || '#8e979e', dark = shade(skin, 0.72), j = look.jet;
        c.save(); c.scale(1.12, 1.12);
        fp(j === 'f35' ? 'M-14,-4.6 L-22,-14 L-17.5,-14 L-9,-5.6 Z' : 'M-16,-4.4 L-25,-14 L-20,-14 L-11,-5.4 Z', shade(skin, 0.85), 0.7);   // far fin (both are canted)
        fp(j === 'f35' ? 'M-26,-2 C-20,-6.4 -4,-7.4 8,-6.6 C14,-6 20,-3.6 26,-0.6 C20,1.6 14,2.8 8,3 L-4,3.6 C-16,3.8 -23,2.8 -26,1.2 Z'
           : j === 'su57' ? 'M-30,-1.6 C-22,-5.4 -4,-6.4 8,-5.8 C15,-5.2 22,-3 29,-0.4 C22,1.2 15,2 8,2.2 L-4,2.8 C-18,3 -26,2.2 -30,1 Z'
           : 'M-31,-1.8 C-22,-5.6 -4,-6.6 8,-6 C15,-5.4 22,-3.2 30,-0.4 C22,1.2 15,2.2 8,2.4 L-4,3 C-18,3.2 -27,2.4 -31,1 Z', skin, 1);
        c.save(); c.clip(); c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(-32, -8, 64, 2.6); c.restore();
        fp(j === 'f35' ? 'M-17,-4.4 L-26,-15.5 L-21,-15.5 L-11,-5.4 Z' : 'M-19,-4.2 L-29,-15.5 L-23.5,-15.5 L-13,-5.2 Z', skin, 0.8);   // near fin
        fp(j === 'f35' ? 'M7,-6.2 Q11.5,-10.6 17,-4.6 Z' : 'M9,-5.4 Q13.4,-9.8 19,-4 Z', 'rgba(196,176,112,.85)', 0.7);   // gold-tinted canopy
        if (j === 'f35') pg([-2, -5.6, 6, -5.8, 6, -0.6, -2, -0.4], dark, 0.6);                                        // intake behind the cockpit
        else if (j === 'su57') { pg([-14, 1.4, 4, 1.4, 2, 5, -14, 5], dark, 0.7); pg([4, 1.4, 6.4, 1.4, 4.4, 5, 2, 5], '#1e1e1e', 0.4); }   // engine pod under the body
        else { pg([-2, -2.4, 6, -2.6, 6, 1.4, -2, 1.6], dark, 0.6); pg([11, -2.6, 17, -3, 16, -1.4, 11, -1.2], dark, 0.6); }   // side intake and canard
        pg([-12, 0.4, 4, 0.4, 0, 2.6, -16, 2.6], dark, 0.8);                                                          // wing, edge-on
        if (j === 'j20') pg([-28, 2.2, -22, 2.2, -25, 5.4], dark, 0.5); else pg([-31, -0.6, -21, -0.6, -22.5, 1.4, -31, 1.4], dark, 0.6);
        if (j === 'f35') el(-26.6, -0.4, 1.4, 2, '#2b2b2b', 0.5); else for (const y of [-1.2, 1]) el(j === 'su57' ? -30.4 : -31.4, y, 1, 1.1, '#2b2b2b', 0.4);
        el(-8, -1.8, 2.4, 2.4, T, 0.4);
        c.restore();
        return;
      }
      if (look.jet === 'reaper' || look.jet === 'orion' || look.jet === 'wingloong') {   // armed drones: slim body, satellite dome in the nose, long straight wing, V-tail, pusher propeller
        const skin = mix(st.jet || '#9aa1a6', '#d8dcde', 0.4), dark = shade(skin, 0.72), j = look.jet;
        fp('M-24,-1 C-18,-3 -2,-3.6 8,-3.4 C14,-3.2 17,-5.4 20,-4 C23,-2.6 23,1 20,1.8 C12,2.6 -2,2.6 -18,2 C-22,1.8 -24,0.6 -24,-1 Z', skin, 0.9);
        fp(j === 'orion' ? 'M-18,-1.6 L-25,-10 L-21,-10 L-14,-2 Z' : 'M-18,-1.4 L-24,-8.5 L-20.5,-8.5 L-14,-1.8 Z', skin, 0.7);   // V-tail
        if (j !== 'orion') pg([-19, 1.6, -15, 1.6, -18, 6], dark, 0.5);                                               // ventral fin
        pg([-6, -0.4, 6, -0.4, 6, 1, -6, 1], dark, 0.7);                                                              // wing root, edge-on
        ln([-2, 2, -3, 5.6], 0.8, '#2f3236', 0); pg([-6, 5.4, 1, 5.4, 1, 6.6, -6, 6.6], '#4a4d50', 0.4);           // missile under the wing
        el(14, 2.2, 1.6, 1.4, '#2b2b2b', 0.4);                                                                        // sensor ball
        prop(-25.5, -0.4, 6.5);                                                                                        // pusher propeller
        el(-6, -0.8, 1.8, 1.8, T, 0.3);
        return;
      }
      if (look.jet === 'f16' || look.jet === 'mig29') {   // F-16: chin intake under the cockpit, bubble canopy, one tall fin; MiG-29: drooping nose, big intakes under the wing roots, twin fins
        const skin = st.jet || '#a4abb1', dark = shade(skin, 0.7), mig = look.jet === 'mig29';
        if (mig) fp('M-12,-4.6 L-21,-15.5 L-16,-15.5 L-7,-5.6 Z', shade(skin, 0.85), 0.7);                          // far fin of the pair
        fp(mig ? 'M-17,-4.2 L-26,-15 L-21,-15 L-11,-5.2 Z' : 'M-15,-4.8 L-26,-17.5 L-20,-17.5 L-8,-5.8 Z', skin, 0.8);
        fp(mig ? 'M-27,-1.4 C-20,-5.4 -4,-7 6,-6.4 C12,-6 18,-3.6 25,0.6 C18,1.6 12,2 6,2.2 L-4,2.6 C-16,2.8 -24,2 -27,0.8 Z'
               : 'M-27,-1.6 C-20,-5 -2,-6 10,-5 C16,-4.4 21,-2.4 25,-0.2 C21,1.4 16,2.2 10,2.4 L-2,2.8 C-14,3 -22,2.4 -27,1 Z', skin, 1);
        c.save(); c.clip(); c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(-28, -8, 54, 3); c.restore();       // shine along the top
        if (mig) { pg([-12, 1.4, 5, 1.4, 3, 5.6, -12, 5.6], dark, 0.7); pg([5, 1.4, 7.6, 1.4, 5.6, 5.6, 3, 5.6], '#1e1e1e', 0.5); }
        else { pg([3, 1.8, 11, 1.8, 10, 5.2, 2, 5.2], dark, 0.7); pg([11, 1.8, 12.4, 1.8, 11.4, 5.2, 10, 5.2], '#1e1e1e', 0.5); }
        fp(mig ? 'M3,-6.6 Q7,-11.6 12.5,-5.6 Z' : 'M5,-5.2 Q9.4,-11 15.5,-4.4 Z', 'rgba(170,200,220,.85)', 0.7);
        pg([-31, -0.6, -20, -0.6, -21.5, 1.4, -31, 1.4], dark, 0.6);                                                    // tailplane
        if (!mig) pg([-24, 2.2, -19, 2.2, -21.5, 5.4], dark, 0.5);                                                        // ventral fin
        pg([-8, 0.2, 6, 0.2, 2, 2.4, -12, 2.4], dark, 0.8);                                                             // wing, edge-on
        if (mig) for (const y of [-1.4, 0.8]) el(-27.4, y, 0.9, 1.1, '#2b2b2b', 0.4); else el(-27.5, -0.3, 1.2, 1.7, '#2b2b2b', 0.5);   // nozzles
        el(-7, -1.8, 2.4, 2.4, T, 0.4);                                                                                  // marking in team colour
        return;
      }
      if (look.jet === 'b52' || look.jet === 'tu16') {   // jet bombers: the B-52's long body, high wing, paired engine pods and white belly; the Tu-16's engines buried in the wing roots, glazed nose and tail turret
        const skin = st.jet || '#b4b9bc', dark = shade(skin, 0.68);
        c.save();
        if (look.jet === 'b52') {
          c.scale(1.55, 1.55);
          fp('M-33,-3 L-40,-19 L-33.5,-19 L-25,-4 Z', skin, 0.8);
          fp('M-37,-2.4 C-26,-4.6 0,-5 22,-4.6 C27,-4.4 30,-2.6 30.5,-0.4 C30.5,1.6 27,2.8 22,3 C0,3.4 -26,3 -37,1.2 Z', skin, 1);
          fp('M-37,1.2 C-26,3 0,3.4 22,3 C27,2.8 30.5,1.6 30.5,-0.4 L28,0.6 C18,1.6 -10,1.6 -37,0 Z', '#e9e8e2', 0);       // anti-flash white belly
          ln([23.5, -3.7, 28, -2.8], 1, '#2b3a44', 0);                                                                    // cockpit windows
          pg([-39, -0.6, -28, -0.6, -29, 1.2, -39, 1.2], dark, 0.6);
          pg([-12, -5.2, 5, -5.2, 1, -3.6, -15, -3.6], dark, 0.7);                                                          // high wing
          for (const x of [-11, -1]) { ln([x + 4, -4, x + 4, -1.2], 0.8, dark, 0.4); fp(`M${x},-1.4 h8 q1.8,1.3 0,2.6 h-8 z`, shade(skin, 0.9), 0.6); el(x + 8.2, -0.1, 0.5, 0.9, '#1e1e1e', 0); }   // paired engine pods
          el(-18, -0.8, 2, 2, T, 0.4);
        } else {
          c.scale(1.4, 1.4);
          fp('M-26,-3.4 L-34,-17 L-28.5,-17 L-18,-4.4 Z', skin, 0.8);
          fp('M-32,-2 C-22,-4.6 0,-5.4 16,-4.6 C22,-4 25,-2.2 25,0 C25,2 22,3.2 16,3.4 C0,3.8 -22,2.8 -32,1.4 Z', skin, 1);
          fp('M16,-4.6 C22,-4 25,-2.2 25,0 C25,2 22,3.2 16,3.4 Z', 'rgba(170,200,220,.8)', 0.6); ln([20, -3.8, 20, 2.8], 0.4, INK, 0);   // glazed nose
          fp('M4,-5 Q8,-8.2 12,-4.8 Z', 'rgba(170,200,220,.85)', 0.5);
          el(-32.5, -0.3, 1.6, 1.6, 'rgba(170,200,220,.8)', 0.4);                                                         // tail turret
          pg([-34, -0.8, -24, -0.8, -25.5, 1, -34, 1], dark, 0.6);
          fp('M-6,-1.6 C-2,-3.4 8,-3.4 10,-1.6 L10,2.8 C8,4.6 -2,4.6 -6,2.8 Z', shade(skin, 0.92), 0.8); el(10, 0.6, 0.9, 2, '#1e1e1e', 0.4);   // engine in the wing root
          pg([-12, 1.4, 2, 1.4, -2, 3.8, -16, 3.8], dark, 0.7);
          el(-15, -0.8, 2.2, 2.2, T, 0.4);
        }
        c.restore();
        return;
      }
      if (look.mono) {   // Second World War piston fighter: radial/inline engine cowling, framed canopy, straight wing, tail wheel
        const skin = look.p51 ? '#a9aeb2' : st.tank || '#5d6440', under = look.p51 ? '#c4c8cb' : shade(skin, 1.25);
        fp('M-24,-3 C-20,-6 -6,-7 8,-6.5 L17,-5 C20,-4 20,1 17,2 L8,3 C-6,3.5 -20,2 -24,0 Z', skin, 1);   // fuselage
        fp('M8,3 C-6,3.5 -20,2 -24,0 L-24,-1 C-14,1 0,1.6 8,1.5 Z', under, 0);
        fp('M-24,-3 L-28,-12 L-23,-12 L-19,-5 Z', skin, 0.8); pg([-27, -1, -18, -1, -19, 1.5, -27, 1.5], skin, 0.7);   // fin, tailplane
        pg([-6, 0.5, 9, 0.5, 9, 3.5, -4, 3.5], shade(skin, 0.85), 0.8);                                 // wing, edge-on
        fp('M-2,-6.6 Q2,-11 7,-6.4 Z', 'rgba(170,200,220,.85)', 0.7); ln([2.3, -10.3, 2.6, -6.5], 0.5, INK, 0);   // canopy and frame
        ln([17, -1.5, 20.5, -1.5], 2.2, '#2f2f2f', 0.6); prop(21, -1.5, 9);                             // spinner and propeller
        ln([1, 3, 0, 6.5], 0.8, '#2f2f2f', 0); el(0, 7, 1.4, 1.4, '#2f2f2f', 0.4); el(-22, 1.5, 0.9, 0.9, '#2f2f2f', 0);   // landing gear
        el(-10, -1.5, 2.6, 2.6, T, 0.4);                                                                 // marking in team colour
        if (look.p51) for (let x = -2; x < 8; x += 2) ln([x, 1, x, 3], 0.5, '#1e1e1e', 0);
        return;
      }
      if (look.bomber) {   // twin-engine medium bomber: glazed nose, engine nacelles with propellers, twin tail fins
        const skin = st.tank || '#5d6440', dark = shade(skin, 0.72);
        c.save(); c.scale(1.5, 1.5);
        for (const [x, y] of [[-27, -1], [-24, 1]]) fp(`M${x},${y} L${x - 2},${y - 10} Q${x},${y - 12} ${x + 2},${y - 10} L${x + 3},${y} Z`, y < 0 ? skin : dark, 0.7);   // twin fins
        pg([-31, -0.5, -20, -0.5, -21, 1.5, -31, 1.5], dark, 0.6);                                       // tailplane
        fp('M-28,-2.4 C-20,-4.4 -2,-5 13,-4.4 C19,-4 22,-2.2 22,-0.4 C22,1.4 19,2.8 13,3 C-2,3.4 -20,2.6 -28,1.2 Z', skin, 1);
        fp('M13,-4.4 C19,-4 22,-2.2 22,-0.4 C22,1.4 19,2.8 13,3 Z', 'rgba(170,200,220,.8)', 0.6); ln([17, -3.8, 17, 2.8], 0.4, INK, 0);
        fp('M-2,-4.8 Q2,-8 6,-4.7 Z', 'rgba(170,200,220,.85)', 0.5); el(-12, -4.6, 2, 1.4, 'rgba(170,200,220,.8)', 0.4);   // cockpit, dorsal turret
        pg([-10, 0.6, 10, 0.6, 9, 3, -9, 3], dark, 0.8);                                                  // wing
        for (const x of [-5, 6]) { fp(`M${x - 5},-0.6 h9 q3.2,1.7 0,3.4 h-9 q-1.4,-1.7 0,-3.4 z`, skin, 0.8); ln([x + 7.2, 1.1, x + 8.6, 1.1], 1.4, '#2f2f2f', 0); prop(x + 9, 1.1, 6.5); }
        el(-17, -0.6, 2.2, 2.2, T, 0.4);
        c.restore();
        return;
      }
      pg([-26, -2, -18, -6, 14, -6, 18, -2, 14, 2, -18, 2], fab, 1);                               // fuselage
      pg([-26, -2, -32, -10, -28, -10, -22, -3], fab, 0.8); pg([-30, 0, -22, 0, -24, 3, -30, 3], fab, 0.7);   // fin, tailplane
      pg([-8, -16, 12, -16, 12, -13, -8, -13], shade(fab, 1.1), 0.9); pg([-6, 1, 10, 1, 10, 4, -6, 4], shade(fab, 0.9), 0.9);   // wings
      for (const x of [-4, 8]) ln([x, -13, x, 1], 0.7, '#3b2a1a', 0);
      el(2, -14.5, 3, 1.4, T, 0.4);                                                                 // roundel / cross in team colour
      el(-6, -8, 2.6, 2.6, '#3a2a1e', 0.6); ln([-9, -9, -3, -9], 1.2, '#7a5a3a', 0);                // pilot
      ln([18, -2, 20, -2], 2, '#3d3d3d', 0.6);
      c.save(); c.translate(21, -2); c.scale(0.25, 1); el(0, 0, 3, 9 * Math.abs(Math.cos(spin)), 'rgba(40,30,20,.55)', 0); c.restore();
      el(14, -7, 1.4, 0.8, '#3d4144', 0); ln([14, -7, 18, -7], 0.8, '#3d4144', 0);                  // forward gun
    },

    // army truck with a canvas-covered bed; the Katyusha carries rocket rails instead
    truck(st, team, look, o) {
      const T = TEAM[team], body = st.tank || '#5d6440', turn = o.x / 8;
      if (look.ifv) {   // infantry fighting vehicles: the American Bradley (tall, boxy, TOW launcher), the Russian BMP-3 (low, pointed bow, twin guns), the Chinese ZBL-08 (eight wheels)
        const rec = o.k * 2, track = () => { fp('M-32,-4 Q-36,-9 -30,-13 H28 Q34,-9 30,-4 Z', '#2f302a', 1);
          for (let x = -26; x <= 26; x += 10.4) { el(x, -8.2, 3.6, 3.6, '#4a4b42', 0.5); el(x, -8.2, 1.1, 1.1, '#2a2a22', 0); }
          for (let x = -30 + (o.x * 0.8) % 6; x < 28; x += 6) ln([x, -3.2, x + 2, -3.2], 1.2, '#1e1e1a', 0); };
        if (st.civ === 'cn10') {
          pg([-31, -11, 24, -11, 32, -18, 27, -27, -28, -27, -32, -19], body, 1);
          for (const x of [-22, -10, 6, 18]) { el(x, -6.6, 6.2, 6.2, '#22231f', 1); el(x, -6.6, 2.4, 2.4, shade(body, 0.9), 0.5); }
          pg([-8, -27, 10, -27, 8, -33, -6, -33], shade(body, 1.06), 0.8); ln([8, -30, 27 - rec, -30], 1.6, '#2f3236', 0.6);
          star(-17, -19, 3, '#c8322a');
        } else if (st.civ === 'ru10') {
          track(); pg([-31, -13, 22, -13, 33, -18, 22, -24, -30, -24], body, 1);
          c.beginPath(); c.moveTo(-12, -24); c.bezierCurveTo(-10, -33, 8, -33, 12, -24); c.closePath(); paint(shade(body, 1.05), 0.8);
          ln([8, -28, 22 - rec, -28], 2.6, '#2f3236', 0.6); ln([8, -26, 28 - rec, -26], 1, '#2f3236', 0.4);           // 100 mm and 30 mm guns
          pg([-4, -20, 2, -20, 2, -18.4, -4, -18.4], '#f2f2f2', 0.2); pg([-4, -18.4, 2, -18.4, 2, -16.8, -4, -16.8], '#2f5fa8', 0); pg([-4, -16.8, 2, -16.8, 2, -15.4, -4, -15.4], '#c0392b', 0);
        } else {
          track(); pg([-30, -13, 26, -13, 32, -21, 24, -32, -30, -32], body, 1);
          pg([-28, -14, 24, -14, 26, -19, -28, -19], shade(body, 0.82), 0.6);                                          // skirt armor
          pg([-6, -32, 14, -32, 12, -38, -4, -38], shade(body, 1.05), 0.8); ln([12, -35, 30 - rec, -35], 1.5, '#2f3236', 0.6);   // turret and 25 mm gun
          pg([-12, -35, -5, -35, -5, -41, -12, -41], shade(body, 0.9), 0.6);                                           // TOW launcher box
        }
        ln([-26, -27, -26, -50], 1, WOOD, 0.7); pg([-26, -50, -17, -47.5, -26, -45], T, 0.5);
        return;
      }
      if (look.rail) {   // railgun battery: six-wheeled chassis, capacitor banks, a long open twin-rail barrel that rises to fire
        const up = o.setup || 0;
        pg([-34, -10, 26, -10, 26, -18, -34, -18], shade(body, 0.85), 1);
        pg([24, -10, 36, -10, 38, -18, 34, -27, 24, -27], body, 1); pg([27, -25, 33, -25, 35, -19, 27, -19], 'rgba(170,200,220,.7)', 0.5);
        for (const x of [-28, -16, -4, 8, 30]) { el(x, -5.6, 5, 5, '#22231f', 0.9); el(x, -5.6, 1.8, 1.8, shade(body, 0.9), 0.4); }
        for (const x of [-31, -23]) { c.beginPath(); c.roundRect(x, -27, 7, 9, 1.4); paint(shade(body, 0.9), 0.7); ln([x + 1.5, -24, x + 5.5, -24], 0.6, 'rgba(120,230,255,.9)', 0); }
        c.save(); c.translate(-12, -22); c.rotate(-0.3 * up); pg([0, -2, 56, -2, 56, 2, 0, 2], '#3d4144', 0.8); ln([0, -3.4, 58, -3.4], 1.2, '#5d6268', 0.6); ln([0, 3.4, 58, 3.4], 1.2, '#5d6268', 0.6); el(58, 0, 1.6, 1.6, 'rgba(120,230,255,.9)', 0); c.restore();
        ln([16, -27, 16, -48], 1, WOOD, 0.7); pg([16, -48, 25, -45.5, 16, -43], T, 0.5);
        return;
      }
      if (look.tel) {   // ICBM transporter-erector-launcher: a long many-axled truck; the missile tube rises to the vertical while it sets up
        const up = o.setup || 0;
        pg([-42, -10, 24, -10, 24, -17, -42, -17], shade(body, 0.85), 1);                                              // chassis
        pg([22, -10, 36, -10, 38, -18, 34, -29, 22, -29], body, 1); pg([26, -27, 33, -27, 35, -20, 26, -20], 'rgba(170,200,220,.7)', 0.5);   // cab
        for (const x of [-36, -27, -18, -9, 0, 9, 18, 30]) { el(x, -5.6, 5, 5, '#22231f', 0.9); el(x, -5.6, 1.8, 1.8, shade(body, 0.9), 0.4); }
        c.save(); c.translate(-40, -19); c.rotate(-up * Math.PI / 2);
        if (look.hyper) { pg([0, -2, 44, -2, 64, -5, 44, -8, 0, -8], '#e6e8ea', 1); pg([44, -2, 64, -5, 44, -8], '#2f3236', 0.6); pg([2, -8, 10, -13, 12, -8], '#9aa0a6', 0.5); }   // hypersonic glide vehicle on its booster
        else { pg([0, -1, 60, -1, 62, -5, 60, -9, 0, -9], shade(body, 1.06), 1); ln([4, -5, 56, -5], 0.6, shade(body, 0.7), 0); }   // missile canister
        c.restore();
        if (up < 1) pg([-30, -17, -26, -17, -16 - up * 10, -17 - up * 26, -20 - up * 10, -17 - up * 26], '#3d4144', 0.5);  // erector arm
        ln([16, -29, 16, -50], 1, WOOD, 0.7); pg([16, -50, 25, -47.5, 16, -45], T, 0.5);
        return;
      }
      if (look.apc) {   // armored personnel carrier: the American M113 is a tracked aluminium box, the Soviet BTR a boat-shaped hull on four big wheels
        if (st.civ === 'su9') {
          pg([-31, -12, 23, -12, 31, -19, 27, -27, -27, -27, -32, -19], body, 1);
          pg([12, -26, 19, -26, 21, -22, 12, -22], '#2b2f2a', 0.5); for (const x of [-20, -8, 2]) pg([x, -24, x + 5, -24, x + 5, -21.5, x, -21.5], '#2b2f2a', 0);   // vision blocks
          ln([-4, -27, -4, -33], 1.4, '#3d4144', 0.5); ln([-4, -32, 8, -32], 1.4, '#3d4144', 0.5);                                         // pintle machine gun
          for (const x of [-21, -8, 6, 19]) { el(x, -6.4, 6.4, 6.4, '#22231f', 1); el(x, -6.4, 2.6, 2.6, shade(body, 0.9), 0.6); el(x, -6.4, 0.9, 0.9, '#22231f', 0); }
          star(1, -17, 3.2, '#b8322a');
        } else {
          fp('M-30,-4 Q-34,-9 -28,-13 H26 Q32,-9 28,-4 Z', '#2f302a', 1);
          for (let x = -24; x <= 24; x += 9.6) { el(x, -8.2, 3.6, 3.6, '#4a4b42', 0.5); el(x, -8.2, 1.1, 1.1, '#2a2a22', 0); }
          for (let x = -28 + (o.x * 0.8) % 6; x < 26; x += 6) ln([x, -3.2, x + 2, -3.2], 1.2, '#1e1e1a', 0);
          pg([-29, -13, 25, -13, 30, -20, 16, -33, -29, -33], body, 1);
          pg([-26, -16, -20, -16, -20, -30, -26, -30], shade(body, 0.85), 0.5);                                                         // rear ramp door
          pg([-6, -33, 4, -33, 4, -37, -6, -37], shade(body, 0.9), 0.6); ln([4, -36, 12, -36], 1.2, '#3d4144', 0.5);                     // hatch and machine gun
          star(4, -22, 3.4, '#e8e3d6', 1);
        }
        ln([-26, -27, -26, -50], 1, WOOD, 0.7); pg([-26, -50, -17, -47.5, -26, -45], T, 0.5);
        return;
      }
      pg([4, -8, 26, -8, 26, -18, 18, -28, 4, -28], body, 1);                         // cab
      pg([10, -26, 18, -26, 23, -19, 10, -19], 'rgba(170,200,220,.7)', 0.5);
      pg([-28, -8, 6, -8, 6, -14, -28, -14], shade(body, 0.85), 1);                  // bed
      if (look.rockets) {
        c.save(); c.translate(-14, -16); c.rotate(-0.38 + o.reload * 0.05);
        pg([-12, -3, 22, -3, 22, 3, -12, 3], '#3d4144', 0.9);
        if (o.reload < 0.6) for (const y of [-5.5, -1, 3.5]) { ln([-10, y - 3, 20, y - 3], 2, '#7c7f74', 0.5); pg([20, y - 4.4, 24, y - 3, 20, y - 1.6], '#b8322a', 0.3); }
        c.restore();
      } else { fp('M-28,-14 Q-28,-32 -11,-32 Q6,-32 6,-14 Z', shade(body, 1.15), 1); for (const x of [-20, -11, -2]) ln([x, -14, x, -31], 0.5, shade(body, 0.8), 0); }
      for (const x of [-18, -4, 18]) { el(x, -6, 6.2, 6.2, '#22231f', 1); el(x, -6, 2.8, 2.8, shade(body, 0.9), 0.6); el(x, -6, 0.9, 0.9, '#22231f', 0); }   // rubber tyres
      ln([-26, -14, -26, -40], 1, WOOD, 0.7); pg([-26, -40, -17, -37.5, -26, -35], T, 0.5);
    },

    // sandbag parapet facing the enemy (+x), firing step and dugout behind, wire in front
    trench(st, team, look, o) {
      pg([-30, 2, -26, -4, 22, -4, 26, 2], '#3a2c1c', 0.9);
      for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) { c.beginPath(); c.roundRect(-2 + r * 3 + i * 7, -10 - r * 5.6, 7.6, 5.4, 2.4); paint(i % 2 ? '#b8a57c' : '#a99670', 0.7); }
      for (const x of [30, 38]) ln([x, 0, x, -9], 1, WOOD, 0.6);
      curve(28, -6, 34, -10, 40, -6, 0.6, '#5a5a5a', 0); curve(28, -3, 34, 1, 40, -3, 0.6, '#5a5a5a', 0);
      ln([-24, -4, -24, -12], 1, WOOD, 0.6); pg([-24, -12, -16, -10, -24, -8], TEAM[team], 0.4);
      if (look.faraday) {   // a Faraday cage: wire mesh arched over the trench
        const top = x => -26 * Math.sqrt(Math.max(0, 1 - (x / 29) * (x / 29)));
        for (let x = -24; x <= 24; x += 6) ln([x, 0, x, top(x)], 0.5, 'rgba(110,120,126,.9)', 0);
        for (const f of [1, 0.66, 0.33]) { c.beginPath(); for (let x = -29; x <= 29; x += 2) { const y = top(x) * f; if (x === -29) c.moveTo(x, y); else c.lineTo(x, y); } c.strokeStyle = 'rgba(110,120,126,.9)'; c.lineWidth = f === 1 ? 1.3 : 0.5; c.stroke(); }
      }
    },

    // torsion onager: the arm is winched back down over the reload, then flies up against the stop beam
    siege(st, team, look, o) {
      const T = TEAM[team], beam = '#8a6238', dark = '#5d3f22';
      c.save(); c.translate(-20, 0); human(st, team, { walk: 0, move: 0, k: 0, wind: 0, draw: 0, role: 'idle' }); c.restore();
      pg([-17, -9, 21, -9, 21, -4.5, -17, -4.5], beam);                                   // base frame
      for (const x of [-11, 14]) { el(x, -4, 4.2, 4.2, dark); el(x, -4, 1.3, 1.3, GOLD, 0.5); }
      pg([12, -9, 15, -9, 13, -28, 10, -28], beam); pg([-1, -9, 2, -9, 11, -27, 8.4, -28], beam, 0.8);   // uprights
      pg([5, -29.5, 17, -29.5, 17, -26, 5, -26], beam); el(11, -27.8, 2.4, 1.6, T, 0.6);               // padded stop beam
      el(3, -10, 4, 4, '#6e5a44'); ln([0.6, -12, 5.4, -8], 0.6, '#3a2a1a', 0);                      // twisted rope bundle
      const a = 2.89 + (4.91 - 2.89) * o.reload, ex = 3 + Math.cos(a) * 26, ey = -10 + Math.sin(a) * 26;
      ln([3, -10, ex, ey], 2.6, beam, 1.2);
      if (o.reload < 0.95) { ln([ex, ey, ex + 2, ey + 5], 0.6, '#3a2a1a', 0); el(ex + 2, ey + 6, 2.8, 2.8, '#7d7a74', 0.6); }  // loaded stone
    },

    elephant(st, team, look, o) {
      const T = TEAM[team], hide = '#857d76', far = '#69625c', mv = o.move, w = o.walk * 0.8;
      const leg = (x, ph, col) => { const s = Math.sin(w + ph) * 3.5 * mv, up = Math.max(0, Math.cos(w + ph)) * 2.5 * mv; ln([x, -26, x + s * 0.4, -13, x + s, -1.5 - up], 8.6, col, 1.6); for (const d of [-2, 1.2]) el(x + s + d + 2, -1.6 - up, 0.9, 0.7, IVORY, 0.3); };
      leg(-18, 0, far); leg(12, 2, far);
      curve(-27, -45, -32, -40, -31 + Math.sin(w) * 2 * mv, -24, 1.8, hide, 1.2);
      c.save(); c.translate(-6, -52); human(st, team, { walk: 0, move: 0, k: 0, wind: 0, draw: 0, role: 'spear' }); c.restore();
      fp('M-26,-46 C-22,-58.5 6,-60.5 16,-52.5 C22,-47.5 24,-38 22,-30 L18,-22 C8,-18 -12,-18 -22,-22 C-28,-28 -29,-38 -26,-46 Z', hide);
      c.save(); c.clip(P('M-26,-46 C-22,-58.5 6,-60.5 16,-52.5 C22,-47.5 24,-38 22,-30 L18,-22 C8,-18 -12,-18 -22,-22 C-28,-28 -29,-38 -26,-46 Z'));
      c.fillStyle = 'rgba(20,10,0,.2)'; c.beginPath(); c.ellipse(-3, -19, 26, 8, 0, 0, 7); c.fill(); c.restore();
      leg(-11, 3.3, hide); leg(19, 1.2, hide);
      pg([-17, -57.4, 9, -58.6, 13, -33, -21, -33], T); ln([-20.4, -35, 12.6, -35], 1.2, GOLD, 0); for (let x = -18; x < 13; x += 5) ln([x, -33, x, -30.4], 0.9, GOLD, 0.5);
      pg([-18, -58, 10, -59.2, 11, -70, -19, -69], '#7a5230'); ln([-18.6, -64.4, 10.6, -65.4], 0.6, DARK, 0);
      fp('M14,-54.5 C22,-61 33.5,-58.5 36,-48.5 C38,-40 34,-32 28,-30 C22,-30 16,-36 14,-44 Z', hide);
      fp('M14,-52.5 C7.5,-54.5 3.5,-46 7.5,-38 C10.5,-33 17,-34 19,-40 C20,-46 18,-51 14,-52.5 Z', shade(hide, 0.88));
      const tx = 35 + o.k * 9 - o.wind * 3, ty = -9 - o.k * 20;
      c.beginPath(); c.moveTo(33, -38); c.bezierCurveTo(40, -30, 37 + o.k * 6, -20, tx, ty);
      c.strokeStyle = INK; c.lineWidth = 7.4; c.stroke(); c.strokeStyle = hide; c.lineWidth = 5.8; c.stroke();
      curve(30, -33, 38, -27, 43.5 + o.k * 2, -32.5 - o.k * 3, 2.3, IVORY, 1.1);
      el(27.4, -49.4, 0.9, 1, INK, 0);
      pg([20, -57.4, 30, -58.6, 31, -51, 22, -50], T, 0.7);                         // head cloth
    },
  };

  // Draws unit k facing +x with its feet at the origin.
  function unit(k, team, civ, o) {
    const look = G.UNITS[k].look, st = style(k, civ);
    c.lineCap = c.lineJoin = 'round';
    DRAW[look.kind](st, team, look, o);
  }

  const STILL = { walk: 0.9, move: 0, k: 0, wind: 0, draw: 0, x: 0, reload: 0 };
  const FRAME = { robot: [0.5, 0.92, 1.25], drone: [0.5, 0.94, 1.06], truck: [0.55, 0.92, 0.8], tank: [0.5, 0.94, 0.7], plane: [0.52, 0.68, 0.95], trench: [0.45, 0.9, 1], wagon: [0.5, 0.92, 0.82], cannon: [0.62, 0.92, 1.0], siege: [0.58, 0.9, 1.0], inf: [0.5, 0.94, 1.06], cavalry: [0.44, 0.94, 0.88], chariot: [0.5, 0.94, 0.8], elephant: [0.45, 0.95, 0.7] };
  // Still picture of a unit for a button or card.
  function portrait(canvas, k, civ, team) {
    const kind = G.UNITS[k].look.kind, [fx, fy, s] = FRAME[kind], z = canvas.height / 64 * s;
    c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(z, 0, 0, z, canvas.width * fx, canvas.height * fy);
    const hov = G.UNITS[k].hover;
    el(0, 0, G.UNITS[k].w / 2 + (hov ? 1 : 4), hov ? 2 : 3, hov ? 'rgba(40,25,10,.14)' : 'rgba(40,25,10,.22)', 0);
    if (hov) { c.translate(0, -4); c.scale(0.86, 0.86); }   // a levitating unit floats above its shadow (and its halo fits)
    unit(k, team, civ, STILL);
  }

  // ---------- castles ----------
  function merlons(x0, x1, y, kind = 'sq', h = 6, w = 5, g = 4) {
    const n = Math.max(1, Math.round((x1 - x0 + g) / (w + g))), step = (x1 - x0 + g) / n, pts = [];
    for (let i = 0; i < n; i++) {
      const a = x0 + i * step, b = a + step - g, q = (b - a) / 4;
      if (kind === 'tri') pts.push(a, y, (a + b) / 2, y - h, b, y);
      else if (kind === 'step') pts.push(a, y, a, y - h / 2, a + q, y - h / 2, a + q, y - h, b - q, y - h, b - q, y - h / 2, b, y - h / 2, b, y);
      else pts.push(a, y, a, y - h, b, y - h, b, y);
    }
    return pts;
  }
  // Stone or brick surface: photo texture multiplied by a tint, lit from the front, outlined.
  function wall(pts, tex, tint, size, k, inner) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    c.save(); trace(pts); c.closePath(); c.clip();
    const p = pattern(tex, size, size, k);
    if (p) { c.fillStyle = p; c.fillRect(x0, y0, x1 - x0, y1 - y0); c.globalCompositeOperation = 'multiply'; }
    c.fillStyle = tint; c.fillRect(x0, y0, x1 - x0, y1 - y0);
    c.globalCompositeOperation = 'source-over';
    if (inner) inner();
    let g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, 'rgba(25,12,0,.3)'); g.addColorStop(0.6, 'rgba(25,12,0,.04)'); g.addColorStop(1, 'rgba(255,240,205,.2)');
    c.fillStyle = g; c.fillRect(x0, y0, x1 - x0, y1 - y0);
    g = c.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(255,244,215,.12)'); g.addColorStop(1, 'rgba(25,12,0,.24)');
    c.fillStyle = g; c.fillRect(x0, y0, x1 - x0, y1 - y0);
    c.restore();
    trace(pts); c.closePath(); paint(null, 1.3);
  }
  const tower = (x0, x1, h, kind, tex, tint, size, k, inner, base = 0) =>
    wall([x0 - (base ? 0 : 1.5), base, x0, -h, ...merlons(x0, x1, -h, kind), x1, -h, x1 + (base ? 0 : 1.5), base], tex, tint, size, k, inner);
  function gate(x, w, h, kind) {
    const r = w / 2, m = x + r;
    c.beginPath(); c.moveTo(x, 0);
    if (kind === 'flat') { c.lineTo(x, -h); c.lineTo(x + w, -h); }
    else if (kind === 'point') { c.lineTo(x, -h + r * 1.3); c.quadraticCurveTo(x, -h + r * 0.3, m, -h); c.quadraticCurveTo(x + w, -h + r * 0.3, x + w, -h + r * 1.3); }
    else if (kind === 'parab') { c.bezierCurveTo(x, -h * 1.33, x + w, -h * 1.33, x + w, 0); }
    else if (kind === 'horse') { c.lineTo(x, -h + r * 1.1); c.arc(m, -h + r * 1.15, r * 1.12, Math.PI * 0.9, Math.PI * 0.1); c.lineTo(x + w, -h + r * 1.1); }
    else { c.lineTo(x, -h + r); c.arc(m, -h + r, r, Math.PI, 0); }
    c.lineTo(x + w, 0); c.closePath();
    const g = c.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, '#0e0906'); g.addColorStop(1, '#2c1d12');
    paint(g, 1.6);
    c.save(); c.clip(); for (let i = 1; i < 4; i++) ln([x + i * w / 4, 0, x + i * w / 4, -h], 0.5, 'rgba(120,85,50,.5)', 0); c.restore();
  }
  const slit = (x, y, h = 7) => pg([x, y, x + 2, y, x + 2, y - h, x, y - h], DARK, 0.5);
  const band = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  function dome(x, y, r, fill, squash = 1) { c.beginPath(); c.moveTo(x - r, y); c.bezierCurveTo(x - r, y - r * 1.25 * squash, x + r, y - r * 1.25 * squash, x + r, y); c.closePath(); paint(fill, 1.1); ln([x, y - r * 0.94 * squash, x, y - r * 0.94 * squash - 5], 1, GOLD, 0.8); }
  function arcade(x0, x1, y, w, h, gap) { for (let x = x0; x + w <= x1; x += w + gap) fp(`M${x},${y} v${-h + w / 2} a${w / 2},${w / 2} 0 0 1 ${w},0 v${h - w / 2} z`, 'rgba(30,16,6,.42)', 0.4); }
  function tiled(pts, fill) { pg(pts, fill, 1.1); }

  // Each castle is drawn facing +x with the ground at y = 0 and its gate front near x = 62.
  const CASTLE = {
    sumer(T, k) {
      const L = 'wall_layered', mud = '#e2b98a', niches = (x0, x1, y0, y1) => () => { for (let x = x0; x < x1; x += 9) band(x, y1, 3.6, y0 - y1, 'rgba(40,20,5,.2)'); };
      wall([-76, 0, -71, -60, 32, -60, 34, 0], L, mud, 46, k, niches(-68, 30, -3, -57));
      wall([-59, -60, -56, -103, 14, -103, 16, -60], L, '#dcb07e', 46, k, niches(-53, 12, -62, -100));
      wall([-43, -103, -41, -134, -3, -134, -1, -103], L, mud, 46, k, () => band(-43, -134, 44, 5, '#3f7396'));
      pg([-27, -108, -18, -108, -18, -124, -27, -124], DARK, 0.6);
      wall([-32, 0, -10, 0, -16, -60, -26, -60], L, '#ecc898', 46, k, () => { for (let y = -4; y > -60; y -= 4) ln([-34, y, -8, y], 0.5, 'rgba(40,20,5,.45)', 0); });
      wall([-25, -60, -17, -60, -19, -103, -23, -103], L, '#ecc898', 46, k, () => { for (let y = -63; y > -103; y -= 4) ln([-27, y, -15, y], 0.5, 'rgba(40,20,5,.45)', 0); });
      tower(36, 72, 124, 'step', L, mud, 46, k, () => { band(40, -112, 28, 4, '#3f7396'); band(41, -100, 4, 56, 'rgba(40,20,5,.2)'); band(63, -100, 4, 56, 'rgba(40,20,5,.2)'); });
      gate(46, 16, 42, 'round'); slit(53, -66);
    },
    egypt(T, k) {
      const B = 'wall_block', sand = '#f3dfb2', paintBands = (x, y, w) => () => { band(x, y, w, 3, '#2f6f8f'); band(x, y + 4.5, w, 2.4, '#c0462f'); band(x, y + 8.4, w, 2, '#d6b24a'); };
      wall([-76, 0, -65, -138, -69, -147, -8, -147, -12, -138, -5, 0], B, sand, 58, k, paintBands(-76, -134, 76));
      wall([-9, 0, -9, -90, -12, -97, 24, -97, 21, -90, 21, 0], B, '#e9d3a2', 58, k, paintBands(-12, -88, 36));
      wall([17, 0, 25, -150, 21, -159, 75, -159, 71, -150, 77, 0], B, sand, 58, k, paintBands(17, -146, 62));
      gate(-3, 18, 60, 'flat'); el(6, -70, 3, 3, GOLD, 0.6); curve(-6, -68, 6, -74, 18, -68, 1.2, '#2f6f8f', 0.7);
      for (const [x, h] of [[-58, 168], [-22, 172], [34, 182], [62, 178]]) { ln([x, 0, x, -h], 1.4, WOOD, 1.1); pg([x, -h, x - 13, -h + 3, x, -h + 8], T, 0.7); }
      for (const x of [-48, -34, 40, 52]) fp(`M${x},-22 v-42 l3,-5 l3,5 v42 z`, 'rgba(60,35,10,.28)', 0.4);       // carved figures, suggested
    },
    hittite(T, k) {
      const R = 'wall_rough', L = 'wall_layered', plaster = '#e0bd92', beams = (x0, x1, y) => () => { for (let x = x0 + 3; x < x1; x += 5) el(x, y, 1, 1, '#4a3019', 0); };
      wall([-76, 0, -73, -46, 73, -46, 76, 0], R, '#d8cdbd', 64, k);
      wall([-71, -46, -71, -90, ...merlons(-71, 32, -90, 'tri', 7, 6, 4), 32, -90, 32, -46], L, plaster, 46, k, beams(-71, 32, -84));
      wall([-46, -46, -46, -122, ...merlons(-46, -16, -122, 'tri', 7, 6, 4), -16, -122, -16, -46], L, '#e6c59c', 46, k, beams(-46, -16, -115));
      wall([30, -46, 30, -146, ...merlons(30, 72, -146, 'tri', 7, 6, 4), 72, -146, 72, -46], L, plaster, 46, k, beams(30, 72, -139));
      gate(42, 20, 42, 'parab'); slit(-32, -96); slit(44, -112); slit(57, -112); slit(-10, -62); slit(8, -62);
      pg([36, 0, 41, 0, 41, -14, 38, -18, 36, -12], '#c9bfb0', 0.8); pg([63, 0, 68, 0, 68, -12, 66, -18, 63, -14], '#c9bfb0', 0.8); // lion guardians
    },
    rome(T, k) {
      const A = 'wall_ashlar', stone = '#f6e3c0';
      tower(-74, 28, 82, 'sq', A, stone, 44, k, () => arcade(-66, 24, -26, 9, 30, 5));
      tower(-58, -30, 124, 'sq', A, '#f8efde', 44, k); tiled([-61, -130, -44, -147, -27, -130], '#b0553a'); slit(-45, -98, 9);
      wall([24, 0, 24, -110, 22, -110, 48, -130, 74, -110, 72, -110, 72, 0], A, stone, 44, k, () => { band(24, -112, 48, 3, 'rgba(40,20,5,.3)'); band(24, -72, 48, 2.4, 'rgba(40,20,5,.25)'); });
      pg([30, -112, 48, -125, 66, -112], 'rgba(40,20,5,.14)', 0.6);
      gate(37, 22, 54, 'round'); c.beginPath(); c.arc(48, -43, 13.6, Math.PI, 0); paint(null, 0.8);
      pg([34, -84, 62, -84, 62, -76, 34, -76], '#e9dcc4', 0.7); band(38, -81, 20, 1, 'rgba(60,30,10,.6)');
      for (const x of [29, 67]) { ln([x, 0, x, -70], 3, '#efe4d0', 1); band(x - 2.6, -72, 5.2, 2.5, '#d9ccb4'); }
      band(-74, -64, 102, 3, shade(T, 0.9));
    },
    china(T, k) {
      const M = 'wall_mixed', grey = '#c6c6bd', red = '#96352a', tile = '#4d5557';
      const roof = (x0, x1, y, h) => { fp(`M${x0 - 8},${y - 3} Q${(x0 + x1) / 2},${y + 5} ${x1 + 8},${y - 3} L${x1 - 4},${y - h} Q${(x0 + x1) / 2},${y - h - 5} ${x0 + 4},${y - h} Z`, tile, 1.1); for (let x = x0; x <= x1; x += 6) ln([x, y, x + ((x0 + x1) / 2 - x) * 0.18, y - h], 0.5, '#2e3436', 0); };
      wall([-77, 0, -74, -70, ...merlons(-74, 74, -70, 'sq', 6, 6, 4), 74, -70, 77, 0], M, grey, 60, k);
      gate(41, 20, 46, 'round');
      band(-66, -100, 26, 30, '#6a2c22'); for (const x of [-66, -55, -43]) ln([x, -70, x, -100], 2.2, red, 0.9); roof(-68, -38, -100, 13);
      band(22, -98, 50, 28, '#6a2c22'); for (let x = 23; x <= 71; x += 12) ln([x, -70, x, -98], 2.6, red, 0.9); band(22, -84, 50, 2, GOLD);
      roof(18, 76, -98, 14);
      band(31, -128, 32, 16, '#6a2c22'); for (let x = 32; x <= 62; x += 10) ln([x, -112, x, -128], 2.2, red, 0.9);
      roof(28, 66, -128, 15); el(47, -146, 2, 2, GOLD, 0.6);
    },
    india(T, k) {
      const M = 'wall_mixed', red = '#e39c78', cream = '#efdcb4';
      const chhatri = (x, y, r) => { for (const d of [-r + 1.5, 0, r - 1.5]) ln([x + d, y, x + d, y - 11], 1.4, cream, 0.8); band(x - r - 1, y - 13, r * 2 + 2, 2.4, '#d6bf93'); dome(x, y - 13, r, cream, 0.95); };
      tower(-74, 30, 78, 'tri', M, red, 56, k, () => { band(-74, -70, 104, 2.5, 'rgba(60,20,5,.3)'); arcade(-66, 26, -30, 7, 16, 6); });
      tower(-62, -34, 110, 'tri', M, '#e8a583', 56, k, () => band(-62, -102, 28, 2.5, 'rgba(60,20,5,.3)')); chhatri(-48, -117, 9); slit(-49, -80, 9);
      tower(28, 72, 126, 'tri', M, red, 56, k, () => { band(28, -118, 44, 2.5, 'rgba(60,20,5,.3)'); band(34, -88, 32, 12, 'rgba(60,20,5,.2)'); });
      gate(38, 24, 58, 'point'); pg([38, -86, 62, -86, 60, -76, 40, -76], cream, 0.8); arcade(41, 60, -77, 4, 8, 2);
      chhatri(38, -133, 7); chhatri(62, -133, 7);
    },
    byz(T, k) {
      const A = 'wall_ashlar', stone = '#f2e6d0', brick = (x, w, ys) => () => ys.forEach(y => band(x, y, w, 4, 'rgba(160,72,48,.78)'));
      pg([-20, -70, -20, -98, 16, -98, 16, -70], '#d9c9ae', 1); arcade(-17, 14, -76, 5, 14, 3); dome(-2, -98, 19, '#8e9694'); ln([-2, -126, -2, -134], 1.2, GOLD, 0.8); ln([-5, -131, 1, -131], 1.2, GOLD, 0.8);
      tower(-74, 30, 76, 'sq', A, stone, 44, k, brick(-76, 108, [-20, -40, -60]));
      tower(-54, -24, 116, 'sq', A, '#f6ecd8', 44, k, brick(-56, 34, [-20, -40, -60, -80, -100])); slit(-40, -88, 9);
      tower(30, 72, 130, 'sq', A, stone, 44, k, brick(28, 46, [-20, -40, -60, -80, -100, -118]));
      gate(40, 22, 50, 'round'); slit(44, -96, 9); slit(58, -96, 9);
      band(34, -72, 34, 9, shade(T, 0.9)); ln([51, -71, 51, -64], 1, GOLD, 0); ln([48, -68.5, 54, -68.5], 1, GOLD, 0);
    },
    caliph(T, k) {
      const B = 'wall_block', sand = '#f6e4b9', teal = '#3f8f8a';
      tower(-63, -51, 166, 'sq', B, '#f8ead0', 58, k, null); band(-66, -128, 18, 3, '#d9c7a0'); band(-66, -131, 18, 1.2, INK); dome(-57, -172, 6.5, teal, 1.2);
      dome(-12, -74, 27, teal, 0.9); curve(-8, -106, -4, -110, -8, -113, 1.2, GOLD, 0.7);
      tower(-74, 30, 74, 'step', B, sand, 58, k, () => { band(-74, -66, 104, 3, 'rgba(47,125,79,.6)'); arcade(-40, 24, -22, 9, 26, 7); });
      tower(28, 72, 116, 'step', B, sand, 58, k, () => band(28, -106, 44, 3, 'rgba(47,125,79,.6)'));
      for (let i = 0; i < 9; i++) { const a = Math.PI * (1.02 + i * 0.12); pg([50 + Math.cos(a) * 13, -41 + Math.sin(a) * 13, 50 + Math.cos(a) * 19, -41 + Math.sin(a) * 19, 50 + Math.cos(a + 0.12) * 19, -41 + Math.sin(a + 0.12) * 19, 50 + Math.cos(a + 0.12) * 13, -41 + Math.sin(a + 0.12) * 13], i % 2 ? '#f4ead2' : '#b0503a', 0.5); }
      gate(39, 22, 54, 'horse'); pg([34, -92, 66, -92, 66, -84, 34, -84], shade(T, 0.9), 0.7);
    },
    sasan(T, k) {
      const L = 'wall_layered', brick = '#e4c69a';
      wall([-76, 0, -74, -112, ...merlons(-74, 22, -112, 'step', 6, 6, 3), 22, -112, 24, 0], L, brick, 46, k, () => {
        for (const y of [-26, -50, -74, -98]) { arcade(-72, -46, y, 5, 14, 3); arcade(0, 22, y, 5, 14, 3); }
        band(-74, -104, 98, 2, 'rgba(60,30,5,.3)');
      });
      c.beginPath(); c.moveTo(-42, 0); c.bezierCurveTo(-42, -128, -2, -128, -2, 0); c.closePath();
      const g = c.createLinearGradient(-42, 0, -2, 0); g.addColorStop(0, '#120b06'); g.addColorStop(1, '#3a2716'); paint(g, 1.8);
      c.beginPath(); c.moveTo(-46, 0); c.bezierCurveTo(-46, -136, 2, -136, 2, 0); paint(null, 0.8);
      tower(28, 72, 128, 'step', L, '#e9cda2', 46, k, () => { arcade(32, 70, -84, 5, 14, 3); band(28, -118, 44, 2.4, 'rgba(60,30,5,.3)'); });
      gate(40, 20, 52, 'parab'); pg([36, -76, 64, -76, 64, -68, 36, -68], shade(T, 0.9), 0.7);
    },
    // A Spanish fortress: sloped artillery bastion, a keep with corner turrets and a gatehouse with the royal arms.
    spain(T, k) {
      const B = 'wall_block', warm = '#ecd6ad';
      tower(-56, -12, 140, 'sq', B, '#f1dcb4', 58, k, () => { slit(-36, -96, 9); slit(-36, -60, 9); });
      for (const x of [-56, -12]) { wall([x - 5, -124, x - 5, -140, x + 5, -140, x + 5, -124], B, warm, 58, k); pg([x - 6, -140, x, -152, x + 6, -140], '#a2563a', 0.9); }
      wall([-80, 0, -72, -58, 28, -58, 30, 0], B, warm, 58, k, () => band(-80, -50, 112, 3, 'rgba(60,30,10,.3)'));
      ln([-74, -58, 28, -58], 3, '#d9c296', 1);
      tower(28, 72, 112, 'sq', B, warm, 58, k, () => band(28, -100, 44, 3, 'rgba(60,30,10,.3)'));
      gate(40, 20, 50, 'round'); pg([41, -88, 59, -88, 59, -72, 50, -66, 41, -72], T, 0.8); ln([45, -80, 55, -80], 1, GOLD, 0); ln([50, -86, 50, -72], 1, GOLD, 0);
    },
    // An Ottoman fortress: great round towers with lead cones, a curtain wall and a slim minaret.
    ottoman(T, k) {
      const R = 'wall_rough', stone = '#e6ddcc', lead = '#7d858a';
      const round = (x0, x1, h) => { wall([x0, 0, x0, -h, x1, -h, x1, 0], R, stone, 64, k, () => { const g = c.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, 'rgba(20,10,0,.35)'); g.addColorStop(0.45, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(20,10,0,.35)'); c.fillStyle = g; c.fillRect(x0, -h, x1 - x0, h); }); pg([x0 - 3, -h, (x0 + x1) / 2, -h - (x1 - x0) * 0.75, x1 + 3, -h], lead, 1.1); };
      ln([-2, -60, -2, -150], 5, '#f2ece0', 1.2); pg([-4.5, -150, -2, -166, 0.5, -150], lead, 0.8); band(-5, -118, 6, 2.5, '#d9cfbb');
      round(-70, -26, 128);
      wall([-30, 0, -30, -70, ...merlons(-30, 30, -70, 'tri', 6, 6, 3), 30, -70, 30, 0], R, stone, 64, k);
      round(26, 74, 108);
      gate(40, 20, 50, 'point'); pg([38, -80, 62, -80, 62, -72, 38, -72], shade(T, 0.9), 0.7); slit(-49, -96, 10); slit(-49, -60, 10);
    },
    // A Ming city gate: a long grey brick wall and a double-eaved gate tower.
    // American field headquarters: a Quonset hut, a radio mast and a sandbagged gate tower.
    usa(T, k) {
      c.beginPath(); c.moveTo(-74, 0); c.bezierCurveTo(-74, -66, -6, -66, -6, 0); c.closePath(); paint('#7c8174', 1.2);
      c.save(); c.clip(); for (let x = -72; x < -6; x += 4) ln([x, 0, x, -70], 0.5, 'rgba(30,30,30,.35)', 0); c.restore();
      pg([-48, 0, -32, 0, -32, -22, -48, -22], DARK, 0.6);
      ln([0, 0, 0, -150], 1.4, '#555', 0.8); for (let y = -20; y > -150; y -= 20) { ln([-6, y, 6, y - 10], 0.6, '#555', 0); ln([6, y, -6, y - 10], 0.6, '#555', 0); }
      wall([26, 0, 26, -100, 74, -100, 74, 0], 'wall_block', '#c9c3b2', 58, k, () => band(26, -80, 48, 3, 'rgba(30,20,10,.25)'));
      for (let r = 0; r < 3; r++) for (let x = 24 + (r % 2) * 5; x < 74; x += 10) { c.beginPath(); c.roundRect(x, -108 - r * 7, 10, 7, 3); paint(x % 3 ? '#b8a57c' : '#a99670', 0.7); }
      for (let r = 0; r < 4; r++) for (let x = -80 + (r % 2) * 5; x < 24; x += 10) { c.beginPath(); c.roundRect(x, -7 - r * 7, 10, 7, 3); paint((x + r) % 3 ? '#b8a57c' : '#a99670', 0.7); }
      gate(40, 20, 46, 'flat');
    },
    // Soviet strongpoint: a red-brick factory with a tall chimney and a concrete gate tower.
    ussr(T, k) {
      const L = 'wall_layered';
      wall([-24, 0, -22, -160, -12, -160, -10, 0], L, '#a84e3c', 46, k);
      wall([-78, 0, -78, -82, -60, -96, -42, -82, -24, -96, -6, -82, -6, 0], L, '#b65a44', 46, k, () => { for (const x of [-70, -50, -30]) pg([x, -60, x + 10, -60, x + 10, -40, x, -40], 'rgba(20,10,0,.55)', 0); });
      wall([26, 0, 28, -112, 72, -112, 74, 0], 'wall_block', '#bdb9ae', 58, k, () => { pg([34, -96, 66, -96, 66, -88, 34, -88], 'rgba(15,10,5,.75)', 0); });
      pg([44, -70, 56, -70, 50, -58], '#b8322a', 0.5);
      gate(40, 20, 46, 'flat');
    },
    // American Cold War air-defense base: a radar dome on a concrete block, a Nike missile on its launcher and a concrete gate tower.
    us9(T, k) {
      const B = 'wall_block', conc = '#cfcabd';
      wall([-80, 0, -80, -66, -12, -66, -12, 0], B, conc, 58, k, () => { band(-80, -58, 68, 3, 'rgba(30,20,10,.25)'); for (const x of [-70, -50, -30]) pg([x, -40, x + 12, -40, x + 12, -32, x, -32], 'rgba(15,10,5,.7)', 0); });
      pg([-60, -66, -32, -66, -32, -74, -60, -74], '#bdb8aa', 0.9);
      c.beginPath(); c.arc(-46, -90, 28, Math.PI * 0.8, Math.PI * 2.2); c.closePath();
      const g = c.createRadialGradient(-54, -104, 4, -46, -90, 30); g.addColorStop(0, '#fbfaf6'); g.addColorStop(1, '#c9c7bf'); paint(g, 1.2);
      c.save(); c.clip(); for (let i = -3; i <= 3; i++) curve(-46 + i * 7.4, -118, -46 + i * 9.6, -92, -46 + i * 7.4, -72, 0.5, 'rgba(70,70,70,.3)', 0); for (const y of [-110, -98, -86]) ln([-76, y, -16, y], 0.5, 'rgba(70,70,70,.3)', 0); c.restore();
      c.save(); c.translate(4, -10); c.rotate(-1.38);                                       // launcher rail and missile
      pg([-6, 3, 70, 3, 70, 6, -6, 6], '#6f7468', 0.8);
      fp('M2,-3 L58,-2.4 Q74,-1.2 82,0 Q74,1.2 58,2.4 L2,3 Z', '#efeee8', 1); band(2, -3, 22, 6, '#4f5a3c');   // missile body and booster
      pg([2, -3, -6, -10, 8, -3], '#4f5a3c', 0.7); pg([2, 3, -6, 10, 8, 3], '#4f5a3c', 0.7); pg([40, -2.6, 34, -8, 48, -2.4], '#efeee8', 0.6); pg([40, 2.6, 34, 8, 48, 2.4], '#efeee8', 0.6);
      c.restore();
      pg([-8, 0, 14, 0, 10, -14, -4, -14], '#8a8e82', 0.9);
      wall([26, 0, 26, -118, 74, -118, 74, 0], B, '#c9c3b2', 58, k, () => { pg([32, -104, 68, -104, 68, -96, 32, -96], 'rgba(15,10,5,.75)', 0); band(26, -84, 48, 3, 'rgba(30,20,10,.25)'); });
      pg([22, -118, 78, -118, 74, -124, 26, -124], '#9b978c', 1);
      gate(40, 20, 46, 'flat');
    },
    // Soviet Cold War headquarters: a stepped high-rise with a spire and red star, and a concrete gate tower with a radar dish.
    su9(T, k) {
      const B = 'wall_block', L = 'wall_layered', cream = '#e6d8bc';
      wall([-80, 0, -80, -64, -8, -64, -8, 0], L, '#c9785e', 46, k, () => { for (let x = -74; x < -10; x += 10) pg([x, -52, x + 5, -52, x + 5, -40, x, -40], 'rgba(20,10,0,.5)', 0); band(-80, -30, 72, 3, 'rgba(240,230,210,.4)'); });
      wall([-66, -64, -66, -104, -22, -104, -22, -64], B, cream, 58, k, () => { for (let x = -60; x < -24; x += 9) pg([x, -96, x + 4, -96, x + 4, -82, x, -82], 'rgba(20,10,0,.5)', 0); });
      wall([-56, -104, -56, -136, -32, -136, -32, -104], B, '#ecdfc6', 58, k, () => { for (const x of [-51, -42]) pg([x, -128, x + 4, -128, x + 4, -116, x, -116], 'rgba(20,10,0,.5)', 0); });
      pg([-49, -136, -39, -136, -41, -150, -47, -150], '#d9c9aa', 0.9);
      pg([-46, -150, -42, -150, -44, -190], GOLD, 0.8); star(-44, -195, 5, '#b8322a');
      wall([26, 0, 28, -112, 72, -112, 74, 0], B, '#bdb9ae', 58, k, () => { pg([34, -96, 66, -96, 66, -88, 34, -88], 'rgba(15,10,5,.75)', 0); band(26, -70, 48, 3, 'rgba(30,20,10,.25)'); });
      ln([62, -112, 62, -126], 1.6, '#555', 0.6);
      c.save(); c.translate(62, -134); c.rotate(-0.5); ln([0, 0, 11, 0], 0.9, '#555', 0); el(0, 0, 4.4, 14, '#dcdad3', 1); el(1.2, 0, 2.6, 11, '#b9b7b0', 0.4); el(11, 0, 1.2, 1.2, '#555', 0); c.restore();   // radar dish
      gate(40, 20, 46, 'flat');
    },
    // American Information Age command center: a mirrored-glass office block crowned with satellite dishes, a communications mast and a concrete gate tower.
    us10(T, k) {
      const B = 'wall_block';
      wall([-80, 0, -80, -92, -14, -92, -14, 0], B, '#cfd3d6', 58, k, () => {
        const g = c.createLinearGradient(-80, -92, -14, 0); g.addColorStop(0, '#7393b2'); g.addColorStop(1, '#3d5674'); c.fillStyle = g; c.fillRect(-76, -86, 58, 80);
        for (let x = -76; x < -18; x += 7.25) ln([x, -86, x, -6], 0.5, 'rgba(230,240,250,.35)', 0); for (let y = -86; y < -6; y += 8) ln([-76, y, -18, y], 0.5, 'rgba(230,240,250,.35)', 0);
      });
      for (const [x, r] of [[-66, 8], [-36, 11]]) { ln([x, -92, x, -98], 1.2, '#666', 0.5); c.save(); c.translate(x, -104); c.rotate(-0.5); el(0, 0, r * 0.35, r, '#e6e6e2', 0.8); ln([0, 0, r * 0.8, 0], 0.6, '#555', 0); c.restore(); }
      ln([2, 0, 2, -170], 1.6, '#777', 0.8); for (let y = -24; y > -170; y -= 22) { ln([-5, y, 9, y - 11], 0.6, '#777', 0); ln([9, y, -5, y - 11], 0.6, '#777', 0); }
      for (const [y, s2] of [[-120, 1], [-146, -1]]) { c.save(); c.translate(2 + s2 * 6, y); c.rotate(s2 * 0.4); el(0, 0, 2.6, 7, '#e6e6e2', 0.6); c.restore(); }
      el(2, -172, 1.6, 1.6, '#d0302a', 0);
      wall([26, 0, 26, -118, 74, -118, 74, 0], B, '#c9c6bd', 58, k, () => { pg([32, -104, 68, -104, 68, -96, 32, -96], 'rgba(40,60,80,.8)', 0); band(26, -84, 48, 3, 'rgba(30,20,10,.25)'); });
      pg([22, -118, 78, -118, 74, -124, 26, -124], '#9b978c', 1);
      gate(40, 20, 46, 'flat');
    },
    // AI-Optimized Capitalism: a glass headquarters tower with a lit crown, a windowless data center and a concrete gate tower.
    cap11(T, k) {
      const B = 'wall_block';
      wall([-84, 0, -84, -40, -18, -40, -18, 0], B, '#b9bcbf', 58, k, () => { for (let x = -78; x < -22; x += 8) pg([x, -32, x + 5, -32, x + 5, -8, x, -8], 'rgba(40,48,58,.55)', 0); ln([-82, -36, -20, -36], 1, 'rgba(120,230,255,.6)', 0); });
      wall([-66, -40, -66, -176, -30, -186, -30, -40], B, '#dfe3e6', 58, k, () => {
        const g = c.createLinearGradient(-66, -186, -30, -40); g.addColorStop(0, '#a6c8de'); g.addColorStop(1, '#3f5b78'); c.fillStyle = g; c.fillRect(-64, -186, 32, 144);
        for (let y = -176; y < -42; y += 7) ln([-64, y, -32, y - 2.6], 0.5, 'rgba(230,240,250,.35)', 0);
        for (let x = -58; x < -32; x += 6) ln([x, -184, x, -42], 0.5, 'rgba(230,240,250,.25)', 0);
      });
      pg([-68, -176, -30, -186, -28, -192, -66, -182], '#2f3a46', 0.8); ln([-66, -187, -30, -196], 1.2, 'rgba(120,230,255,.9)', 0);
      ln([-48, -192, -48, -216], 1.2, '#777', 0.6); el(-48, -217, 1.6, 1.6, '#d0302a', 0);
      wall([26, 0, 26, -118, 74, -118, 74, 0], B, '#c9c6bd', 58, k, () => { pg([32, -104, 68, -104, 68, -96, 32, -96], 'rgba(40,60,80,.8)', 0); band(26, -84, 48, 3, 'rgba(30,20,10,.25)'); });
      pg([22, -118, 78, -118, 74, -124, 26, -124], '#9b978c', 1);
      gate(40, 20, 46, 'flat');
    },
    // AI-Controlled Socialism: a concrete housing block of identical windows and a lattice mast carrying the glowing AI node.
    soc11(T, k) {
      const B = 'wall_block';
      wall([-86, 0, -86, -112, -12, -112, -12, 0], B, '#b5b1a6', 58, k, () => {
        for (let y = -104; y < -10; y += 12) for (let x = -80; x < -16; x += 9) pg([x, y, x + 5, y, x + 5, y + 6, x, y + 6], (x * 7 + y * 3) % 5 ? 'rgba(40,46,52,.7)' : 'rgba(255,214,140,.75)', 0);
        band(-86, -58, 74, 2, 'rgba(30,20,10,.25)');
      });
      pg([-88, -112, -10, -112, -14, -118, -84, -118], '#8f8b80', 1);
      ln([2, 0, 2, -174], 1.8, '#777', 0.8); for (let y = -20; y > -170; y -= 20) { ln([-5, y, 9, y - 10], 0.6, '#777', 0); ln([9, y, -5, y - 10], 0.6, '#777', 0); }
      el(2, -184, 10, 10, 'rgba(255,90,70,.22)', 0); el(2, -184, 6.4, 6.4, '#c0392b', 0.8); el(0.2, -186.4, 2.2, 2.2, 'rgba(255,220,200,.9)', 0);
      wall([26, 0, 26, -118, 74, -118, 74, 0], B, '#b9b5a8', 58, k, () => { pg([32, -104, 68, -104, 68, -96, 32, -96], 'rgba(40,60,80,.8)', 0); band(26, -84, 48, 3, 'rgba(160,40,30,.55)'); });
      pg([22, -118, 78, -118, 74, -124, 26, -124], '#8f8b80', 1);
      gate(40, 20, 46, 'flat');
    },
    // AI Worshippers: a stepped white temple with gold trim and glowing seams, crowned by a black monolith under a halo.
    cult11(T, k) {
      const A = 'wall_ashlar';
      wall([-88, 0, -88, -34, -8, -34, -8, 0], A, '#f1ece0', 44, k, () => band(-88, -30, 80, 2.4, 'rgba(201,162,74,.9)'));
      wall([-80, -34, -80, -66, -16, -66, -16, -34], A, '#f4efe4', 44, k, () => band(-80, -62, 64, 2.4, 'rgba(201,162,74,.9)'));
      wall([-70, -66, -70, -94, -26, -94, -26, -66], A, '#f7f3ea', 44, k);
      for (const x of [-72, -24]) ln([x, -64, x, -36], 0.9, 'rgba(120,230,255,.85)', 0);
      pg([-54, -94, -42, -94, -42, -152, -54, -152], '#1e2226', 1); ln([-48, -148, -48, -98], 0.8, 'rgba(120,230,255,.85)', 0);
      c.save(); c.translate(-48, -164); c.scale(1, 0.3); c.beginPath(); c.arc(0, 0, 14, 0, 7); c.strokeStyle = 'rgba(255,214,120,.95)'; c.lineWidth = 3; c.stroke(); c.restore();
      wall([26, 0, 26, -118, 74, -118, 74, 0], A, '#efe9dc', 44, k, () => { band(26, -100, 48, 3, 'rgba(201,162,74,.9)'); pg([40, -90, 60, -90, 60, -84, 40, -84], 'rgba(120,230,255,.6)', 0); });
      pg([22, -118, 78, -118, 74, -124, 26, -124], '#d9cfb4', 1);
      gate(40, 20, 46, 'flat');
    },
    // Russian command post: the great slanted face of an early-warning radar beside a concrete gate tower.
    ru10(T, k) {
      const B = 'wall_block', face = [-74, -60, -14, -60, -26, -158, -60, -158];
      wall([-80, 0, -80, -60, -6, -60, -6, 0], B, '#c4c0b6', 58, k, () => { for (const x of [-70, -50, -30]) pg([x, -40, x + 12, -40, x + 12, -32, x, -32], 'rgba(15,10,5,.7)', 0); });
      pg(face, '#b9bdbf', 1.2);
      c.save(); trace(face); c.closePath(); c.clip();
      for (let i = 1; i < 9; i++) { const y = -60 - i * 98 / 9; ln([-80, y, 0, y], 0.6, 'rgba(60,70,80,.45)', 0); }
      for (let i = 1; i < 8; i++) { const t = i / 8; ln([-74 + 60 * t, -60, -60 + 34 * t, -158], 0.6, 'rgba(60,70,80,.45)', 0); }
      c.restore();
      wall([26, 0, 28, -112, 72, -112, 74, 0], B, '#bdb9ae', 58, k, () => { pg([34, -96, 66, -96, 66, -88, 34, -88], 'rgba(15,10,5,.75)', 0); band(27, -72, 46, 4, '#f2f2f2'); band(27, -68, 46, 4, '#2f5fa8'); band(27, -64, 46, 4, '#c0392b'); });
      gate(40, 20, 46, 'flat');
    },
    // Chinese command post: a television tower strung with spheres, a glass tower and a red gatehouse under a curved tiled roof.
    cn10(T, k) {
      const B = 'wall_block';
      for (const x of [-62, -46]) ln([x, 0, -54, -66], 2, '#ddd6cc', 0.8);
      ln([-54, -66, -54, -168], 2.6, '#ddd6cc', 0.9);
      for (const [y, r] of [[-66, 14], [-136, 9], [-160, 4]]) el(-54, y, r, r, '#c45f74', 1);
      ln([-54, -164, -54, -198], 1, '#bbb', 0.6);
      wall([-34, 0, -34, -100, 10, -100, 10, 0], B, '#c9ccd0', 58, k, () => { const g = c.createLinearGradient(-34, -100, 10, 0); g.addColorStop(0, '#7f9cb0'); g.addColorStop(1, '#455d70'); c.fillStyle = g; c.fillRect(-30, -94, 36, 90); for (let y = -94; y < -4; y += 7) ln([-30, y, 6, y], 0.5, 'rgba(230,240,250,.35)', 0); });
      wall([24, 0, 24, -96, 76, -96, 76, 0], B, '#b0453a', 58, k, () => band(24, -86, 52, 3, GOLD));
      fp('M14,-94 Q50,-88 86,-94 L75,-110 Q50,-114 25,-110 Z', '#4d5557', 1.1); for (let x = 22; x <= 78; x += 6) ln([x, -93 + Math.abs(x - 50) * 0.05, x + (50 - x) * 0.18, -110], 0.5, '#2e3436', 0);
      gate(40, 20, 46, 'round');
    },
    // German Atlantic-Wall style bunker: angled poured concrete with gun embrasures and a flak tower.
    wehr(T, k) {
      const B = 'wall_block', conc = '#b9b6ac';
      wall([-80, 0, -74, -64, -6, -74, 24, -64, 30, 0], B, conc, 58, k, () => { for (const x of [-56, -28]) pg([x, -44, x + 16, -44, x + 14, -38, x + 2, -38], 'rgba(15,10,5,.8)', 0); });
      wall([24, 0, 26, -128, 74, -128, 76, 0], B, '#c2beb2', 58, k, () => { pg([32, -116, 68, -116, 68, -108, 32, -108], 'rgba(15,10,5,.75)', 0); band(24, -90, 52, 3, 'rgba(30,20,10,.25)'); });
      ln([40, -128, 52, -146], 2.4, '#3d4144', 0.9); ln([54, -128, 66, -146], 2.4, '#3d4144', 0.9);    // flak barrels
      gate(40, 20, 46, 'flat');
    },
    // British Great War headquarters: a shell-scarred brick farmhouse behind sandbagged earthworks and a timbered dugout gate.
    tommy(T, k) {
      const L = 'wall_layered';
      wall([-66, 0, -66, -96, -40, -118, -12, -96, -12, -80, -20, -74, -12, -62, -12, 0], L, '#b46a50', 46, k, () => { pg([-58, -70, -48, -70, -48, -54, -58, -54], 'rgba(20,10,0,.6)', 0); pg([-34, -88, -24, -88, -24, -72, -34, -72], 'rgba(20,10,0,.6)', 0); });
      ln([-66, -96, -40, -118], 2.4, '#5a3a24', 1); ln([-40, -118, -24, -105], 2.4, '#5a3a24', 1);   // broken roof beams
      for (let r = 0; r < 6; r++) for (let x = -78 + (r % 2) * 5; x < 30; x += 10) { c.beginPath(); c.roundRect(x, -8 - r * 7, 10, 7, 3); paint((x + r) % 3 ? '#b8a57c' : '#a99670', 0.7); }
      wall([26, 0, 26, -66, 74, -66, 74, 0], 'wall_rough', '#8a7a5a', 64, k);
      pg([20, -66, 80, -66, 76, -74, 24, -74], '#6d7270', 1); for (let x = 26; x < 76; x += 4) ln([x, -66, x, -74], 0.5, '#4a4f4f', 0);   // corrugated iron
      for (let r = 0; r < 4; r++) for (let x = 28 + (r % 2) * 5; x < 72; x += 10) { c.beginPath(); c.roundRect(x, -84 - r * 7, 10, 7, 3); paint(x % 3 ? '#b8a57c' : '#a99670', 0.7); }
      gate(40, 20, 44, 'flat');
    },
    // German Great War strongpoint: poured-concrete blockhouse and observation tower behind barbed wire.
    kaiser(T, k) {
      const B = 'wall_block', conc = '#bdb9ae';
      wall([-78, 0, -76, -70, -70, -76, 24, -76, 30, -70, 30, 0], B, conc, 58, k, () => { for (const x of [-60, -30, 0]) pg([x, -52, x + 18, -52, x + 18, -46, x, -46], 'rgba(15,10,5,.7)', 0); band(-78, -24, 108, 3, 'rgba(30,20,10,.25)'); });
      wall([26, 0, 28, -122, 72, -122, 74, 0], B, '#c4c0b4', 58, k, () => { pg([34, -108, 66, -108, 66, -100, 34, -100], 'rgba(15,10,5,.75)', 0); band(26, -84, 48, 3, 'rgba(30,20,10,.25)'); });
      pg([22, -122, 78, -122, 74, -130, 26, -130], '#9b978c', 1);
      gate(40, 20, 46, 'flat');
      for (let x = -78; x < 30; x += 14) { ln([x, 2, x + 3, -10], 1, WOOD, 0.5); curve(x, -6, x + 7, -12, x + 14, -6, 0.5, '#555', 0); curve(x, -2, x + 7, 3, x + 14, -2, 0.5, '#555', 0); }
    },
    // A French bastion fort: angled earth-and-stone bastion, a mansard-roofed barracks and a pedimented gate.
    france(T, k) {
      const B = 'wall_block', stone = '#e9dcc2', slate = '#4d5866';
      wall([-60, -64, -60, -118, 20, -118, 20, -64], B, '#efe5d2', 58, k, () => { for (let x = -54; x < 18; x += 12) pg([x, -76, x + 6, -76, x + 6, -88, x, -88], 'rgba(30,20,10,.45)', 0.3); });
      pg([-64, -118, -54, -134, 14, -134, 24, -118], slate, 1.1); for (const x of [-40, -6]) { pg([x, -134, x + 6, -134, x + 6, -146, x, -146], '#a2563a', 0.8); }
      wall([-80, 0, -66, -66, 26, -66, 30, 0], B, stone, 58, k, () => { band(-80, -60, 110, 3, 'rgba(60,30,10,.3)'); });
      wall([26, 0, 30, -96, 72, -96, 74, 0], B, stone, 58, k, () => band(26, -90, 48, 3, 'rgba(60,30,10,.3)'));
      pg([26, -96, 51, -112, 76, -96], '#e3d4b8', 1.1); gate(40, 22, 48, 'round'); pg([44, -64, 58, -64, 58, -72, 44, -72], shade(T, 0.9), 0.6);
    },
    // A British fort of the steam age: a round Martello-style tower, a stone keep and a brick factory chimney.
    britain(T, k) {
      const R = 'wall_rough', L = 'wall_layered', stone = '#d9d6cf';
      wall([-26, 0, -24, -168, -12, -168, -10, 0], L, '#b65a40', 46, k, () => { band(-26, -160, 18, 3, 'rgba(20,10,0,.4)'); band(-26, -110, 18, 2, 'rgba(20,10,0,.3)'); });
      wall([-76, 0, -74, -104, -30, -104, -28, 0], R, stone, 64, k, () => { const g = c.createLinearGradient(-76, 0, -28, 0); g.addColorStop(0, 'rgba(20,10,0,.35)'); g.addColorStop(0.45, 'rgba(255,255,255,.14)'); g.addColorStop(1, 'rgba(20,10,0,.35)'); c.fillStyle = g; c.fillRect(-76, -104, 48, 104); band(-76, -92, 48, 3, 'rgba(20,10,0,.3)'); });
      wall([-78, -104, -78, -112, ...merlons(-78, -26, -112, 'sq', 5, 5, 4), -26, -112, -26, -104], R, stone, 64, k);
      tower(-32, 30, 70, 'sq', R, '#d2cec5', 64, k);
      tower(28, 72, 122, 'sq', R, stone, 64, k, () => { band(28, -110, 44, 3, 'rgba(20,10,0,.3)'); for (const x of [36, 58]) pg([x, -84, x + 6, -84, x + 6, -98, x + 3, -102, x, -98], 'rgba(20,10,0,.5)', 0.3); });
      gate(40, 20, 50, 'point');
    },
    // A Prussian fortress in red brick: stepped gables, slate spires and a gatehouse.
    prussia(T, k) {
      const L = 'wall_layered', brick = '#c46a50', slate = '#3f4852';
      wall([-62, 0, -62, -120, -48, -120, -48, -132, -34, -132, -34, -144, -20, -144, -20, -120, -16, -120, -16, 0], L, brick, 46, k, () => { for (let y = -30; y > -120; y -= 26) band(-62, y, 46, 2.5, 'rgba(240,230,210,.45)'); });
      pg([-30, -144, -23, -144, -23, -162, -30, -162], '#9c4a36', 1);   // chimney
      tower(-76, 30, 80, 'sq', L, '#bf6a52', 46, k, () => band(-76, -70, 106, 2.5, 'rgba(240,230,210,.45)'));
      tower(28, 72, 112, 'sq', L, brick, 46, k, () => { band(28, -100, 44, 2.5, 'rgba(240,230,210,.45)'); slit(48, -84, 10); });
      for (const x of [28, 72]) { wall([x - 6, -112, x - 6, -128, x + 6, -128, x + 6, -112], L, brick, 46, k); pg([x - 7, -128, x, -156, x + 7, -128], slate, 1); }
      gate(40, 20, 50, 'point');
    },
    ming(T, k) {
      const B = 'wall_block', grey = '#c9c7c0', red = '#9a3a28', tile = '#4d5557';
      const roof = (x0, x1, y, h) => { fp(`M${x0 - 9},${y - 2} Q${(x0 + x1) / 2},${y + 6} ${x1 + 9},${y - 2} L${x1 - 4},${y - h} Q${(x0 + x1) / 2},${y - h - 5} ${x0 + 4},${y - h} Z`, tile, 1.1); for (let x = x0; x <= x1; x += 6) ln([x, y, x + ((x0 + x1) / 2 - x) * 0.18, y - h], 0.5, '#2e3436', 0); };
      wall([-80, 0, -77, -78, ...merlons(-77, 76, -78, 'sq', 6, 6, 4), 76, -78, 79, 0], B, grey, 58, k);
      gate(39, 22, 50, 'round'); gate(-40, 18, 40, 'round');
      band(14, -104, 64, 26, '#6a2c22'); for (let x = 15; x <= 77; x += 10.3) ln([x, -78, x, -104], 2.6, red, 0.9); band(14, -92, 64, 2, GOLD);
      roof(10, 82, -104, 12);
      band(24, -132, 44, 18, '#6a2c22'); for (let x = 25; x <= 67; x += 10.5) ln([x, -114, x, -132], 2.2, red, 0.9);
      roof(20, 72, -132, 15); el(46, -150, 2, 2, GOLD, 0.6);
    },
    // A khan's camp: a great felt ger and a timber watchtower behind a stake palisade.
    mongol(T, k) {
      for (const x of [32, 66]) ln([x, 0, x + (x < 50 ? 4 : -4), -112], 3, WOOD, 1.2);
      ln([34, -30, 64, -70], 1.4, WOOD, 0.9); ln([64, -30, 34, -70], 1.4, WOOD, 0.9); ln([36, -76, 62, -104], 1.2, WOOD, 0.8); ln([62, -76, 36, -104], 1.2, WOOD, 0.8);
      pg([26, -110, 74, -110, 74, -124, 26, -124], '#7a5430'); for (let x = 30; x < 74; x += 5) ln([x, -110, x, -124], 0.5, DARK, 0);
      pg([22, -124, 50, -146, 78, -124], '#a08a62', 1.1);
      c.beginPath(); c.moveTo(-68, -46); c.lineTo(-68, -80); c.quadraticCurveTo(-28, -120, 12, -80); c.lineTo(12, -46); c.closePath(); paint('#ece3cf', 1.2);
      ln([-68, -80, 12, -80], 1.6, '#b0503a', 0.6); ln([-68, -60, 12, -60], 0.8, '#b0503a', 0); for (const x of [-56, -40, -16, 0]) ln([x, -80, x * 0.5 - 14, -106], 0.6, 'rgba(90,60,30,.5)', 0);
      pg([-34, -46, -22, -46, -22, -68, -34, -68], '#b0503a', 0.8); ln([-28, -110, -28, -124], 1.4, WOOD, 0.8);
      for (let x = -76, i = 0; x < 72; x += 5, i++) pg([x, 0, x, -50, x + 2.5, -56, x + 5, -50, x + 5, 0], i % 2 ? '#7a5430' : '#6b4826', 0.6);
      for (const y of [-14, -40]) ln([-76, y, 72, y], 1.4, '#3b2716', 0);
      gate(40, 20, 44, 'flat');
      ln([-50, -50, -50, -150], 1.6, WOOD, 1); for (let i = 0; i < 7; i++) curve(-50, -146, -52 + i, -136, -54 + i * 1.4, -124, 1.2, '#e9e1d0', 0.4);   // horse-tail standard
    },
    // A Frankish castle: tall keep with a slate spire, curtain wall and a turreted gatehouse.
    frank(T, k) {
      const A = 'wall_ashlar', grey = '#e3dfd6', slate = '#4d5866';
      tower(-60, -16, 146, 'sq', A, '#ebe6dc', 44, k, () => { slit(-40, -100, 10); slit(-40, -60, 10); });
      pg([-64, -152, -38, -190, -12, -152], slate, 1.1);
      tower(-74, 30, 82, 'sq', A, grey, 44, k, () => band(-74, -74, 104, 3, 'rgba(30,20,10,.25)'));
      tower(28, 72, 118, 'sq', A, grey, 44, k, () => band(28, -108, 44, 3, 'rgba(30,20,10,.25)'));
      for (const x of [28, 72]) { wall([x - 6, -118, x - 6, -136, x + 6, -136, x + 6, -118], A, grey, 44, k); pg([x - 8, -136, x, -158, x + 8, -136], slate, 1); }
      gate(40, 20, 50, 'point'); slit(48, -88, 9);
      fp('M42,-104 H58 V-96 Q58,-86 50,-82 Q42,-86 42,-96 Z', T, 0.8); ln([45, -98, 55, -98], 1, GOLD, 0);
    },
    // An Aztec temple-city: a stepped pyramid with twin shrines behind a painted serpent wall.
    aztec(T, k) {
      const B = 'wall_block', stucco = '#efe2c6';
      for (const [x0, x1, y0, y1] of [[-78, 22, 0, -34], [-70, 14, -34, -62], [-62, 6, -62, -88], [-54, -2, -88, -110]])
        wall([x0, y0, x0 + 3, y1, x1 - 3, y1, x1, y0], B, stucco, 58, k, () => band(x0, y1, x1 - x0, 3, 'rgba(150,60,40,.55)'));
      pg([-38, 0, -18, 0, -24, -110, -32, -110], '#e8dbbd', 1); for (let y = -4; y > -110; y -= 4) ln([-37 + -y * 0.05, y, -19 - -y * 0.05, y], 0.5, 'rgba(60,30,10,.4)', 0);
      ln([-38, 0, -32, -110], 1.6, '#b0503a', 0.6); ln([-18, 0, -24, -110], 1.6, '#3f6f9a', 0.6);
      for (const [x, col] of [[-52, '#b0503a'], [-20, '#3f6f9a']]) { pg([x, -110, x + 16, -110, x + 16, -128, x, -128], '#f2e8d2', 1); pg([x + 5, -110, x + 11, -110, x + 11, -120, x + 5, -120], DARK, 0.6); pg([x - 2, -128, x + 18, -128, x + 16, -142, x, -142], col, 1); }
      tower(28, 72, 108, 'step', B, stucco, 58, k, () => { band(28, -88, 44, 4, '#b0503a'); band(28, -58, 44, 3, '#3f6f9a'); });
      wall([-76, 0, -76, -30, 30, -30, 30, 0], B, '#e9dbbd', 58, k, () => { band(-76, -26, 106, 3, '#3f6f9a'); for (let x = -70; x < 28; x += 12) el(x, -14, 3, 3, 'rgba(150,60,40,.6)', 0); });
      gate(41, 18, 46, 'flat');
    },
  };
  const BANNER = { sumer: [54, -130], egypt: [48, -159], hittite: [51, -153], rome: [48, -130], china: [47, -148], india: [50, -133], byz: [51, -136], caliph: [50, -122], sasan: [50, -134], mongol: [50, -146], frank: [50, -118], aztec: [50, -114], spain: [50, -112], ottoman: [50, -144], ming: [-60, -78], france: [51, -112], britain: [50, -122], prussia: [50, -112], tommy: [62, -112], kaiser: [50, -130], usa: [50, -122], ussr: [-17, -160], wehr: [36, -128], us9: [40, -124], su9: [38, -112], us10: [40, -124], ru10: [38, -112], cn10: [64, -112], cap11: [40, -124], soc11: [40, -124], cult11: [40, -124] };
  const CHIMNEY = { britain: [-18, -168], france: [-37, -146], prussia: [-26.5, -162] };   // industrial-age smoke

  const castles = [];   // one cached picture per side: the castle it has now
  function castle(civ, team, k) {
    const key = civ + k, hit = castles[team];
    if (hit && hit.key === key) return hit.cv;
    const cv = document.createElement('canvas'), keep = c;
    cv.width = Math.ceil(190 * k); cv.height = Math.ceil(236 * k);
    try {
      c = cv.getContext('2d');
      c.setTransform(k, 0, 0, k, 95 * k, 232 * k);
      c.lineCap = c.lineJoin = 'round';
      CASTLE[civ](TEAM[team], k);
    } finally { c = keep; }   // a castle that fails to draw must not take the rest of the picture with it
    if (ready()) castles[team] = { key, cv };   // keep only once the textures have arrived
    return cv;
  }

  // ---------- particles (visual only, never touch game state) ----------
  // Smoke is the costliest thing to paint, so it has a budget: at 2x/3x speed each shot makes proportionally fewer puffs
  // (the same amount of smoke per real second), and when frames run slow (a slow machine or browser) half as many.
  const parts = [], MAX_PARTS = 240;
  let fx = 1, lowFx = false, frameAvg = 1 / 60;
  function puff(x, y, n, o) {
    const want = n * fx;
    n = Math.min(MAX_PARTS - parts.length, Math.floor(want) + (Math.random() < want % 1 ? 1 : 0));
    for (let i = 0; i < n; i++) parts.push({
      x: x + (Math.random() - 0.5) * (o.spread || 6), y: y + (Math.random() - 0.5) * (o.spread || 6) * 0.5,
      vx: (Math.random() - 0.5) * (o.v || 20) + (o.vx || 0), vy: -Math.random() * (o.v || 20) * 0.7 + (o.vy || 0),
      g: o.g || 0, r: o.r || 2, grow: o.grow || 0, t: 0, life: (o.life || 0.6) * (0.7 + Math.random() * 0.6), color: o.color, add: o.add,
    });
  }
  function particles(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.t += dt;
      if (p.t >= p.life) { parts.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt;
      c.globalAlpha = (1 - p.t / p.life) * 0.75;
      if (p.add) c.globalCompositeOperation = 'lighter';
      c.fillStyle = p.color; c.beginPath(); c.arc(p.x, p.y, p.r + p.grow * p.t, 0, 7); c.fill();
      c.globalCompositeOperation = 'source-over';
    }
    c.globalAlpha = 1;
  }

  // ---------- scene ----------
  const bg = { cur: -1, prev: -1, fade: 1 };
  let tone = '#bba78c';
  // The backdrop painting, the field and the grain-and-vignette overlay change only with the age and the screen size,
  // so each is drawn once into its own off-screen canvas and then copied pixel for pixel every frame: no resampling
  // of a big painting, no full-screen gradients or texture blends, which were most of the cost of a frame.
  const layers = {};   // name -> { key, cv }
  function layer(name, key, w, h, draw) {
    let L = layers[name];
    if (L && L.key === key) return L.cv;
    if (!L) L = layers[name] = { cv: document.createElement('canvas') };
    L.key = key; L.cv.width = Math.max(1, Math.ceil(w)); L.cv.height = Math.max(1, Math.ceil(h));
    const main = c; c = L.cv.getContext('2d');
    try { draw(); } finally { c = main; }
    return L.cv;
  }
  function blit(cv, x, y, a, op) {   // device pixels, whole-pixel position
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = a; if (op) c.globalCompositeOperation = op;
    c.drawImage(cv, Math.round(x), Math.round(y)); c.restore();
  }

  // the painting pans more slowly than the field (parallax)
  function backdrop(b, i, camX, viewW, k, a) {
    if (!ok(b.img) || a <= 0) return;
    const span = Math.max(0, G.W - viewW), s = Math.max((viewW + 0.14 * span) / b.img.naturalWidth, (GY - 6) / b.ground), w = b.img.naturalWidth * s;
    const cv = layer('p' + i, viewW + ',' + k, w * k, b.img.naturalHeight * s * k, () => { c.imageSmoothingQuality = 'high'; c.drawImage(b.img, 0, 0, c.canvas.width, c.canvas.height); });
    blit(cv, -(w - viewW) * (span ? clamp(camX / span) : 0.5) * k, (GY - 6 - b.ground * s) * k, a);
  }

  // the field across the whole world (a little past each castle), in the age's tone
  const FX0 = -80, FX1 = G.W + 80;
  function field(b, i, camX, k, a) {
    const top = GY - 7, y0 = top - 50, t = b.tone;
    const cv = layer('g' + i, k + ',' + ok(TEX.ground), (FX1 - FX0) * k, (H - y0) * k, () => {
      c.setTransform(k, 0, 0, k, -FX0 * k, -y0 * k);
      let g = c.createLinearGradient(0, top - 50, 0, top);   // haze where the painting meets the field
      g.addColorStop(0, alpha(t, 0)); g.addColorStop(1, alpha(mix(t, '#ffffff', 0.18), 0.88));
      c.fillStyle = g; c.fillRect(FX0, top - 50, FX1 - FX0, 50);
      g = c.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, mix(t, '#ffffff', 0.2)); g.addColorStop(0.22, t); g.addColorStop(1, shade(t, 0.5));
      c.fillStyle = g; c.fillRect(FX0, top, FX1 - FX0, H - top);
      const p = pattern('ground', 230, 96, k);
      if (p) { c.save(); c.globalCompositeOperation = 'soft-light'; c.translate(0, top); c.fillStyle = p; c.fillRect(FX0, 0, FX1 - FX0, H - top); c.restore(); }
      c.fillStyle = 'rgba(255,240,210,.09)'; c.fillRect(FX0, GY - 1, FX1 - FX0, 24);          // trodden lane
      c.lineCap = c.lineJoin = 'round';
      const grass = mix(t, '#5f7030', 0.55), stone = shade(t, 0.62);
      for (let i = Math.floor(FX0 / 19) - 1; i < FX1 / 19 + 1; i++) {
        const x = i * 19 + rnd(i) * 17, r = rnd(i + 0.4), far = rnd(i + 0.2) < 0.3;
        const y = far ? top + 1 + rnd(i + 0.6) * 3 : GY + 26 + rnd(i + 0.5) * 105, s = far ? 0.6 : 0.8 + (y - GY) / 110;
        if (r > 0.55) for (let b = 0; b < 4; b++) curve(x + b * 1.6 * s, y, x + (b - 1.5) * 2.4 * s, y - 5 * s, x + (b - 1.5) * 4.4 * s, y - (6.5 + rnd(i + b) * 4) * s, 0.9 * s, b % 2 ? grass : shade(grass, 0.8), 0);
        else if (!far && r > 0.3) { el(x, y + 1, (2 + r * 6) * s, (0.8 + r * 1.6) * s, 'rgba(25,12,0,.22)', 0); el(x, y, (1.6 + r * 5) * s, (1 + r * 2) * s, stone, 0); el(x - r * 1.5, y - r, (0.8 + r * 2.4) * s, r * s, mix(stone, '#ffffff', 0.22), 0); }
      }
    });
    blit(cv, (FX0 - camX) * k, y0 * k, a);
  }

  function scenery(state, camX, viewW, k, dt) {
    const age = Math.min(BACKDROPS.length - 1, Math.max(state.players[0].age, state.players[1].age));
    if (age !== bg.cur) {
      bg.prev = bg.cur; bg.cur = age; bg.fade = bg.prev < 0 ? 1 : 0;
      for (const n in layers) if (n !== 'f' && +n.slice(1) !== bg.cur && +n.slice(1) !== bg.prev) delete layers[n];   // keep only the two ages in view
    }
    bg.fade = Math.min(1, bg.fade + dt / 2.5);
    const cur = BACKDROPS[bg.cur], pi = Math.max(0, bg.prev), prev = BACKDROPS[pi];
    tone = mix(prev.tone, cur.tone, bg.fade);
    c.fillStyle = tone; c.fillRect(0, 0, viewW, H);
    if (bg.fade < 1) backdrop(prev, pi, camX, viewW, k, 1);
    backdrop(cur, bg.cur, camX, viewW, k, bg.fade);
    if (bg.fade < 1) field(prev, pi, camX, k, 1);
    field(cur, bg.cur, camX, k, bg.fade);
  }

  // Grain and vignette over everything: ties the painting, the drawn units and the photos together. Both darken, so they
  // are baked into one overlay that is multiplied over the frame.
  function finish(viewW, k) {
    const cv = layer('f', viewW + ',' + k + ',' + ok(TEX.paper), viewW * k, H * k, () => {
      c.setTransform(k, 0, 0, k, 0, 0);
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, viewW, H);
      const p = pattern('paper', 180, 180, k);
      if (p) { c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.32; c.fillStyle = p; c.fillRect(0, 0, viewW, H); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; }
      const g = c.createRadialGradient(viewW / 2, H * 0.45, H * 0.45, viewW / 2, H * 0.5, Math.max(viewW, H) * 0.75);
      g.addColorStop(0, 'rgba(20,12,4,0)'); g.addColorStop(1, 'rgba(20,12,4,.3)');
      c.fillStyle = g; c.fillRect(0, 0, viewW, H);
    });
    blit(cv, 0, 0, 1, 'multiply');
  }

  // Atomic bomb cloud, t seconds after the blast: a fireball that rises on a dusty stem, cools to grey and drifts apart.
  // Built from many soft billows (radial gradients fading to nothing) so the pieces melt into one cloud.
  function mushroom(x, t) {
    const rise = 1 - Math.pow(1 - Math.min(1, t / 4), 2), top = GY - 34 - rise * 196, r = 24 + rise * 40 + t * 2.5, cool = clamp(t / 3.5);
    const billow = (bx, by, br, hi, mid, lo) => {
      const g = c.createRadialGradient(bx, by - br * 0.45, br * 0.05, bx, by, br);
      g.addColorStop(0, hi); g.addColorStop(0.55, mid); g.addColorStop(0.85, alpha(lo, 0.5)); g.addColorStop(1, alpha(lo, 0));
      c.fillStyle = g; c.beginPath(); c.arc(bx, by, br, 0, 7); c.fill();
    };
    const fire = (lit, bx, by, br) => billow(bx, by, br, mix(lit ? '#fff3cc' : '#f6b060', lit ? '#ece6dc' : '#c3b8ab', cool), mix('#ee7f30', '#a39788', cool), mix('#6e200e', '#5a5048', cool));
    const dust = (bx, by, br) => billow(bx, by, br, '#cdbda3', '#a08e76', '#5e5244');
    c.save(); c.globalAlpha = clamp((10 - t) / 4);
    let g = c.createRadialGradient(x, GY, 4, x, GY, 50 + rise * 130);                                                // base surge rolling out along the ground
    g.addColorStop(0, 'rgba(170,150,125,.75)'); g.addColorStop(0.6, 'rgba(150,132,110,.45)'); g.addColorStop(1, 'rgba(150,132,110,0)');
    c.fillStyle = g; c.beginPath(); c.ellipse(x, GY - 2, 50 + rise * 130, 14 + rise * 12, 0, Math.PI, 0); c.fill();
    for (let i = -7; i <= 7; i++) { c.save(); c.translate(x + i * (4 + rise * 11) + (rnd(i + 4) - 0.5) * 8, GY - 3 - rnd(i + 9) * 7); c.scale(1.8, 1); dust(0, 0, (9 + rise * 10) * (1 - Math.abs(i) / 11) + rnd(i + 2) * 5); c.restore(); }   // flattened: one rolling surge
    const base = GY - 6, neck = top + r * 0.25, w = y => 8 + rise * 4 + Math.pow(clamp((base - y) / (base - neck)), 4) * r * 0.4;   // the stem, flaring into the cap
    g = c.createLinearGradient(x - 20, 0, x + 20, 0);
    g.addColorStop(0, '#6e6052'); g.addColorStop(0.4, mix('#c9a27a', '#b3a593', cool)); g.addColorStop(1, '#7a6a5a');
    c.fillStyle = g; c.beginPath();
    for (let y = base; y >= neck; y -= 6) c.lineTo(x - w(y) - Math.sin(y * 0.11) * 1.5, y);
    for (let y = neck; y <= base; y += 6) c.lineTo(x + w(y) + Math.sin(y * 0.13) * 1.5, y);
    c.fill();
    for (let j = 0; j < 16; j++) { const y = base - (base - neck) * j / 15; dust(x + (rnd(j + 3) - 0.5) * 6, y, w(y) * 0.9 + 2); }
    const ring = [];
    for (let i = 0; i < 22; i++) { const a = i / 22 * Math.PI * 2, s = Math.sin(a); ring.push([s, x + Math.cos(a) * r * 0.8, top + s * r * 0.24 + r * 0.1 + rnd(i + 5) * 4, r * (0.26 + rnd(i) * 0.12)]); }
    for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2 + 0.3, s = Math.sin(a); ring.push([s - 0.1, x + Math.cos(a) * r * 0.45, top + s * r * 0.14, r * (0.3 + rnd(i + 40) * 0.1)]); }
    ring.sort((p, q) => p[0] - q[0]);
    for (const [s, bx, by, br] of ring) fire(s < 0, bx, by, br);                                                  // back of the rolling ring, then the front
    for (let i = 0; i < 8; i++) fire(1, x + (i - 3.5) * r * 0.19, top - r * 0.18 - (1 - Math.abs(i - 3.5) / 3.5) * r * 0.16 + rnd(i + 30) * 4, r * (0.26 + rnd(i + 20) * 0.1));   // the dome
    if (t < 3) { c.globalCompositeOperation = 'lighter'; billow(x, top, r * 1.1, `rgba(255,190,90,${(1 - t / 3) * 0.7})`, `rgba(255,120,40,${(1 - t / 3) * 0.4})`, '#000000'); c.globalCompositeOperation = 'source-over'; }
    if (t > 1.5) { c.globalAlpha *= clamp((t - 1.5) / 1.5) * clamp((7 - t) / 3) * 0.55; el(x, (top + GY) / 2 + 12, 22 + rise * 14, 4.5, null, 0); c.strokeStyle = '#efece6'; c.lineWidth = 2.4; c.stroke(); }   // condensation ring
    c.restore();
  }

  // An ICBM's flight, drawn from the launcher's reload clock: up out of sight, then down onto the castle (3 s).
  function icbm(u, d) {
    const f = (d.rate - u.cd) / 3, a = anim.get(u.id), dir = u.p ? -1 : 1, lx = u.x - dir * 40, ly = GY - 72;
    const missile = (x, y, ang) => { c.save(); c.translate(x, y); c.rotate(ang); pg([-10, -1.8, 6, -1.8, 10, 0, 6, 1.8, -10, 1.8], '#e8e6e0', 0.6); el(-12.5, 0, 4, 2, 'rgba(255,175,70,.9)', 0); c.restore(); };
    if (f >= 0 && f < 0.42) { const q = f / 0.42, y = ly - (ly + 90) * q * q; missile(lx, y, -Math.PI / 2); if (Math.random() < 0.9) puff(lx, y + 14, 1, { color: 'rgba(235,232,225,.55)', r: 3, grow: 9, life: 1.6, v: 6 }); }
    else if (f > 0.58 && f < 1) { const q = (f - 0.58) / 0.42, x = u.tx + dir * 40 * (1 - q), y = -90 + (GY - 30 + 90) * q * q; missile(x, y, Math.PI / 2 - dir * 0.25); if (Math.random() < 0.8) puff(x - dir * 4, y - 14, 1, { color: 'rgba(235,232,225,.45)', r: 2.6, grow: 7, life: 1.2, v: 5 }); }
    if (!a) return;
    if (f >= 1 && f < 1.6 && !a.boom) {
      a.boom = 1;
      puff(u.tx, GY - 50, 1, { color: '#fff1c8', r: 20, grow: 60, life: 0.35, v: 0, add: 1 });
      puff(u.tx, GY - 50, 16, { color: '#ffb060', r: 4, grow: 12, life: 0.8, v: 80, add: 1, spread: 30 });
      puff(u.tx, GY - 50, 18, { color: 'rgba(60,55,50,.6)', r: 6, grow: 24, life: 2.6, v: 34, vy: -22, spread: 40 });
    } else if (f < 1) a.boom = 0;
  }

  // ---------- frame ----------
  const anim = new Map(), seenDead = new Set(), nukeAt = {}, towerCd = [1, 1];
  const AGE_OF = {};   // the age each unit belongs to (smokeless powder from the Great War on)
  G.AGES.forEach((a, i) => a.civs.forEach(cv => G.CIVS[cv].units.forEach(k => { for (const m of [k, ...(G.UNITS[k].spawns || []), ...(G.UNITS[k].carry || [])]) if (!(m in AGE_OF)) AGE_OF[m] = i; })));
  const BAR_Y = { robot: -40, drone: -58, inf: -62, cavalry: -74, chariot: -66, elephant: -92, siege: -62, wagon: -84, cannon: -52, tank: -58, plane: -26, trench: -22, truck: -48 };

  function shot(x1, y1, x2, y2, f, kind) {
    if (!(f >= 0 && f <= 1)) return;
    const arc = kind === 'tracer' || kind === 'sam' || kind === 'beam' || kind === 'rail' ? 0 : Math.min(48, Math.abs(x2 - x1) * 0.18);   // bullets, beams and guided missiles fly straight
    const at = t => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t - Math.sin(t * Math.PI) * arc];
    const [x, y] = at(f), [bx, by] = at(f - 0.03), a = Math.atan2(y - by, x - bx);
    if (kind === 'tracer') { c.save(); c.translate(x, y); c.rotate(a); ln([-16, 0, 0, 0], 1.3, 'rgba(255,214,130,.95)', 0); c.restore(); return; }
    if (kind === 'beam' || kind === 'rail') { c.save(); c.translate(x, y); c.rotate(a); ln([kind === 'rail' ? -30 : -18, 0, 0, 0], kind === 'rail' ? 2.2 : 1.6, 'rgba(160,240,255,.95)', 0); el(0, 0, 1.8, 1.8, 'rgba(230,252,255,.95)', 0); c.restore(); return; }
    if (kind === 'sam') {
      c.save(); c.translate(x, y); c.rotate(a); ln([-11, 0, 0, 0], 2.2, '#dfe1db', 0.6); pg([0, -1.1, 3.4, 0, 0, 1.1], '#dfe1db', 0.5); el(-13, 0, 3.8, 1.7, 'rgba(255,170,60,.9)', 0); c.restore();
      if (Math.random() < 0.7) puff(bx, by, 1, { color: 'rgba(235,232,225,.4)', r: 2.2, grow: 6, life: 0.9, v: 4 });
      return;
    }
    if (kind === 'sling') return el(x, y, 1.9, 1.9, '#6d6a66', 0.6);
    if (kind === 'stone') return el(x, y, 3.6, 3.4, '#7d7a74', 0.8);
    if (kind === 'ball') return el(x, y, 2.8, 2.8, '#2b2b2b', 0.6);
    if (kind === 'bomb') return el(x, y, 2.2, 3.6, '#2b2b2b', 0.6);
    if (kind === 'rocket') { c.save(); c.translate(x, y); c.rotate(a); ln([-9, 0, 0, 0], 2, '#7c7f74', 0.6); el(-11, 0, 3.4, 1.6, 'rgba(255,170,60,.85)', 0); c.restore(); return; }
    if (kind === 'musket' || kind === 'handgun') return el(x, y, 1.1, 1.1, '#2b2b2b', 0);
    c.save(); c.translate(x, y); c.rotate(a);
    const L = kind === 'spear' ? 26 : 13;
    ln([-L, 0, 0, 0], kind === 'spear' ? 1.5 : 0.9, WOOD, 0.9); pg([-1, -1.5, 3.5, 0, -1, 1.5], '#c9ced2', 0.5);
    if (kind !== 'spear') pg([-L, 0, -L - 2.5, -1.8, -L + 3, 0, -L - 2.5, 1.8], IVORY, 0.4);
    c.restore();
  }

  function frame(ctx, state, camX, viewW, k, dt) {
    c = ctx;
    frameAvg += (dt - frameAvg) * 0.05;                                    // about the last second of frames
    if (frameAvg > 0.045) lowFx = true; else if (frameAvg < 0.028) lowFx = false;
    fx = (lowFx ? 0.5 : 1) / Math.max(1, state.speed || 1);
    scenery(state, camX, viewW, k, dt);
    c.save(); c.translate(-camX, 0);
    const now = performance.now() / 1000;

    state.players.forEach((P, p) => {                                    // castles
      const [bx, by] = BANNER[P.civ], dir = p ? -1 : 1, x = G.BASE_X[p], y = GY + 6;
      el(x - dir * 18, y, 100, 8, 'rgba(25,12,0,.28)', 0);
      c.save(); c.translate(x, y); c.scale(dir * 1.2, 1.2); c.translate(-16, 0);   // drawn larger than its footprint, front edge kept in place
      c.drawImage(castle(P.civ, p, k * 1.2), -95, -232, 190, 236);
      ln([bx, by, bx, by - 36], 1.6, WOOD, 1.2);
      c.beginPath(); c.moveTo(bx, by - 36);
      for (let i = 1; i <= 6; i++) c.lineTo(bx - i * 4.4, by - 36 + Math.sin(now * 4 + i * 0.9 + p) * i * 0.5 + i * 0.35);
      for (let i = 6; i >= 0; i--) c.lineTo(bx - i * 4.4, by - 22 + Math.sin(now * 4 + i * 0.9 + p + 0.6) * i * 0.5 - i * 0.35);
      c.closePath(); paint(TEAM[p], 0.9); el(bx, by - 37, 1.7, 1.7, GOLD, 0.6);
      c.restore();
      const ch = CHIMNEY[P.civ];
      if (ch && Math.random() < dt * 5) puff(x + dir * 1.2 * (ch[0] - 16), y + 1.2 * ch[1], 1, { color: 'rgba(70,64,58,.5)', r: 3, grow: 12, life: 3, v: 6, vy: -14, vx: 6 });
      const hurt = 1 - P.hp / P.max;                                     // smoke, then fire, as it falls
      if (hurt > 0.35 && Math.random() < dt * 14 * hurt) puff(x + (Math.random() - 0.5) * 100, y - 60 - Math.random() * 80, 1, { color: 'rgba(50,45,40,.5)', r: 5, grow: 14, life: 2.2, v: 10, vy: -26 });
      if (hurt > 0.65 && Math.random() < dt * 20) puff(x + (Math.random() - 0.5) * 90, y - 40 - Math.random() * 70, 1, { color: '#ff9a3c', r: 3.5, grow: -2, life: 0.6, v: 8, vy: -34, add: 1 });
    });

    const alive = new Set();
    const pose = (u, d) => {
      let a = anim.get(u.id);
      if (!a) anim.set(u.id, a = { x: u.x, cd: u.cd, move: 0 });
      a.move += ((Math.abs(u.x - a.x) > 0.005 ? 1 : 0) - a.move) * Math.min(1, dt * 9);
      const dir = u.p ? -1 : 1, ranged = d.range > G.MELEE;
      if (u.cd > a.cd + 0.3) {                                            // it just attacked
        if (d.look.weapon === 'bazooka') puff(u.x - dir * 20, GY - 34, 4, { color: 'rgba(230,226,215,.5)', r: 2.6, grow: 12, life: 0.9, v: 14, vx: -dir * 30 });   // back-blast
        if (d.look.weapon === 'icbm') { puff(u.x - dir * 40, GY - 20, 14, { color: 'rgba(235,232,225,.6)', r: 5, grow: 20, life: 2.4, v: 40, spread: 30 }); puff(u.x - dir * 40, GY - 30, 6, { color: '#ffc070', r: 3, life: 0.4, v: 40, add: 1 }); }
        if (/musket|handgun|ball|rocket|bazooka/.test(d.look.weapon)) {   // muzzle flash and powder smoke
          const mx = u.x + dir * (d.w / 2 + (d.look.kind === 'inf' ? 16 : 14)), my = d.hover ? GY + HOVER - 40 : d.plane ? GY + ALT - 6 : GY + BAR_Y[d.look.kind] + (d.look.kind === 'inf' ? 28 : 42);
          const rapid = d.rate < 0.5;   // volley guns would bury the field in smoke
          puff(mx, my, rapid ? 1 : 3, { color: '#ffd27a', r: 1.6, life: 0.12, v: 30, vx: dir * 40, add: 1 });
          if (AGE_OF[u.k] >= 7 && !d.siege) puff(mx, my, 1, { color: 'rgba(230,226,215,.3)', r: 1.8, grow: 7, life: 0.6, v: 10, vx: dir * 12, vy: -6 });
          else puff(mx, my, rapid ? 1 : d.siege ? 9 : 5, { color: 'rgba(230,226,215,.42)', r: d.siege ? 4 : 2.4, grow: 13, life: 1.4, v: 14, vx: dir * 16, vy: -6 });
        }
        if (ranged && !u.m) setTimeout(() => puff(u.tx, GY - 22, 3, { color: alpha(shade(tone, 0.8), 0.6), r: 1.6, grow: 5, life: 0.4, v: 26 }), 250);
        else { puff(u.x + dir * (d.w / 2 + 5), GY - 26, 4, { color: '#fff6dc', r: 1.3, life: 0.22, v: 60, add: 1 }); puff(u.x + dir * (d.w / 2 + 4), GY + 2, 3, { color: alpha(shade(tone, 0.75), 0.55), r: 2, grow: 7, life: 0.5, v: 16 }); }
      }
      if (a.move > 0.5 && d.w > 30 && Math.random() < dt * 9) puff(u.x - dir * d.w * 0.3, GY + 6, 1, { color: alpha(mix(tone, '#ffffff', 0.2), 0.4), r: 2.5, grow: 9, life: 0.7, v: 8, vx: -dir * 12 });
      a.x = u.x; a.cd = u.cd;
      const fighting = u.cd > -0.05, reload = clamp(u.cd / d.rate);
      return { walk: u.x * (d.w > 30 ? 0.13 : 0.16), move: a.move, x: u.x, melee: u.m, setup: d.setup ? clamp((u.still || 0) / d.setup) : 1, build: d.replicate && u.bt ? clamp(u.bt / d.replicate.build) : 0,
        reload, k: clamp((u.cd - (d.rate - 0.3)) / 0.3), wind: fighting && u.cd < 0.25 ? 1 - Math.max(0, u.cd) / 0.25 : 0,
        draw: fighting && ranged ? clamp(1 - u.cd / 0.5) * (1 - a.move) : 0 };
    };

    for (const dd of state.dead) {                                        // the fallen
      const d = G.UNITS[dd.k], f = (state.t - dd.t) / 1.5, key = dd.t + ':' + dd.x;
      if (!seenDead.has(key)) {
        seenDead.add(key); puff(dd.x, GY + 4, 7, { color: alpha(shade(tone, 0.8), 0.5), r: 3, grow: 10, life: 0.8, v: 22, spread: d.w });
        if (d.blast || dd.boom) {   // an overloaded core or a kamikaze drone going off
          const ey = dd.boom ? (dd.air ? GY + ALT : GY - 20) : GY - 24;
          puff(dd.x, ey, 14, { color: '#ffd27a', r: 3, life: 0.35, v: 90, add: 1 }); puff(dd.x, ey, 10, { color: 'rgba(120,230,255,.7)', r: 4, grow: 18, life: 0.7, v: 50, add: 1 });
          puff(dd.x, ey, 8, { color: 'rgba(60,55,50,.5)', r: 5, grow: 20, life: 1.6, v: 30 });
        }
      }
      if (dd.boom) continue;   // a kamikaze drone leaves nothing to fall
      if (d.plane) { c.save(); c.translate(dd.x + (dd.p ? -1 : 1) * f * 50, d.hover ? GY + HOVER + f * 60 : GY + ALT + f * f * 150); c.globalAlpha = 1 - f * 0.7; c.scale(dd.p ? -1 : 1, 1); c.rotate(f * 0.9); unit(dd.k, dd.p, state.players[dd.p].civ, STILL); c.restore(); continue; }   // shot down
      c.save(); c.translate(dd.x, GY + 6); c.globalAlpha = 1 - f; c.scale(dd.p ? -1 : 1, 1);
      if (d.look.kind === 'inf') c.rotate(-Math.min(1, f * 4) * 1.5); else c.translate(0, f * 10);
      unit(dd.k, dd.p, state.players[dd.p].civ, STILL);
      c.restore();
    }
    if (seenDead.size > 400) seenDead.clear();

    const layer = u => G.UNITS[u.k].structure ? -1 : G.UNITS[u.k].plane ? 9 : u.id % 3;   // trenches under troops, planes on top
    for (const u of [...state.units].sort((a, b) => layer(a) - layer(b))) {   // back row first
      const d = G.UNITS[u.k], kind = d.look.kind, o = pose(u, d);
      const y = d.hover ? GY + HOVER + Math.sin(now * 1.4 + u.id) * 3 : d.plane ? GY + ALT + Math.sin(now * 1.8 + u.id) * 3 : d.structure ? GY + 6 : GY + 4 + u.id % 3 * 4;
      alive.add(u.id);
      if (d.plane) el(u.x, GY + 8, 16, 2.2, 'rgba(25,12,0,.18)', 0);   // shadow on the ground
      c.save(); c.translate(u.x, y);
      if (!d.plane && !d.structure) el(0, 0, d.w / 2 + 4, 3.6, 'rgba(25,12,0,.3)', 0);
      c.save(); c.scale((u.p ? -1 : 1) * (u.rt ? -1 : 1), 1); unit(u.k, u.p, state.players[u.p].civ, o); c.restore();   // retreating riders face home
      const by = BAR_Y[kind];
      c.fillStyle = INK; c.fillRect(-11, by, 22, 3.6); c.fillStyle = '#e9dfc8'; c.fillRect(-10.2, by + 0.8, 20.4, 2);
      c.fillStyle = TEAM[u.p]; c.fillRect(-10.2, by + 0.8, 20.4 * clamp(u.hp / d.hp), 2);
      if (u.b) pg([-3.6, by - 2, 0, by - 7, 3.6, by - 2], GOLD, 0.7);
      if (d.siege) {   // setting up: a filling ring; once set, stakes driven into the ground and friends can walk past
        const f = clamp((u.still || 0) / d.setup);
        if (f < 1) { el(0, by - 9, 4.6, 4.6, 'rgba(20,12,4,.55)', 0); c.beginPath(); c.arc(0, by - 9, 3.6, -Math.PI / 2, -Math.PI / 2 + f * 6.283); c.strokeStyle = GOLD; c.lineWidth = 1.8; c.stroke(); }
        else for (const sx of [-d.w / 2 - 3, d.w / 2 + 3]) ln([sx, 1, sx + (sx < 0 ? -3 : 3), -7], 1.4, WOOD, 0.7);
      }
      if (u.sick > 0) for (let i = 0; i < 4; i++) { const a = now * 2.6 + i * 1.6 + u.id; el(Math.cos(a) * d.w * 0.5, by * 0.5 + Math.sin(a * 1.3) * 13, 2.6, 2.2, 'rgba(140,190,60,.7)', 0); }
      c.restore();
    }
    if (anim.size > alive.size + 60) for (const id of anim.keys()) if (!alive.has(id)) anim.delete(id);

    for (const u of state.units) {                                        // missiles in flight
      const d = G.UNITS[u.k];
      if (d.range <= G.MELEE) continue;
      if (d.look.weapon === 'icbm') { icbm(u, d); continue; }
      const y = d.hover ? GY + HOVER - 38 : d.plane ? GY + ALT - 4 : GY + BAR_Y[d.look.kind] + 24, x = u.x + (u.p ? -12 : 12), kind = d.look.weapon === 'bazooka' || d.aa && u.ta ? 'rocket' : d.look.weapon, f = (d.rate - u.cd) / (d.siege ? 1.3 : kind === 'ball' ? 0.45 : kind === 'bomb' ? 0.5 : kind === 'rocket' ? 0.7 : kind === 'musket' || kind === 'handgun' || kind === 'beam' ? 0.12 : 0.25);
      const ty = u.ta === 2 ? GY + HOVER - 36 : u.ta ? GY + ALT - 6 : GY - 24;   // aiming up at a plane, or at a hovering unit
      shot(x, y, u.tx, ty, f, kind);
      if (d.volley) shot(x, y, u.tx, ty, f - 0.5, kind);
    }
    state.players.forEach((P, p) => {   // castle towers: arrows, then cannon (Age of Discovery), machine guns (Great War) and missiles at jets (Atomic Age)
      const x = G.BASE_X[p] + (p ? -50 : 50), y = GY - 104, t = 1 - P.cd, ty = P.ta === 2 ? GY + HOVER - 36 : P.ta ? GY + ALT - 6 : GY - 22;
      const kind = P.age >= 9 && P.ta ? 'sam' : P.age >= 7 ? 'tracer' : P.age >= 5 ? 'ball' : 'arrow';
      if (kind === 'tracer') {   // a short burst, with a muzzle flash
        for (let i = 0; i < 3; i++) shot(x, y, P.tx, ty, (t - i * 0.06) / 0.14, kind);
        if (t < 0.18 && Math.floor(t * 40) % 2 === 0) el(x + (p ? -5 : 5), y, 4, 2.6, 'rgba(255,226,150,.9)', 0);
      } else shot(x, y, P.tx, ty, t / (kind === 'ball' ? 0.45 : kind === 'sam' ? 0.6 : 0.25), kind);
      if (P.cd > towerCd[p] + 0.3 && (kind === 'ball' || kind === 'sam')) puff(x, y, kind === 'ball' ? 5 : 3, { color: 'rgba(225,222,214,.55)', r: 4, grow: 12, life: 1.4, v: 10, vx: p ? -8 : 8 });   // cannon smoke, launch smoke
      towerCd[p] = P.cd;
    });
    particles(dt);

    state.players.forEach((P, p) => {   // the cloud rises over the enemy's front line, where the fighting is
      if (!(P.nukeT >= 0) || state.t - P.nukeT >= 10) return;
      const key = p + ':' + P.nukeT, dir = p ? -1 : 1;
      if (!(key in nukeAt)) { const xs = state.units.filter(u => u.p !== p && !G.UNITS[u.k].plane && !G.UNITS[u.k].structure).map(u => u.x * dir); nukeAt[key] = xs.length ? dir * (Math.min(...xs) + 40) : G.BASE_X[1 - p] - dir * 160; }
      mushroom(nukeAt[key], state.t - P.nukeT);
    });
    const flash = Math.max(...state.players.map(P => P.nukeT === P.calT ? 0 : 1.5 - (state.t - P.calT)));     // a calamity was unleashed
    if (flash > 0) { c.fillStyle = `rgba(110,150,40,${flash * 0.22})`; c.fillRect(camX, 0, viewW, H); }
    const white = Math.max(...state.players.map(P => P.nukeT >= 0 ? 1 - (state.t - P.nukeT) / 1.4 : 0));
    if (white > 0) { c.fillStyle = `rgba(255,250,236,${Math.min(1, white) * 0.9})`; c.fillRect(camX, 0, viewW, H); }
    c.restore();
    if (!lowFx) finish(viewW, k);   // the grain-and-vignette overlay is a full-screen blend: skipped when frames run slow
  }

  // a sandbox full-roster "civ" dresses, builds and flies the flag like the age's first civilization
  G.AGES.forEach((a, i) => { CIV['all' + i] = CIV[a.civs[0]]; CASTLE['all' + i] = CASTLE[a.civs[0]]; BANNER['all' + i] = BANNER[a.civs[0]]; });
  return { H, GY, ALT, HOVER, TEAM, BACKDROPS, BAR_Y, frame, portrait };
})();
