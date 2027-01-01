import { stunHit } from './stun.js';
import { scoreHit } from './score.js';
import { dampen } from './stones.js';
import { bossArmor, bossLeech } from './boss.js';
import { MINION_ATTACK } from './minion.js';
import { disintegrate } from './dust.js';
// Hit detection and HitDef resolution.
import { attrMatch } from './engine.js';
import { spawnSpark } from './fx.js';
import { parseSparkRef } from './fx.js';

function worldBoxes(p, boxes) {
  const x = p.pos[0], y = p.pos[1], f = p.facing;
  return boxes.map(([x1, y1, x2, y2]) => {
    const a = Math.min(x1, x2), b = Math.max(x1, x2), c = Math.min(y1, y2), d = Math.max(y1, y2);
    return f === 1 ? [x + a, y + c, x + b, y + d] : [x - b, y + c, x - a, y + d];
  });
}
const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

function canHitState(h, d) {
  const f = h.hitflag.replace(/[+-]/g, '');
  const has = c => f.includes(c);
  switch (d.stateType) {
    case 'S': return has('H') || has('M');
    case 'C': return has('L') || has('M') || has('H');
    case 'A': return has('A') || (has('F') && !!d.gh.fall);
    case 'L': return has('D');
  }
  return false;
}
function isBlocked(d, h) {
  if (d.armorInv > 0) return true;
  for (const n of d.nhb) {
    const m = attrMatch(h.attr, n.spec);
    if (n.kind === 'not' && m) return true;
    if (n.kind === 'only' && !m) return true;
  }
  return false;
}
function canGuard(d, h) {
  const g = h.guardflag.replace(/[+-]/g, '');
  if (!g) return false;
  if (d.stateType === 'L') return false;
  // the training dummy told to guard: it guards high and low by itself, without walking backwards (Ikemen autoGuard)
  if (d.dummyGuard && (d.ctrl || (d.stateNo >= 120 && d.stateNo < 160 && d.stateNo !== 140))) return d.stateType === 'A' ? g.includes('A') : /[MHL]/.test(g);
  const guarding = d.cmdSet.has('holdback') && (d.ctrl || (d.stateNo >= 120 && d.stateNo < 160 && d.stateNo !== 140));   // the guard stance itself counts, ctrl or not
  const aiGuard = d.aiGuard && d.ctrl;
  if (!guarding && !aiGuard) return false;
  if (d.stateType === 'A') return g.includes('A');
  const crouch = d.stateType === 'C' || d.cmdSet.has('holddown');
  return g.includes('M') || (crouch ? g.includes('L') : g.includes('H'));
}

function boxesOf(p, kind) { const f = p.curFrame(); return f ? worldBoxes(p, kind === 1 ? f.clsn1 : f.clsn2) : []; }

function resolveReversals(game) {
  for (const r of game.chars()) {
    const rv = r.reversal; if (!rv || r.hitPauseTime > 0) continue;
    const rb = boxesOf(r, 1); if (!rb.length) continue;
    for (const o of game.chars()) {
      if (o === r || o === (r.root || r) || (o.root || o).side === (r.root || r).side || !o.hitdef || o.hitdef.used || !attrMatch(o.hitdef.attr, rv.spec)) continue;
      if (!boxesOf(o, 1).some(x => rb.some(y => overlap(x, y)))) continue;
      const hd = o.hitdef;   // changing state below clears it
      hd.used = true; r.moveContact = r.moveHit = 1; r.targets = [o];
      r.hitPauseTime = rv.p1pause; o.hitPauseTime = rv.p2pause;
      if (rv.p1stateno >= 0) r.enterState(rv.p1stateno, { keepTargets: true });
      if (rv.p2stateno >= 0) { o.stateOwner = r; o.enterState(rv.p2stateno, { keepTargets: true }); }
      spawnSpark(game, r, o, { spark: parseSparkRef(undefined, r.consts('data.sparkno')[0]), sparkxy: [0, (hd.sparkxy || [])[1] || 0], damage: [0] }, o, null, false);
    }
  }
}

function jugglable(a, d, h) {
  if (!(d.stateType === 'A' && d.moveType === 'H' && d.gh && d.gh.fall)) return true;
  return d.juggleUsed + a.juggleCost + (h.airJuggle || 0) <= (d.consts('data.airjuggle')[0] || 15);
}

