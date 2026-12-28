// Touch controls. Everything here is built from the loaded content:
//  - the buttons that appear are the ones the current character's command list actually uses (KFM: X Y A B; others: all six),
//    plus chord buttons for simultaneous presses (A+B...) and a list of the character's special moves that performs the
//    motion for you (quarter-circles, charges, supers), because motions are hard to draw on glass;
//  - in the screenpack menus a menu pad (direction, A-Z, Start, Back) appears instead;
//  - with nothing loaded a "tap to add characters" prompt shows; when AI plays both sides only the pause/menu buttons remain.
// Direction pad and buttons are multi-touch (pointer events): hold a direction and slide across buttons freely.
import { buildMoves, steps } from './ai.js';

const KEYS = { a: 16, b: 32, c: 64, x: 128, y: 256, z: 512, s: 1024 };
const FACE = 0x3f0;                      // a b c x y z
const IGN = /^(hold|cpu|ai|dummy)/i;
const SKEY = 'mugenweb.touch';
const ARROW = { 1: '↑', 2: '↓', 4: '←', 8: '→', 9: '↗', 10: '↘', 5: '↖', 6: '↙' };
const LET = b => Object.entries(KEYS).filter(([, v]) => v & b && v !== 1024).map(([k]) => k.toUpperCase()).join('+');

// Command names the character's states actually test (command = "x"). A command file defines a command for every button
// whether or not any move uses it, so only the referenced ones decide what is shown.
function referenced(ch) {
  if (ch._tref) return ch._tref;
  const names = new Set(), re = /command\s*(?:=|!=)\s*"([^"]+)"/gi;
  const scan = t => { re.lastIndex = 0; let m; while ((m = re.exec(t))) names.add(m[1].toLowerCase()); };
  for (const sd of ch.states.values()) for (const c of sd.controllers || []) {
    for (const t of c.triggerAll || []) scan(t);
    for (const l of Object.values(c.triggers || {})) for (const t of l) scan(t);
  }
  return (ch._tref = names);
}
// what the character's commands use: buttons, chords, and a list of performable moves
function profile(ch) {
  if (ch._tp) return ch._tp;
  const ref = referenced(ch), all = ref.size < 3;                  // a character that tests almost nothing: trust its command file
  const used = c => !/^(cpu|ai|dummy)/i.test(c.name) && (all || ref.has(c.name.toLowerCase()));
  let btn = 0; const chords = new Map();
  for (const c of ch.cmds || []) {
    if (!used(c)) continue;
    for (const s of c.seq) {
      const b = s.btn & FACE; if (!b) continue;
      btn |= b;
      if ((b & (b - 1)) && !s.release && !s.hold) chords.set(b, (chords.get(b) || 0) + 1);
    }
  }
  const mv = buildMoves(ch), seen = new Set(), moves = [];
  for (const m of mv.specials) {
    const summon = m.name === 'mugenweb.summon';   // read by the engine, not by the character's states
    if (!all && !summon && !ref.has(m.name.toLowerCase())) continue;
    const note = m.seq.map(x => {
      if (x.release && !x.dir && !x.btn) return '';
      const d = ARROW[x.dir & 15] || (x.dir ? '+' : ''), b = LET(x.btn);
      return (x.release ? '~' : '') + (x.hold ? '⏺' : '') + d + b;
    }).filter(Boolean).join(' ');
    if (!note || seen.has(note)) continue; seen.add(note);
    moves[summon ? 'unshift' : 'push']({ name: summon ? 'Summon captive' : m.name.replace(/[_\-]+/g, ' ').slice(0, 22), note: summon ? note + ' (1 bar)' : note, seq: m.seq });
    if (moves.length >= 40) break;
  }
  return (ch._tp = { btn: btn || FACE, chords: [...chords].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]), moves });
}

