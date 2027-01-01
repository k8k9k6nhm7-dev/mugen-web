import { recordCaptive } from './minion.js';
// Disintegration finisher. A hit marked `mugenweb.disintegrate = 1` (an extension of this game, not a MUGEN parameter) that
// knocks someone out sets victim.dust: the body flashes white-hot and chars while it is still flying, then freezes and
// crumbles from the top down into ash and embers. It stays gone until the next round.
const CHAR_AT = 30;      // ticks of burning before the body breaks up
const CRUMBLE = 55;      // ticks for the break-up to travel from head to feet
const LIFE = 70;         // ticks a loose particle lasts

export function disintegrate(victim) { if (!victim.isHelper && !victim.dust) victim.dust = { t: 0, parts: null }; }

export function tickDust(game) {
  tickCapture(game);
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

// Capture. A fighter whose [Data] has `mugenweb.capture = 1` (an extension of this game) does not leave bodies behind: black smoke
// closes around whoever it knocks out, and they stay on show as green holograms until the next round. Ash finishers are left alone.
const SETTLE = 30, SWALLOW = 26, SMOKE = 70;

const roundKey = g => (g.round ? g.round.matchNo + ':' + g.round.roundNo : '');
export const isCaptured = (game, p) => !!game.captures && game.captures.some(c => c.gone && c.p === (p.root || p));

function tickCapture(game) {
  game.puffs = (game.puffs || []).filter(q => { q.t += q.t < SWALLOW ? 3 : 2; return q.t <= SMOKE; });
  const list = (game.captures || []).filter(c => c.p.life <= 0 && c.round === roundKey(game));
  game.captures = list;
  const all = game.teams ? game.teams.flatMap(t => t.members) : game.players;
  for (const p of all) {
    const by = p.lastAttacker;
    if (p.life > 0 || p.minion || !by || by.side === p.side || by.minion || !(by.consts('data.mugenweb.capture') || [])[0]) continue;
    recordCaptive(game, by, p);
    if (!p.dust && !list.some(c => c.p === p)) list.push({ p, by, round: roundKey(game), wait: 0, t: -1, gone: false });
  }
  for (const c of list) {
    if (c.t < 0) {   // let the blow land (and any finisher cinematic play out) before the smoke arrives
      if (c.by.assert.has('mugenweb.cinematic')) continue;
      if (++c.wait < SETTLE || (c.p.pos[1] < -2 && c.wait < SETTLE * 3)) continue;
      c.t = 0; c.x = freeSpot(game, list, c); c.y = Math.min(0, c.p.pos[1]);
      continue;
    }
    if (++c.t === SWALLOW) { c.shot = snapshot(game, c.p); c.gone = true; }
  }
}

// side by side like a collection: the nearest spot on screen that no other field occupies
function freeSpot(game, list, c) {
  const x0 = c.p.pos[0], mid = game.camera.x || 0, half = game.screenW / 2 - 30;
  for (let i = 0; i < 12; i++) {
    const x = x0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 58;
    if ((i === 0 || Math.abs(x - mid) <= half) && !list.some(o => o !== c && o.t >= 0 && Math.abs(o.x - x) < 55)) return x;
  }
  return x0;
}

// their fighting stance (first frame of anim 0), recoloured to a flat green light; the outline stays as the dim part of it
function snapshot(game, p) {
  const anim = p.c.anims.get(0), f = anim ? anim.frames[0] : p.curFrame(); if (!f) return null;
  const sp = p.c.sff.sprites.get(f.group + ',' + f.number); if (!sp || !sp.w) return null;
  const src = game.sprImage(p, sp), img = document.createElement('canvas'); img.width = src.width; img.height = src.height;
  const g = img.getContext('2d'); g.drawImage(src, 0, 0);
  const id = g.getImageData(0, 0, img.width, img.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    d[i] = l * 0.25; d[i + 1] = Math.min(255, 35 + l * 1.15); d[i + 2] = 18 + l * 0.55;
  }
  g.putImageData(id, 0, 0);
  const work = document.createElement('canvas'); work.width = img.width; work.height = img.height;
  const L = p.c.ls || 1, kx = p.facing * (f.flip.includes('H') ? -1 : 1) * p.consts('size.xscale')[0] * L, ky = (f.flip.includes('V') ? -1 : 1) * p.consts('size.yscale')[0] * L;
  return { img, work, kx, ky, dx: -sp.ox + f.x, dy: -sp.oy + f.y };
}

// this tick's picture of a hologram: thin scan lines rolling up through the figure, and a brighter band sweeping over it
function scanned(s, t) {
  const g = s.work.getContext('2d'), w = s.work.width, h = s.work.height, k = Math.abs(s.ky) || 1;
  g.globalCompositeOperation = 'copy'; g.drawImage(s.img, 0, 0);
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,0.45)';
  const gap = Math.max(2, 3 / k), line = Math.max(1, 1.2 / k);
  for (let y = gap - (t * 0.25 / k) % gap; y < h; y += gap) g.fillRect(0, y, w, line);
  g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(200,255,215,0.45)';
  g.fillRect(0, h - ((t * 1.1 / k) % (h * 1.7)), w, 5 / k);
  return s.work;
}

