import * as RP from './replay.js';
import * as TR from './training.js';
import { scoreTotal } from './score.js';
import { Game, makeInput } from './game.js';
import { loadCharacter } from './loader.js';
import { readZip } from './zip.js';
import { parseIni, iniGet } from './ini.js';
import { KEY } from './engine.js';
import { Motif } from './motif.js';
import { FrontEnd, validPals } from './frontend.js';
import { cpuInput } from './ai.js';
import { dismissAll } from './minion.js';
import { createTouchUI } from './touch.js';
import { settings, keyName, padButtonName } from './settings.js';
import { createMoveList } from './movelist.js';
import * as store from './store.js';
import { exportGame } from './export.js';
import { RANKS, autoRank, chosenRank, setRank } from './arcade.js';

const $ = id => document.getElementById(id);
const game = new Game($('cv'));
const input = makeInput();
input.setKeys(settings.d.keys); input.setPads(settings.pads());
settings.on(s => { input.setKeys(s.d.keys); input.setPads(s.pads()); input.clearKeys(); });
const cv = $('cv');
let fe = null;
window.game = game;
const packed = window.MUGENWEB_PACK || null;   // set when this is an exported single-file game
let commonText = packed ? packed.common : null;

async function ensureCommon() { if (commonText === null) commonText = await (await fetch('common/common1.cns')).text(); return commonText; }
const dec = b => new TextDecoder('latin1').decode(b);

// ---- "Remember my files" (off unless ticked): everything loaded is noted here, and written to the browser's storage when on
const held = new Map();                       // 'kind:name' -> { kind, name, files } for this visit
let remembering = false, saveNotes = [];
try { remembering = !packed && localStorage.getItem('mugenweb.remember') === 'on'; } catch { /* storage blocked */ }
async function keep(item) {
  try { await store.save(item.kind, item.name, item.files); }
  catch (x) { saveNotes.push('Could not remember ' + item.name + (x && x.name === 'QuotaExceededError' ? ': not enough room in this browser' : ': ' + (x && x.message || x))); console.error(x); }
}
async function remember(kind, name, files) {
  const item = { kind, name, files }; held.set(kind + ':' + name, item);
  if (remembering && !files.stored) await keep(item);   // what was just read back from storage is already there
}

async function addFromFiles(files, slot) {
  const defs = [...files.keys()].filter(k => k.endsWith('.def'));
  let defKey = null;
  for (const k of defs) { if (iniGet(parseIni(dec(await files.get(k)())), 'Files', 'sprite')) { defKey = k; break; } }
  if (!defKey) throw new Error('No character .def found');
  const ch = await loadCharacter(files, defKey, await ensureCommon());
  addToRoster(ch);
  await remember('char', ch.name, files);
  game.opts = null;                      // loading a character by hand: plain match rules
  const p = place(ch, slot);
  $('log').textContent = 'Loaded ' + ch.name + ' (P' + (slot + 1) + ')';
  return p;
}
const roster = [];
function addToRoster(ch) { const i = roster.findIndex(r => r.name === ch.name); if (i >= 0) roster[i] = { name: ch.name, ch }; else roster.push({ name: ch.name, ch }); }
function place(ch, slot, pal) {
  dismissAll(game); game.roster = [];
  if (game.teams) { game.teams = null; game.players = []; }
  const x = game.startX(slot);
  if (game.players[slot]) { game.players[slot] = null; }
  game.players = game.players.filter(Boolean);
  const p = game.addPlayer(ch, x, pal || ch.palDefaults[slot] || 1);
  if (slot === 0 && game.players.length > 1) game.players.reverse(); // keep P1 first
  game.players.forEach((q, i) => { q.side = i; q.facing = game.startPos ? game.startPos[i].facing : (i === 0 ? 1 : -1); q.pos[0] = game.startX(i); });
  if (game.players.length === 2) game.newMatch(); else game.reset();
  return p;
}
// team matches from the screenpack: sel[side] = { mode: 'single'|'simul'|'turns', picks: [{ entry, pal }] }
function startTeams(sel) {
  game.players = [];
  game.setupTeams(sel.map((sd, s) => ({ mode: sd.picks.length > 1 ? sd.mode : 'single', members: sd.picks.map(pk => game.makePlayer(pk.entry.ch, s, pk.pal || 1)) })));
  game.newMatch();
}
window.mugenTeams = startTeams;
window.mugenAdd = addFromFiles;

// ---- loading screen: while anything is being read the game is covered, silent and standing still, and the file-by-file
// messages stay hidden. Only what failed is reported afterwards.
let loading = null;
const nextPaint = () => new Promise(r => { const t = setTimeout(r, 150); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(); })); });   // hidden tabs have no frames
async function withLoading(task) {
  if (loading) return task(loading);
  const L = loading = { total: 0, done: 0, shown: 0, t: 0, since: performance.now() };
  const wasMuted = game.audio.muted; game.audio.setMuted(true); game.audio.stopAllOwners();
  $('log').style.visibility = 'hidden'; touch.closeSheet();
  await nextPaint();
  try { return await task(L); }
  finally {
    const left = 600 - (performance.now() - L.since); if (left > 0) await new Promise(r => setTimeout(r, left));   // no one-frame flash
    game.audio.stopAllOwners(); game.audio.setMuted(wasMuted); $('log').style.visibility = '';
    loading = null; input.clearKeys();
    if (saveNotes.length) { $('log').textContent = [$('log').textContent, ...saveNotes].filter(Boolean).join('\n'); saveNotes = []; }
    if (fe && fe.active) { fe.sync(); if (fe.bgm) fe.bgm.play().catch(() => {}); }
  }
}
// one picked file or folder behind the loading screen; the log only says something if it failed
const loadUI = task => withLoading(async L => {
  L.total++;
  try { await task(); $('log').textContent = ''; } catch (x) { $('log').textContent = 'Error: ' + x.message; console.error(x); }
  L.done++;
});
// drawn in the MUGEN manner: the screenpack's own background and font when one is loaded
function drawLoading() {
  const L = loading, ctx = game.ctx || cv.getContext('2d'), W = 640, H = 480, m = fe && fe.m;
  L.t++;
  L.shown = Math.max(L.shown, Math.min(0.97, L.total ? L.done / L.total : 0), Math.min(0.9, L.shown + (0.9 - L.shown) * 0.006));
  ctx.save(); ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#05061a'; ctx.fillRect(0, 0, W, H);
  if (m) {
    ctx.save(); ctx.scale(W / m.W, H / m.H); m.tickBG(m.titleBG); m.drawBG(ctx, m.titleBG, 0); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#04051a'); g.addColorStop(0.55, '#1a2470'); g.addColorStop(1, '#04051a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(120,150,255,0.08)';
    for (let x = -H + (L.t % 80); x < W; x += 80) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 36, H); ctx.lineTo(x + 36 + H, 0); ctx.lineTo(x + H, 0); ctx.fill(); }
  }
  for (const y of [150, 330]) { ctx.fillStyle = '#d9a521'; ctx.fillRect(0, y, W, 3); ctx.fillStyle = '#fff2b0'; ctx.fillRect(0, y, W, 1); }
  if (m) { ctx.save(); ctx.scale(W / m.W, H / m.H); const f = fe.menu.act; m.font(ctx, [f[0], f[1], 0, ...f.slice(3)], 'NOW LOADING', m.W / 2, m.H * 0.49, m.W / 640 * 1.3, m.H / 480 * 1.3); ctx.restore(); }
  else {
    ctx.font = 'italic 900 46px Impact, "Arial Black", sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    const g = ctx.createLinearGradient(0, 195, 0, 240); g.addColorStop(0, '#fff'); g.addColorStop(0.5, '#ffd84a'); g.addColorStop(1, '#e0601a');
    ctx.lineWidth = 9; ctx.strokeStyle = '#000'; ctx.strokeText('NOW LOADING', W / 2, 236); ctx.fillStyle = g; ctx.fillText('NOW LOADING', W / 2, 236);
  }
  // power-gauge style bar, slanted segments
  const n = 24, x0 = 130, y0 = 272, sw = 380 / n;
  for (let i = 0; i < n; i++) {
    const on = i < L.shown * n, x = x0 + i * sw, glint = on && (L.t / 3 | 0) % n === i;
    ctx.beginPath(); ctx.moveTo(x + 6, y0); ctx.lineTo(x + sw + 3, y0); ctx.lineTo(x + sw - 3, y0 + 18); ctx.lineTo(x, y0 + 18); ctx.closePath();
    ctx.fillStyle = glint ? '#fff' : on ? (i < n * 0.66 ? '#38b6ff' : '#ffd21f') : '#141a33'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
  }
  ctx.restore();
}

