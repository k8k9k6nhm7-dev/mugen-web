// Non-player entities: explods, helpers, projectiles; plus pause/shake helpers.
import { Player, parseHitDef } from './engine.js';
import { splitTop, num, truthy } from './expr.js';

export class AnimRunner {
  constructor(anims) { this.anims = anims; this.no = -1; this.def = null; this.ended = false; this.set(-1); }
  set(no) {
    const def = this.anims.get(no);
    this.no = no; this.def = def || null; this.elem = 0; this.elemTime = 0; this.cur = 0; this.ended = false;
    if (!def) { this.total = 0; this.loopTime = 0; return; }
    let t = 0; for (const f of def.frames) t += Math.max(0, f.time);
    const last = def.frames[def.frames.length - 1];
    this.total = last && last.time < 0 ? -1 : t;
    this.loopTime = 0; for (let i = def.loopStart; i < def.frames.length; i++) this.loopTime += Math.max(0, def.frames[i].time);
  }
  frame() { return this.def && this.def.frames[this.elem] || null; }
  tick() {
    const fr = this.def && this.def.frames; if (!fr || !fr.length) { this.ended = true; return; }
    const f = fr[this.elem]; this.elemTime++;
    if (f.time >= 0 && this.elemTime >= f.time) { this.elem++; this.elemTime = 0; if (this.elem >= fr.length) { this.ended = true; this.elem = this.def.loopStart; } }
    if (this.total !== -1 && this.cur >= this.total) this.cur = this.total - this.loopTime;
    this.cur++;
  }
}

const stripSnd = s => { const m = /^([FfSs])\s*(.*)$/.exec((s || '').trim()); return m ? { pre: m[1].toUpperCase(), rest: m[2] } : { pre: 'S', rest: (s || '').trim() }; };

// Base position for entities created with postype
function basePos(game, p, postype, off) {
  const e = game.enemyOf(p), half = game.viewHalf(), cam = game.camera.x;
  const [ox, oy] = off;
  switch ((postype || 'p1').toLowerCase()) {
    case 'p2': return e ? [e.pos[0] + ox * e.facing, e.pos[1] + oy] : [p.pos[0] + ox * p.facing, p.pos[1] + oy];
    case 'front': { const edge = p.facing === 1 ? cam + half : cam - half; return [edge + ox * p.facing, oy]; }
    case 'back': { const edge = p.facing === 1 ? cam - half : cam + half; return [edge + ox * p.facing, oy]; }
    case 'left': return [cam - half + ox, oy];
    case 'right': return [cam + half + ox, oy];
    case 'none': return [ox, oy];
    default: return [p.pos[0] + ox * p.facing, p.pos[1] + oy];
  }
}