export function resolveHits(game) {
  resolveReversals(game);
  const hits = [];
  for (const a of game.chars()) {
    const h = a.hitdef;
    if (!h || h.used || a.hitPauseTime > 0 || (game.cine && a !== game.cine)) continue;
    if (h.execute >= 0) {   // MUGEN-web extension: this hit goes to one chosen opponent wherever he is, past guard, armour and invincibility
      const d = game.players.find(q => q.id === h.execute && q.side !== a.side && q.life > 0);
      if (d) { d.hitOverrides = []; hits.push({ a, d, h }); continue; }
    }
    const fa = a.curFrame(); if (!fa || !fa.clsn1.length) continue;
    const att = worldBoxes(a, fa.clsn1);
    for (const d of game.players) {
      if (d === a || d === (a.root || a) || d.side === a.side) continue;
      const fd = d.curFrame(); if (!fd) continue;
      if (d.tagInv > 0 || !canHitState(h, d) || isBlocked(d, h) || !jugglable(a, d, h)) continue;
      const def = worldBoxes(d, fd.clsn2);
      if (att.some(x => def.some(y => overlap(x, y)))) { hits.push({ a, d, h }); break; }
    }
  }
  // Mutual hits: higher priority wins, ties trade
  for (const x of hits) {
    const other = hits.find(y => y.a === x.d && y.d === x.a);
    if (other && x.h.priority < other.h.priority) x.cancel = true;
  }
  for (const x of hits) if (!x.cancel && !(x.d.armorInv > 0 && !(x.h.execute >= 0))) applyHit(game, x.a, x.d, x.h);
}

// Ikemen char.go hitResultCheck (releaseAllBoundTargets): a fighter who gets hit lets go of whoever he is holding, who
// drops into the fall state 5050. Without this a throw interrupted by a third fighter leaves the victim hanging for good.
function releaseHeld(game, holder) {
  for (const t of game.players) {
    if (t === holder || t.stateOwner !== holder) continue;
    t.stateOwner = null; t.boundTo = null;
    const gh = t.gh || (t.gh = {}); gh.fall = 1; gh.yaccel ||= t.consts('movement.yaccel')[0];
    t.enterState(5050, {}); t.stateType = 'A'; t.moveType = 'H'; t.physics = 'N';
  }
}

