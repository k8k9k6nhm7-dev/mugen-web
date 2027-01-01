// Dizzy and guard break, after Ikemen GO (data/dizzy.zss, guardbreak.zss, common.const). Both are options, off by default.
// Hits wear down dizzy points (1.8 x the attack's damage; hypers none) and blocked attacks wear down guard points
// (1.5 x; hypers 0.33). At zero: dizzy until it wears off or is mashed out of, or the guard breaks. Bosses take 3x as much.
import { rankOf } from './arcade.js';

const DIZZY = 6565300, BREAK = 6565400, RECOVER = 6565401;
const GUARDING = [150, 152, 154];
const on = (g, k) => !!(g.opts && g.opts[k]);

function data(p) {
  if (!p.stun) {
    const max = 1000 * (rankOf({ name: p.c.name, ch: p.c }) === 3 ? 3 : 1);
    p.stun = { max, dz: max, gp: max, dzT: 0, gpT: 0, dizzy: false, limit: false, broken: false, time: 0, keys: 0, raw: 0, ring: -99 };
  }
  return p.stun;
}

// called by combat for every hit or block that lands
export function stunHit(g, d, h, scale, guarded) {
  if (d.isHelper || d.minion || !g.opts) return;
  const s = data(d), hyper = String(h.attr.types[0] || '')[0] === 'H', base = h.damage[0] * scale;
  if (guarded) { if (on(g, 'guardBreak') && !s.broken) { s.gp = Math.max(0, s.gp - Math.round(base * (hyper ? 0.33 : 1.5))); s.gpT = 60; } }
  else if (on(g, 'dizzy') && !s.dizzy && !s.limit && !hyper) s.dz = Math.max(0, s.dz - Math.round(base * 1.8));
}

// while dizzy or broken the character takes no commands (the raw buttons are kept for mashing out)
export function stunInput(p, mask) {
  const s = p.stun; if (!s) return mask;
  s.raw = mask; return s.dizzy || s.broken ? 0 : mask;
}

export function stunTick(g) {
  const R = g.round, phase = R ? R.roundState() : 2;
  for (const p of g.players) {
    if (p.minion) continue;
    if (phase < 2) { p.stun = null; continue; }
    if (!on(g, 'dizzy') && !on(g, 'guardBreak')) continue;
    const s = data(p), no = p.stateNo;
    if (p.life <= 0) { s.dizzy = s.broken = false; continue; }

    // ---- dizzy
    if (s.dzT > 0) s.dzT--;
    if (s.dizzy || (p.moveType === 'H' && !(p.gh && p.gh.guarded)) || no === 5120) s.dzT = 60;
    if (s.limit && no !== DIZZY) { s.dz = s.max; if (p.ctrl || p.moveType === 'A') s.limit = false; }
    if (on(g, 'dizzy') && s.dz <= 0 && !s.dizzy && !s.limit && phase === 2 && p.moveType === 'H' && !p.stateOwner && p.gh && !p.gh.guarded) {
      s.dizzy = true;   // knocked off their feet, no recovering: they get up dizzy
      Object.assign(p.gh, { fall: 1, fallRecover: 0, yvel: Math.min(p.gh.yvel || 0, -5), xvel: p.gh.xvel || -2, downRecoverTime: 30 });
      if (p.stateType !== 'A') p.pos[1] -= 0.1;
      p.enterState(5020, {}); p.stateType = 'A'; p.vel = [p.gh.xvel, p.gh.yvel]; p.setAnim(5030, 0);   // the same launch a falling hit gives
    }
    if (s.dizzy) {
      if (no !== DIZZY) {
        if (!s.limit) {
          p.armorInv = Math.max(p.armorInv || 0, 2);   // can't be juggled on the way there
          const up = no === 5120 && p.ev('animtime')(p) === 0;
          if (!p.stateOwner && (up || (p.moveType !== 'H' && p.stateType !== 'A' && p.stateType !== 'L'))) { s.limit = true; s.time = 0; s.left = 180; p.vel = [0, 0]; p.enterState(DIZZY, {}); p.ctrl = false; }
        } else if (p.moveType !== 'H' && p.stateType !== 'L') { s.dizzy = false; s.dz = s.max; }   // hit out of it and back up
      } else {
        s.time++; s.left--;
        const ai = p.aiLvl(), fresh = s.raw & ~s.keys;
        if (ai > 0 ? Math.max(4, ai) >= 1 + g.rand(12) : fresh) s.left -= 3;
        if ((s.time >= 60 && (s.left <= 0 || phase > 2)) || s.time > 300) { s.dizzy = false; s.dz = s.max; p.enterState(0, { ctrl: true }); p.ctrl = true; }
      }
    } else if (s.dz < s.max && s.dzT === 0) s.dz = Math.min(s.max, s.dz + 3 * s.max / 1000);
    s.keys = s.raw;

    // ---- guard break
    if (s.gpT > 0) s.gpT--;
    if (s.broken) {
      if (no !== BREAK && no !== RECOVER) { s.broken = false; s.gp = s.max; }
    } else if (on(g, 'guardBreak') && s.gp <= 0 && GUARDING.includes(no) && phase === 2) {
      s.broken = true; s.ring = g.tickCount; p.enterState(BREAK, {}); p.ctrl = false;
    } else if (s.gp < s.max && s.gpT === 0) s.gp = Math.min(s.max, s.gp + 2 * s.max / 1000);
  }
}

// circling stars over a dizzy fighter and the ring of a guard breaking (drawn in the fighters' own coordinates)
export function drawStun(g, ctx) {
  for (const p of g.players) {
    const s = p.stun; if (!s) continue;
    const head = Math.abs((p.consts('size.head.pos') || [])[1] || 90);
    if (s.dizzy && p.life > 0) {
      const y = p.pos[1] - (p.stateType === 'L' ? 35 : head + 14);
      for (let i = 0; i < 4; i++) {
        const a = g.tickCount / 14 + i * Math.PI / 2, x = p.pos[0] + Math.cos(a) * 20, r = 4 + Math.sin(a);
        ctx.beginPath();
        for (let k = 0; k < 10; k++) { const t = k * Math.PI / 5 - Math.PI / 2 + a, q = k & 1 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(t) * q, y + Math.sin(a) * 6 + Math.sin(t) * q); }
        ctx.closePath(); ctx.fillStyle = '#ffd83a'; ctx.strokeStyle = '#6a3b00'; ctx.lineWidth = 0.8; ctx.fill(); ctx.stroke();
      }
    }
    const age = g.tickCount - s.ring;
    if (age >= 0 && age < 18) {
      ctx.save(); ctx.globalAlpha = 1 - age / 18; ctx.strokeStyle = '#6cf'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(p.pos[0], p.pos[1] - head * 0.6, 12 + age * 4, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  }
}

// thin meters: dizzy (gold) over guard (blue), from x0 to x1 at y; `right` drains toward the screen's middle like that life bar
export function drawStunBars(g, ctx, p, x0, x1, y, right) {
  const o = g.opts, s = p.stun; if (!o || !o.stunBars || !s) return;
  const w = x1 - x0;
  for (const [show, v, colour] of [[o.dizzy, s.dz, '#ffc01f'], [o.guardBreak, s.gp, '#3fb6ff']]) {
    if (!show) continue;
    const f = w * Math.max(0, Math.min(1, v / s.max));
    ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(x0 - 0.5, y - 0.5, w + 1, 3);
    ctx.fillStyle = colour; ctx.fillRect(right ? x1 - f : x0, y, f, 2);
    y += 3.5;
  }
}
