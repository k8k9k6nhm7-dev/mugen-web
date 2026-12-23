// Disintegration finisher. A hit marked `mugenweb.disintegrate = 1` (an extension of this game, not a MUGEN parameter) that
// knocks someone out sets victim.dust: the body flashes white-hot and chars while it is still flying, then freezes and
// crumbles from the top down into ash and embers. It stays gone until the next round.
const CHAR_AT = 30;      // ticks of burning before the body breaks up
const CRUMBLE = 55;      // ticks for the break-up to travel from head to feet
const LIFE = 70;         // ticks a loose particle lasts

export function disintegrate(victim) { if (!victim.isHelper && !victim.dust) victim.dust = { t: 0, parts: null }; }

export function tickDust(game) {
  for (const p of game.players) {
    const d = p.dust; if (!d) continue;
    if (p.life > 0) { p.dust = null; continue; }
    if (++d.t === CHAR_AT) d.parts = crumble(game, p);
  }
}

// break the frame on screen into particles, in world coordinates
function crumble(game, p) {
  const f = p.curFrame(); if (!f) return [];
  const ao = game.sprOwner(p), sp = ao.c.sff.sprites.get(f.group + ',' + f.number); if (!sp || !sp.w) return [];
  const img = game.sprImage(ao, sp), W = img.width, H = img.height;
  const data = img.getContext('2d').getImageData(0, 0, W, H).data;
  let opaque = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 40) opaque++;
  const step = Math.max(2, Math.ceil(Math.sqrt(opaque / 2400)));
  const L = ao.c.ls || 1, fl = f.flip.includes('H') ? -1 : 1, fv = f.flip.includes('V') ? -1 : 1;
  const kx = p.facing * fl * ao.consts('size.xscale')[0] * L, ky = fv * ao.consts('size.yscale')[0] * L, out = [];
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const i = (Math.min(H - 1, y + (step >> 1)) * W + Math.min(W - 1, x + (step >> 1))) * 4; if (data[i + 3] <= 40) continue;
    const lum = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) | 0, ember = Math.random() < 0.14;
    const v = 34 + (lum >> 2);
    out.push({
      x: p.pos[0] + kx * (-sp.ox + f.x + x), y: p.pos[1] + ky * (-sp.oy + f.y + y), w: Math.abs(kx) * step + 0.3, h: Math.abs(ky) * step + 0.3,
      c: ember ? (Math.random() < 0.5 ? '#ffb53a' : '#ff6a1f') : 'rgb(' + (v + 6) + ',' + v + ',' + (v - 4) + ')', ember,
      at: (y / H) * CRUMBLE + Math.random() * 14, vx: (Math.random() - 0.35) * 0.9 * (p.facing > 0 ? -1 : 1), vy: -0.15 - Math.random() * 0.7, ph: Math.random() * 6.3,
    });
  }
  return out;
}

// draw the victim instead of the normal sprite; returns false once the caller has nothing more to draw for him
export function drawDust(game, ctx, p, drawBody) {
  const d = p.dust;
  if (!d.parts) {                     // still whole: white flash, then charring over the sprite
    drawBody();
    const heat = d.t < 6 ? '#ffffff' : d.t < 14 ? '#ffd27a' : d.t < 20 ? '#e0521a' : '#1b1613';
    drawBody(heat, d.t < 6 ? 0.95 : d.t < 14 ? 0.8 : Math.min(0.92, d.t / CHAR_AT));
    return;
  }
  const t = d.t - CHAR_AT;
  if (t > CRUMBLE + 14 + LIFE) return;
  ctx.save();
  for (const q of d.parts) {
    const a = t - q.at;
    if (a <= 0) { ctx.globalAlpha = 1; ctx.fillStyle = q.c; ctx.fillRect(q.x, q.y, q.w, q.h); continue; }
    if (a >= LIFE) continue;
    const k = a / LIFE, x = q.x + q.vx * a + Math.sin(a / 9 + q.ph) * 2.5 * k, y = q.y + q.vy * a - 0.006 * a * a, s = 1 - k * 0.6;
    ctx.globalCompositeOperation = q.ember ? 'lighter' : 'source-over';
    ctx.globalAlpha = 1 - k; ctx.fillStyle = a < 5 && !q.ember ? '#ff9a3c' : q.c;   // each flake glows as it breaks off
    ctx.fillRect(x, y, q.w * s, q.h * s);
  }
  ctx.restore();
}