function bind(id, slot, zip) {
  $(id).onchange = async e => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    await loadUI(async () => addFromFiles(zip ? await readZip(await files[0].arrayBuffer()) : folderMap(files), slot));
  };
}
async function addLifebar(files) {
  let defKey = null;
  for (const k of [...files.keys()].filter(k => k.endsWith('.def'))) { const t = parseIni(dec(await files.get(k)())); if (t.some(x => x.name.toLowerCase() === 'lifebar')) { defKey = k; break; } }
  if (!defKey) throw new Error('No lifebar fight.def found');
  await game.setLifebar(files, defKey);
  await remember('lifebar', 'lifebar', files);
  $('log').textContent = 'Loaded lifebar ' + defKey;
}
async function addStage(files) {
  let defKey = null;
  for (const k of [...files.keys()].filter(k => k.endsWith('.def'))) { const t = parseIni(dec(await files.get(k)())); if (t.some(x => x.name.toLowerCase() === 'bgdef')) { defKey = k; break; } }
  if (!defKey) throw new Error('No stage .def found');
  $('log').textContent = 'Loading stage...';
  await game.setStage(files, defKey);
  // remember every stage loaded: the screenpack's stage select cycles through this list
  const ent = { name: game.stage.name || defKey.split('/').pop().replace(/\.def$/i, ''), files, defKey };
  const at = stageList.findIndex(x => x.name === ent.name); if (at >= 0) stageList[at] = ent; else stageList.push(ent);
  currentStage = ent;
  await remember('stage', ent.name, files);
  $('log').textContent = 'Loaded stage ' + game.stage.name;
}
const stageList = []; let currentStage = null;
window.mugenStage = addStage;
const folderMap = fl => { const m = new Map(); for (const f of fl) m.set(f.webkitRelativePath.split('/').slice(1).join('/').toLowerCase(), async () => new Uint8Array(await f.arrayBuffer())); return m; };
$('stzip').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await loadUI(async () => addStage(await readZip(await f.arrayBuffer()))); };
$('stdir').onchange = async e => { const m = folderMap(e.target.files); e.target.value = ''; if (m.size) await loadUI(() => addStage(m)); };
$('stclear').onclick = () => { currentStage = null; game.clearStage(); if (game.round) game.round.start(); };
window.mugenLifebar = addLifebar;
$('lbzip').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await loadUI(async () => addLifebar(await readZip(await f.arrayBuffer()))); };
$('lbdir').onchange = async e => { const m = folderMap(e.target.files); e.target.value = ''; if (m.size) await loadUI(() => addLifebar(m)); };
bind('zip1', 0, true); bind('dir1', 0, false); bind('zip2', 1, true); bind('dir2', 1, false);

