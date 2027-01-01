// Match settings and key bindings, kept in localStorage. The option names and defaults follow Ikemen GO's config.ini [Options]
// (Difficulty, Life, Time, GameSpeed, Match.Wins, Match.MaxDrawGames, Team.*, Simul.*, Tag.*, Turns.*) with a page each for VS, Training and Watch.
const KEY = 'mugenweb.settings.v1';

export const MODES = ['vs', 'training', 'watch', 'arcade'];
export const TIMES = [-1, 30, 45, 60, 99, 150, 200, 300, 600, 999];
export const ACTIONS = [['up', 'UP', 1], ['down', 'DOWN', 2], ['left', 'LEFT', 4], ['right', 'RIGHT', 8], ['a', 'A', 16], ['b', 'B', 32], ['c', 'C', 64],
  ['x', 'X', 128], ['y', 'Y', 256], ['z', 'Z', 512], ['start', 'START', 1024], ['tagf', 'TAG FWD', 2048], ['tagb', 'TAG BACK', 4096]];
export const DEFAULT_KEYS = [
  { up: 'w', down: 's', left: 'a', right: 'd', a: 'f', b: 'g', c: 'h', x: 'r', y: 't', z: 'y', start: 'v', tagf: 'b', tagb: 'n' },
  { up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', a: 'j', b: 'k', c: 'l', x: 'u', y: 'i', z: 'o', start: 'enter', tagf: '.', tagb: ',' },
];
// controller layout (standard gamepad button numbers), one map per player; the same for both by default
export const DEFAULT_PAD = { up: 12, down: 13, left: 14, right: 15, a: 2, b: 3, c: 5, x: 0, y: 1, z: 7, start: 9, tagf: 6, tagb: 4 };
const PADNAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'BACK', 'START', 'L3', 'R3', 'D-UP', 'D-DOWN', 'D-LEFT', 'D-RIGHT', 'HOME'];
export const padButtonName = b => (b === undefined || b === null || b < 0 ? '-' : PADNAMES[b] || 'BTN ' + b);
export const DUMMIES = [['stand', 'STANDS'], ['block', 'BLOCKS (STAND)'], ['cblock', 'BLOCKS (CROUCH)'], ['jump', 'JUMPS'], ['crouch', 'CROUCHES'], ['cpu', 'CPU (AI)'], ['human', 'HUMAN (2P)']];

const base = () => ({
  level: 4, life: [100, 100], time: 99, rounds: [2, 2], draws: 1, speed: 0,
  singleVsTeam: 100, lifeShare: false, simulLoseOnKO: true, tagLoseOnKO: false, turnsBase: 0, turnsBonus: 27.5, dizzy: false, guardBreak: false, stunBars: true,
});
export const DEFAULTS = () => ({
  vs: { ...base(), opponent: 'human' },
  training: { ...base(), time: -1, dummy: 'stand', autoRecover: true, infPower: true, damageNumbers: true },
  watch: { ...base(), level2: 4 },
  arcade: base(),
  volume: 60,
  teamMax: 4,          // largest Simul / Turns / Tag team; above 4 is experimental
  res: 0,              // render scale over the 320x240 base: 0 = auto (match the screen), else 3..8
  pads: null,          // controller buttons: null = DEFAULT_PAD for both players, else [P1 map, P2 map] of action -> button number
  keys: null,          // null = the built-in layouts; otherwise [P1 map, P2 map]
});

const clone = o => JSON.parse(JSON.stringify(o));
function merge(dst, src) {
  for (const k of Object.keys(dst)) {
    if (!(k in src) || src[k] === undefined) continue;
    if (dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) merge(dst[k], src[k]);
    else if (Array.isArray(dst[k])) { if (Array.isArray(src[k]) && src[k].length === dst[k].length) dst[k] = src[k].slice(); }
    else if (typeof dst[k] === typeof src[k]) dst[k] = src[k];
  }
  if ('keys' in dst && Array.isArray(src.keys) && src.keys.length === 2) dst.keys = src.keys;
  if ('pads' in dst && Array.isArray(src.pads) && src.pads.length === 2) dst.pads = src.pads;
}

class Settings {
  constructor() {
    this.d = DEFAULTS();
    try { const raw = localStorage.getItem(KEY); if (raw) merge(this.d, JSON.parse(raw)); } catch { /* private mode or corrupt: defaults */ }
    this.listeners = [];
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.d)); } catch { /* storage full or disabled */ } for (const f of this.listeners) f(this); }
  on(f) { this.listeners.push(f); }
  reset(mode) { const f = DEFAULTS(); if (mode === 'volume') { this.d.volume = f.volume; this.d.res = f.res; this.d.teamMax = f.teamMax; } else if (mode === 'keys') this.d.keys = null; else if (mode === 'pads') this.d.pads = null; else this.d[mode] = f[mode]; this.save(); }
  pads() { return this.d.pads ? clone(this.d.pads) : [{ ...DEFAULT_PAD }, { ...DEFAULT_PAD }]; }
  setPad(pl, action, btn) {
    const k = this.pads(); for (const a of Object.keys(k[pl])) if (k[pl][a] === btn) k[pl][a] = k[pl][action];   // like keys: taking a button swaps it with the action that had it
    k[pl][action] = btn; this.d.pads = k; this.save();
  }
  keys() { return this.d.keys || clone(DEFAULT_KEYS); }
  setKey(pl, action, key) {
    const k = this.keys(); for (const a of Object.keys(k[pl])) if (k[pl][a] === key) k[pl][a] = k[pl][action];   // taking a key swaps it with the action that had it
    k[pl][action] = key; this.d.keys = k; this.save();
  }
  // what a match of this kind plays with (consumed by Round, Game and the page's frame loop)
  matchOpts(mode) {
    const s = this.d[mode]; if (!s) return null;
    return { mode, ...clone(s), speedMul: Math.max(0.25, (60 + 5 * s.speed) / 60) };
  }
}
export const settings = new Settings();

// a printable name for a stored key
export function keyName(k) {
  if (!k) return '-';
  const map = { ' ': 'SPACE', arrowup: 'UP', arrowdown: 'DOWN', arrowleft: 'LEFT', arrowright: 'RIGHT', enter: 'ENTER', escape: 'ESC', shift: 'SHIFT', tab: 'TAB', backspace: 'BKSP', control: 'CTRL', alt: 'ALT' };
  return map[k] || k.toUpperCase();
}
