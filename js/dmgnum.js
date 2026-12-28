// Training damage numbers: every drop in a fighter's life floats up over them, and the hits taken without recovering
// are added up into a combo total. It watches the life bar itself, so throws, projectiles and custom states all count.
export function trackDamage(game, p) {
  const s = p.dmgSeen || (p.dmgSeen = { life: p.life, open: false, total: 0, hits: 0, at: -999, n: 0 });
  const lost = s.life - p.life, now = game.tickCount;
  if (lost > 0 && !p.minion) {
    if (!s.open) { s.total = 0; s.hits = 0; }
    s.open = true; s.total += Math.round(lost); s.hits++; s.at = now;
    (game.dmgNums || (game.dmgNums = [])).push({ v: Math.round(lost), x: p.pos[0] + [0, 14, -14][s.n++ % 3], y: Math.min(0, p.pos[1]) - 95, t: now });
  } else if (p.moveType !== 'H') s.open = false;   // back on their feet: the next hit starts a new total
  s.life = p.life;
}

const SHOW = 50, KEEP = 110;   // ticks a single number floats; ticks the total stays after the last hit
export function drawDamage(game, ctx) {
  if (!game.opts || game.opts.mode !== 'training' || !game.opts.damageNumbers) return;
  const now = game.tickCount;
  game.dmgNums = (game.dmgNums || []).filter(d => now >= d.t && now - d.t < SHOW);
  ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#000';
  const write = (text, x, y, size, colour) => { ctx.font = `italic 900 ${size}px Impact, "Arial Black", sans-serif`; ctx.lineWidth = size / 4;
    const m = ctx.getTransform(), half = (ctx.measureText(text).width / 2 + 3) * m.a;   // keep the whole line on screen
    x = (Math.max(half, Math.min(ctx.canvas.width - half, m.a * x + m.e)) - m.e) / m.a;
    ctx.strokeText(text, x, y); ctx.fillStyle = colour; ctx.fillText(text, x, y); };
  for (const d of game.dmgNums) {
    const age = now - d.t;
    ctx.globalAlpha = Math.min(1, (SHOW - age) / 15);
    write(String(d.v), d.x, d.y - age * 0.5, age < 6 ? 17 : 13, '#fff');
  }
  ctx.globalAlpha = 1;
  for (const p of game.players) {
    const s = p.dmgSeen; if (!s || s.hits < 2 || now - s.at >= KEEP || now < s.at) continue;
    write(`${s.total}  (${s.hits} HITS)`, p.pos[0], Math.min(0, p.pos[1]) - 130, 12, '#ffd21f');
  }
  ctx.restore();
}
