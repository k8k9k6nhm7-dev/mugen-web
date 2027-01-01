// Training menu, with Ikemen GO's choices (menu.lua / training.zss): dummy control, AI level, stance, guarding, fall
// recovery, distance and button jam; plus an input history for player 1. The choices live in settings.d.training.
import { settings } from './settings.js';
import { canRecover } from './engine.js';

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, String(n)]);
export const ROWS = [
  ['control', 'DUMMY CONTROL', [['coop', 'COOPERATIVE'], ['ai', 'AI'], ['manual', 'MANUAL']]],
  ['level', 'AI LEVEL', LEVELS],
  ['stance', 'DUMMY MODE', [['stand', 'STAND'], ['crouch', 'CROUCH'], ['jump', 'JUMP'], ['wjump', 'W JUMP']]],
  ['guard', 'GUARD MODE', [['none', 'NONE'], ['auto', 'AUTO'], ['all', 'ALL'], ['random', 'RANDOM']]],
  ['recovery', 'FALL RECOVERY', [['none', 'NONE'], ['ground', 'GROUND'], ['air', 'AIR'], ['random', 'RANDOM']]],
  ['distance', 'DISTANCE', [['any', 'ANY'], ['close', 'CLOSE'], ['medium', 'MEDIUM'], ['far', 'FAR']]],
  ['jam', 'BUTTON JAM', [['none', 'NONE'], [16, 'A'], [32, 'B'], [64, 'C'], [128, 'X'], [256, 'Y'], [512, 'Z'], [1024, 'START']]],
  ['inputs', 'INPUT DISPLAY', [[true, 'ON'], [false, 'OFF']]],
];
// fills in anything not chosen yet, starting from the older single "dummy" setting
export function cfg() {
  const T = settings.d.training;
  if (T.control === undefined) {
    const d = T.dummy || 'stand';
    Object.assign(T, { control: d === 'cpu' ? 'ai' : d === 'human' ? 'manual' : 'coop', stance: d === 'jump' ? 'jump' : d === 'crouch' || d === 'cblock' ? 'crouch' : 'stand', guard: d === 'block' || d === 'cblock' ? 'all' : 'none' });
  }
  for (const [k, , list] of ROWS) if (T[k] === undefined) T[k] = k === 'level' ? 4 : k === 'inputs' ? true : list[0][0];
  return T;
}
export const valueName = k => { const v = cfg()[k], list = ROWS.find(r => r[0] === k)[2]; return (list.find(o => o[0] === v) || list[0])[1]; };
export function change(k, step) {
  const T = cfg(), list = ROWS.find(r => r[0] === k)[2], i = list.findIndex(o => o[0] === T[k]);
  T[k] = list[(i + step + list.length) % list.length][0]; settings.save();
}
// what the page's P2 selector should say
export const p2Mode = () => ({ ai: 'cpu', manual: 'human' }[cfg().control] || 'stand');

// ---- the cooperative dummy, one call per game tick: returns the buttons it holds
export function dummyInput(g, p) {
  const T = cfg(), R = g.round, s = p.training || (p.training = { guard: 0, air: 0 });
  p.dummyGuard = false;
  if (!R || R.roundState() !== 2) return 0;
  if (p.moveType === 'H' || p.stateNo === 5120) s.guard = 15; else if (s.guard > 0) s.guard--;
  p.dummyGuard = T.guard === 'all' || (T.guard === 'auto' && s.guard > 0) || (T.guard === 'random' && Math.random() < 0.5);
  if (T.recovery !== 'none' && p.moveType === 'H' && p.stateType === 'A' && canRecover(p)) {
    const low = p.vel[1] > 0 && p.pos[1] >= p.consts('movement.air.gethit.groundrecover.ground.threshold')[0];
    if ((T.recovery === 'ground' && low) || (T.recovery === 'air' && !low) || (T.recovery === 'random' && Math.random() < 0.1)) p.cpuPress = 'recovery';
  }
  const jam = T.jam !== 'none' && g.tickCount % 4 < 2 ? T.jam : 0;
  const q = g.enemyOf(p), fwd = p.facing === 1 ? 8 : 4, back = p.facing === 1 ? 4 : 8;
  if (T.distance !== 'any' && q) {
    const dx = (q.pos[0] - p.pos[0]) * p.facing, dist = dx >= 0 ? dx - p.widthFront() - q.widthFront() : dx + p.widthBack() + q.widthBack();
    const room = g.edgeDist(p, false) - p.widthBack() > 10;
    let dir = 0;
    if (T.distance === 'close') dir = dist > 10 ? fwd : 0;
    else if (T.distance === 'medium') dir = dist > 130 ? fwd : dist < 80 && room ? back : 0;
    else dir = dist < 260 && room ? back : 0;
    if (dir) return dir | jam;
  }
  if (T.stance === 'crouch') return 2 | jam;
  if (T.stance === 'jump') return 1 | jam;
  if (T.stance === 'wjump') {
    if (p.stateType !== 'A') { s.air = 0; return 1 | jam; }
    if (p.vel[1] > -1 && s.air < 2) { s.air++; return (s.air > 1 ? 1 : 0) | jam; }   // let go for a tick, then up again near the top
  }
  return jam;
}

// ---- input history: newest first, with how many ticks each was held
export function recordInput(g) {
  const p = g.players[0]; if (!p) return;
  const m = p.input & 0x7ff, log = g.inputLog || (g.inputLog = []);
  if (log[0] && log[0].m === m) { if (log[0].n < 999) log[0].n++; return; }
  log.unshift({ m, n: 1 }); if (log.length > 14) log.pop();
}
const ARROWS = { 0: '·', 1: '↑', 2: '↓', 4: '←', 8: '→', 5: '↖', 9: '↗', 6: '↙', 10: '↘' };
const BUTTONS = [[128, 'x'], [256, 'y'], [512, 'z'], [16, 'a'], [32, 'b'], [64, 'c'], [1024, 's']];
export function drawInputs(g, ctx) {
  const o = g.opts; if (!o || o.mode !== 'training' || !cfg().inputs || !g.inputLog) return;
  const h = ctx.canvas.height, px = Math.round(h / 36);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.font = 'bold ' + px + 'px ui-monospace, monospace'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.lineWidth = px / 4; ctx.strokeStyle = '#000';
  const top = h * 0.27, write = (t, x, y, c) => { ctx.strokeText(t, x, y); ctx.fillStyle = c; ctx.fillText(t, x, y); };
  g.inputLog.forEach((e, i) => {
    const y = top + i * px * 1.15;
    write(String(e.n).padStart(3, ' '), px * 0.5, y, '#aaa');
    write(ARROWS[e.m & 15] || '·', px * 3, y, '#fff');
    write(BUTTONS.filter(b => e.m & b[0]).map(b => b[1]).join(' '), px * 4.4, y, '#ffd21f');
  });
  ctx.restore();
}
