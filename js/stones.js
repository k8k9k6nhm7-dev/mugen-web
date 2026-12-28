// Infinity stones (extensions of this game). `[Data] mugenweb.stones = N` draws the stones held in var(N) over the fighter's
// head; a `Null` with `mugenweb.snap = 1` turns half of the opposing side to dust (or halves a lone opponent's life).
import { disintegrate } from './dust.js';

const COLOURS = ['#b45cff', '#3d8bff', '#ff3b3b', '#ff9a2e', '#ffe14a', '#3dff7a'];   // Power, Space, Reality, Soul, Mind, Time

// `[Data] mugenweb.dampen = K`: the harder a single blow, the more of it is shaved off. damage d becomes d / (1 + d / K),
// so a jab barely changes, a blow of K is halved, and nothing ever takes more than K at once.
export function dampen(p, dmg) {
  const k = (p.c.consts['data.mugenweb.dampen'] || [])[0];
  return k > 0 && dmg > 0 ? Math.max(1, Math.round(dmg / (1 + dmg / k))) : dmg;
}

export function snap(p) {
  const g = p.g, side = (p.root || p).side;
  const all = g.teams ? g.teams[side ^ 1].members : g.players.filter(q => q.side !== side);
  const foes = all.filter(q => q.life > 0 && !q.minion);
  if (!foes.length) return;
  if (foes.length === 1) { const v = foes[0]; v.life = Math.max(1, Math.ceil(v.life / 2)); v.lastHurt = g.tickCount; v.palfx = { t: 0, time: 50, add: [-120, -120, -120], mul: [256, 256, 256], sinadd: [0, 0, 0], sinaddP: 0, sinmul: [0, 0, 0], sinmulP: 0, sincolor: 0, sincolorP: 0, sinhue: 0, sinhueP: 0, sinscroll: 0, sinscrollP: 0, scroll: 0, color: 0.1, invertall: 0, invb: 0, hue: 0 }; return; }
  for (let i = foes.length - 1; i > 0; i--) { const j = g.rand(i + 1); [foes[i], foes[j]] = [foes[j], foes[i]]; }
  for (const v of foes.slice(0, Math.ceil(foes.length / 2))) {
    v.life = 0; v.snapped = true; v.lastAttacker = p.root || p; v.stateOwner = null; v.boundTo = null; v.hitdef = null;
    if (g.players.includes(v)) disintegrate(v);
  }
}

export function drawStones(game, ctx) {
  for (const p of game.players) {
    const at = (p.c.consts['data.mugenweb.stones'] || [])[0];   // only characters that declare it
    if (!(at >= 0) || p.life <= 0 || p.minion) continue;
    const n = Math.min(6, p.vars[at] || 0), x0 = p.pos[0] - 22, y = Math.min(0, p.pos[1]) - 148;
    for (let i = 0; i < 6; i++) {
      const x = x0 + i * 9, on = i < n, r = on ? 3.4 + Math.sin(game.tickCount / 9 + i) * 0.4 : 2.4;
      ctx.save();
      if (on) { ctx.shadowColor = COLOURS[i]; ctx.shadowBlur = 8; }
      ctx.fillStyle = on ? COLOURS[i] : 'rgba(0,0,0,0.45)'; ctx.strokeStyle = on ? '#fff' : COLOURS[i]; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.8, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.8, y); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }
}