export function applyHit(game, a, d, h, src, proj) {
  src = src || a; const root = a.root || a;
  h.used = true;
  const ov = d.hitOverrides.find(o => attrMatch(h.attr, o.spec)) || bossArmor(d, h, d.boss ? canGuard(d, h) : false);
  if (ov && ov.keepstate) {
    // Ikemen HitOverride keepstate (super armor): the hit lands (damage, pause, spark, sound, power) but the victim keeps his state and velocity
    const am = (a.attackMul || root.attackMul || [1])[0] * (root.minion ? MINION_ATTACK : 1), cd = d.customDefense || 1;
    const raw = h.damage[0] * a.consts('data.attack')[0] / 100 * am * 100 / (Math.max(1, d.consts('data.defence')[0]) * cd);
    let dmg = raw > 0 ? Math.max(1, Math.round(raw)) : 0; if (!(h.execute >= 0)) dmg = dampen(d, dmg);
    if (d.life - dmg > 0 || (!h.kill && !d.assert.has('noko'))) {       // a killing blow goes through the armor and is handled as an ordinary hit below
      if (!proj) { a.moveContact = 1; a.moveHit = 1; a.targets = a.targets.filter(t => t !== d); a.hitPauseTime = h.pausetime[0]; }
      else (a.projEvents ||= new Map()).set(src.id, { type: 'hit', tick: game.tickCount });
      releaseHeld(game, d);
      d.hitPauseTime = h.pausetime[1];
      d.life = Math.max(1, d.life - dmg); d.lastHurt = game.tickCount; bossLeech(root, dmg);
      if (ov.iframes > 0) d.armorInv = ov.iframes;   // extension: armour that can't be shredded by a multi-hit move or a crowd
      const gp = h.givepower[0] >= 0 ? h.givepower[0] : Math.floor(h.damage[0] * 0.7);
      root.power = Math.min(root.consts('data.power')[0], root.power + gp);
      d.power = Math.min(d.consts('data.power')[0], d.power + Math.floor(h.damage[0] * 0.3));
      spawnSpark(game, a, d, h, src, proj, false);
      const s = h.hitSound; if (s && s.g >= 0 && s.n >= 0) game.playSound(a, s.fight ? null : a.c.snd, s.g, s.n, { channel: h.hitSndCh, fight: s.fight });
      return;
    }
  }
  if (ov && !ov.keepstate) {
    // Ikemen char.go hitResultCheck: an overridden hit never makes the victim a target, so TargetState / TargetBind can't grab him
    if (!proj) { a.moveContact = 1; a.moveHit = 1; a.targets = a.targets.filter(t => t !== d); a.hitPauseTime = h.pausetime[0]; } d.hitPauseTime = h.pausetime[1];
    if (!(ov.stateno >= 0)) return;   // no stateno: the hit is just ignored, so whoever is holding the victim (and whose states he runs) keeps him
    releaseHeld(game, d);
    for (const q of game.chars()) if (q !== a && q.targets.includes(d)) q.targets = q.targets.filter(t => t !== d);   // whoever was holding him lets go
    d.stateOwner = null; d.boundTo = null;
    d.facing = src.pos[0] >= d.pos[0] ? 1 : -1; d.enterState(ov.stateno, {}); return;
  }
  const guarded = canGuard(d, h);
  // Corner push (MUGEN *.cornerpush.veloff): a victim trapped against the screen edge cannot slide away, so the attacker is shoved back instead
  // (default 1.3x the velocity the victim would have got). This is what stops a jab being repeated forever on a cornered opponent.
  if (!proj && h.cornerPush && !(h.p2stateno >= 0 && !guarded)) {
    const wall = game.cornerOf(d), dx = a.pos[0] - d.pos[0];
    if (wall && dx * wall < 0) {
      const air0 = d.stateType === 'A', cp = h.cornerPush;
      const kind = guarded ? (air0 ? 'airguard' : 'guard') : air0 ? 'air' : 'ground';
      const base = guarded ? (air0 ? (h.airguardVel ? Number(h.airguardVel[0]) : h.airVel[0] * 1.5) : (h.guardVel !== null ? h.guardVel : h.groundVel[0])) : air0 ? h.airVel[0] : h.groundVel[0];
      const off = cp[kind] !== null ? cp[kind] : 1.3 * Math.abs(base);
      if (off) a.vel[0] += Math.sign(dx) * Math.abs(off) * a.facing;
    }
  }
  if (proj) { (a.projEvents ||= new Map()).set(src.id, { type: guarded ? 'guard' : 'hit', tick: game.tickCount }); }
  else { a.moveContact = 1; a.moveHit = guarded ? 0 : 1; a.moveGuarded = guarded ? 1 : 0; if (!a.targets.includes(d)) a.targets = [...a.targets.filter(t => t.moveType === 'H'), d]; }
  const am = (a.attackMul || root.attackMul || [1])[0] * (root.minion ? MINION_ATTACK : 1), cd = d.customDefense && (!d.defMulDelay || d.moveType === 'H') ? d.customDefense : 1;   // AttackMulSet / DefenceMulSet
  const atkMul = a.consts('data.attack')[0] / 100 * am, defMul = 100 / (Math.max(1, d.consts('data.defence')[0]) * cd);
  const rawDmg = (guarded ? h.damage[1] : h.damage[0]) * atkMul * defMul;
  let dmg = Math.round(rawDmg); if (rawDmg > 0 && dmg < 1) dmg = 1;
  if (!(h.execute >= 0)) dmg = dampen(d, dmg);
  if (!guarded) { a.hitCount = (a.hitCount || 0) + 1; a.uniqHitCount = (a.uniqHitCount || 0) + 1; }
  const countered = d.moveType === 'A';
  const kill = (guarded ? h.guardKill : h.kill) && !d.assert.has('noko');   // NoKO: per fighter here (Ikemen makes an old character's NoKO global)
  d.life = Math.max(kill ? 0 : 1, d.life - dmg);
  if (!guarded) { bossLeech(root, dmg); scoreHit(game, root, d, h.attr.types[0], dmg, countered); }
  d.lastHurt = d.g ? d.g.tickCount : 0;
  { const mx = d.consts('data.life')[0]; d.redLife = Math.max(d.life, (d.redLife ?? mx) - Math.round(dmg * 0.5)); }   // half the damage taken can be won back while waiting in Tag
  const gp = h.givepower[0] >= 0 ? h.givepower[0] : Math.floor(h.damage[0] * 0.7);
  root.power = Math.min(root.consts('data.power')[0], root.power + (guarded ? Math.floor(gp / 2) : gp));
  d.power = Math.min(d.consts('data.power')[0], d.power + Math.floor(h.damage[0] * 0.3));
  if (!proj) a.hitPauseTime = h.pausetime[0]; d.hitPauseTime = h.pausetime[1];
  d.facing = src.pos[0] >= d.pos[0] ? 1 : -1;
  d.stateOwner = null; if (!d.isHelper) d.boundTo = null;
  if (!guarded) d.ctrl = false;   // a hit takes control away (MUGEN / Ikemen); the recovery and get-up states give it back
  const air = d.stateType === 'A';
  if (!guarded) {
    if (d.moveType === 'H' && d.stateType !== 'L') d.comboCount++; else d.comboCount = 1;
    d.lastAttacker = root;
    if (air || (d.moveType === 'H' && d.gh && d.gh.fall)) d.juggleUsed += a.juggleCost + (h.airJuggle || 0);
  }
  if (!guarded) releaseHeld(game, d);
  const ko = d.life <= 0;
  if (ko && !guarded && h.disintegrate) disintegrate(d);
  const gh = d.gh = {
    fallShake: h.fallShake ? { ...h.fallShake } : null,
    damage: dmg, animtype: ['light', 'medium', 'hard', 'back', 'up', 'diagup'].indexOf(h.animType.toLowerCase()), groundtype: h.groundType, airtype: h.airType, guarded: guarded ? 1 : 0, attr: h.attr.types[0],
    fall: (h.fall || ko) && !guarded ? 1 : 0, hittime: guarded ? h.guardHitTime : (air ? h.airHitTime : h.groundHitTime), hitshaketime: h.pausetime[1], slidetime: h.slideTime,
    xvel: 0, yvel: 0, id: h.id, hitid: h.id, chainid: h.chainid, fallRecover: h.fallRecover, fallRecoverTime: h.fallRecoverTime, fallDamage: h.fallDamage, fallKill: h.fallKill, isbound: 0, yaccel: d.consts('movement.yaccel')[0], ctrltime: 0, hitcount: 1,
  };
  gh.downRecoverTime = d.consts('data.liedown.time')[0] || 0;
  stunHit(game, d, h, atkMul * defMul, guarded);
  spawnSpark(game, a, d, h, src, proj, guarded);
  const snd = guarded ? h.guardSound : h.hitSound;
  if (snd && snd.g >= 0 && snd.n >= 0) { const o = { channel: guarded ? h.guardSndCh : h.hitSndCh, fight: snd.fight }; if (snd.fight) game.playSound(a, null, snd.g, snd.n, o); else game.playSound(a, a.c.snd, snd.g, snd.n, o); }
  const at = Math.max(0, gh.animtype);
  if (h.p1stateno >= 0 && !proj) a.enterState(h.p1stateno, { keepTargets: true });
  if (h.p2stateno >= 0 && !guarded) { d.stateOwner = a; d.enterState(h.p2stateno, { keepTargets: true }); return; }
  if (guarded) {
    gh.xvel = h.guardVel !== null ? h.guardVel : h.groundVel[0];
    if (air) { d.enterState(152, {}); d.vel = [h.airguardVel ? Number(h.airguardVel[0]) : h.airVel[0] * 1.5, h.airguardVel && h.airguardVel[1] !== undefined ? Number(h.airguardVel[1]) : h.airVel[1] / 2]; }
    else { d.enterState(d.stateType === 'C' || d.cmdSet.has('holddown') ? 151 : 150, {}); d.vel[0] = gh.xvel; d.vel[1] = 0; }
    return;
  }
  if (air) {
    gh.fallXvel = h.fallXvel; gh.fallYvel = h.fallYvel;
    gh.xvel = h.airVel[0]; gh.yvel = h.airVel[1];
    d.enterState(5020, {}); d.vel = [gh.xvel, gh.yvel]; d.setAnim(5030 + (at >= 3 ? 5 : 0), 0);
    return;
  }
  gh.fallXvel = h.fallXvel; gh.fallYvel = h.fallYvel;
  const launch = gh.fall || h.groundVel[1] < 0;
  if (launch) {
    gh.xvel = h.fallXvel !== null ? h.fallXvel : h.groundVel[0]; gh.yvel = h.groundVel[1] < 0 ? h.groundVel[1] : h.fallYvel;
    d.enterState(5020, {}); d.vel = [gh.xvel, gh.yvel]; d.pos[1] -= 0.1; d.setAnim(5030, 0);
    return;
  }
  gh.xvel = h.groundVel[0];
  const crouch = d.stateType === 'C';
  d.enterState(crouch ? 5010 : 5000, {});
  d.vel = [gh.xvel, 0];
  const low = /low/i.test(h.groundType);
  const base = crouch ? 5020 : (low ? 5010 : 5000);
  const a1 = base + Math.min(2, at);
  d.setAnim(d.c.anims.has(a1) ? a1 : base, 0);
}

export function projectileCanHit(game) {
  return (pr, d, f) => {
    const h = pr.h;
    if (d.tagInv > 0 || !canHitState(h, d) || isBlocked(d, h) || !jugglable(pr.owner, d, h)) return false;
    const fd = d.curFrame(); if (!fd) return false;
    const att = worldBoxes({ pos: pr.pos, facing: pr.facing }, f.clsn1), def = worldBoxes(d, fd.clsn2);
    return att.some(x => def.some(y => overlap(x, y)));
  };
}
export function projectileOnHit(game) { return (pr, d) => applyHit(game, pr.owner, d, pr.h, pr, true); }