const touch = createTouchUI({ game, input, $, actions: { pause: () => togglePauseMenu(), back: () => { if (fe && fe.active) fe.esc = true; } } });
let acc = 0, last = performance.now();
// Stage music only plays while a match is actually running: silent in menus, the pause menu, and hidden tabs
function syncStageMusic() {
  const b = game.bgm; if (!b) return;
  const want = !loading && !(fe && fe.active) && !paused && !document.hidden && !(game.opts && game.opts.demo && !game.opts.demo.playbgm);
  if (want && b.paused) b.play().catch(() => {}); else if (!want && !b.paused) b.pause();
}
let errShown = '', skipHeld = 0, demoHeld = 0;
const demoOn = () => !!(game.opts && game.opts.demo) && !(fe && fe.active) && !loading;
function endDemo() {
  if (!game.opts || !game.opts.demo || !fe) return;
  game.opts = null; game.audio.stopFighters(); demoHeld = 0; skipHeld = 0; input.clearKeys();
  fe.endDemo();
}
// keys outside the game's buttons (Esc, Enter) and taps end it too
addEventListener('keydown', e => { if (demoOn() && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopImmediatePropagation(); endDemo(); } }, true);
addEventListener('pointerdown', e => { if (demoOn()) { e.preventDefault(); e.stopPropagation(); endDemo(); } }, true);
function frame(now) {
  acc += Math.min(100, now - last); last = now;
  syncStageMusic();
  if (loading) { acc = 0; if (fe && fe.bgm && !fe.bgm.paused) fe.bgm.pause(); drawLoading(); requestAnimationFrame(frame); return; }
  if (fe && fe.active) {
    playback = null; if (game.opts && game.opts.replay) game.opts = null;
    touch.update({ fe: true, ready: game.players.length >= 2, watch: false, paused: false, ch: null });
    while (acc >= 1000 / 60) { fe.tick(); acc -= 1000 / 60; }
    fe.draw(game.ctx || cv.getContext('2d'), cv.width, cv.height);
    requestAnimationFrame(frame); return;
  }
  // any button on the demo fight goes back to the title (Ikemen demo_mode cancel.key)
  if (game.opts && game.opts.demo) {
    const now = (input.mask(0, false) | input.mask(0, true) | input.mask(1, true)) & ~15;
    if (now & ~demoHeld) { endDemo(); requestAnimationFrame(frame); return; }
    demoHeld = now;
  }
  const mode = $('ai').value, versus = mode === 'human', watch = mode === 'watch', cpu = mode === 'cpu';
  const lvl = parseInt($('ailv').value, 10) || 4;
  const lvl2 = watch && game.opts && game.opts.level2 ? game.opts.level2 : lvl;
  game.aiLevels = [watch ? lvl : 0, watch ? lvl2 : cpu ? lvl : 0];
  const p1 = game.players[0], p2 = game.players[1];
  const coop = !!(game.opts && game.opts.coop && game.teams) && !(touch.enabled() && touch.touchOnly);   // a phone has no second keyboard
  let m = watch ? 0 : input.mask(0, versus || coop);
  const back = p2 && p2.facing === 1 ? 4 : 8;
  touch.update({ fe: !!(fe && fe.active), ready: game.players.length >= 2, tag: game.teams && game.teams[0].mode === 'tag' ? game.teams[0].n : 0, watch, paused: paused || pauseMenu.open, ch: p1 && p1.c });
  pauseTick();
  while (acc >= 1000 / 60) {
    if ((paused && !stepOnce) || touch.isSheetOpen()) { acc = 0; break; }
    stepOnce = false;
    if (playback) {   // a replay feeds the recorded buttons; nobody's controls reach the fight
      const ins = playback.next(game);
      if (!ins) { const off = playback.off, cut = playback.i < playback.rec.len; playback = null;
        if (cut) { game.opts = null; break; }   // restarted from outside: carry on as an ordinary fight
        paused = true; setTimeout(() => { if (game.opts && game.opts.replay && fe && !fe.active) { paused = false; fe.open(); fe.goReplays(); if (off) fe.rp.note = 'THE GAME HAS CHANGED SINCE THIS REPLAY: IT PLAYED DIFFERENTLY'; } }, 1500); break; }
      game.tick(ins); playback.done(game); acc -= 1000 / 60 / game.speed();
      continue;
    }
    if (game.opts && game.opts.replay) break;
    let m2 = 0;
    if (watch) m = p1 ? cpuInput(game, p1, lvl) : 0;
    if (p2 && (cpu || watch)) m2 = cpuInput(game, p2, lvl2);
    if (p2) p2.dummyGuard = false;
    if (p2 && !cpu && !watch && mode === 'stand' && game.opts && game.opts.mode === 'training') { p2.aiGuard = false; m2 = TR.dummyInput(game, p2); }
    else if (p2 && !cpu && !watch) { p2.aiGuard = false; if (mode === 'human') m2 = input.mask(1, true); else if (mode === 'block') { m2 = back; } else if (mode === 'cblock') m2 = back | 2; else if (mode === 'jump') m2 = (game.tickCount % 90 < 5) ? 1 : 0; else if (mode === 'crouch') m2 = 2; }
    const ins = [watch ? m : m | touch.macroTick(), m2];
    for (let i = 2; i < game.players.length; i++) {            // partners: the brain drives them (P2's side only when P2 isn't a training dummy)
      if (game.players[i].minion) continue;
      const q = game.players[i], on = q.side === 0 || mode === 'cpu' || mode === 'watch' || mode === 'human';
      if (coop && q.side === 0 && q.slot === 1) { q.partnerLvl = 0; q.aiGuard = false; ins[i] = input.mask(1, true); continue; }   // the second player
      q.partnerLvl = on ? lvl : 0; ins[i] = on ? cpuInput(game, q, lvl) : 0;
    }
    // skipping intros and win poses: a fresh press of an attack button on any keyboard half, pad or touch button
    const held = (input.mask(0, false) | input.mask(0, true) | input.mask(1, true) | (ins[0] && !watch ? ins[0] : 0)) & 0x3f0;
    if (held & ~skipHeld) game.skipPress = true;
    skipHeld = held;
    if (recording) RP.record(game, recording, ins);
    game.tick(ins); acc -= 1000 / 60 / game.speed();
    if (recording) RP.recorded(game, recording);
    if (game.opts && game.opts.demo && --game.opts.demo.left <= 0) { endDemo(); break; }
  }
  game.render($('dbg').checked); game.drawCover();
  if (pauseMenu.open) pauseDraw(game.ctx);
  else if (paused) { game.ctx.save(); game.ctx.setTransform(1, 0, 0, 1, 0, 0); game.ctx.fillStyle = '#fff'; game.ctx.font = 'bold 28px sans-serif'; game.ctx.fillText('PAUSED', 16, 40); game.ctx.restore(); }
  if (game.logs.length && $('errlog').checked) $('log').textContent = errShown = game.logs.slice(-6).join('\n');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- character ranks (arcade order): Boss characters only meet you at the end of arcade and never come up on Random
let rankBox = null;
function toggleRanks() {
  if (rankBox) { rankBox.remove(); rankBox = null; return; }
  rankBox = document.createElement('div');
  rankBox.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10000;width:min(92vw,380px);max-height:86vh;overflow:auto;box-sizing:border-box;padding:14px;border:1px solid #778;border-radius:12px;background:rgba(10,12,22,0.97);color:#fff;font:16px sans-serif';
  const add = (tag, text, css, parent = rankBox) => { const el = document.createElement(tag); el.textContent = text; el.style.cssText = css; parent.appendChild(el); return el; };
  add('div', 'CHARACTER RANKS', 'text-align:center;font-weight:bold;letter-spacing:2px;margin-bottom:6px');
  add('div', 'Bosses are saved for the end of arcade and are never picked by Random.', 'font-size:13px;opacity:.75;margin-bottom:8px');
  if (!roster.length) add('div', 'Add some characters first.', 'margin:8px 0');
  for (const e of roster) {
    const row = add('label', '', 'display:flex;align-items:center;gap:8px;margin:6px 0');
    add('span', e.name, 'flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', row);
    const sel = add('select', '', 'font:inherit;min-height:36px', row);
    for (const r of [0, 1, 2, 3]) add('option', r ? RANKS[r] : 'AUTO (' + RANKS[autoRank(e.ch)] + ')', '', sel).value = String(r);
    sel.value = String(chosenRank(e.name)); sel.onchange = () => setRank(e.name, +sel.value);
  }
  add('button', 'Done', 'font:inherit;display:block;margin:10px auto 0;padding:8px 24px').onclick = toggleRanks;
  document.body.appendChild(rankBox);
}
$('ranks').onclick = () => { touch.closeSheet(); toggleRanks(); };

$('reset').onclick = () => { if (game.players.length >= 2) { if (game.teams) game.resetTeams(); game.round = null; game.newMatch(); } else game.reset(); };

for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchstart', 'touchend', 'click']) addEventListener(ev, () => { game.audio.unlock(); if (fe && fe.active && fe.bgm && fe.bgm.paused && !loading) fe.bgm.play().catch(() => {}); }, { passive: true, capture: true });
// render resolution: the game draws at 320x240 x k. Auto picks k so the canvas has at least one pixel per screen pixel.
function applyRes() {
  const r = settings.d.res, css = cv.getBoundingClientRect().width || 960;
  let k = r === 0 ? Math.ceil(css * (devicePixelRatio || 1) / 320 - 0.05) : r;
  k = Math.max(3, Math.min(8, k));
  if (cv.width !== 320 * k) { cv.width = 320 * k; cv.height = 240 * k; }
}
applyRes(); let resT = 0;
addEventListener('resize', () => { clearTimeout(resT); resT = setTimeout(applyRes, 150); });
document.addEventListener('fullscreenchange', () => setTimeout(applyRes, 200));
settings.on(applyRes);
// the engine's warnings under the game can be switched off; load messages still show
$('errlog').checked = localStorage.getItem('mugenweb.errorlog') !== 'off';
$('errlog').onchange = e => { try { localStorage.setItem('mugenweb.errorlog', e.target.checked ? 'on' : 'off'); } catch { /* storage blocked */ } if (!e.target.checked && $('log').textContent === errShown) $('log').textContent = ''; };
$('vol').value = String(settings.d.volume); game.audio.setVolume(settings.d.volume / 100);
$('vol').oninput = e => { game.audio.setVolume(e.target.value / 100); settings.d.volume = +e.target.value; settings.save(); };
settings.on(s => { if (+$('vol').value !== s.d.volume) { $('vol').value = String(s.d.volume); game.audio.setVolume(s.d.volume / 100); } });

// bring back what was remembered: characters in the order first added, then stages and lifebar, the screenpack last
async function restoreSaved() {
  let items;
  try { items = packed ? packed.items : await store.all(); } catch (x) { $('log').textContent = 'Could not read your remembered files: ' + (x.message || x); return; }
  if (!items.length) return;
  await withLoading(async L => {
    const fails = [], rank = { char: 0, stage: 1, lifebar: 2, screenpack: 3 }, last = items.filter(i => i.kind === 'stage').sort((a, b) => a.used - b.used).pop();
    if (!packed) items.sort((a, b) => rank[a.kind] - rank[b.kind] || (a === last ? 1 : b === last ? -1 : a.added - b.added));
    L.total += items.length;
    for (const it of items) {
      try {
        if (it.kind === 'char') { await addFromFiles(it.files, dropSlot); dropSlot ^= 1; }
        else if (it.kind === 'stage') await addStage(it.files);
        else if (it.kind === 'lifebar') await addLifebar(it.files);
        else await addMotif(it.files);
      } catch (x) { fails.push(it.name + ': ' + x.message); console.error(x); }
      L.done++;
    }
    $('log').textContent = fails.join('\n');
  });
}
$('remember').checked = remembering;
$('remember').onchange = async e => {
  remembering = e.target.checked;
  try { localStorage.setItem('mugenweb.remember', remembering ? 'on' : 'off'); } catch { /* storage blocked */ }
  if (remembering) {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});   // ask the browser not to clear it on its own
    for (const item of held.values()) await keep(item);
    $('log').textContent = saveNotes.length ? saveNotes.join('\n') : 'Your files will be remembered in this browser.';
    saveNotes = [];
  } else {
    try { await store.clear(); $('log').textContent = 'Saved files removed from this browser.'; } catch (x) { $('log').textContent = 'Could not remove the saved files: ' + (x.message || x); }
  }
};