// ---- Explod
export function spawnExplod(p, c) {
  const g = p.g; const a = stripSnd(c.params.anim); if (a.pre === 'F') return null; // common fx archive not available
  const anim = Math.trunc(num(p.ev(a.rest || '0')(p)));
  const pos = (p.vals(c, 'pos') || []).map(v => num(v ?? 0)); const off = [pos[0] || 0, pos[1] || 0];
  const postype = (c.params.postype || 'p1').trim().toLowerCase();
  const [x, y] = basePos(g, p, postype, off);
  const fac = p.n(c, 'facing', 1), vf = p.n(c, 'vfacing', 1);
  const refFacing = postype === 'p2' && g.enemyOf(p) ? g.enemyOf(p).facing : p.facing;
  const vel = (p.vals(c, 'vel') || []).map(v => num(v ?? 0)), acc = (p.vals(c, 'accel') || []).map(v => num(v ?? 0));
  const sc = (p.vals(c, 'scale') || []).map(v => num(v ?? 1));
  const ex = {
    owner: p, id: p.n(c, 'id', -1), anim: new AnimRunner(p.c.anims), pos: [x, y], off, postype, vel: [vel[0] || 0, vel[1] || 0], accel: [acc[0] || 0, acc[1] || 0],
    facing: refFacing * (fac < 0 ? -1 : 1), vfacing: vf < 0 ? -1 : 1, removeTime: p.n(c, 'removetime', -2), bindTime: p.n(c, 'bindtime', 1),
    sprpriority: p.n(c, 'sprpriority', 0), ontop: p.n(c, 'ontop', 0) !== 0, scale: [sc[0] ?? 1, sc[1] ?? 1], ownpal: p.n(c, 'ownpal', 0) !== 0,
    removeOnGetHit: p.n(c, 'removeongethit', 0) !== 0, age: 0, rel: postype === 'p1' || postype === 'p2', ref: postype === 'p2' ? g.enemyOf(p) : p,
  };
  ex.anim.set(anim); g.explods.push(ex); return ex;
}
export function updateExplods(game) {
  for (const e of game.explods) {
    if (game.cine && e.owner !== game.cine && e.owner.root !== game.cine) continue;   // frozen with its owner
    e.age++;
    if (e.bindTime !== 0 && e.rel && e.ref && (e.bindTime < 0 || e.age <= e.bindTime)) { e.pos[0] = e.ref.pos[0] + e.off[0] * e.ref.facing; e.pos[1] = e.ref.pos[1] + e.off[1]; }
    else { e.pos[0] += e.vel[0] * e.facing; e.pos[1] += e.vel[1]; e.vel[0] += e.accel[0]; e.vel[1] += e.accel[1]; }
    e.anim.tick();
    if (e.removeTime >= 0 ? e.age >= e.removeTime : e.removeTime === -2 ? e.anim.ended : false) e.dead = true;
    if (e.removeOnGetHit && e.owner.moveType === 'H') e.dead = true;
  }
  game.explods = game.explods.filter(e => !e.dead);
}

