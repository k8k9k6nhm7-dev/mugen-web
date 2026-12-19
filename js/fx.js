// Hit/guard sparks, following Ikemen GO's Char.hitspark: an explod on top of everything, placed relative to the
// struck player's front/back edge, played from the lifebar's fightfx.sff/air ("F", the default) or the attacker's own files ("S").
import { AnimRunner } from './entities.js';
import { spriteToImageData } from './sff.js';
import { blendOf } from './stage.js';

export function parseSparkRef(raw, dflt) {
  if (raw === undefined || raw === null || raw === '') return { ffx: 'f', n: dflt };
  const m = /^\s*([FfSs])?\s*(-?\d+)/.exec(String(raw));
  return m ? { ffx: (m[1] || 'f').toLowerCase(), n: parseInt(m[2], 10) } : { ffx: 'f', n: dflt };
}

export function spawnSpark(game, a, d, h, src, proj, guarded) {
  const ref = guarded ? h.guardSpark : h.spark;
  if (!ref || ref.n < 0) return;
  const lb = game.lifebar;
  if (ref.ffx === 'f' && !(lb && lb.fxSff && lb.fxAir.has(ref.n))) {
    if (!(lb && lb.fxSff)) game.sparks.push({ x: d.pos[0], y: src.pos[1] + (h.sparkxy[1] || 0), t: 0, guard: guarded, big: h.damage[0] > 30 });
    return;
  }
  if (ref.ffx !== 'f' && !a.c.anims.has(ref.n)) return;
  const edge = (d.facing !== src.facing ? d.widthFront() : d.widthBack()) * (d.consts('size.xscale')[0] || 1);
  const sx = h.sparkxy[0] || 0, sy = h.sparkxy[1] || 0;
  const x = d.pos[0] + edge * d.facing - sx * src.facing;
  const y = src.pos[1] + sy;
  const own = ref.ffx !== 'f';
  game.fx.push({ owner: a, own, anim: mk(own ? a.c.anims : lb.fxAir, ref.n), x, y, facing: src.facing, age: 0 });
}
function mk(anims, n) { const r = new AnimRunner(anims); r.set(n); return r; }

export function tickFx(game) {
  for (const e of game.fx) { e.anim.tick(); e.age++; }
  game.fx = game.fx.filter(e => !e.anim.ended && e.age < 150);
}

const cache = new WeakMap();
function fxImage(sff, g, n, mode) {
  let m = cache.get(sff); if (!m) cache.set(sff, m = new Map());
  const k = g + ',' + n + ',' + mode; if (m.has(k)) return m.get(k);
  const sp = sff.sprites.get(g + ',' + n); let c = null;
  if (sp && sp.w) {
    const id = spriteToImageData(sp, null);
    if (mode === 'sub') { const dd = id.data; for (let i = 0; i < dd.length; i += 4) { dd[3 + i] = Math.round(Math.max(dd[i], dd[i + 1], dd[i + 2]) * dd[i + 3] / 255); dd[i] = dd[i + 1] = dd[i + 2] = 0; } }
    c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0); c.sp = sp;
  }
  m.set(k, c); return c;
}

export function drawFx(game, ctx) {
  const lb = game.lifebar;
  for (const e of game.fx) {
    const f = e.anim.frame(); if (!f) continue;
    const bl = blendOf({}, f);
    let img, sp, L = 1;
    if (e.own) { sp = e.owner.c.sff.sprites.get(f.group + ',' + f.number); if (!sp || !sp.w) continue; img = game.sprImage(e.owner, sp); L = e.owner.c.ls || 1; }
    else { if (!lb || !lb.fxSff) continue; img = fxImage(lb.fxSff, f.group, f.number, bl.m === 'sub' ? 'sub' : 'n'); if (!img) continue; sp = img.sp; }
    ctx.save(); ctx.translate(e.x, e.y);
    ctx.scale(e.facing * (f.flip.includes('H') ? -1 : 1) * L, (f.flip.includes('V') ? -1 : 1) * L);
    if (bl.m === 'add') ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = bl.a;
    ctx.drawImage(img, -sp.ox + f.x, -sp.oy + f.y); ctx.restore();
  }
}