// Survival (Ikemen system.zss, "Turns/Survival life recovery"): health carries to the next fight, plus the recovery base
// and a bonus for the time left on the clock. Returned as a share of each member's maximum, in pick order.
function survivalCarry(R) {
  const O = game.opts, side = game.teams ? game.teams[0].members : game.players.filter(p => p.side === 0 && !p.minion);
  const left = R.maxTime > 0 ? Math.max(0, R.curTime) / (R.maxTime * 60) : 1, back = (O.turnsBase + O.turnsBonus * left) / 100;
  return side.map(p => Math.min(1, Math.max(0, p.life) / p.consts('data.life')[0] + back));
}

// ---- screenpack (motif): one button, zip or folder, never part of the site
function motifScore(name, text) {
  const t = text.toLowerCase();
  if (!t.includes('[select info]') || !t.includes('[title info]')) return null;
  const lc = /localcoord\s*=\s*(\d+)\s*,\s*(\d+)/.exec(t);
  const w = lc ? +lc[1] : 320, h = lc ? +lc[2] : 240;
  const slots = /(\d+)slots/.exec(name);
  // prefer the 640x480 variant (480p; the canvas is 4:3), then any other 4:3 one, then the one with the fewest slots
  return (w === 640 && h === 480 ? 0 : (w * 3 === h * 4 ? 1 : 2)) * 1e6 + (slots ? +slots[1] : 500);
}
async function addMotif(files) {
  let best = null;
  for (const k of [...files.keys()].filter(k => k.endsWith('.def'))) {
    const sz = await files.get(k)(); if (sz.length > 200000) continue;
    const sc = motifScore(k, dec(sz)); if (sc !== null && (!best || sc < best.sc)) best = { k, sc };
  }
  if (!best) throw new Error('No screenpack (system.def with [Select Info]) found');
  $('log').textContent = 'Loading screenpack...';
  const m = await Motif.load(files, best.k);
  await remember('screenpack', 'screenpack', files);
  game.screenCombo = m.combo || null;
  if (fe) fe.close();
  fe = new FrontEnd(m, game.audio, input, () => roster, async (mode, c1, c2, pal1, pal2, stg, sel) => {
    const okey = mode.arcade ? 'arcade' : mode.key === 'versus' ? 'vs' : mode.key === 'demo' ? 'watch' : mode.key; game.opts = settings.matchOpts(okey);
    if (game.opts && mode.demo) Object.assign(game.opts, { mode: 'demo', demo: { ...mode.demo }, level: 8, level2: 8 });
    if (game.opts && mode.arcade) { game.opts.level = fe.arcadeLevel; game.opts.boss = fe.arc && fe.arc.perk; }
    // survival: single rounds, and your side starts with the health it had left
    // boss rush: the same single rounds and carried health (but you can continue)
    if (game.opts && mode.bossrush) Object.assign(game.opts, { bossrush: true, rounds: [1, 1], draws: 0, carry: fe.arc && fe.arc.carry });
    if (game.opts && mode.timeattack) Object.assign(game.opts, { timeattack: true, base: fe.arc ? fe.arc.ticks : 0, ticks: 0 });
    if (game.opts && mode.arcade) game.opts.score = { base: fe.arc ? fe.arc.score : 0, pts: 0 };
    // co-op: a fallen partner doesn't lose the round
    if (game.opts && mode.coop) Object.assign(game.opts, { coop: true, simulLoseOnKO: false });
    if (game.opts && mode.survival) Object.assign(game.opts, { survival: true, rounds: [1, 1], draws: 0, carry: fe.arc && fe.arc.carry });
    if (game.opts) $('ailv').value = String(game.opts.level);
    if (stg && stg !== currentStage) { try { await game.setStage(stg.files, stg.defKey); currentStage = stg; } catch (x) { console.error(x); } }
    playback = null; recording = null;
    const replayable = !mode.demo && game.opts && game.opts.mode !== 'training' && sel, seed = (Math.random() * 0x7fffffff) | 0;
    if (replayable) RP.prepare(game, seed);
    if (sel && sel.some(sd => sd.picks.length > 1)) startTeams(sel); else { game.players = []; place(c1, 0, pal1); place(c2, 1, pal2); }
    if (replayable) {
      recording = RP.begin(game, { seed, stage: currentStage ? currentStage.name : null, lifebar: !!game.lifebar,
        sel: sel.map(sd => ({ mode: sd.mode, picks: sd.picks.map(pk => ({ name: pk.entry.name, pal: pk.pal })) })) });
      fe.rp.last = recording;
    }
    paused = false; pauseMenu.open = false; game.inputLog = []; if (game.bgm) game.bgm.currentTime = 0;
    $('ai').value = mode.watch ? 'watch' : mode.cpu ? 'cpu' : mode.both ? (touch.enabled() && touch.touchOnly || (game.opts && game.opts.opponent === 'cpu') ? 'cpu' : 'human') : game.opts && game.opts.mode === 'training' ? TR.p2Mode() : 'stand';   // a phone has no second keyboard
    $('log').textContent = mode.title + ': ' + (sel ? sel.map(sd => sd.picks.map(pk => pk.entry.name).join(' + ')).join(' vs ') : c1.name + ' vs ' + c2.name);
  });
  fe.getStages = () => stageList;
  fe.onReplay = playReplay;
  window.frontend = fe;
  game.audio.unlock(); fe.open(); $('menu').hidden = false;
  $('log').textContent = 'Loaded screenpack: ' + m.name + ' (' + m.W + 'x' + m.H + ', ' + best.k.split('/').pop() + ')';
}
window.mugenMotif = addMotif;

