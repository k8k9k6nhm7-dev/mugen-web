import { canRecover } from './engine.js';
// CPU control. Like MUGEN/Ikemen the AI is the character's own code: AILevel > 0 turns on the character's AI states in -1/-3,
// which pick moves directly. Characters with no AI code (e.g. Kung Fu Man) would just stand there, so for those only
// we feed inputs from a small fallback brain. Level 1..8 (Ikemen's difficulty range): higher = faster decisions, better blocks.

const U = 1, D = 2, L = 4, R = 8, BTN = [16, 32, 128, 256]; // a b x y

// Does this character carry its own AI?  Many characters mention AILevel only to switch HUMAN-only things off
// ("!AILevel", "AILevel = 0"), which is not AI code. So we score the controllers that test AILevel *positively*
// (AILevel > 0, >= n, != 0, a bare "AILevel", or a range) and that actually drive the fight: ChangeState / SelfState,
// plus VarSet/Helper/Explod type controllers in the negative (always-run) states. Several of those = real AI.
const AI_NEG = /!\s*ailevel|ailevel\s*(=\s*0\b|<=?\s*0\b)/i;   // the human-only guards
const DRIVERS = new Set(['changestate', 'selfstate']);
export function analyzeAI(ch) {
  if (ch._aiInfo) return ch._aiInfo;
  let score = 0, mentions = 0, inNeg = 0;
  for (const [no, sd] of ch.states) {
    for (const c of sd.controllers || []) {
      const lists = [...(c.triggerAll || []), ...Object.values(c.triggers || {}).flat()];
      const hit = lists.filter(t => /ailevel/i.test(t));
      if (!hit.length) continue;
      mentions++;
      const positive = hit.some(t => !AI_NEG.test(t));
      if (!positive) continue;
      if (DRIVERS.has(c.type)) { score += 2; if (no < 0) inNeg++; }
      else if (no < 0 && /^(varset|varadd|helper|explod|targetstate|posset|velset|ctrlset)$/.test(c.type)) score += 1;
    }
  }
  return (ch._aiInfo = { score, mentions, inNeg, own: score >= 6 && inNeg > 0 });
}
export const hasOwnAI = ch => analyzeAI(ch).own;

// Watchdog: a character whose own AI "works" on paper but just stands around (because it leans on a trigger or
// variable this engine doesn't fill the same way) gets the generic brain for a few seconds, then control goes back.
// Returns true when the brain should drive this player this tick.
export function brainWanted(g, p, lvl) {
  if (!hasOwnAI(p.c)) return true;
  const w = p._wd || (p._wd = { idle: 0, until: 0, last: 0 });
  if (g.tickCount < w.until) return true;
  const e = g.enemyOf(p);
  const rs = g.round && g.round.roundState ? g.round.roundState() : 2;
  if (rs !== 2 || !e || w.last === g.tickCount) return false;
  w.last = g.tickCount;
  const acting = p.moveType === 'A' || p.moveType === 'H' || !p.ctrl || p.stateNo >= 100;   // walking/crouching don't count: the random CPU presses cause those
  if (acting) { w.idle = Math.max(0, w.idle - 4); return false; }
  if (++w.idle > 230 - lvl * 18) { w.idle = 0; w.until = g.tickCount + 150; return true; }
  return false;
}

export const AI_LEVELS = 8;

