// The OPTIONS page of the title menu: one tab each for VS, Training and Watch (round time, life, rounds, difficulty, team rules ...),
// one for the controls (key remapping) and one for sound. Drawn with the screenpack's own fonts and background.
import { settings, TIMES, ACTIONS, DEFAULT_KEYS, DEFAULT_PAD, keyName, padButtonName } from './settings.js';
import { ROWS, cfg } from './training.js';

const LEVELS = ['1 EASIEST', '2', '3', '4 NORMAL', '5', '6', '7', '8 HARDEST'];
const pct = v => v + '%';

export class OptionsScreen {
  constructor(fe) {
    this.fe = fe; this.tab = 0; this.row = -1; this.scroll = 0; this.cap = null; this.dev = 0; this.msg = ''; this.msgT = 0;
    this.tabs = ['ARCADE', 'VS', 'TRAINING', 'WATCH', 'CONTROLS', 'SOUND'];
    addEventListener('keydown', e => this.onKey(e), true);
  }
  enter() { this.tab = 0; this.row = -1; this.scroll = 0; this.cap = null; }
  // ---- row definitions
  mode(m) {
    const D = settings.d[m], S = settings, save = () => S.save();
    const num = (label, get, set, min, max, step, fmt = String) => ({ t: 'num', label, get, set, min, max, step, fmt });
    const list = (label, get, set, vals) => ({ t: 'list', label, get, set, vals });
    const bool = (label, get, set) => ({ t: 'list', label, get, set, vals: [[false, 'OFF'], [true, 'ON']] });
    const r = [];
    if (m === 'vs') r.push(list('OPPONENT', () => D.opponent, v => { D.opponent = v; }, [['human', '2P HUMAN'], ['cpu', 'CPU']]));
    if (m === 'training') { cfg(); for (const [k, label, choices] of ROWS) if (k !== 'level') r.push(list(label, () => D[k], v => { D[k] = v; }, choices)); }
    if (m === 'watch') { r.push(list('P1 DIFFICULTY', () => D.level, v => { D.level = v; }, LEVELS.map((l, i) => [i + 1, l]))); r.push(list('P2 DIFFICULTY', () => D.level2, v => { D.level2 = v; }, LEVELS.map((l, i) => [i + 1, l]))); }
    else r.push(list(m === 'training' ? 'DUMMY DIFFICULTY' : 'CPU DIFFICULTY', () => D.level, v => { D.level = v; }, LEVELS.map((l, i) => [i + 1, l])));
    r.push(num('P1 LIFE', () => D.life[0], v => { D.life[0] = v; }, 30, 300, 10, pct), num('P2 LIFE', () => D.life[1], v => { D.life[1] = v; }, 30, 300, 10, pct));
    r.push(list('TIME LIMIT', () => D.time, v => { D.time = v; }, TIMES.map(t => [t, t < 0 ? 'NO LIMIT' : String(t)])));
    r.push(num('P1 ROUNDS TO WIN', () => D.rounds[0], v => { D.rounds[0] = v; }, 1, 5, 1), num('P2 ROUNDS TO WIN', () => D.rounds[1], v => { D.rounds[1] = v; }, 1, 5, 1));
    r.push(list('MAX DRAW GAMES', () => D.draws, v => { D.draws = v; }, [[-1, 'INFINITE'], [0, '0'], [1, '1'], [2, '2'], [3, '3'], [5, '5']]));
    r.push(num('GAME SPEED', () => D.speed, v => { D.speed = v; }, -9, 9, 1, v => (v > 0 ? '+' : '') + v + '  (' + (60 + 5 * v) + ' FPS)'));
    r.push(bool('DIZZY', () => D.dizzy, v => { D.dizzy = v; }), bool('GUARD BREAK', () => D.guardBreak, v => { D.guardBreak = v; }), bool('DIZZY / GUARD BARS', () => D.stunBars, v => { D.stunBars = v; }));
    if (m === 'training') r.push(bool('AUTO LIFE RECOVERY', () => D.autoRecover, v => { D.autoRecover = v; }), bool('INFINITE POWER', () => D.infPower, v => { D.infPower = v; }), bool('DAMAGE NUMBERS', () => D.damageNumbers, v => { D.damageNumbers = v; }));
    r.push(num('1 VS TEAM LIFE', () => D.singleVsTeam, v => { D.singleVsTeam = v; }, 50, 300, 10, pct));
    r.push(num('MAX TEAM SIZE (OVER 4 = EXPERIMENTAL)', () => settings.d.teamMax, v => { settings.d.teamMax = v; }, 4, 8, 1));
    r.push(bool('TEAM LIFE SHARE', () => D.lifeShare, v => { D.lifeShare = v; }));
    r.push(bool('SIMUL: KO ENDS ROUND', () => D.simulLoseOnKO, v => { D.simulLoseOnKO = v; }), bool('TAG: KO ENDS ROUND', () => D.tagLoseOnKO, v => { D.tagLoseOnKO = v; }));
    r.push(num('TURNS RECOVERY BASE', () => D.turnsBase, v => { D.turnsBase = v; }, 0, 100, 5, pct), num('TURNS RECOVERY BONUS', () => D.turnsBonus, v => { D.turnsBonus = v; }, 0, 100, 2.5, pct));
    r.push({ t: 'action', label: 'RESET THIS PAGE', run: () => { S.reset(m); this.say('DEFAULTS RESTORED'); } });
    r.forEach(x => { x.save = save; });
    return r;
  }
  rows() {
    const k = this.tab;
    if (k < 4) return this.mode(['arcade', 'vs', 'training', 'watch'][k]);
    if (k === 5) return [
      { t: 'num', label: 'MASTER VOLUME', get: () => settings.d.volume, set: v => { settings.d.volume = v; }, min: 0, max: 100, step: 5, fmt: pct, save: () => settings.save() },
      { t: 'num', label: 'RENDER QUALITY', get: () => settings.d.res, set: v => { settings.d.res = v; }, min: 0, max: 8, step: 1, fmt: v => v === 0 ? 'AUTO' : v < 3 ? '3X  960x720' : v + 'X  ' + v * 320 + 'x' + v * 240, save: () => settings.save() },
      { t: 'action', label: 'RESET ALL SETTINGS', run: () => { for (const m of ['arcade', 'vs', 'training', 'watch', 'volume', 'keys', 'pads']) settings.reset(m); this.say('ALL SETTINGS RESTORED'); } },
    ];
    const r = [{ t: 'list', label: 'DEVICE', get: () => this.dev, set: v => { this.dev = v; this.row = 0; this.scroll = 0; }, vals: [[0, 'KEYBOARD'], [1, 'CONTROLLER']], save: () => {} }];
    if (this.dev === 1) {
      const n = this.fe.input.padCount ? this.fe.input.padCount() : 0;
      r.push({ t: 'info', label: n ? 'CONTROLLERS FOUND: ' + n + '  (PAD 1 = P1, PAD 2 = P2)' : 'NO CONTROLLER FOUND - PRESS A BUTTON ON IT' });
      for (const pl of [0, 1]) {
        for (const [a, name] of ACTIONS) r.push({ t: 'pad', label: 'P' + (pl + 1) + ' ' + name, pl, act: a });
        r.push({ t: 'action', label: 'RESET P' + (pl + 1) + ' BUTTONS', run: () => { const kk = settings.pads(); kk[pl] = { ...DEFAULT_PAD }; settings.d.pads = kk; settings.save(); this.say('P' + (pl + 1) + ' BUTTONS RESTORED'); } });
      }
      return r;
    }
    for (const pl of [0, 1]) {
      for (const [a, name] of ACTIONS) r.push({ t: 'key', label: 'P' + (pl + 1) + ' ' + name, pl, act: a });
      r.push({ t: 'action', label: 'RESET P' + (pl + 1) + ' KEYS', run: () => { const kk = settings.keys(); kk[pl] = { ...DEFAULT_KEYS[pl] }; settings.d.keys = kk; settings.save(); this.say('P' + (pl + 1) + ' KEYS RESTORED'); } });
    }
    return r;
  }
  say(t) { this.msg = t; this.msgT = 120; }
  // ---- values
  valueText(r) {
    if (r.t === 'num') return r.fmt(r.get());
    if (r.t === 'list') { const e = r.vals.find(v => v[0] === r.get()); return e ? e[1] : String(r.get()); }
    if (r.t === 'pad') return this.cap && this.cap.pad && this.cap.pl === r.pl && this.cap.act === r.act ? 'PRESS A BUTTON...' : padButtonName(settings.pads()[r.pl][r.act]);
    if (r.t === 'key') return this.cap && this.cap.pl === r.pl && this.cap.act === r.act ? 'PRESS A KEY...' : keyName(settings.keys()[r.pl][r.act]);
    return '';
  }
  change(r, d) {
    if (r.t === 'num') { const v = Math.max(r.min, Math.min(r.max, Math.round((r.get() + d * r.step) * 100) / 100)); if (v === r.get()) return false; r.set(v); r.save(); return true; }
    if (r.t === 'list') { const i = r.vals.findIndex(v => v[0] === r.get()), j = (i + d + r.vals.length) % r.vals.length; r.set(r.vals[j][0]); r.save(); return true; }
    return false;
  }
  activate(r) {
    if (r.t === 'action') { r.run(); this.fe.snd(this.fe.menu.done); }
    else if (r.t === 'key') { this.cap = { pl: r.pl, act: r.act }; this.fe.snd(this.fe.menu.move); }
    else if (r.t === 'pad') { this.cap = { pl: r.pl, act: r.act, pad: true, down: this.padDown() }; this.fe.snd(this.fe.menu.move); }
    else if (r.t === 'list' || r.t === 'num') { if (this.change(r, 1)) this.fe.snd(this.fe.menu.move); }
  }
  onKey(e) {
    if (!this.cap || !this.fe.active || this.fe.state !== 'options') return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (this.cap.pad) { if (e.key === 'Escape') this.cap = null; return; }   // waiting for a controller button: keys only cancel
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    if (e.key === 'Escape') { this.cap = null; return; }
    settings.setKey(this.cap.pl, this.cap.act, e.key.toLowerCase()); this.cap = null; this.fe.snd(this.fe.menu.done);
  }
  // buttons currently held on any connected controller (BACK is the menu key and is never bound)
  padDown() { const s = new Set(); try { for (const p of navigator.getGamepads ? navigator.getGamepads() : []) if (p && p.connected) p.buttons.forEach((b, i) => { if (b && (b.pressed || b.value > 0.5) && i !== 8) s.add(i); }); } catch {} return s; }
  back() { if (this.cap) { this.cap = null; return true; } settings.save(); return false; }
  // ---- per tick
  tick() {
    const fe = this.fe, e = fe.edge(2, fe.input.mask(0, true) | fe.input.mask(1, true));
    if (this.msgT > 0) this.msgT--;
    if (this.cap && this.cap.pad) {   // bind the first button pressed after the capture started
      const now = this.padDown(); for (const b of now) if (!this.cap.down.has(b)) { settings.setPad(this.cap.pl, this.cap.act, b); this.cap = null; fe.snd(fe.menu.done); return; }
      this.cap.down = now; return;
    }
    if (fe.fadeDir > 0 || this.cap) return;
    const rows = this.rows();
    if (e & 1) { this.row = Math.max(-1, this.row - 1); fe.snd(fe.menu.move); }
    else if (e & 2) { this.row = Math.min(rows.length - 1, this.row + 1); fe.snd(fe.menu.move); }
    else if (e & (4 | 8)) {
      const d = e & 8 ? 1 : -1;
      if (this.row < 0) { this.tab = (this.tab + d + this.tabs.length) % this.tabs.length; this.scroll = 0; fe.snd(fe.menu.move); }
      else if (this.change(rows[this.row], d)) fe.snd(fe.menu.move);
    } else if (e & (16 | 32 | 64 | 128 | 256 | 512 | 1024) && this.row >= 0) this.activate(rows[this.row]);
    const vis = this.visible(); if (this.row >= 0) { if (this.row < this.scroll) this.scroll = this.row; if (this.row >= this.scroll + vis) this.scroll = this.row - vis + 1; }
  }
  visible() { return 11; }
  // ---- taps (phones)
  tap(x, y) {
    const m = this.fe.m, W = m.W, rows = this.rows(), fe = this.fe;
    if (this.cap) { this.cap = null; return; }
    if (y < 112) {
      if (y >= 70 && y <= 100) { const w = (W - 40) / this.tabs.length, i = Math.floor((x - 20) / w); if (i >= 0 && i < this.tabs.length) { this.tab = i; this.row = -1; this.scroll = 0; fe.snd(fe.menu.move); } }
      return;
    }
    const i = this.scroll + Math.floor((y - 116) / 26); if (i < 0 || i >= rows.length || i >= this.scroll + this.visible()) return;
    const r = rows[i];
    if (this.row !== i) { this.row = i; fe.snd(fe.menu.move); return; }   // the first tap selects the row, the next ones change it
    if (r.t === 'action' || r.t === 'key' || r.t === 'pad') { this.activate(r); return; }
    if (x > W / 2 - 40) { if (this.change(r, x > W / 2 + 130 ? 1 : -1)) fe.snd(fe.menu.move); }
  }
  // ---- drawing
  draw(ctx) {
    const fe = this.fe, m = fe.m, W = m.W, tm = fe.S.tm && fe.S.tm[0], f = tm ? tm.font : fe.menu.font, act = tm ? tm.act : fe.menu.act, ttl = tm ? tm.selfT.font : fe.menu.act;
    const L = (spec, al) => [spec[0], spec[1], al, ...spec.slice(3)], T = (spec, al, text, x, y, k) => m.font(ctx, L(spec, al), text, x, y, k, k);
    m.drawBG(ctx, m.titleBG, 0);
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.68)'; ctx.fillRect(24, 62, W - 48, 360); ctx.restore();
    T(ttl, 0, 'OPTIONS', W / 2, 52, 0.9);
    // tabs
    const tw = (W - 40) / this.tabs.length;
    this.tabs.forEach((t, i) => { const on = i === this.tab, hot = on && this.row < 0; T(hot ? act : on ? ttl : f, 0, t, 20 + tw * (i + 0.5), 92, 0.55); if (on) { ctx.save(); ctx.fillStyle = hot ? '#ffd24a' : '#9a8'; ctx.fillRect(20 + tw * i + 8, 98, tw - 16, 2); ctx.restore(); } });
    const rows = this.rows(), vis = this.visible();
    for (let k = 0; k < vis; k++) {
      const i = this.scroll + k, r = rows[i]; if (!r) break;
      const y = 134 + k * 26, sel = i === this.row;
      if (sel) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.14 + 0.06 * Math.sin(fe.t / 6); ctx.fillStyle = '#fff'; ctx.fillRect(34, y - 19, W - 68, 24); ctx.restore(); }
      T(sel ? act : f, 1, r.label, 50, y, 0.62);
      if (r.t !== 'action' && r.t !== 'info') { const v = this.valueText(r), arrows = sel && r.t !== 'key' && r.t !== 'pad'; T(sel ? act : f, -1, arrows ? '< ' + v + ' >' : v, W - 50, y, 0.62); }
    }
    if (this.scroll > 0) T(f, 0, '^', W / 2, 118, 0.6);
    if (this.scroll + vis < rows.length) T(f, 0, 'v', W / 2, 134 + vis * 26 - 6, 0.6);
    const hint = this.cap ? (this.cap.pad ? 'PRESS THE NEW BUTTON   ESC = CANCEL' : 'PRESS THE NEW KEY   ESC = CANCEL') : document.body.classList.contains('touch') ? 'TAP A TAB OR ROW   TAP < > TO CHANGE   BACK = EXIT' : 'UP/DOWN = ROW   LEFT/RIGHT = CHANGE   ESC = BACK';
    T(f, 0, this.msgT > 0 ? this.msg : hint, W / 2, 452, 0.5);
    m.drawBG(ctx, m.titleBG, 1);
  }
}