// ---- replays
let recording = null, playback = null;
async function playReplay(rec) {
  const back = msg => { $('log').textContent = msg; const screen = fe.rp.last; fe.open(); fe.goReplays(); fe.rp.note = msg.toUpperCase(); fe.rp.last = screen; };
  const missing = rec.sel.flatMap(sd => sd.picks).filter(pk => !roster.find(e => e.name === pk.name)).map(pk => pk.name);
  const stage = rec.stage ? stageList.find(s => s.name === rec.stage) : null;
  if (missing.length) return back('Load ' + missing.join(', ') + ' first');
  if (rec.stage && !stage) return back('Load the stage ' + rec.stage + ' first');
  if (rec.lifebar !== !!game.lifebar) return back(rec.lifebar ? 'Load the lifebar first' : 'This replay was made without a lifebar');
  if (stage && stage !== currentStage) { try { await game.setStage(stage.files, stage.defKey); currentStage = stage; } catch (x) { console.error(x); return back('That stage would not load'); } }
  else if (!stage && currentStage) { currentStage = null; game.clearStage(); }
  const sel = rec.sel.map(sd => ({ mode: sd.mode, picks: sd.picks.map(pk => ({ entry: roster.find(e => e.name === pk.name), pal: pk.pal })) }));
  game.opts = { ...JSON.parse(JSON.stringify(rec.opts)), replay: true };
  recording = null; RP.prepare(game, rec.seed);
  if (sel.some(sd => sd.picks.length > 1)) startTeams(sel); else { game.players = []; place(sel[0].picks[0].entry.ch, 0, sel[0].picks[0].pal); place(sel[1].picks[0].entry.ch, 1, sel[1].picks[0].pal); }
  playback = new RP.Playback(game, rec);
  paused = false; pauseMenu.open = false; if (game.bgm) game.bgm.currentTime = 0;
  $('log').textContent = 'Replay: ' + RP.label(rec);
}
const motifErr = x => { $('log').textContent = 'Error: ' + x.message; console.error(x); };
$('mpbtn').onclick = e => (e.shiftKey || e.altKey ? $('mpdir') : $('mpzip')).click();
$('mpzip').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await loadUI(async () => addMotif(await readZip(await f.arrayBuffer()))); };
$('mpdir').onchange = async e => { const m = folderMap(e.target.files); e.target.value = ''; if (m.size) await loadUI(() => addMotif(m)); };
// ---- drop anything onto the page: the type (screenpack, character, lifebar, stage) is detected from its .def files
async function detect(files) {
  const found = { screenpack: false, lifebar: false, stage: false, chars: [] };
  const seenDirs = new Set();
  for (const k of [...files.keys()].filter(k => k.endsWith('.def'))) {
    const b = await files.get(k)(); if (b.length > 300000) continue;
    const t = parseIni(dec(b)), names = new Set(t.map(x => x.name.toLowerCase()));
    if (names.has('select info') && names.has('title info')) found.screenpack = true;
    else if (names.has('lifebar')) found.lifebar = true;
    else if (names.has('bgdef')) found.stage = true;
    else if (iniGet(t, 'Files', 'sprite')) { const d = k.includes('/') ? k.slice(0, k.lastIndexOf('/') + 1) : ''; if (!seenDirs.has(d)) { seenDirs.add(d); found.chars.push(d); } }
  }
  return found;
}
let dropSlot = 0;
async function loadDropped(files, label, depth = 0) {
  // a folder can also hold zips (e.g. one zip per screenpack / stage / lifebar): open each and treat it as its own item
  const zips = depth === 0 ? [...files.keys()].filter(k => k.endsWith('.zip')) : [];
  const loose = zips.length ? new Map([...files].filter(([k]) => !k.endsWith('.zip'))) : files;
  const f = await detect(loose), done = [], out = [];
  if (f.screenpack) { await addMotif(loose); return [label + ': screenpack']; }
  if (loading) loading.total += f.chars.length + (f.lifebar ? 1 : 0) + (f.stage ? 1 : 0);
  const step = () => { if (loading) loading.done++; };
  // a bundle may hold several characters: load each from its own folder
  for (const d of f.chars) {
    const sub = d ? new Map([...loose].filter(([k]) => k.startsWith(d))) : loose;
    const p = await addFromFiles(sub, dropSlot); done.push(p.c.name); dropSlot ^= 1; step();
  }
  if (f.lifebar) { await addLifebar(loose); done.push('lifebar'); step(); }
  if (f.stage) { await addStage(loose); done.push('stage'); step(); }
  if (done.length) out.push(label + ': ' + done.join(', '));
  for (const z of zips) {
    try { out.push(...await loadDropped(await readZip((await files.get(z)()).slice().buffer), z.split('/').pop(), 1)); }
    catch (x) { /* a zip that is not a mugen asset (movelist, extras...) is skipped */ }
  }
  if (!out.length) throw new Error(label + ': nothing recognised (looking for a screenpack, character, lifebar or stage .def)');
  return out;
}
window.mugenDrop = loadDropped;
async function entryFiles(en) {
  const m = new Map();
  const walk = async (e, path) => {
    if (e.isFile) { const f = await new Promise(r => e.file(r)); m.set((path + e.name).toLowerCase(), async () => new Uint8Array(await f.arrayBuffer())); }
    else { const rd = e.createReader(); let all = []; for (;;) { const bt = await new Promise(r => rd.readEntries(r)); if (!bt.length) break; all = all.concat(bt); } for (const c of all) await walk(c, path + e.name + '/'); }
  };
  await walk(en, ''); return m;
}
const overlay = document.createElement('div');
overlay.style.cssText = 'position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.6);color:#fff;font:600 22px system-ui;z-index:9;pointer-events:none';
overlay.textContent = 'Drop a screenpack, character, lifebar or stage (zip or folder)'; document.body.append(overlay);
let dragN = 0;
addEventListener('dragenter', e => { if ([...(e.dataTransfer.types || [])].includes('Files')) { dragN++; overlay.style.display = 'flex'; } });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; overlay.style.display = 'none'; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragN = 0; overlay.style.display = 'none'; handleTransfer(e.dataTransfer); });
// Copy a file or folder in Finder / Explorer, then paste (Ctrl/Cmd+V) onto the page: same detection as a drop
addEventListener('paste', e => {
  if (/^(input|textarea|select)$/i.test((e.target && e.target.tagName) || '')) return;
  const dt = e.clipboardData; if (!dt || ![...dt.items].some(i => i.kind === 'file')) return;
  e.preventDefault(); handleTransfer(dt);
});
async function handleTransfer(dt) {
  if (packed) return;   // an exported game is what it is
  const fails = []; let entries;
  // collect synchronously (the DataTransfer is only valid during the event)
  try { entries = [...dt.items].filter(i => i.kind === 'file').map(i => ({ en: i.webkitGetAsEntry ? i.webkitGetAsEntry() : null, file: i.getAsFile() })); }
  catch (x) { motifErr(x); return; }
  if (!entries.length) return;
  await withLoading(async L => {
    L.total += entries.length;
    for (const { en, file } of entries) {
      const name = en ? en.name : file && file.name, isDir = en && en.isDirectory;
      try {
        if (isDir) await loadDropped(await entryFiles(en), name);
        else if (/\.zip$/i.test(name || '')) { const f = file || await new Promise(r => en.file(r)); await loadDropped(await readZip(await f.arrayBuffer()), name); }
        else if (/\.(rar|7z|tar|gz)$/i.test(name || '')) fails.push(name + ': browsers cannot open this archive type. Extract it and drop the folder, or re-zip it as .zip');
        else fails.push((name || 'item') + ': not a zip or folder');
      } catch (x) { fails.push(x.message); console.error(x); }
      L.done++;
    }
    $('log').textContent = fails.join('\n');
  });
}
$('menu').onclick = () => { if (fe) { fe.open(); touch.closeSheet(); } };
// "Add zip files": any number of zips; each one is identified (character, lifebar, stage, screenpack) from its .def files
$('addzip').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  await withLoading(async L => {
    const fails = []; L.total += files.length;
    for (const f of files) {
      try { await loadDropped(await readZip(await f.arrayBuffer()), f.name); }
      catch (x) { fails.push(f.name + ': ' + x.message); console.error(x); }
      L.done++;
    }
    $('log').textContent = fails.join('\n');
  });
};
addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.altKey) { e.preventDefault(); toggleFullscreen(); return; }
  if (loading) return;
  if (fe && fe.active) { if (e.key === 'Escape' || e.key === 'Backspace') { fe.esc = true; e.preventDefault(); } return; }
  hotkey(e);
});
cv.addEventListener('pointerdown', e => {
  if (loading || !fe || !fe.active) return;
  const r = cv.getBoundingClientRect(); fe.tap((e.clientX - r.left) / r.width * fe.m.W, (e.clientY - r.top) / r.height * fe.m.H);
});