// ---- Helper
export function spawnHelper(p, c) {
  const g = p.g; const root = p.root || p;
  if (g.helpers.filter(h => h.root === root).length >= 56) return null;
  const h = new Player(g, (p.stateOwner || p).c, p.side, { pal: p.palSel });
  h.isHelper = true; h.parent = p; h.root = root; h.helperId = p.n(c, 'id', 0); h.helperName = (c.params.name || '').replace(/"/g, '');
  h.keyctrl = p.n(c, 'keyctrl', 0) !== 0; h.helperType = (c.params.helpertype || 'normal').trim().toLowerCase();
  const pos = (p.vals(c, 'pos') || []).map(v => num(v ?? 0)); const postype = (c.params.postype || 'p1').trim().toLowerCase();
  const [x, y] = basePos(g, p, postype, [pos[0] || 0, pos[1] || 0]);
  h.pos = [x, y]; const fac = p.n(c, 'facing', 1); const ref = postype === 'p2' && g.enemyOf(p) ? g.enemyOf(p) : p;
  h.facing = ref.facing * (fac < 0 ? -1 : 1);
  const mt = k => { const v = p.has(c, k) ? p.n(c, k) : 0; return v < 0 ? Infinity : v; };
  h.superMoveTime = mt('supermovetime'); h.pauseMoveTime = mt('pausemovetime');
  h.life = 1000; h.ownpal = p.n(c, 'ownpal', 0) !== 0; h.palSel = p.palSel;   // ownpal only decides PalFX sharing; the chosen colour is the player's either way
  h.stateOwner = null; h.ctrl = true; h.enterState(p.n(c, 'stateno', 0), {});   // helpers start with control, unless the statedef says ctrl = 0
  g.helpers.push(h); return h;
}

// ---- Projectile
export function spawnProjectile(p, c) {
  const g = p.g; const root = p.root || p;
  const hd = parseHitDef(p, c);
  const off = (p.vals(c, 'offset') || []).map(v => num(v ?? 0)); const postype = (c.params.postype || 'p1').trim().toLowerCase();
  const [x, y] = basePos(g, p, postype, [off[0] || 0, off[1] || 0]);
  const vel = (p.vals(c, 'velocity') || []).map(v => num(v ?? 0)), rem = (p.vals(c, 'remvelocity') || []).map(v => num(v ?? 0)), acc = (p.vals(c, 'accel') || []).map(v => num(v ?? 0)), vm = (p.vals(c, 'velmul') || []).map(v => num(v ?? 1));
  const sc = (p.vals(c, 'projscale') || [1, 1]).map(v => num(v ?? 1));
  const fac = p.facing;
  const pr = {
    owner: p, root, id: p.n(c, 'projid', 0), h: hd, anim: new AnimRunner(p.c.anims), pos: [x, y], vel: [vel[0] || 0, vel[1] || 0], remVel: [rem[0] || 0, rem[1] || 0], accel: [acc[0] || 0, acc[1] || 0], velMul: [vm[0] ?? 1, vm[1] ?? 1],
    facing: fac, hitsLeft: Math.max(1, p.n(c, 'projhits', 1)), missTime: p.n(c, 'projmisstime', 0), missTimer: 0, remove: p.n(c, 'projremove', 1) !== 0, removeTime: p.n(c, 'projremovetime', -1),
    hitAnim: p.n(c, 'projhitanim', -1), remAnim: p.n(c, 'projremanim', -1), cancelAnim: p.n(c, 'projcancelanim', -1), sprpriority: p.n(c, 'projsprpriority', 3), scale: [sc[0] ?? 1, sc[1] ?? 1],
    edgeBound: p.n(c, 'projedgebound', 40), age: 0, dying: false, priority: p.n(c, 'projpriority', 1),
  };
  pr.anim.set(p.n(c, 'projanim', 0)); pr.h.used = false;
  g.projectiles.push(pr); return pr;
}
export function updateProjectiles(game, onHit, canHit) {
  for (const pr of game.projectiles) {
    pr.age++;
    if (pr.dying) {
      pr.pos[0] += pr.vel[0] * pr.facing; pr.pos[1] += pr.vel[1]; pr.anim.tick();
      if (pr.anim.ended || !pr.anim.def) pr.dead = true; continue;
    }
    pr.pos[0] += pr.vel[0] * pr.facing; pr.pos[1] += pr.vel[1];
    pr.vel[0] = pr.vel[0] * pr.velMul[0] + pr.accel[0]; pr.vel[1] = pr.vel[1] * pr.velMul[1] + pr.accel[1];
    pr.anim.tick();
    if (pr.removeTime >= 0 && pr.age >= pr.removeTime) { endProj(pr, pr.remAnim); continue; }
    const half = game.viewHalf() + pr.edgeBound;
    if (Math.abs(pr.pos[0] - game.camera.x) > half || Math.abs(pr.pos[0]) > game.stageHalf + 80) { pr.dead = true; continue; }
    if (pr.missTimer > 0) { pr.missTimer--; continue; }
    const f = pr.anim.frame(); if (!f || !f.clsn1.length) continue;
    for (const d of game.players) {
      if (d === pr.root || d.side === pr.root.side) continue;
      if (canHit(pr, d, f)) {
        onHit(pr, d);
        pr.hitsLeft--; pr.h.used = false;
        if (pr.hitsLeft <= 0) { if (pr.remove) endProj(pr, pr.hitAnim); else pr.hitsLeft = 1; } else pr.missTimer = Math.max(1, pr.missTime);
        break;
      }
    }
  }
  game.projectiles = game.projectiles.filter(p => !p.dead);
}
function endProj(pr, anim) {
  if (anim >= 0 && pr.anim.anims.has(anim)) { pr.anim.set(anim); pr.dying = true; pr.vel = pr.remVel.slice(); pr.accel = [0, 0]; } else pr.dead = true;
}

// ---- Pause / SuperPause / EnvShake
export function startPause(p, c, isSuper) {
  const g = p.g, time = Math.max(0, p.n(c, 'time', 30)), move = Math.max(0, p.n(c, 'movetime', 0));
  if (time <= 0) return;
  g.pause = { t: time, total: time, move, owner: p, sup: isSuper, dark: isSuper && p.n(c, 'darken', 1) !== 0 };
  if (isSuper) { const pa = p.n(c, 'poweradd', 0); p.power = Math.max(0, Math.min(p.consts('data.power')[0], p.power + pa)); }
}
export function startShake(p, c) {
  const g = p.g; const t = p.n(c, 'time', 0); if (t <= 0) return;
  g.shake = { t, ampl: Math.abs(p.n(c, 'ampl', -4)) || 4, freq: Math.max(1, p.n(c, 'freq', 60)) };
}
