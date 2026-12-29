// Score for the single-player ladders, with the points Ikemen GO's score.zss gives: damage, first attack, counter,
// combos, and on winning a round the health and time left, perfect, and finishing with a special or a super.
// game.opts.score = { base, pts } is set up by play.js; without it nothing here does anything.
const round100 = v => Math.round(v / 100) * 100;
const COMBO = [0, 0, 300, 500, 1000, 1200, 1500, 2000, 2300, 2600, 3000, 3300, 3600, 4000, 4500];
export const comboPoints = n => (n < 2 ? 0 : n < 15 ? COMBO[n] : Math.min(10000, 5000 + (n - 15) * 1000));
// round time left, as a percentage of the whole clock -> multiplier on the health bonus
export const timeMul = r => (r > 90 ? 5 : r > 85 ? 4 : r > 80 ? 2.5 : r > 70 ? 2 : r > 60 ? 1.5 : 1);
export const scoreTotal = g => (g.opts && g.opts.score ? g.opts.score.base + g.opts.score.pts : 0);

// one landed (not guarded) hit; countered = the victim was attacking when it landed
export function scoreHit(g, attacker, victim, attr, dmg, countered) {
  const S = g.opts && g.opts.score; if (!S) return;
  const first = !S.first; S.first = true;
  if (attacker.side !== 0 || victim.side === 0) return;
  S.lastAttr = attr || '';
  S.pts += round100(dmg * ({ H: 10, S: 9, N: 8 }[S.lastAttr[0]] || 8)) + (first ? 1500 : 0) + (countered ? 100 : 0);
}

export function tickScore(g) {
  const S = g.opts && g.opts.score, R = g.round; if (!S || !R) return;
  // a combo pays out when it ends
  for (const p of g.players) {
    if (p.side === 0 || p.minion) continue;
    const n = p.comboCount || 0, was = p.scoreCombo || 0;
    if (n < was) S.pts += comboPoints(was);
    p.scoreCombo = n;
  }
  if (R.finish === null) { if (S.ended) { S.ended = false; S.first = false; } return; }
  if (S.ended) return;
  S.ended = true;
  for (const p of g.players) if (p.side !== 0 && !p.minion) { S.pts += comboPoints(p.scoreCombo || 0); p.scoreCombo = 0; p.comboCount = 0; }
  if (R.winTeam !== 0) return;
  const mine = g.teams ? g.teams[0].members : g.players.filter(p => p.side === 0 && !p.minion);
  const mul = R.maxTime > 0 ? timeMul(100 * Math.max(0, R.curTime) / (R.maxTime * 60)) : 1;
  for (const p of mine) if (p.life > 0) S.pts += round100(p.life / p.lifeMax / mine.length * 10000 * mul);
  if (R.winType[0] === 'perfect') S.pts += 15000;
  if (R.finish === 'KO' && S.lastAttr) S.pts += S.lastAttr[0] === 'H' ? 10000 : S.lastAttr[0] === 'S' ? 3000 : 0;
}

export function drawScore(g, ctx) {
  const o = g.opts; if (!o || !o.score || !g.round) return;
  const h = ctx.canvas.height, px = Math.round(h / 24);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.font = 'italic 900 ' + px + 'px Impact, "Arial Black", sans-serif'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.lineWidth = px / 4; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
  const t = 'SCORE ' + String(scoreTotal(g)).padStart(6, '0'); ctx.strokeText(t, px * 0.6, h - px * 0.7); ctx.fillText(t, px * 0.6, h - px * 0.7);
  ctx.restore();
}