// Match decided: say so, then go back to the screenpack menu if one is loaded (otherwise "Restart match" starts a new one)
game.onMatchEnd = R => {
  setTimeout(() => { if (R.done) game.audio.stopFighters(); }, 3000);
  const w = R.wins, mw = R.matchWinner();
  if (game.opts && game.opts.replay) return;
  const res = mw < 0 ? 'Match drawn' : game.sideName(mw) + (game.teams && game.teams[mw].n > 1 ? "'s team" : '') + ' wins the match';
  $('log').textContent = res + ' (' + w[0] + '-' + w[1] + ').' + (fe ? '' : ' Press Restart match to play again.');
  if (game.opts && game.opts.demo) { const o = game.opts; setTimeout(() => { if (game.opts === o && R.done) endDemo(); }, 2000); return; }
  if (fe) setTimeout(() => {
    if (!R.done || fe.active) return;
    const mode = game.opts && game.opts.mode, arcade = mode === 'arcade' && fe.arc, carry = arcade && (game.opts.survival || game.opts.bossrush) ? survivalCarry(R) : null, ran = arcade && game.opts.timeattack ? game.opts.ticks : 0, score = arcade && game.opts.score ? scoreTotal(game) : null, then = arcade ? () => fe.arcadeAfter(mw === 0, carry, ran, score) : null, t = mw >= 0 && game.teams ? game.teams[mw] : null;
    const wp = t ? t.members[t.idx] || t.members[0] : game.players.find(q => q.side === mw), chosen = mw >= 0 && fe.c && fe.c[mw] && fe.c[mw].picks[t ? t.idx : 0];   // no fe.c until the select screen has been opened
    const pick = chosen && wp && chosen.entry.ch === wp.c ? chosen : null;
    // a match started without the select screen (files loaded straight in) has no pick: show the winner anyway
    if (mw >= 0 && fe.VC.enabled && wp && mode !== 'training') {
      // VictoryQuote picks a [Quotes] entry; without one (or when it is empty) a random defined quote, else the screenpack's default text
      const Q = (wp.c && wp.c.quotes) || new Map(); let q = wp.winQuote >= 0 ? Q.get(wp.winQuote) || '' : '';
      if (!q && !(wp.winQuote >= 0) && Q.size) q = [...Q.values()][Math.random() * Q.size | 0];
      const entry = pick ? pick.entry : roster.find(e => e.ch === wp.c) || { name: wp.c.name, ch: wp.c };
      fe.openVictory({ entry, pal: pick ? pick.pal : wp.palSel || 1, name: entry.name, quote: q, then });
    } else if (arcade) then(); else fe.open();
  }, 3000);
};

// ---- in-match keys, following Ikemen GO: Esc opens the pause menu (Continue / Reset / Exit), Pause toggles pause,
// ScrollLock steps one frame while paused, F4 restarts the round.
let paused = false, stepOnce = false;
const pauseMenu = { open: false, sel: 0, prev: 0 };
const LVWORD = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT'];
function setAiLevel(d) { const n = Math.max(1, Math.min(8, (parseInt($('ailv').value, 10) || 4) + d)); $('ailv').value = String(n); $('log').textContent = 'AI level ' + n; return n; }
const aiOn = () => ['watch', 'cpu'].includes($('ai').value);
const inTraining = () => !!(game.opts && game.opts.mode === 'training');
const pauseItems = () => game.opts && game.opts.replay ? ['CONTINUE', 'FULLSCREEN'].concat(fe ? ['EXIT TO MENU'] : []) : pauseMenu.sub ? TR.ROWS.map(r => r[1]).concat('BACK')
  : ['CONTINUE', 'MOVE LIST'].concat(inTraining() ? ['TRAINING MENU'] : [], 'RESET MATCH', 'FULLSCREEN', aiOn() && !inTraining() ? ['AI LEVEL ' + LVWORD[parseInt($('ailv').value, 10) || 4]] : [], fe ? ['EXIT TO MENU'] : []);