export function createTouchUI(api) {
  const { game, input, $ } = api;
  const root = $('tui');
  let S = { mode: 'auto', size: 1, opacity: 70, lefty: false, haptics: true, moves: true };
  try { Object.assign(S, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch { /* corrupt settings: use defaults */ }
  const save = () => { try { localStorage.setItem(SKEY, JSON.stringify(S)); } catch { /* storage blocked */ } };
  const coarse = matchMedia('(pointer:coarse)').matches || /[?&]touch=1/.test(location.search);
  const touchOnly = matchMedia('(hover:none)').matches && matchMedia('(pointer:coarse)').matches;
  const enabled = () => S.mode === 'on' || (S.mode === 'auto' && coarse);
  const B = document.body;

  // ---- DOM
  root.innerHTML = `
    <button class="tfab" id="tmenu" type="button" aria-label="Menu">☰</button>
    <button class="tfab" id="tpause" type="button" aria-label="Pause">❚❚</button>
    <button class="tfab" id="tback" type="button">‹ Back</button>
    <div class="tpad">
      <div class="tdpad" id="tdpad"><i class="u">▲</i><i class="d">▼</i><i class="l">◀</i><i class="r">▶</i><div class="tknob"></div></div>
      <div class="tright"><div class="tsys"></div><div class="tchords"></div><div class="tbtns"></div></div>
    </div>
    <div class="tmoves" id="tmoves"></div>
    <div class="tempty"><div>No characters loaded yet</div><button type="button" id="tadd">Add characters</button></div>`;
  const el = { menu: $('tmenu'), pause: $('tpause'), back: $('tback'), dpad: $('tdpad'), knob: root.querySelector('.tknob'), btns: root.querySelector('.tbtns'), chords: root.querySelector('.tchords'), sys: root.querySelector('.tsys'), moves: $('tmoves') };
  const arrows = { u: root.querySelector('.tdpad .u'), d: root.querySelector('.tdpad .d'), l: root.querySelector('.tdpad .l'), r: root.querySelector('.tdpad .r') };

  // ---- held state -> input bits (union of every finger)
  const ptr = new Map();                    // pointerId -> { kind: 'dpad' | 'btn', el }
  let dirBits = 0, applied = new Set();
  const buzz = () => { if (S.haptics && navigator.vibrate) { try { navigator.vibrate(7); } catch { /* unsupported */ } } };
  function sync() {
    const want = new Set();
    for (let b = 1; b <= 8; b <<= 1) if (dirBits & b) want.add(b);
    for (const p of ptr.values()) if (p.kind === 'btn' && p.el) for (const b of p.bits) want.add(b);
    for (const b of applied) if (!want.has(b)) input.touch(b, false);
    for (const b of want) if (!applied.has(b)) input.touch(b, true);
    applied = want;
    for (const e of root.querySelectorAll('.tb')) e.classList.toggle('dn', [...ptr.values()].some(p => p.el === e));
    arrows.u.classList.toggle('on', !!(dirBits & 1)); arrows.d.classList.toggle('on', !!(dirBits & 2)); arrows.l.classList.toggle('on', !!(dirBits & 4)); arrows.r.classList.toggle('on', !!(dirBits & 8));
  }
  function releaseAll() { ptr.clear(); dirBits = 0; el.knob.style.transform = ''; sync(); }

  // direction from the finger position: 8-way, cardinals get the wider sectors (a crouch must not turn into a down-forward)
  function setDir(x, y) {
    const r = el.dpad.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = x - cx, dy = y - cy; const len = Math.hypot(dx, dy), R = r.width / 2;
    const dead = R * 0.2;
    if (len > R * 0.95) { dx *= R * 0.95 / len; dy *= R * 0.95 / len; }
    el.knob.style.transform = `translate(${dx * 0.55}px,${dy * 0.55}px)`;
    let m = 0;
    if (len >= dead) {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ay > ax * 0.5 && ax > ay * 0.5) { m = (dx > 0 ? 8 : 4) | (dy > 0 ? 2 : 1); }   // diagonal: between about 27 and 63 degrees
      else if (ax > ay) m = dx > 0 ? 8 : 4; else m = dy > 0 ? 2 : 1;
    }
    if (m !== dirBits) { if (m && !dirBits) buzz(); dirBits = m; sync(); }
  }
  const under = (x, y) => { const e = document.elementFromPoint(x, y); return e && e.closest ? e.closest('.tb') : null; };
  const press = (p, e) => { p.el = e; p.bits = e ? e.dataset.bits.split(',').map(Number) : []; };

  el.dpad.addEventListener('pointerdown', e => {
    if ([...ptr.values()].some(p => p.kind === 'dpad')) return;
    e.preventDefault(); try { el.dpad.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    ptr.set(e.pointerId, { kind: 'dpad' }); setDir(e.clientX, e.clientY);
  });
  root.addEventListener('pointerdown', e => {
    const b = e.target.closest && e.target.closest('.tb'); if (!b) return;
    e.preventDefault(); const p = { kind: 'btn', el: null, bits: [] }; press(p, b); ptr.set(e.pointerId, p); buzz(); sync();
    if (b.dataset.act) { b.dispatchEvent(new CustomEvent('tact', { bubbles: true })); }
  });
  addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    if (p.kind === 'dpad') { e.preventDefault(); setDir(e.clientX, e.clientY); }
    else { const b = under(e.clientX, e.clientY); if (b !== p.el) { press(p, b); if (b) buzz(); sync(); } }
  }, { passive: false });
  const up = e => { const p = ptr.get(e.pointerId); if (!p) return; ptr.delete(e.pointerId); if (p.kind === 'dpad') { dirBits = 0; el.knob.style.transform = ''; } sync(); };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  addEventListener('blur', releaseAll); document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  for (const t of ['contextmenu', 'gesturestart', 'dblclick']) addEventListener(t, e => { if (enabled()) e.preventDefault(); });
  addEventListener('touchmove', e => { if (enabled() && !e.target.closest('header,.tmoves,.movelist')) e.preventDefault(); }, { passive: false });

  // ---- adaptive button set
  let shownKey = '';
  const mkBtn = (label, bits, cls = '', extra = {}) => { const b = document.createElement('div'); b.className = 'tb ' + cls; b.textContent = label; b.dataset.bits = bits.join(','); Object.assign(b.dataset, extra); b.setAttribute('role', 'button'); return b; };
  function buildPad(kind, ch, tag) {
    el.btns.textContent = ''; el.chords.textContent = ''; el.sys.textContent = '';
    let mask = FACE, chords = [], pf = null;
    if (kind === 'match' && ch) { pf = profile(ch); mask = pf.btn; chords = pf.chords; }
    const present = ['x', 'y', 'z', 'a', 'b', 'c'].filter(k => mask & KEYS[k]);
    // columns: a/x = 1, b/y = 2, c/z = 3, with unused columns squeezed out
    const col = k => 'abc'.includes(k) ? 'abc'.indexOf(k) : 'xyz'.indexOf(k);
    const cols = [...new Set(present.map(col))].sort(), top = present.some(k => 'xyz'.includes(k));
    el.btns.style.gridTemplateColumns = `repeat(${cols.length},auto)`;
    root.style.setProperty('--bs', present.length <= 3 ? 1.5 : present.length <= 4 ? 1.4 : 1.25);
    for (const k of present) {
      const b = mkBtn(k.toUpperCase(), [KEYS[k]]);
      const row = 'xyz'.includes(k) ? 1 : (top ? 2 : 1);
      b.style.gridColumn = cols.indexOf(col(k)) + 1; b.style.gridRow = row;
      el.btns.append(b);
    }
    for (const c of chords) el.chords.append(mkBtn(LET(c), [16, 32, 64, 128, 256, 512].filter(v => c & v), 'chord'));
    if (kind === 'menu') {
      el.sys.append(mkBtn('START', [KEYS.s], 'wide'));
    }
    if (kind === 'match' && tag) { if (tag > 2) el.sys.append(mkBtn('\u25C2 TAG', [4096], 'wide')); el.sys.append(mkBtn(tag > 2 ? 'TAG \u25B8' : 'TAG', [2048], 'wide')); }
    if (kind === 'match' && pf && S.moves && pf.moves.length) {
      const mb = mkBtn('MOVES', [], 'wide mv', { act: 'moves' }); el.sys.append(mb);
    }
    fillMoves(kind === 'match' && pf ? pf.moves : []);
  }
  // ---- special-move list: tap a move and the engine performs the whole input
  let queue = [];
  function fillMoves(list) {
    el.moves.textContent = '';
    if (!list.length) { root.classList.remove('mvopen'); return; }
    const hd = document.createElement('div'); hd.className = 'hd'; hd.innerHTML = '<span>Special moves (tap to perform)</span>'; const x = document.createElement('button'); x.type = 'button'; x.textContent = 'Close'; x.style.minHeight = '34px'; x.onclick = () => root.classList.remove('mvopen'); hd.append(x); el.moves.append(hd);
    for (const m of list) {
      const b = document.createElement('button'); b.type = 'button'; b.innerHTML = '<span></span><small></small>'; b.firstChild.textContent = m.name; b.lastChild.textContent = m.note;
      b.onclick = () => { perform(m); root.classList.remove('mvopen'); buzz(); };
      el.moves.append(b);
    }
  }
  function perform(m) {
    const p = game.players[0]; if (!p) return;
    const toward = p.facing === 1 ? 8 : 4, away = p.facing === 1 ? 4 : 8;
    queue = steps(m.seq).map(s => [s.m | (s.fb === 'F' ? toward : s.fb === 'B' ? away : 0) | s.btn, s.t]);
  }
  // called once per game tick (inside the fixed-step loop): the scripted part of the input
  function macroTick() { if (!queue.length) return 0; const s = queue[0]; if (--s[1] <= 0) queue.shift(); return s[0]; }
  root.addEventListener('tact', e => { if (e.target.dataset.act === 'moves') root.classList.toggle('mvopen'); });

  // ---- sheet / buttons
  const sheet = v => { B.classList.toggle('sheet', v); if (v) { releaseAll(); root.classList.remove('mvopen'); } };
  $('tmenu').onclick = () => sheet(!B.classList.contains('sheet'));
  $('sheetclose').onclick = () => sheet(false);
  $('tadd').onclick = () => sheet(true);
  $('tpause').onclick = () => api.actions.pause();
  $('tback').onclick = () => api.actions.back();

  // ---- settings
  const apply = () => {
    const on = enabled();
    B.classList.toggle('touch', on);
    root.classList.toggle('lefty', S.lefty);
    root.style.setProperty('--ts', S.size); root.style.setProperty('--to', S.opacity / 100);
    if (!on) { releaseAll(); sheet(false); }
    // a pure touch device has no second keyboard: two-player human mode is not offered
    const hv = document.querySelector('#ai option[value=human]'); if (hv) hv.hidden = on && touchOnly;
  };
  const bindSet = (id, key, kind) => {
    const e = $(id); if (!e) return;
    if (kind === 'check') { e.checked = !!S[key]; e.onchange = () => { S[key] = e.checked; save(); apply(); shownKey = ''; }; }
    else { e.value = String(S[key]); e.oninput = e.onchange = () => { S[key] = kind === 'num' ? parseFloat(e.value) : e.value; save(); apply(); }; }
  };
  bindSet('tsize', 'size', 'num'); bindSet('topac', 'opacity', 'num'); bindSet('tlefty', 'lefty', 'check'); bindSet('thaptic', 'haptics', 'check'); bindSet('tmoveopt', 'moves', 'check'); bindSet('tmode', 'mode', 'str');
  addEventListener('keydown', e => { if (e.key === 'F9') { e.preventDefault(); S.mode = enabled() ? 'off' : 'on'; $('tmode').value = S.mode; save(); apply(); } });
  const land = () => B.classList.toggle('landscape', innerWidth > innerHeight);
  addEventListener('resize', land); addEventListener('orientationchange', land); land();
  matchMedia('(pointer:coarse)').addEventListener && matchMedia('(pointer:coarse)').addEventListener('change', apply);
  apply();

  // log lines show as a short toast on touch (the log box is hidden otherwise)
  const logEl = $('log'); let lastLog = '', toastT = 0;
  new MutationObserver(() => {
    const t = logEl.textContent; if (!enabled() || !t || t === lastLog) return; lastLog = t;
    B.classList.add('toast'); clearTimeout(toastT); toastT = setTimeout(() => B.classList.remove('toast'), 4200);
  }).observe(logEl, { childList: true, characterData: true, subtree: true });

  // ---- per-frame: decide what is on screen
  let autoOpened = false;
  function update(st) {
    if (!enabled()) return;
    const kind = st.fe ? 'menu' : st.ready ? 'match' : 'none';
    const sheetOpen = B.classList.contains('sheet');
    if (kind === 'none' && !autoOpened && !sheetOpen) { autoOpened = true; sheet(true); }
    const padOn = !sheetOpen && ((kind === 'menu') || (kind === 'match' && !st.watch && !st.paused));
    const key = kind + ':' + (kind === 'match' && st.ch ? (st.ch.name || '') + ':' + (st.ch.cmds ? st.ch.cmds.length : 0) : '') + ':' + S.moves + ':' + (st.tag ? 'tag' : '');
    if (key !== shownKey) { shownKey = key; releaseAll(); buildPad(kind, st.ch, st.tag); }
    if (!padOn && ptr.size) releaseAll();
    root.classList.toggle('none', kind === 'none' && !sheetOpen);
    root.classList.toggle('menu', kind === 'menu');
    root.classList.toggle('match', kind === 'match');
    root.classList.toggle('pad', padOn);
    if (!padOn) root.classList.remove('mvopen');
  }
  return { update, macroTick, enabled, touchOnly, closeSheet: () => sheet(false), openSheet: () => sheet(true), isSheetOpen: () => B.classList.contains('sheet') };
}