// ---- fallback brain
// It reads the character's own command list, so it can dash and perform that character's real specials.
// Each command is turned into a list of [token, ticks] steps; F/B are resolved against the opponent when played.
const IGNORE = /^(hold|cpu|start|s$|ai|dummy)/i;
const DIRMAP = { U: U, D: D, B: 'B', F: 'F' };
function dirBits(d) { let m = 0, fb = ''; for (const ch of d) { if (ch === 'U') m |= U; else if (ch === 'D') m |= D; else if (ch === 'B') fb = 'B'; else if (ch === 'F') fb = 'F'; } return [m, fb]; }
export function buildMoves(ch) {
  if (ch._aiMoves) return ch._aiMoves;
  const mv = { specials: [], dash: null, back: null, normals: [] };
  for (const c of ch.cmds || []) {
    const n = c.name;
    if (IGNORE.test(n)) continue;
    const seq = c.seq || [];
    if (!seq.length) continue;
    if (/^(ff|dash|run)$/i.test(n) || (seq.length <= 3 && seq.every(x => x.dir === 8 && !x.btn))) { mv.dash = mv.dash || { name: n, seq }; continue; }
    if (/^(bb)$/i.test(n) || (seq.length <= 3 && seq.every(x => x.dir === 4 && !x.btn))) { mv.back = mv.back || { name: n, seq }; continue; }
    if (seq.length === 1 && seq[0].btn && !seq[0].dir) { if (!seq[0].hold && !seq[0].release && (seq[0].btn & ~(16 | 32 | 64 | 128 | 256 | 512)) === 0) mv.normals.push(seq[0].btn); continue; }
    if (seq.some(x => x.release && !x.dir)) continue;            // release-button tricks: skip
    if (seq.length === 1 && seq[0].dir) continue;                // plain directions
    if (seq.length > 8) continue;
    // anything with a button at the end or a real motion: a special / throw / super
    mv.specials.push({ name: n, seq });
  }
  return (ch._aiMoves = mv);
}
// command symbols -> input steps with direction tokens ('F'/'B' resolved at play time)
export function steps(seq) {
  const out = [];
  for (const x of seq) {
    const [m, fb] = dirBits(['U', 'D', 'B', 'F'].filter(k => x.dir & { U: 1, D: 2, B: 4, F: 8 }[k]).join(''));
    if (x.release) { out.push({ m: 0, fb: '', t: 2, btn: 0 }); continue; }
    out.push({ m, fb, t: x.hold ? Math.max(3, x.holdTime || 3) : 2, btn: x.btn || 0 });
  }
  return out;
}
function play(a, st, toward, away) {
  const raw = s => s.m | (s.fb === 'F' ? toward : s.fb === 'B' ? away : 0) | s.btn;
  a.q = st.map(s => [raw(s), s.t]);
}
function nearestSpecial(mv, dist, rnd) { return mv.specials.length ? mv.specials[Math.floor(rnd() * mv.specials.length)] : null; }

// Ikemen AiInput.update: every CPU player gets random direction and button presses, on top of whatever its own AI code does.
// Holding "back" this way is how a CPU character manages to start and keep a guard.
const JAM_DIRS = [U, U | R, R, D | R, D, D | L, L, U | L];
export function cpuMash(g, p, level) {
  const m = p._jam || (p._jam = { dir: 0, t: [0, 0, 0, 0, 0, 0, 0] });
  if (g.round && g.round.intro > 0) { m.t.fill(0); return 0; }
  const jam = (i, chance, time) => { if (--m.t[i] <= 0) { if (g.rand(chance) === 0) { m.t[i] = 1 + g.rand(time); return true; } m.t[i] = 0; } return false; };
  if (jam(0, 15, 60)) m.dir = g.rand(8);
  const chance = Math.floor((-11.25 * Math.max(1, Math.min(AI_LEVELS, level)) + 165) * 7);
  let mask = m.t[0] > 0 ? JAM_DIRS[m.dir] : 0;
  [16, 32, 64, 128, 256, 512].forEach((bit, k) => { jam(k + 1, chance, 30); if (m.t[k + 1] > 0) mask |= bit; });
  return mask;
}
// the inputs for one CPU player this tick
export const cpuInput = (g, p, level) => (brainWanted(g, p, level) ? brainInput(g, p, level) : cpuMash(g, p, level));