function trainingChange(i, step) {
  const row = TR.ROWS[i]; if (!row) return;
  if (row[0] === 'level') TR.cfg().level = parseInt($('ailv').value, 10) || 4;   // the page's selector may have moved it
  TR.change(row[0], step);
  if (row[0] === 'level') $('ailv').value = String(TR.cfg().level);
  if (row[0] === 'control') $('ai').value = TR.p2Mode();
}
const closeSub = () => { pauseMenu.sub = false; pauseMenu.sel = pauseItems().indexOf('TRAINING MENU'); };
const isForm = t => t && /^(input|textarea|select|button)$/i.test(t.tagName || '');
// page shortcuts (work anywhere except while typing in a form control): F2 menu, F3 cycle P2 mode, F7/F8 AI level -/+
addEventListener('keydown', e => {
  if (isForm(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'F2' && fe) { fe.open(); e.preventDefault(); }
  else if (e.key === 'F3') { const sel = $('ai'); sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length; $('log').textContent = 'P2: ' + sel.options[sel.selectedIndex].text; e.preventDefault(); }
  else if (e.key === 'F7') { setAiLevel(-1); e.preventDefault(); }
  else if (e.key === 'F8') { setAiLevel(1); e.preventDefault(); }
});
// after using a header control, hand the keyboard back to the game (otherwise arrow keys keep changing the dropdown)
for (const el of document.querySelectorAll('header select')) el.addEventListener('change', () => el.blur());
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('header button'); if (b) b.blur(); });
// the file-picker labels are not focusable by default: let Tab reach them and Enter/Space open the picker
for (const l of document.querySelectorAll('header label.btn')) { l.tabIndex = 0; l.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const i = l.querySelector('input'); if (i) i.click(); } }); }
function hotkey(e) {
  if (!game.players.length) return;
  if (e.key === 'Escape') { togglePauseMenu(); e.preventDefault(); }
  else if (e.key === 'Pause' || e.key === 'p' && e.shiftKey) { paused = !paused; if (!paused) pauseMenu.open = false; e.preventDefault(); }
  else if (e.key === 'ScrollLock' || e.key === ']' && paused) { stepOnce = true; paused = true; e.preventDefault(); }
  else if (e.key === 'F4' && !e.ctrlKey && game.round) { game.round.start(); e.preventDefault(); }
}
// controller: Back/Select = Esc (menu back, or the pause menu in a match); say when one is found
input.onBack(() => { if (loading) return; if (demoOn()) { endDemo(); return; } if (fe && fe.active) fe.esc = true; else togglePauseMenu(); });
addEventListener('gamepadconnected', e => { $('log').textContent = 'Controller connected: ' + (e.gamepad.id || 'gamepad').replace(/\s*\(.*$/, '') + ' (pad ' + (e.gamepad.index + 1) + ' = player ' + (e.gamepad.index === 0 ? '1' : '2') + ')'; });
function togglePauseMenu() { if (!game.players.length) return; if (moves.isOpen()) { moves.close(); return; } if (pauseMenu.open && pauseMenu.sub) { closeSub(); return; } pauseMenu.sub = false; pauseMenu.open = !pauseMenu.open; pauseMenu.sel = 0; pauseMenu.prev = ~0; paused = pauseMenu.open; }
function pauseAct(i) {
  const it = pauseItems()[i] || '';
  if (pauseMenu.sub) { if (it === 'BACK') closeSub(); else trainingChange(i, 1); return; }
  if (it === 'TRAINING MENU') { pauseMenu.sub = true; pauseMenu.sel = 0; return; }
  if (it.startsWith('AI LEVEL')) { const n = parseInt($('ailv').value, 10) || 4; setAiLevel(n >= 8 ? -7 : 1); return; } // stays open: cycles 1-8
  if (it === 'MOVE LIST') { pauseMenu.open = false; pauseMenu.prev = ~0; moves.open(); return; }          // stays paused underneath
  pauseMenu.open = false; paused = false;
  if (it === 'RESET MATCH') { game.round = null; game.newMatch(); }
  else if (it === 'FULLSCREEN') toggleFullscreen();
  else if (it === 'EXIT TO MENU' && fe) { fe.open(); }
}
// the legend under the move list: that player's own keys, or the pad's button names when a controller is connected
function moveKeys(side) {
  const versus = $('ai').value === 'human' || !!(game.opts && game.opts.coop), pl = versus ? side : 0;   // against the CPU or a dummy, the keys are player 1's
  const pad = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(p => p && p.connected)[pl];
  const own = pad ? settings.pads()[pl] : versus || settings.d.keys ? settings.keys()[pl] : { x: 'q', y: 'e', z: 'r', a: 'z', b: 'x', c: 'c' };   // the one-player layout
  return ['x', 'y', 'z', 'a', 'b', 'c'].map(k => [k.toUpperCase(), pad ? 'pad ' + padButtonName(own[k]) : String(keyName(own[k])).toUpperCase()]);
}
const moves = createMoveList({
  fighters: () => (game.teams ? game.teams.flatMap(t => t.members) : game.players.slice()),
  keys: moveKeys,
  done: () => { input.clearKeys(); pauseMenu.open = true; pauseMenu.sel = 1; pauseMenu.prev = ~0; paused = true; },
});
addEventListener('keydown', e => {
  if (!moves.isOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const k = e.key.toLowerCase();
  if (k === 'escape' || k === 'enter' || k === 'backspace') moves.close();
  else if (k === 'arrowup' || k === 'w') moves.scroll(-48);
  else if (k === 'arrowdown' || k === 's') moves.scroll(48);
  else if (k === 'arrowleft' || k === 'a') moves.turn(-1);
  else if (k === 'arrowright' || k === 'd') moves.turn(1);
}, true);
function pauseTick() {
  if (moves.isOpen()) {   // controller: up/down scroll, left/right change fighter, any button goes back
    const m = input.mask(0, true) | input.mask(1, true), e = m & ~pauseMenu.prev; pauseMenu.prev = m;
    if (m & 1) moves.scroll(-6); else if (m & 2) moves.scroll(6);
    else if (e & 4) moves.turn(-1); else if (e & 8) moves.turn(1);
    else if (e & (16 | 32 | 64 | 128 | 256 | 512 | 1024)) moves.close();
    return;
  }
  if (!pauseMenu.open) return;
  const m = input.mask(0, true) | input.mask(1, true), n = pauseItems().length, e = m & ~pauseMenu.prev; pauseMenu.prev = m;
  if (e & 1) pauseMenu.sel = (pauseMenu.sel + n - 1) % n; else if (e & 2) pauseMenu.sel = (pauseMenu.sel + 1) % n;
  else if ((e & 12) && pauseMenu.sub) trainingChange(pauseMenu.sel, e & 4 ? -1 : 1);
  else if ((e & 12) && (pauseItems()[pauseMenu.sel] || '').startsWith('AI LEVEL')) setAiLevel(e & 4 ? -1 : 1);
  else if (e & (16 | 32 | 64 | 128 | 256 | 512 | 1024)) pauseAct(pauseMenu.sel);
}
function pauseDraw(ctx) {
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, cv.width, cv.height);
  const items = pauseItems(), m = fe && fe.m;
  if (pauseMenu.sub) {   // training menu: the choice beside each name
    const k = m ? m.W / 640 : 1, W = m ? m.W : 960, H = m ? m.H : 720;
    ctx.scale(cv.width / W, cv.height / H); ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    const write = (t, x, y, on, size) => { ctx.font = 'bold ' + size + 'px sans-serif'; ctx.lineWidth = size / 5; ctx.strokeStyle = '#000'; ctx.fillStyle = on ? '#fd4' : '#fff'; ctx.strokeText(t, x, y); ctx.fillText(t, x, y); };
    write('TRAINING MENU', W / 2, H * 0.17, false, H / 16);
    items.forEach((t, i) => {
      const y = H * (0.28 + i * 0.07), on = i === pauseMenu.sel, row = TR.ROWS[i];
      if (row) { write(t, W * 0.32, y, on, H / 26); write((on ? '◀ ' : '') + TR.valueName(row[0]) + (on ? ' ▶' : ''), W * 0.69, y, on, H / 26); } else write(t, W / 2, y, on, H / 26);
    });
  } else if (m) {
    ctx.scale(cv.width / m.W, cv.height / m.H);
    const mn = fe.menu; items.forEach((t, i) => m.font(ctx, i === pauseMenu.sel ? mn.act : mn.font, t, m.W / 2, 190 + i * mn.spacing[1]));
    m.font(ctx, mn.font, 'PAUSED', m.W / 2, 140);
  } else {
    ctx.scale(cv.width / 960, cv.height / 720);
    ctx.textAlign = 'center'; ctx.font = 'bold 40px sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText('PAUSED', 480, 250);
    ctx.font = '32px sans-serif'; items.forEach((t, i) => { ctx.fillStyle = i === pauseMenu.sel ? '#fd4' : '#ccc'; ctx.fillText((i === pauseMenu.sel ? '> ' : '') + t, 480, 330 + i * 46); });
  }
  ctx.restore();
}
cv.addEventListener('pointerdown', e => {
  if (!pauseMenu.open || (fe && fe.active)) return;
  const r = cv.getBoundingClientRect(), n = pauseItems().length, py = (e.clientY - r.top) / r.height;
  let i;
  if (pauseMenu.sub) i = Math.round((py - 0.27) / 0.07);
  else if (fe && fe.m) { const sp = fe.menu.spacing[1] || 27, y = py * fe.m.H; i = Math.floor((y - 190 + sp * 0.8) / sp); }   // same layout as pauseDraw (motif units)
  else { const y = py * 720; i = Math.floor((y - 330 + 32) / 46); }                                              // plain layout (canvas px)
  if (i >= 0 && i < n) { pauseMenu.sel = i; if (pauseMenu.sub && TR.ROWS[i] && (e.clientX - r.left) / r.width < 0.5) trainingChange(i, -1); else pauseAct(i); }
  else if (pauseMenu.sub) closeSub(); else { pauseMenu.open = false; paused = false; }
});

// ---- fullscreen (Alt+Enter, the button, or the pause menu). Esc is held back from the browser where the keyboard-lock API allows it.
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    // Safari has no keyboard lock, so real fullscreen always ends on the first Esc: fill the window instead, where Esc stays ours
    if (document.body.classList.contains('fill')) { setFill(false); return; }
    if (!(navigator.keyboard && navigator.keyboard.lock) && !touch.enabled()) { setFill(true); return; }
    await document.documentElement.requestFullscreen();
    if (screen.orientation && screen.orientation.lock && touch.enabled()) screen.orientation.lock('landscape').catch(() => {});
    if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {});
  } catch (x) { $('log').textContent = 'Fullscreen is not available here: ' + x.message; }
}
$('fs').onclick = toggleFullscreen;
if (!document.documentElement.requestFullscreen) $('fs').hidden = true;
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock(); });