// the holograms, drawn behind the fighters, each over its own projector on the floor
export function drawCaptives(game, ctx) {
  for (const c of game.captures || []) {
    const s = c.shot; if (!s || game.players.some(m => m.minion && m.minion.src === c.p)) continue;   // empty while they're out
    const k = Math.min(1, (c.t - SWALLOW) / 40), ease = k * (2 - k), bob = Math.sin(c.t / 22) * 2 * k;
    const w = s.img.width * Math.abs(s.kx), h = s.img.height * Math.abs(s.ky);
    const feet = c.y + (-8 - c.y) * ease + bob, cx = c.x + s.kx * (s.dx + s.img.width / 2), top = feet + s.ky * s.dy;
    const glitch = (c.t + (c.x | 0)) % 97 < 4, flicker = glitch ? 0.6 : 0.92 + Math.sin(c.t * 0.9) * 0.08;
    const img = scanned(s, c.t);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    // the cone of light from the projector
    const rx = Math.max(12, w * 0.4), up = Math.min(top, -h * 0.6), beam = ctx.createLinearGradient(0, 0, 0, up);
    beam.addColorStop(0, 'rgba(60,255,130,0.30)'); beam.addColorStop(1, 'rgba(60,255,130,0)');
    ctx.globalAlpha = ease * flicker; ctx.fillStyle = beam;
    ctx.beginPath(); ctx.moveTo(cx - rx * 0.6, 0); ctx.lineTo(cx + rx * 0.6, 0); ctx.lineTo(cx + rx * 1.25, up); ctx.lineTo(cx - rx * 1.25, up); ctx.fill();
    ctx.fillStyle = 'rgba(70,255,140,0.35)'; ctx.beginPath(); ctx.ellipse(cx, 0, rx, rx * 0.17, 0, 0, 7); ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(190,255,210,0.9)'; ctx.stroke();
    ctx.restore();
    // the figure: see-through, with a second additive pass for the glow
    ctx.save(); ctx.translate(c.x + (glitch ? (c.t % 2 ? 2 : -2) : 0), feet); ctx.scale(s.kx, s.ky);
    ctx.globalAlpha = 0.7 * flicker; ctx.drawImage(img, s.dx, s.dy);
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.18 * flicker; ctx.drawImage(img, s.dx, s.dy);
    ctx.restore();
  }
}

// the smoke, drawn over the fighters: it spirals in, closes completely, then bleeds away. Minions come and go in a quick puff of it.
export function drawCaptureSmoke(game, ctx) {
  for (const c of [...(game.captures || []), ...(game.puffs || [])]) {
    if (c.t < 0 || c.t > SMOKE) continue;
    const grow = Math.min(1, c.t / SWALLOW), fade = c.t < SWALLOW + 8 ? 1 : 1 - (c.t - SWALLOW - 8) / (SMOKE - SWALLOW - 8), cy = c.y - 45;
    ctx.save(); if (c.size) { ctx.translate(c.x, c.y - 45); ctx.scale(c.size, c.size); ctx.translate(-c.x, 45 - c.y); }
    for (let i = 0; i < 64; i++) {
      const a = i * 2.39996 + c.t * (0.05 + (i % 5) * 0.012), spread = (i % 7) / 7;
      const dist = (1 - grow) * (80 + spread * 50) + spread * 30 + (1 - fade) * 45;
      const x = c.x + Math.cos(a) * dist * 0.8, y = cy + Math.sin(a) * dist * 1.1 + ((i % 9) - 4) * 8, r = (14 + (i % 6) * 4) * (0.5 + grow * 0.6);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(4,5,6,0.95)'); g.addColorStop(0.72, i % 4 ? 'rgba(14,18,16,0.7)' : 'rgba(22,60,34,0.7)'); g.addColorStop(1, 'rgba(10,14,12,0)');
      ctx.globalAlpha = Math.max(0, fade) * Math.min(1, c.t / 6); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
  }
}