// returns an input mask (raw left/right) for p against its opponent
export function brainInput(g, p, level) {
  const e = g.enemyOf(p); if (!e) return 0;
  const a = p._ai || (p._ai = { t: 0, act: 'idle', q: [], jump: false, crouch: false });
  const mv = buildMoves(p.c), rnd = () => g.rand(1000000) / 1000000;   // the game's own seed, so a replay can follow it
  const dx = e.pos[0] - p.pos[0], dist = Math.abs(dx), toward = dx > 0 ? R : L, away = dx > 0 ? L : R;
  const lv = Math.max(1, Math.min(AI_LEVELS, level));
  if (g.round && g.round.roundState && g.round.roundState() !== 2) { a.q.length = 0; return 0; }
  if (a.q.length) { const s = a.q[0]; if (--s[1] <= 0) a.q.shift(); return s[0]; }
  // recover from a fall now and then (Ikemen's CPU triggers multi-button commands like "recovery" on its own)
  if (p.stateNo === 5050 && canRecover(p) && rnd() < 0.01 * lv) p.cpuPress = (p.c.cmds.find(c => /^recovery/i.test(c.name)) || {}).name;
  if (!p.ctrl) return a.act === 'block' ? away : 0;
  if (--a.t > 0) {
    if (a.act === 'approach') return toward | (a.jump ? U : 0);
    if (a.act === 'run') return toward;
    if (a.act === 'retreat') return away;
    if (a.act === 'block') return away | (a.crouch ? D : 0);
    if (a.act === 'crouch') return D;
    return 0;
  }
  const react = Math.max(3, 18 - lv * 2); a.t = 3 + Math.floor(rnd() * react); a.jump = false; a.crouch = false;
  const threat = e.moveType === 'A' && dist < 140;
  if (threat && rnd() < 0.1 + lv * 0.09) { a.act = 'block'; a.crouch = rnd() < 0.4; a.t = 10; return away | (a.crouch ? D : 0); }
  const aggr = 0.45 + lv * 0.06;                                   // 0.51 .. 0.93
  if (dist > 90) {
    // far away: dash in if the character can, throw a special sometimes, otherwise walk
    if (mv.dash && rnd() < 0.15 + lv * 0.08) { play(a, steps(mv.dash.seq), toward, away); a.q.push([toward, 14]); a.act = 'run'; a.t = 12; return 0; }
    const sp = nearestSpecial(mv, dist, rnd);
    if (sp && rnd() < 0.04 * lv) { play(a, steps(sp.seq), toward, away); a.act = 'idle'; a.t = 8; return 0; }
    a.act = 'approach'; a.jump = rnd() < 0.06; if (a.jump) a.t = 5 + Math.floor(rnd() * 10);
    return toward;
  }
  if (dist > 55 && mv.dash && rnd() < 0.1 + lv * 0.03) { play(a, steps(mv.dash.seq), toward, away); a.q.push([toward, 8]); a.act = 'run'; a.t = 8; return 0; }
  const r = rnd();
  if (r < aggr) {
    const sp = nearestSpecial(mv, dist, rnd);
    if (sp && rnd() < 0.12 + lv * 0.03) { play(a, steps(sp.seq), toward, away); a.act = 'idle'; a.t = 8; return 0; }
    const pool = mv.normals.length ? mv.normals : [16, 32, 128, 256];
    const b = pool[Math.floor(rnd() * pool.length)]; a.act = 'idle'; a.t = 5;
    a.q = rnd() < 0.3 ? [[b | D, 2]] : rnd() < 0.2 ? [[b | toward, 2]] : [[b, 2]];
    if (rnd() < 0.5 * lv / 8) a.q.push([0, 1], [pool[Math.floor(rnd() * pool.length)], 2]);   // follow-up chain
    return 0;
  }
  if (r < aggr + 0.12) { a.act = 'retreat'; a.t = 5 + Math.floor(rnd() * 8); return away; }
  if (r < aggr + 0.2) { a.act = 'crouch'; a.t = 6; return D; }
  a.act = 'approach'; a.t = 4; return toward;
}