// ---- hidden colour menu: the ` key, or five quick taps on the round timer. Changes colours mid-match, no select screen needed.
let colorBox = null, colorWasPaused = false, colorRow = 0, colorTaps = [];
const colorChars = () => (game.teams ? game.teams.flatMap(t => t.members) : game.players.slice());
function setColor(p, step) {
  const v = validPals(p.c), at = v.indexOf(p.palSel || 1);
  p.palSel = v[(Math.max(0, at) + step + v.length) % v.length];
  for (const h of game.helpers) if (h.root === p) h.palSel = p.palSel;
}
function closeColors() { if (!colorBox) return; colorBox.remove(); colorBox = null; paused = colorWasPaused; input.clearKeys(); }
function drawColors() {
  const list = colorChars(); colorRow = Math.min(colorRow, list.length - 1);
  colorBox.textContent = '';
  const add = (tag, text, css, parent = colorBox) => { const el = document.createElement(tag); el.textContent = text; el.style.cssText = css; parent.appendChild(el); return el; };
  const btn = 'font:inherit;min-width:44px;min-height:40px;border:1px solid #667;border-radius:8px;background:#223;color:#fff;cursor:pointer';
  add('div', 'COLOURS', 'text-align:center;font-weight:bold;letter-spacing:2px;margin-bottom:8px');
  list.forEach((p, i) => {
    const row = add('div', '', 'display:flex;align-items:center;gap:8px;margin:6px 0;padding:4px;border-radius:8px;' + (i === colorRow ? 'background:#334' : ''));
    add('span', 'P' + (p.side + 1) + '  ' + p.c.name, 'flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', row);
    const go = d => { colorRow = i; setColor(p, d); drawColors(); };
    add('button', '\u25C0', btn, row).onclick = () => go(-1);
    add('span', (p.palSel || 1) + ' / ' + validPals(p.c).length, 'min-width:52px;text-align:center', row);
    add('button', '\u25B6', btn, row).onclick = () => go(1);
  });
  add('button', 'Done', btn + ';display:block;margin:10px auto 0;padding:0 24px').onclick = closeColors;
}
function toggleColors() {
  if (colorBox) { closeColors(); return; }
  if ((fe && fe.active) || !game.players.length) return;
  colorWasPaused = paused && !pauseMenu.open; pauseMenu.open = false; paused = true;
  colorBox = document.createElement('div');
  colorBox.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10000;width:min(92vw,360px);max-height:90vh;overflow:auto;box-sizing:border-box;padding:14px;border:1px solid #778;border-radius:12px;background:rgba(10,12,22,0.94);color:#fff;font:16px sans-serif;touch-action:manipulation';
  document.body.appendChild(colorBox); drawColors();
}
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const hot = e.code === 'Backquote';
  if (!colorBox) { if (hot && !e.repeat && !/^(input|textarea|select)$/i.test(e.target.tagName || '')) { toggleColors(); e.preventDefault(); e.stopPropagation(); } return; }
  e.preventDefault(); e.stopPropagation();
  const k = e.key.toLowerCase(), list = colorChars();
  if (hot || k === 'escape' || k === 'enter') { closeColors(); return; }
  if (k === 'arrowup' || k === 'w') colorRow = (colorRow + list.length - 1) % list.length;
  else if (k === 'arrowdown' || k === 's') colorRow = (colorRow + 1) % list.length;
  else if (k === 'arrowleft' || k === 'a') setColor(list[colorRow], -1);
  else if (k === 'arrowright' || k === 'd') setColor(list[colorRow], 1);
  drawColors();
}, true);
cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if ((fe && fe.active) || x < 0.42 || x > 0.58 || y > 0.14) return;
  const now = performance.now(); colorTaps = colorTaps.filter(t => now - t < 2000); colorTaps.push(now);
  if (colorTaps.length >= 5) { colorTaps = []; if (!colorBox) toggleColors(); }
});

// ---- the window-filling stand-in for fullscreen: tap Esc = back / pause as usual, hold Esc for a second = leave
document.head.appendChild(document.createElement('style')).textContent =
  'body.fill{background:#000;overflow:hidden}body.fill header,body.fill #log{display:none}body.fill canvas{position:fixed;left:50%;top:50%;margin:0;width:min(100vw,calc(100vh*4/3));transform:translate(-50%,-50%)}';
let escHold = 0;
const escDrop = () => { clearTimeout(escHold); escHold = 0; };
function setFill(on) {
  escDrop(); document.body.classList.toggle('fill', on);
  if (!on) return;
  const tip = document.body.appendChild(document.createElement('div'));
  tip.textContent = 'Hold Esc to leave full screen';
  tip.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:10001;padding:8px 14px;border-radius:8px;background:rgba(0,0,0,0.75);color:#fff;font:14px sans-serif;pointer-events:none';
  setTimeout(() => tip.remove(), 2500);
}
addEventListener('keydown', e => { if (e.key === 'Escape' && !e.repeat && !escHold && document.body.classList.contains('fill')) { e.preventDefault(); escHold = setTimeout(() => setFill(false), 1000); } }, true);
addEventListener('keyup', e => { if (e.key === 'Escape') escDrop(); }, true);
addEventListener('blur', escDrop);

// ---- export: the whole loaded game as one .html file
$('export').onclick = async () => {
  const btn = $('export'); if (btn.disabled) return;
  btn.disabled = true;
  try {
    $('log').textContent = 'Packing the game...';
    const blob = await exportGame(held.values(), currentStage && currentStage.name, (n, total) => { btn.textContent = 'Exporting ' + Math.round(100 * n / total) + '%'; });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mugen-game.html'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    $('log').textContent = 'Saved mugen-game.html (' + Math.round(blob.size / 1048576) + ' MB). It holds other people\'s characters and stages, so keep it to yourself.';
  } catch (x) { $('log').textContent = 'Could not export: ' + x.message; console.error(x); }
  btn.disabled = false; btn.textContent = 'Export game';
};

// ---- an exported game: no page around it, only "press to start" (browsers only allow full screen and sound after a press)
async function startPacked() {
  document.head.appendChild(document.createElement('style')).textContent =
    'body.exported{background:#000;overflow:hidden}body.exported header,body.exported #log,body.exported #tmenu{display:none!important}' +
    'body.exported canvas{position:fixed;left:50%;top:50%;margin:0;width:min(100vw,calc(100vh*4/3));transform:translate(-50%,-50%)}';
  const veil = document.body.appendChild(document.createElement('div'));
  veil.style.cssText = 'position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;text-align:center;background:#000;color:#fff;font:600 24px system-ui;white-space:pre-line';
  veil.textContent = 'Loading...';
  await restoreSaved();
  if (!fe) { veil.textContent = 'The game could not be started.\n' + $('log').textContent; return; }
  veil.textContent = 'Press to start';
  const go = e => {
    e.preventDefault(); e.stopPropagation();
    removeEventListener('keydown', go, true); veil.removeEventListener('pointerup', go);
    veil.remove();
    if (!document.fullscreenElement) toggleFullscreen();
    game.audio.unlock(); input.clearKeys(); fe.open();
  };
  addEventListener('keydown', go, true); veil.addEventListener('pointerup', go);
}

if (packed) startPacked(); else if (remembering) restoreSaved();
