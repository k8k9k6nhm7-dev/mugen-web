import { snap, dampen } from './stones.js';
import { BOSS_BUFF } from './boss.js';
import { disintegrate } from './dust.js';
// Fight engine core: players, state machine, controllers, triggers, physics.
import { compile, splitTop, truthy, num } from './expr.js';
import { activeCommands } from './cns.js';
import { parseSparkRef } from './fx.js';
import { spawnExplod, spawnHelper, spawnProjectile, startPause, startShake, AnimRunner } from './entities.js';

export const KEY = { U: 1, D: 2, B: 4, F: 8, a: 16, b: 32, c: 64, x: 128, y: 256, z: 512, s: 1024 };
const DEFAULT_CONSTS = {
  'data.sparkno': [2], 'data.guard.sparkno': [40], 'data.hitsound.channel': [-1], 'data.guardsound.channel': [-1], 'data.life': [1000], 'data.power': [3000], 'data.attack': [100], 'data.defence': [100],
  'size.xscale': [1], 'size.yscale': [1], 'size.ground.back': [15], 'size.ground.front': [16], 'size.air.back': [12], 'size.air.front': [12], 'size.height': [60],
  'movement.airjump.num': [0], 'movement.yaccel': [0.44], 'movement.stand.friction': [0.85], 'movement.crouch.friction': [0.82],
  'movement.stand.friction.threshold': [2], 'movement.crouch.friction.threshold': [0.05], 'movement.jump.changeanim.threshold': [-4],
  'movement.air.gethit.groundlevel': [25], 'movement.air.gethit.groundrecover.ground.threshold': [-20], 'movement.air.gethit.groundrecover.groundlevel': [10],
  'movement.air.gethit.airrecover.threshold': [-1], 'movement.air.gethit.airrecover.yaccel': [0.35], 'movement.air.gethit.trip.groundlevel': [15],
  'movement.down.bounce.offset': [0, 20], 'movement.down.bounce.yaccel': [0.4], 'movement.down.bounce.groundlevel': [12], 'movement.down.friction.threshold': [0.05],
  'velocity.walk.fwd': [2.4], 'velocity.walk.back': [-2.2], 'velocity.run.fwd': [4.6, 0], 'velocity.run.back': [-4.5, -3.8],
  'velocity.jump.neu': [0, -8.4], 'velocity.jump.back': [-2.55], 'velocity.jump.fwd': [2.5], 'movement.airjump.height': [35],
  'velocity.air.gethit.groundrecover': [-0.15, -3.5], 'velocity.air.gethit.airrecover.mul': [0.5, 0.2], 'velocity.air.gethit.airrecover.add': [0, -4.5],
  'velocity.air.gethit.airrecover.up': [-2], 'velocity.air.gethit.airrecover.down': [1.5], 'velocity.air.gethit.airrecover.back': [-1], 'velocity.air.gethit.airrecover.fwd': [0],
};

// ------------------------------------------------------------ triggers
// Someone held in an opponent's custom state watches that opponent: those states test p2stateno to know when to let go, and the
// nearest enemy can be somebody else in a team fight (which left the victim hanging in mid-air).
const p2of = p => { const o = p.stateOwner; if (o && !p.isHelper) { const r = o.root || o; if (r.side !== p.side && p.g.players.includes(r)) return r; } return p.g.enemyOf(p); };
const axisOf = (v, a) => (a === 'x' ? v[0] : a === 'y' ? v[1] : 0);
// Ikemen canRecover(): fall.recover set and the fall has lasted fall.recovertime ticks
export const canRecover = p => { const g = p.gh; return !!(g && g.fall && g.fallRecover !== 0 && (g.fallTime || 0) >= (g.fallRecoverTime ?? 4)); };
// MUGEN/Ikemen InGuardDist: an enemy (player or helper) that is attacking, or an enemy projectile, is within guard.dist
function inGuardDist(p) {
  const g = p.g, near = (x, d) => Math.abs(x - p.pos[0]) <= d;
  for (const list of [g.players, g.helpers]) for (const q of list) {
    if (q.side === p.side || q.moveType !== 'A' || q.destroyed) continue;
    if (near(q.pos[0], q.hitdef && q.hitdef.guardDistX != null ? q.hitdef.guardDistX : (q.consts('size.attack.dist')[0] || 160))) return true;
  }
  for (const pr of g.projectiles) {
    if (pr.dying || pr.root.side === p.side || !pr.h || !pr.h.attr) continue;
    if (near(pr.pos[0], pr.h.guardDistX != null ? pr.h.guardDistX : (pr.owner.consts('size.proj.attack.dist')[0] || 90))) return true;
  }
  return false;
}

export const T = {
  time: p => p.time, statetime: p => p.time, stateno: p => p.stateNo, prevstateno: p => p.prevStateNo,
  anim: p => p.anim.no, animtime: p => p.animTime(), animexist: (p, n) => (p.c.anims.has(n) ? 1 : 0),
  animelemno: (p, n) => p.animElemNo(n), animelemtime: (p, n) => p.animElemTime(n) ?? NaN,   // NaN: the animation has no such element, so every comparison is false
  ctrl: p => (p.ctrl ? 1 : 0), alive: p => (p.life > 0 ? 1 : 0), life: p => p.life, lifemax: p => p.consts('data.life')[0], power: p => p.power, powermax: p => p.consts('data.power')[0],
  statetype: p => p.stateType, movetype: p => p.moveType, physics: p => p.physics, facing: p => p.facing,
  random: p => p.g.rand(1000), 'pos x': p => p.pos[0], 'pos y': p => p.pos[1], 'vel x': p => p.vel[0], 'vel y': p => p.vel[1],
  command: p => p.cmdSet, var: (p, n) => p.vars[n | 0] ?? 0, fvar: (p, n) => p.fvars[n | 0] ?? 0, sysvar: (p, n) => p.sysvars[n | 0] ?? 0, sysfvar: (p, n) => p.sysfvars[n | 0] ?? 0,
  const: (p, name) => p.constVal(name), // a value written for a 320/640/1280-wide screen, in this character's own units
  const240p: (p, v) => num(v) * p.c.localcoord[0] / 320, const480p: (p, v) => num(v) * p.c.localcoord[0] / 640, const720p: (p, v) => num(v) * p.c.localcoord[0] / 1280,
  pi: () => Math.PI, e: () => Math.E,
  animelem: p => p.animElemNo(0),   // only reached by "AnimElem >= n" and the like; = and != are compiled separately
  stagevar: (p, name) => { const i = (p.g.stage && p.g.stage.info) || {}; return i[String(name).toLowerCase()] ?? ''; },
  // ailevel as in Ikemen getAILevel: helpers of MUGEN 1.x characters read 0
  gametime: p => p.g.tickCount, roundstate: p => (p.g.round ? p.g.round.roundState() : 2), roundno: p => (p.g.round ? p.g.round.roundNo : 1), matchno: p => (p.g.round ? p.g.round.matchNo : 1), palno: p => (p.root || p).palSel || 1, ailevel: p => (p.isHelper && p.c.mugen1 ? 0 : (p.root || p).aiLvl()), id: p => p.id, teamside: p => p.side + 1,
  movecontact: p => +p.moveContact || 0, movehit: p => +p.moveHit || 0, moveguarded: p => +p.moveGuarded || 0, movereversed: () => 0,
  hitfall: p => (p.gh.fall ? 1 : 0), fall: p => (p.gh.fall ? 1 : 0), hitover: p => (p.time >= (p.gh.hittime || 0) ? 1 : 0), hitshakeover: p => (p.hitPauseTime > 0 ? 0 : 1), hitpausetime: p => p.hitPauseTime || 0, numtarget: (p, id) => (id === undefined || id < 0 ? p.targets.length : p.targets.filter(t => t.gh && t.gh.id === id).length), numenemy: () => 1,
  numpartner: p => { const r = p.root || p; return p.g.players.filter(q => q !== r && q.side === r.side && q.life > 0).length; }, canrecover: p => (canRecover(p) ? 1 : 0), inguarddist: p => (inGuardDist(p) ? 1 : 0), win: p => (p.g.round && p.g.round.finish && p.g.round.win(p) ? 1 : 0), lose: p => (p.g.round && p.g.round.finish && p.g.round.lose(p) ? 1 : 0), hitcount: p => p.hitCount || 0, uniqhitcount: p => p.uniqHitCount || 0, map: (p, k) => { const v = p.maps && p.maps.get(String(k).toLowerCase()); return v === undefined ? 0 : v; }, gethitvar: (p, k) => { const v = p.gh[String(k).toLowerCase()]; return v === undefined ? 0 : (v === true ? 1 : v === false ? 0 : v); },
  name: p => p.c.name, displayname: p => p.c.name, authorname: () => '', p2name: p => (p2of(p) ? p2of(p).c.name : ''), tickspersecond: () => 60, p3name: () => '', p4name: () => '',
  p2stateno: p => (p2of(p) ? p2of(p).stateNo : 0), p2life: p => (p2of(p) ? p2of(p).life : 0), p2movetype: p => (p2of(p) ? p2of(p).moveType : 'I'), p2statetype: p => (p2of(p) ? p2of(p).stateType : 'S'),
  'p2dist x': p => { const q = p2of(p); return q ? (q.pos[0] - p.pos[0]) * p.facing : 0; },
  'p2dist y': p => { const q = p2of(p); return q ? q.pos[1] - p.pos[1] : 0; },
  'p2bodydist x': p => { const q = p2of(p); if (!q) return 0; const dx = (q.pos[0] - p.pos[0]) * p.facing; return dx >= 0 ? dx - p.widthFront() - q.widthFront() : dx + p.widthBack() + q.widthBack(); },
  'p2bodydist y': p => { const q = p2of(p); return q ? q.pos[1] - p.pos[1] : 0; },
  'p1dist x': p => 0, 'p1dist y': () => 0,
  
  'screenpos x': p => p.pos[0] - (p.g.camera.x - p.g.viewHalf()), 'screenpos y': p => p.pos[1] + p.g.groundY,
  'camerapos x': p => p.g.camera.x, 'camerapos y': () => 0,
  backedgedist: p => p.g.edgeDist(p, false), frontedgedist: p => p.g.edgeDist(p, true), backedgebodydist: p => p.g.edgeDist(p, false) - p.widthBack(), frontedgebodydist: p => p.g.edgeDist(p, true) - p.widthFront(),
  hitdefattr: (p, flags, attrs) => 0,
  animelemtime_: () => 0,
  numhelper: (p, id) => p.g.helpers.filter(h => h.root === (p.root || p) && (id === undefined || h.helperId === id)).length,
  playeridexist: (p, id) => (p.redirect('playerid', num(id)) ? 1 : 0), numexplod: (p, id) => p.g.explods.filter(e => e.owner === p && (id === undefined || e.id === id)).length,
  numproj: p => p.g.projectiles.filter(e => e.owner === p).length,
  numprojid: (p, id) => p.g.projectiles.filter(e => e.owner === p && e.id === id).length,
  ishelper: (p, id) => (p.isHelper && (id === undefined || p.helperId === id) ? 1 : 0),
  'parentdist x': p => (p.parent ? (p.parent.pos[0] - p.pos[0]) * p.facing : 0), 'parentdist y': p => (p.parent ? p.parent.pos[1] - p.pos[1] : 0),
  'rootdist x': p => (p.root ? (p.root.pos[0] - p.pos[0]) * p.facing : 0), 'rootdist y': p => (p.root ? p.root.pos[1] - p.pos[1] : 0),
  projcontacttime: (p, id) => projT(p, id, 'contact'), projhittime: (p, id) => projT(p, id, 'hit'), projguardedtime: (p, id) => projT(p, id, 'guard'),
  projcontact: (p, id) => projT(p, id, 'contact'), projhit: (p, id) => projT(p, id, 'hit'), projguarded: (p, id) => projT(p, id, 'guard'),
  teammode: p => { const t = p.g.teams && p.g.teams[(p.root || p).side]; return t ? t.mode.toUpperCase() : 'SINGLE'; }, teamside: p => (p.root || p).side + 1, numenemy: p => { const r = p.root || p; return p.g.players.filter(q => q.side !== r.side).length; }, playerno: p => { const r = p.root || p; return r.pn !== undefined ? r.pn + 1 : r.side + 1; }, roundsexisted: p => (p.g.round ? p.g.round.roundNo - 1 : 0),
  loseko: p => (T.lose(p) && p.g.round.finish === 'KO' ? 1 : 0), losetime: p => (T.lose(p) && p.g.round.finish === 'TO' ? 1 : 0),
  winko: p => (T.win(p) && p.g.round.finish === 'KO' ? 1 : 0), wintime: p => (T.win(p) && p.g.round.finish === 'TO' ? 1 : 0),
  winperfect: p => (T.win(p) && p.g.round.winType[p.side] === 'perfect' ? 1 : 0),
  drawgame: p => (p.g.round && p.g.round.finish && p.g.round.winTeam < 0 ? 1 : 0), matchover: p => (p.g.round && p.g.round.matchOver() ? 1 : 0),
  gamewidth: p => p.g.screenW, gameheight: p => p.g.screenH,
  ishometeam: () => 1, helpername: p => p.helperName || '',
  selfanimexist: (p, n) => (p.c.anims.has(n) ? 1 : 0),
};
// ---- localcoord: the world is 320 wide; characters authored for another localcoord (e.g. 1280x720) see their own
// units. Static data (consts, AIR, sprites) is rescaled at load; spatial controller params are scaled by vals(),
// and spatial triggers are divided by the evaluating character's scale (EV.p is the top-level evaluator).
export const EV = { p: null };
const lsOf = () => (EV.p && EV.p.c.ls) || 1;
export const spatialConst = n => /^velocity\./.test(n) || n === 'movement.yaccel' || /^movement\..*(threshold|offset|yaccel|groundlevel)$/.test(n) || (/^size\./.test(n) && !/^size\.(xscale|yscale|proj\.doscale|z\.enable)/.test(n));
const SPATIAL_CTRL = {
  velset: ['x', 'y'], veladd: ['x', 'y'], posset: ['x', 'y'], posadd: ['x', 'y'], width: ['value', 'edge', 'player'],
  explod: ['pos', 'vel', 'accel', 'random'], modifyexplod: ['pos', 'vel', 'accel'], helper: ['pos'],
  projectile: ['offset', 'velocity', 'remvelocity', 'accel', 'projheightbound', 'projedgebound'],
  targetbind: ['pos'], bindtoparent: ['pos'], bindtoroot: ['pos'], bindtotarget: ['pos'], targetveladd: ['x', 'y'], targetvelset: ['x', 'y'],
  hitdef: ['ground.velocity', 'air.velocity', 'guard.velocity', 'airguard.velocity', 'fall.xvelocity', 'fall.yvelocity', 'sparkxy', 'snap', 'yaccel',
    'ground.cornerpush.veloff', 'air.cornerpush.veloff', 'down.cornerpush.veloff', 'guard.cornerpush.veloff', 'guard.dist', 'down.velocity'],
};
for (const k of ['pos x', 'pos y', 'vel x', 'vel y', 'p2dist x', 'p2dist y', 'p2bodydist x', 'p2bodydist y', 'parentdist x', 'parentdist y', 'rootdist x', 'rootdist y', 'screenpos x', 'screenpos y', 'camerapos x', 'camerapos y', 'backedgedist', 'frontedgedist', 'backedgebodydist', 'frontedgebodydist', 'gamewidth', 'gameheight']) {
  const f = T[k]; T[k] = (...a) => f(...a) / lsOf();
}
{
  const gh = T.gethitvar, SPGH = new Set(['xvel', 'yvel', 'xaccel', 'yaccel', 'fall.xvel', 'fall.yvel']);
  // gethitvar names whose stored key differs from the MUGEN name
  const GHA = { 'fall.xvel': g => g.fallXvel ?? 0, 'fall.yvel': g => g.fallYvel ?? 0, 'fall.recover': g => g.fallRecover ?? 1, 'fall.recovertime': g => g.fallRecoverTime ?? 4,
    'fall.damage': g => g.fallDamage ?? 0, 'fall.kill': g => g.fallKill ?? 1, 'fall.envshake.time': g => g.fallShake ? g.fallShake.time : 0, 'fall.envshake.freq': g => g.fallShake ? g.fallShake.freq : 0,
    'fall.envshake.ampl': g => g.fallShake ? g.fallShake.ampl : 0, 'chainid': g => g.chainid ?? -1, 'xaccel': () => 0, 'down.recover': () => 1, 'down.recovertime': g => g.downRecoverTime || 0 };
  T.gethitvar = (p, k) => { const al = GHA[String(k).toLowerCase()]; const v = al ? al(p.gh) : gh(p, k); return SPGH.has(String(k).toLowerCase()) && typeof v === 'number' ? v / lsOf() : v; };
}
function projT(p, id, kind) { const ev = p.projEvents && p.projEvents.get(id); if (!ev) return 0; if (kind === 'hit' && ev.type !== 'hit') return 0; if (kind === 'guard' && ev.type !== 'guard') return 0; return p.g.tickCount - ev.tick + 1; }
T.hitdefattr = (p, flags, attrs) => {
  const h = p.hitdef; if (!h) return 0;
  const st = h.attr.state; const okS = [...st].some(c => flags.includes(c));
  if (!okS) return 0;
  return attrs.some(a => h.attr.types.includes(a)) ? 1 : 0;
};
// animelem helper used by the compiler's special form: returns time since element n began, or null if never reached

// ------------------------------------------------------------ player
let nextId = 1000;
export class Player {
  constructor(game, char, side, opts = {}) {
    this.g = game; this.c = char; this.side = side; this.id = nextId++;
    this.pos = [0, 0]; this.vel = [0, 0]; this.facing = side === 0 ? 1 : -1;
    this.vars = new Array(60).fill(0); this.fvars = new Array(40).fill(0); this.sysvars = new Array(5).fill(0); this.sysfvars = new Array(5).fill(0);
    this.life = this.consts('data.life')[0]; this.power = 0;
    this.stateNo = 0; this.prevStateNo = 0; this.time = 0; this.ctrl = true; this.stateType = 'S'; this.moveType = 'I'; this.physics = 'S';
    this.anim = { no: -1, elem: 0, elemTime: 0, curTime: 0, def: null, total: 0, loopTime: 0, starts: [] };
    this.hist = []; this.cmdSet = new Set(); this.input = 0; this.persist = new Map(); this.changed = false;
    this.hitdef = null; this.moveContact = false; this.moveHit = false; this.moveGuarded = false; this.hitPauseTime = 0;
    this.juggleCost = 0; this.juggleUsed = 0; this.comboCount = 0; this.hitOverrides = []; this.reversal = null; this.posFreeze = false; this.gh = {}; this.targets = []; this.nhb = []; this.widthOv = null; this.stateOwner = null; this.warned = new Set(); this.palSel = opts.pal || 0; this.assert = new Set();
    this.setAnim(0, 0);
    this.enterState(0, {});
  }
  setLifeMax(v) { this.lifeMax = v; this._lm = v == null ? null : [v]; }
  consts(name) {
    if (this._lm && name === 'data.life') return this._lm;
    const v = this.c.consts[name] || DEFAULT_CONSTS[name] || [0];
    const ph = (this.root || this).phase;   // a phased boss (boss.js) has its own attack and defence per phase
    if (ph && (name === 'data.attack' || name === 'data.defence')) { const t = (this.root || this).c.consts['data.mugenweb.phase.' + name.slice(5)]; if (t && t[ph - 1]) return [t[ph - 1]]; }
    if (this.boss && name === 'data.attack') return [v[0] * BOSS_BUFF.attack * (this.boss.perk === 'berserk' && this.life < this.consts('data.life')[0] * 0.4 ? 1.35 : 1)];
    if (this.boss && name === 'data.defence') return [v[0] * BOSS_BUFF.defence];
    return v;
  }
  constVal(name) {
    name = String(name).toLowerCase();
    const r = this.constVal0(name);
    return this.c.ls && this.c.ls !== 1 && spatialConst(name.replace(/\.[xy]$/, '')) ? r / this.c.ls : r;
  }
  constVal0(name) {
    const al = VEL_ALIAS[name];
    if (al) { const v = this.c.consts[al[0]] || (al[2] && this.c.consts[al[2]]) || DEFAULT_CONSTS[al[0]] || DEFAULT_CONSTS[al[2]]; if (v) return v[al[1]] ?? 0; }
    let v = this.c.consts[name] || DEFAULT_CONSTS[name];
    if (v) return v[0];
    const m = /^(.*)\.([xy])$/.exec(name);
    if (m) { v = this.c.consts[m[1]] || DEFAULT_CONSTS[m[1]]; if (v) return v[m[2] === 'x' ? 0 : 1] ?? 0; }
    return 0;
  }
  widthFront() { if (this.widthOv) return this.widthOv[0]; return this.stateType === 'A' ? this.consts('size.air.front')[0] : this.consts('size.ground.front')[0]; }
  widthBack() { if (this.widthOv) return this.widthOv[1]; return this.stateType === 'A' ? this.consts('size.air.back')[0] : this.consts('size.ground.back')[0]; }
  redirect(which, arg) {
    const root = this.root || this;
    switch (which) {
      case 'enemy': if (arg !== undefined && arg !== null) return this.g.players.filter(q => q.side !== root.side)[arg] || null;   // enemy(n): the nth opponent
        return this.g.enemyOf(this);
      case 'p2': case 'enemynear': return this.g.enemyOf(this);
      case 'root': return root;
      case 'parent': return this.parent || this;
      case 'p1': return root;
      case 'p3': return this.g.players.find(q => q.pn === 2) || null;
      case 'p4': return this.g.players.find(q => q.pn === 3) || null;
      case 'partner': return this.g.partnerOf(root);
      case 'target': return arg === undefined || arg === null || arg < 0 ? this.targets[0] || null : this.targets.find(t => t.gh && t.gh.id === arg) || null;
      case 'helper': return this.g.helpers.find(h => h.root === root && (!arg || h.helperId === arg)) || null;
      case 'playerid': return this.g.chars().find(q => q.helperId === arg || q.id === arg) || null;
      default: return null;
    }
  }
  warn(msg) { if (!this.warned.has(msg)) { this.warned.add(msg); this.g.warn(this.c.name + ': ' + msg); } }
  ev(src) { return this.g.expr(src); }

  // states -1/-2/-3 always belong to the character itself (Ikemen actionRun uses c.gi().states), even while another character's custom state is running
  getState(no) { const o = no >= 0 && this.stateOwner && this.stateOwner !== this ? this.stateOwner.c : null; return (o && (o.states.get(no) || o.common.get(no))) || this.c.states.get(no) || this.c.common.get(no); }

  // ---- animation
  // ownerPlayer: ChangeAnim2 draws the animation from the state owner's air/sprite files (a throw victim in the thrower's pose)
  setAnim(no, elem = 0, ownerPlayer = null) {
    const owner = ownerPlayer && ownerPlayer !== this ? ownerPlayer : null;
    const def = (owner ? owner.c : this.c).anims.get(no);
    // a number with no action leaves the current animation playing (Ikemen changeAnimEx); -2 is the one blank animation
    if (!def && no !== -2 && this.anim.def) return;
    this.animOwner = owner;
    const a = this.anim;
    a.no = no; a.def = def || null; a.elem = 0; a.elemTime = 0; a.curTime = 0; a.starts = [];
    if (!def) { a.total = 0; a.loopTime = 0; return; }
    let t = 0;
    for (const f of def.frames) { a.starts.push(t); t += Math.max(0, f.time); }
    const last = def.frames[def.frames.length - 1];
    a.total = last && last.time < 0 ? -1 : t;
    a.loopTime = 0; for (let i = def.loopStart; i < def.frames.length; i++) a.loopTime += Math.max(0, def.frames[i].time);
    if (elem > 1) { a.elem = Math.min(elem - 1, def.frames.length - 1); a.curTime = a.starts[a.elem] || 0; }
  }
  // Ikemen anim.go: an action that holds its last frame (time -1) has totaltime -1, so AnimTime counts up from 1 and is never 0
  animTime() { const a = this.anim; return a.def ? a.curTime - a.total : 0; }
  animElemNo(n) { return this.anim.elem + 1; }
  animElemTime(n) { const a = this.anim; if (!a.def || n < 1 || n > a.starts.length) return null; return a.curTime - a.starts[n - 1]; }
  tickAnim() {
    const a = this.anim, fr = a.def && a.def.frames;
    if (!fr || !fr.length) return;
    const f = fr[a.elem];
    a.elemTime++;
    if (f.time >= 0 && a.elemTime >= f.time) {
      a.elem++; a.elemTime = 0;
      if (a.elem >= fr.length) a.elem = a.def.loopStart;
    }
    if (a.total !== -1 && a.curTime >= a.total) a.curTime = a.total - a.loopTime;
    a.curTime++;
  }
  curFrame() { const a = this.anim; return a.def ? a.def.frames[a.elem] : null; }

  // ---- states
  setState5900() {
    this.ctrl = false; this.overAlive = false;
    this.enterState(this.getState(5900) ? 5900 : 0, { ctrl: false });
    if (this.c.anims.has(0)) this.setAnim(0, 0);
  }
  enterState(no, opt) {
    const sd = this.getState(no);
    // A helper sent to a state nothing defines just sits there with no controllers (Ikemen: an empty state). Tag add-ons
    // do this on purpose (helper 90900 in Iron Man and Hawkeye); dropping it into state 0 would draw a second fighter.
    if (!sd && this.isHelper) { this.prevStateNo = this.stateNo; this.stateNo = no; this.time = 0; this.persist.clear(); this.changed = true; this.hitdef = null; this.physics = 'N'; this.vel = [0, 0]; return; }
    if (!sd) { this.warn('missing state ' + no + ' (was in ' + this.stateNo + (this.stateOwner && this.stateOwner !== this ? ', running ' + this.stateOwner.c.name + "'s states" : '') + (this.gh && this.gh.attackerName ? ', hit by ' + this.gh.attackerName : '') + ')'); if (no !== 0) { this.stateOwner = null; return this.enterState(0, { ctrl: true }); } return; }   // standing again, in control: nothing else would ever give it back
    this.prevStateNo = this.stateNo; this.stateNo = no; this.time = 0; this.persist.clear(); this.changed = true; this.fresh = true; this.lateChange = true;
    this.hitdef = null; this.moveContact = this.moveHit = this.moveGuarded = false; if (no < 5000 || no >= 6000) { /* keep targets within a state */ }
    // Ikemen keeps targets across state changes (a throw moves on to its next state and still holds its victim); only a
    // fighter who is out of gethit, and not in one of this fighter's states, stops being a target
    if (!opt.keepTargets) this.targets = this.targets.filter(t => t.moveType === 'H' || t.stateOwner === this);
    const P = sd.params;
    const letter = (v) => (v ? v.trim()[0].toUpperCase() : 'U');
    const st = letter(P.type); if (st !== 'U') this.stateType = st;
    const mt = letter(P.movetype); if (mt !== 'U') this.moveType = mt; else if (no === 0 || (no >= 10 && no <= 12) || (no >= 20 && no <= 22)) this.moveType = 'I';
    const ph = letter(P.physics); if (ph !== 'U') this.physics = ph;
    if (P.poweradd) this.power += num(this.ev(P.poweradd)(this));
    if (P.velset) { const v = splitTop(P.velset); if (v[0] !== undefined) this.vel[0] = num(this.ev(v[0])(this)); if (v[1] !== undefined && v[1] !== '') this.vel[1] = num(this.ev(v[1])(this)); }
    if (P.facep2 !== undefined && truthy(this.ev(P.facep2)(this)) && !this.assert.has('nofacep2') && this.shouldFaceP2()) this.facing = -this.facing;
    if (P.ctrl !== undefined) this.ctrl = truthy(this.ev(P.ctrl)(this));
    if (opt.ctrl !== undefined) this.ctrl = opt.ctrl;
    this.juggleCost = P.juggle !== undefined ? num(this.ev(P.juggle)(this)) : this.juggleCost;
    this.reversal = null;
    if (no === 0) this.juggleUsed = 0;
    if (P.anim !== undefined) this.setAnim(num(this.ev(P.anim)(this)), 0);
    if (opt.anim !== undefined) this.setAnim(opt.anim, 0);
    if (P.sprpriority !== undefined) this.sprPriority = num(this.ev(P.sprpriority)(this));
    if (this.moveType !== 'A') this.hitCount = 0;
  }
  changeState(no, ctrl, anim, self) { if (self) { this.stateOwner = null; if (!this.isHelper) this.boundTo = null; } this.enterState(no, { ctrl, anim }); }

  triggerPass(c) {
    for (const t of c.triggerAll) if (!truthy(this.safe(t))) return false;
    if (!c.triggerLists.length) return false;
    for (const list of c.triggerLists) { let ok = true; for (const t of list) if (!truthy(this.safe(t))) { ok = false; break; } if (ok) return true; }
    return false;
  }
  safe(src) {
    try { return this.ev(src)(this); } catch (e) { this.warn('trigger error "' + src + '": ' + e.message); return 0; }
  }
  persistOk(c) {
    if (c.persistent === 1) return true;
    const e = this.persist.get(c);
    if (!e) { this.persist.set(c, { n: 0 }); return true; }
    if (c.persistent === 0) return false;
    e.n++;
    if (e.n >= c.persistent) { e.n = 0; return true; }
    return false;
  }
  runState(no) {
    const sd = this.getState(no); if (!sd) return;
    for (const c of sd.controllers) {
      if (this.hitPauseTime > 0 && !c.ignoreHitPause) continue;
      let pass; try { pass = this.triggerPass(c); } catch (e) { this.warn(e.message); pass = false; }
      if (!pass || !this.persistOk(c)) continue;
      const h = CTRL[c.type];
      if (!h) { this.warn('controller not implemented: ' + c.type); continue; }
      this.changed = false;
      try { h(this, c); } catch (e) { this.warn('controller ' + c.type + ' error: ' + e.message); }
      if (this.changed) { this.changed = true; return true; }
    }
    return false;
  }

  // controller param helpers
  vals(c, key) {
    const raw = c.params[key]; if (raw === undefined) return null;
    const out = (c.cache[key] ||= splitTop(raw).map(s => (s === '' ? null : this.ev(s)))).map(f => (f ? f(this) : undefined));
    const ls = this.c.ls;
    if (ls && ls !== 1) { const sp = SPATIAL_CTRL[c.type]; if (sp && sp.includes(key)) for (let i = 0; i < out.length; i++) if (typeof out[i] === 'number') out[i] *= ls; }
    return out;
  }
  n(c, key, def = 0) { const v = this.vals(c, key); return v && v[0] !== undefined ? num(v[0]) : def; }
  has(c, key) { return c.params[key] !== undefined; }

  // ---- per-tick update
  setInput(mask) {
    this.input = mask;
  }
  updateCommands() {
    let m = this.input, d = m & 3, btn = m & ~15;
    const raw = (m & 4) ? 4 : 0, rawR = (m & 8) ? 8 : 0; // raw left=4 right=8 in input; convert to B/F
    let conv = d | btn;
    const left = !!(m & 4), right = !!(m & 8);
    if (this.facing === 1) { if (right) conv |= KEY.F; if (left) conv |= KEY.B; } else { if (left) conv |= KEY.F; if (right) conv |= KEY.B; }
    this.hist.unshift(conv); if (this.hist.length > 130) this.hist.pop();
    this.cmdSet = activeCommands(this.c.cmds, this.hist);
    // Ikemen's AI mashes random buttons into the command buffer, which now and then completes a character's "cpuN" commands.
    // Many chars use those as an "I am CPU controlled" signal (Toriel sets var(51) from them to switch on her whole AI layer),
    // so while the AI is driving this character we complete one of them now and then.
    if (!this.isHelper && this.aiLvl() > 0) {
      const cc = this.c._cpuCmds || (this.c._cpuCmds = this.c.cmds.map(x => x.name).filter(n => /^cpu\d*$/i.test(n)));
      if (cc.length >= 8 && this.g.rand(1000) < 40) this.cmdSet.add(cc[this.g.rand(cc.length)]);
    }
    if (this.cpuPress) { this.cmdSet.add(this.cpuPress); this.cpuPress = null; }
    // key-controlled helpers read this player's buffer: refresh them now so the player's own -1 states
    // (Helper(id), command = "...") see this tick's input, as Ikemen does (commands update before any state runs)
    for (const h of this.g.helpers) if (h.keyctrl && h.root === this) h.feedKeys(this.input);
  }
  // a key-controlled helper builds its own command buffer from the player's raw keys using ITS facing
  // (so a helper created facing the other way sees "forward" as screen-right, which Goku's buffering system depends on)
  feedKeys(mask) { if (this.cmdTick === this.g.tickCount) return; this.cmdTick = this.g.tickCount; this.input = mask; this.updateCommands(); }
  updateCommandsOnly() { if (!this.isHelper) this.updateCommands(); }
  tgt(c) { if (!c || c.params.id === undefined) return this.targets; const id = this.n(c, 'id', -1); return id < 0 ? this.targets : this.targets.filter(t => t.gh && t.gh.id === id); }
  // AI level driving this fighter: the side's level, or (for a partner of a human side) the partner level
  aiLvl() { const l = (this.g.aiLevels || [])[this.side] || 0; return this.slot > 0 && !this.isHelper ? (this.partnerLvl || 0) : l; }
  shouldFaceP2() { const e = p2of(this); if (!e || (e.assertPrev || e.assert).has('noturntarget')) return false; return (e.pos[0] - this.pos[0]) * this.facing < 0; }
  // MUGEN/Ikemen air jump: a fresh press of up while airborne with control, high enough, and jumps left -> state 45
  airJump() {
    const up = !!(this.input & KEY.U), pressed = up && !this.upHeld; this.upHeld = up;
    if (this.stateType !== 'A') { this.airJumps = 0; return; }
    if (!pressed || !this.ctrl || this.hitPauseTime > 0 || this.assertPrev.has('noairjump') || this.assertPrev.has('nohardcodedkeys')) return;
    if ((this.airJumps || 0) >= (this.consts('movement.airjump.num')[0] || 0) || this.pos[1] > -this.consts('movement.airjump.height')[0] || !this.getState(45)) return;
    this.airJumps = (this.airJumps || 0) + 1; this.changeState(45);
  }
  autoTurn() {
    if (this.isHelper || this.assertPrev.has('noautoturn') || !this.shouldFaceP2()) return;
    if (this.stateType === 'S' && this.anim.no !== 5 && this.c.anims.has(5)) this.setAnim(5, 0);
    else if (this.stateType === 'C' && this.anim.no !== 6 && this.c.anims.has(6)) this.setAnim(6, 0);
    this.facing = -this.facing;
  }
  // Ikemen order: every fighter and helper runs its states first, then all of them move and animate. A helper reading its
  // parent (anim element time, position) must see the same values the parent's own controllers saw this tick.
  step(defer) {
    // AssertSpecial flags last one tick: keep last tick's set for engine checks made before the states run
    this.assertPrev = this.assert; this.assert = new Set();
    // Ikemen dropTargets: whoever is out of gethit (and not in one of this fighter's states) stops being a target
    if (this.targets.length) this.targets = this.targets.filter(t => t.moveType === 'H' || t.stateOwner === this);
    if (!this.isHelper && (this.ctrl || (this.g.round && this.g.round.roundState() > 2)) && (this.stateNo === 0 || this.stateNo === 11 || this.stateNo === 20 || (this.stateNo === 52 && this.ev('animtime')(this) === 0))) this.autoTurn();
    if (this.isHelper) { if (this.keyctrl) this.feedKeys(this.root.input); else this.cmdSet = new Set(); } else this.updateCommands();
    if (!this.isHelper) this.airJump();
    if (this.hitPauseTime <= 0) { this.dustGap = (this.dustGap ?? 99) + 1; this.transNow = null; this.angDraw = null; this.drawOff = null; this.screenBound = true; this.moveCam = true; this.pushOn = true; if (this.palfx) { this.palfx.t++; if (this.palfx.time > 0 && --this.palfx.time <= 0) this.palfx = null; } }   // Trans / AngleDraw last one tick
    if (this.moveType === 'H' && this.gh && this.gh.fall) this.gh.fallTime = (this.gh.fallTime || 0) + 1;
    // Ikemen shouldStartGuard(): holding back with an attack within guard distance enters the guard stance (state 120)
    if (!this.isHelper && this.ctrl && this.hitPauseTime <= 0 && (this.stateNo < 120 || this.stateNo >= 160) && this.stateType !== 'L' && (this.input & (this.facing === 1 ? 4 : 8)) && !this.assertPrev.has('nohardcodedkeys') && inGuardDist(this)) this.changeState(120);
    if (this.hitPauseTime > 0) this.hitPauseTime--; else if (this.armorInv > 0) this.armorInv--;
    // safety net: still held although the holder has long been standing around again (its super was broken off) -> drop
    const holder = this.stateOwner;
    if (holder && holder !== this && !this.isHelper && this.moveType === 'H' && (!this.g.players.includes(holder.root || holder) || (holder.ctrl && holder.moveType === 'I'))) {
      if ((this.heldLoose = (this.heldLoose || 0) + 1) > 120) {
        this.heldLoose = 0; this.stateOwner = null; this.boundTo = null; const gh = this.gh || (this.gh = {}); gh.fall = 1; gh.yaccel ||= this.consts('movement.yaccel')[0];
        this.enterState(5050, {}); this.ctrl = false; this.stateType = 'A'; this.moveType = 'H'; this.physics = 'N';
      }
    } else this.heldLoose = 0;
    // safety net: in a state that nothing defines for him any more (a lost custom state) nothing would ever run again and he
    // would keep his velocity forever, so he falls instead
    if (!this.isHelper && !this.getState(this.stateNo) && this.getState(5050)) {
      this.warn('stuck in missing state ' + this.stateNo + ', falling'); this.stateOwner = null; this.boundTo = null;
      const gh = this.gh || (this.gh = {}); gh.fall = 1; gh.yaccel ||= this.consts('movement.yaccel')[0];
      this.enterState(5050, {}); this.ctrl = false; this.stateType = 'A'; this.moveType = 'H'; this.physics = 'N';
    }
    this.posFreeze = false; this.widthOv = null;
    this.nhb = this.nhb.filter(n => --n.time > 0);
    this.hitOverrides = this.hitOverrides.filter(n => --n.time > 0);
    // (in hit pause too, as in MUGEN: runState skips every controller there that isn't marked ignorehitpause)
    if (!this.isHelper || this.helperType === 'player' || this.keyctrl) { this.runState(-3); this.runState(-2); this.runState(-1); }
    let guard = 0;
    let first = true;
    for (;;) {
      this.changed = false;
      const ch = this.runState(this.stateNo);
      if (!ch || ++guard > 12) break;
      // a state change inside a state: new state's controllers run this same tick (Time = 0)
    }
    // a state the engine itself enters from here on has not run yet: it must still see Time = 0 next tick
    this.fresh = false;
    // Ikemen char.go: lying down (5110) ends by itself once down_recovertime (data.liedown.time) has run out; the state files don't have to say so
    if (this.hitPauseTime <= 0 && this.stateNo === 5110) {
      const gh = this.gh || (this.gh = {});
      if (gh.downRecoverTime === undefined) gh.downRecoverTime = this.consts('data.liedown.time')[0] || 0;
      if (this.time >= 1 && gh.downRecoverTime <= 0 && this.life > 0 && !this.assertPrev.has('nogetupfromliedown')) this.changeState(5120);
      else if (gh.downRecoverTime > 0) gh.downRecoverTime--;
    }
    // Ikemen char.go: guard end (state 140) has no exit in the state files; the engine leaves it when its animation is over
    if (this.hitPauseTime <= 0) for (let k = 0; this.stateNo === 140 && k < 4; k++) {
      const d = this.anim && this.anim.def, fr = d && d.frames, inf = fr && fr.some(f => f.time < 0);
      if (fr && fr.length && !(inf ? false : this.time >= d.total)) { if (!inf) break; }
      this.changeState(this.stateType === 'C' ? 11 : this.stateType === 'A' ? 51 : 0);
    }
    this.lateChange = false;
    if (!defer) this.advance();
  }
  advance() {
    if (this.lateChange) { this.lateChange = false; return; }   // someone else moved it to a new state after it acted: that state starts next tick
    if (this.hitPauseTime <= 0) { this.physicsStep(); this.tickAnim(); }
    if (this.hitPauseTime <= 0) {
      if (!this.fresh) this.time++;
      // MoveContact / MoveHit / MoveGuarded count the ticks since contact (1 on the first one), not counting hit pause
      if (this.moveContact) this.moveContact++; if (this.moveHit) this.moveHit++; if (this.moveGuarded) this.moveGuarded++;
    }
  }
  physicsStep() {
    const y = this.consts('movement.yaccel')[0];
    const fr = this.posFreeze;
    if (this.physics === 'S' || this.physics === 'C') {
      if (!fr) this.pos[0] += this.vel[0] * this.facing;
      const f = this.physics === 'S' ? this.consts('movement.stand.friction')[0] : this.consts('movement.crouch.friction')[0];
      this.vel[0] *= f;
      this.pos[1] = 0;
    } else if (this.physics === 'N') {
      if (!fr) { this.pos[0] += this.vel[0] * this.facing; this.pos[1] += this.vel[1]; }
    } else if (this.physics === 'A') {
      if (!fr) { this.pos[0] += this.vel[0] * this.facing; this.pos[1] += this.vel[1]; }
      this.vel[1] += y;
      // engine-level landing (as in Ikemen): any physics-A state that touches the ground goes to state 52
      if (this.vel[1] > 0 && this.pos[1] >= 0 && this.stateNo !== 105 && this.stateNo !== 52) { this.pos[1] = 0; this.changeState(52); }
    }
  }
}

// ------------------------------------------------------------ controllers
// Ikemen/Mugen Const() names that are not simple "section.key[.x|.y]" lookups. [key, index, fallbackKey]
const VEL_ALIAS = {
  'velocity.jump.y': ['velocity.jump.neu', 1],
  'velocity.runjump.y': ['velocity.runjump.fwd', 1, 'velocity.jump.neu'],
  'velocity.runjump.fwd.x': ['velocity.runjump.fwd', 0, 'velocity.jump.fwd'],
  'velocity.runjump.back.x': ['velocity.runjump.back', 0, 'velocity.jump.back'],
  'velocity.runjump.fwd.y': ['velocity.runjump.fwd', 1, 'velocity.jump.neu'],
  'velocity.runjump.back.y': ['velocity.runjump.back', 1, 'velocity.jump.neu'],
  'velocity.airjump.y': ['velocity.airjump.neu', 1, 'velocity.jump.neu'],
  'velocity.airjump.neu.x': ['velocity.airjump.neu', 0, 'velocity.jump.neu'],
  'velocity.airjump.neu.y': ['velocity.airjump.neu', 1, 'velocity.jump.neu'],
  'velocity.airjump.fwd.x': ['velocity.airjump.fwd', 0, 'velocity.jump.fwd'],
  'velocity.airjump.back.x': ['velocity.airjump.back', 0, 'velocity.jump.back'],
};
const CTRL = {
  changestate(p, c) { p.changeState(p.n(c, 'value'), p.has(c, 'ctrl') ? truthy(p.vals(c, 'ctrl')[0]) : undefined, p.has(c, 'anim') ? p.n(c, 'anim') : undefined); },
  selfstate(p, c) { p.changeState(p.n(c, 'value'), p.has(c, 'ctrl') ? truthy(p.vals(c, 'ctrl')[0]) : undefined, p.has(c, 'anim') ? p.n(c, 'anim') : undefined, true); },
  changeanim(p, c) { p.setAnim(p.n(c, 'value'), p.n(c, 'elem', 0)); },
  changeanim2(p, c) { const o = p.stateOwner && p.stateOwner !== p ? p.stateOwner : null; const no = p.n(c, 'value'); p.setAnim(no, p.n(c, 'elem', 0), o && o.c.anims.has(no) ? o : null); },
  ctrlset(p, c) { p.ctrl = truthy(p.vals(c, 'value')[0]); },
  velset(p, c) { if (p.has(c, 'x')) p.vel[0] = p.n(c, 'x'); if (p.has(c, 'y')) p.vel[1] = p.n(c, 'y'); },
  veladd(p, c) { if (p.has(c, 'x')) p.vel[0] += p.n(c, 'x'); if (p.has(c, 'y')) p.vel[1] += p.n(c, 'y'); },
  velmul(p, c) { if (p.has(c, 'x')) p.vel[0] *= p.n(c, 'x'); if (p.has(c, 'y')) p.vel[1] *= p.n(c, 'y'); },
  posset(p, c) { if (p.has(c, 'x')) p.pos[0] = p.n(c, 'x') * 1 + 0; if (p.has(c, 'y')) p.pos[1] = p.n(c, 'y'); },
  posadd(p, c) { if (p.has(c, 'x')) p.pos[0] += p.n(c, 'x') * p.facing; if (p.has(c, 'y')) p.pos[1] += p.n(c, 'y'); },
  posfreeze(p, c) { if (!p.has(c, 'value') || truthy(p.vals(c, 'value')[0])) p.posFreeze = true; },
  turn(p) { p.facing = -p.facing; },
  // Null with mugenweb.zoom (MUGEN-web extension; a plain Null elsewhere): everyone but this fighter and its targets
  // freezes and the view zooms in on them, for as long as the controller keeps firing
  null(p, c) { if (c.params['mugenweb.snap'] !== undefined) snap(p); if (c.params['mugenweb.zoom'] === undefined) return; p.assert.add('mugenweb.cinematic'); p.cineZoom = num(p.ev(c.params['mugenweb.zoom'])(p)); },
  statetypeset(p, c) { const L = k => { const v = c.params[k]; return v ? v.trim()[0].toUpperCase() : null; }; if (L('statetype') && L('statetype') !== 'U') p.stateType = L('statetype'); if (L('movetype') && L('movetype') !== 'U') p.moveType = L('movetype'); if (L('physics') && L('physics') !== 'U') p.physics = L('physics'); },
  varset(p, c) { setVars(p, c, false); }, varadd(p, c) { setVars(p, c, true); },
  varrangeset(p, c) { const v = p.n(c, 'value'); const f = p.has(c, 'fvalue'); const a = p.n(c, 'first', 0), b = p.n(c, 'last', f ? 39 : 59); const arr = f ? p.fvars : p.vars; for (let i = a; i <= b; i++) arr[i] = f ? p.n(c, 'fvalue') : v; },
  varrandom(p, c) { const r = p.vals(c, 'range'); const lo = r && r[1] !== undefined ? num(r[0]) : 0, hi = r ? num(r[1] ?? r[0]) : 1000; p.vars[p.n(c, 'v')] = lo + p.g.rand(hi - lo + 1); },
  lifeadd(p, c) { p.life = Math.max(0, Math.min(p.consts('data.life')[0], p.life + p.n(c, 'value'))); },
  poweradd(p, c) { p.power = Math.max(0, Math.min(p.consts('data.power')[0], p.power + p.n(c, 'value'))); },
  lifeset(p, c) { p.life = p.n(c, 'value'); }, powerset(p, c) { p.power = p.n(c, 'value'); },
  gravity(p) { p.vel[1] += p.consts('movement.yaccel')[0]; },
  explod(p, c) { spawnExplod(p, c); },
  removeexplod(p, c) { const id = p.has(c, 'id') ? p.n(c, 'id') : null; p.g.explods = p.g.explods.filter(e => !(e.owner === p && (id === null || e.id === id))); },
  modifyexplod(p, c) { const id = p.n(c, 'id', -1); for (const e of p.g.explods) if (e.owner === p && (id < 0 || e.id === id)) { const v = p.vals(c, 'vel'); if (v) e.vel = [num(v[0] ?? 0), num(v[1] ?? 0)]; if (p.has(c, 'removetime')) e.removeTime = p.n(c, 'removetime'); if (p.has(c, 'anim')) e.anim.set(p.n(c, 'anim')); } },
  helper(p, c) { spawnHelper(p, c); },
  projectile(p, c) { spawnProjectile(p, c); },
  destroyself(p) { if (p.isHelper) p.destroyed = true; },
  pause(p, c) { startPause(p, c, false); }, superpause(p, c) { startPause(p, c, true); },
  envshake(p, c) { startShake(p, c); },
  playsnd(p, c) {
    const raw = c.params.value; if (!raw) return;
    const parts = splitTop(raw); let pre = 'S', g = parts[0] || '0';
    const m = /^([FfSs])\s*(.*)$/.exec(g); if (m) { pre = m[1].toUpperCase(); g = m[2]; } else pre = 'S';
    const group = Math.trunc(num(p.ev(g)(p))), no = Math.trunc(num(p.ev(parts[1] || '0')(p)));
    p.g.playSound(p, pre === 'F' ? null : p.c.snd, group, no, { volume: p.n(c, 'volume', 0), freqmul: p.n(c, 'freqmul', 1), pan: p.n(c, 'pan', 0), channel: p.has(c, 'channel') ? p.n(c, 'channel') : -1, loop: p.n(c, 'loop', 0), fight: pre === 'F' });
  },
  hitoverride(p, c) {
    const spec = (c.params.attr || 'SCA, AA, AP').split(',').map(x => x.trim().toUpperCase());
    const slot = p.n(c, 'slot', 0); p.hitOverrides = p.hitOverrides.filter(h => h.slot !== slot);
    if (p.n(c, 'time', 1) === 0) return;   // time = 0 switches that slot off (how a parry is reset)
    p.hitOverrides.push({ slot, spec, stateno: p.n(c, 'stateno', -1), time: Math.max(1, p.n(c, 'time', 1)) + 1, forceair: p.n(c, 'forceair', 0), keepstate: p.n(c, 'keepstate', 0), iframes: p.n(c, 'mugenweb.iframes', 0) });
    p.hitOverrides.sort((x, y) => x.slot - y.slot);   // the lowest slot that matches wins
  },
  reversaldef(p, c) {
    const spec = (c.params['reversal.attr'] || 'SCA, AA, AP').split(',').map(x => x.trim().toUpperCase());
    const pt = p.vals(c, 'pausetime') || [0, 0];
    p.reversal = { spec, p1pause: num(pt[0] ?? 0), p2pause: num(pt[1] ?? 0), p1stateno: p.n(c, 'p1stateno', -1), p2stateno: p.n(c, 'p2stateno', -1) };
  },
  hitfallset(p, c) { const v = p.n(c, 'value', -1); if (v >= 0) p.gh.fall = v ? 1 : 0; },
  hitfalldamage() {}, hitfallvel(p) { if (p.moveType !== 'H') return; const g = p.gh; if (g.fallXvel !== null && g.fallXvel !== undefined) p.vel[0] = g.fallXvel; p.vel[1] = g.fallYvel ?? -4.5; },
  hitdef(p, c) { p.hitdef = parseHitDef(p, c); },
  width(p, c) { const v = p.vals(c, 'value'); if (v) p.widthOv = [num(v[0]), num(v[1] ?? v[0])]; },
  nothitby(p, c) { addNhb(p, c, 'not'); }, hitby(p, c) { addNhb(p, c, 'only'); },
  targetstate(p, c) { const st = p.n(c, 'value'); for (const t of p.tgt(c)) { t.stateOwner = p; t.enterState(st, { keepTargets: true }); } },
  targetbind(p, c) { const v = p.vals(c, 'pos') || [0, 0]; p.bind = { x: num(v[0] ?? 0), y: num(v[1] ?? 0), t: p.n(c, 'time', 1) }; for (const t of p.tgt(c)) t.boundTo = { who: p, x: num(v[0] ?? 0), y: num(v[1] ?? 0), t: p.n(c, 'time', 1) }; },
  targetlifeadd(p, c) { const a = p.n(c, 'value'); for (const t of p.tgt(c)) { const was = t.life, hit = a < 0 && !p.n(c, 'mugenweb.disintegrate', 0) && (t.root || t) !== (p.root || p) ? -dampen(t, -a) : a; t.life = Math.max(t.assert.has('noko') || (p.has(c, 'kill') && !p.n(c, 'kill', 1)) ? 1 : 0, Math.min(t.consts('data.life')[0], t.life + hit)); if (was > 0 && t.life <= 0 && p.n(c, 'mugenweb.disintegrate', 0)) disintegrate(t); } },
  targetfacing(p, c) { const v = p.n(c, 'value'); for (const t of p.tgt(c)) t.facing = v > 0 ? p.facing : -p.facing; },
  targetveladd(p, c) { for (const t of p.tgt(c)) { if (p.has(c, 'x')) t.vel[0] += p.n(c, 'x'); if (p.has(c, 'y')) t.vel[1] += p.n(c, 'y'); } },
  targetvelset(p, c) { for (const t of p.tgt(c)) { if (p.has(c, 'x')) t.vel[0] = p.n(c, 'x'); if (p.has(c, 'y')) t.vel[1] = p.n(c, 'y'); } },
  targetpoweradd(p, c) { const a = p.n(c, 'value'); for (const t of p.tgt(c)) t.power = Math.max(0, t.power + a); },
  assertspecial(p, c) { for (const k of ['flag', 'flag2', 'flag3']) if (c.params[k]) p.assert.add(c.params[k].toLowerCase()); },
};
const bindTo = (who, p, c) => { if (!who) return; const v = p.vals(c, 'pos') || [0, 0]; p.boundTo = { who, x: num(v[0] ?? 0), y: num(v[1] ?? 0), t: p.has(c, 'time') ? p.n(c, 'time') : 1, face: p.has(c, 'facing') ? Math.sign(p.n(c, 'facing')) : 0 }; };
CTRL.bindtoparent = (p, c) => bindTo(p.parent, p, c);
CTRL.bindtoroot = (p, c) => bindTo(p.root, p, c);
CTRL.bindtotarget = (p, c) => bindTo(p.tgt(c)[0], p, c);
CTRL.parentvarset = (p, c) => { if (p.parent) setVars(p, c, false, p.parent); };
CTRL.parentvaradd = (p, c) => { if (p.parent) setVars(p, c, true, p.parent); };
CTRL.hitvelset = (p, c) => { const gh = p.gh || {}; if (p.has(c, 'x') ? p.n(c, 'x') : 1) p.vel[0] = gh.xvel || 0; if (p.has(c, 'y') ? p.n(c, 'y') : 1) p.vel[1] = gh.yvel || 0; };
// AttackDist edits the current HitDef's guard distance directly (Ikemen: crun.hitdef.guard_dist_x)
CTRL.attackdist = (p, c) => { if (p.hitdef && p.has(c, 'value')) p.hitdef.guardDistX = Math.max(0, p.n(c, 'value')); };
CTRL.envcolor = (p, c) => { const v = p.has(c, 'value') ? p.vals(c, 'value') : [255, 255, 255], cl = x => Math.max(0, Math.min(255, Math.round(x || 0))); p.g.envColor = { r: cl(v[0] ?? 255), g: cl(v[1] ?? 255), b: cl(v[2] ?? 255), time: p.has(c, 'time') ? p.n(c, 'time') : 1, under: p.has(c, 'under') && p.n(c, 'under') !== 0 }; };
CTRL.movehitreset = p => { p.moveContact = 0; p.moveHit = 0; p.moveGuarded = 0; };
// ---- Trans / angle / damage multipliers (Ikemen bytecode.go: trans, angleDraw/Set/Add/Mul, attackMulSet, defenceMulSet, hitAdd)
CTRL.trans = (p, c) => {
  const kind = String(c.params.trans ?? 'default').trim().toLowerCase();
  const def = { default: [255, 0], none: [255, 0], add: [255, 255], add1: [255, 128], addalpha: [255, 0], sub: [255, 255], subadd: [255, 255] }[kind];
  if (!def) return;
  let [s, d] = def; if (p.has(c, 'alpha')) { const v = p.vals(c, 'alpha'); if (v[0] !== undefined) s = num(v[0]); if (v[1] !== undefined) d = num(v[1]); }
  p.transNow = kind === 'default' || kind === 'none' ? null : { kind, s: Math.max(0, Math.min(255, s)), d: Math.max(0, Math.min(255, d)) };
};
const rot = p => p.rot ||= { a: 0, x: 0, y: 0 };
CTRL.angleset = (p, c) => { const r = rot(p); r.a = p.n(c, 'value', 0); r.x = p.n(c, 'x', 0); r.y = p.n(c, 'y', 0); };
CTRL.angleadd = (p, c) => { const r = rot(p); if (p.has(c, 'value')) r.a += p.n(c, 'value'); if (p.has(c, 'x')) r.x += p.n(c, 'x'); if (p.has(c, 'y')) r.y += p.n(c, 'y'); };
CTRL.anglemul = (p, c) => { const r = rot(p); r.a *= p.n(c, 'value', 0); r.x *= p.n(c, 'x', 0); r.y *= p.n(c, 'y', 0); };
CTRL.angledraw = (p, c) => {
  const r = rot(p);
  if (p.has(c, 'value')) r.a = p.n(c, 'value');
  if (p.has(c, 'x')) r.x = p.n(c, 'x');
  if (p.has(c, 'y')) r.y = p.n(c, 'y');
  const sc = p.has(c, 'scale') ? p.vals(c, 'scale') : [1, 1];
  p.angDraw = { sx: num(sc[0] ?? 1), sy: num(sc[1] ?? sc[0] ?? 1) };
};
CTRL.attackmulset = (p, c) => {
  if (!p.attackMul) p.attackMul = [1, 1, 1, 1];
  if (p.has(c, 'value')) { const v = p.n(c, 'value'); p.attackMul = [v, v, v, v]; }
  if (p.has(c, 'damage')) p.attackMul[0] = p.n(c, 'damage');
  if (p.has(c, 'redlife')) p.attackMul[1] = p.n(c, 'redlife');
};
CTRL.defencemulset = (p, c) => {
  const val = p.n(c, 'value', 1), mulType = p.has(c, 'multype') ? p.n(c, 'multype') : 0;
  p.customDefense = mulType !== 0 ? val : 1 / (val || 1);
  p.defMulDelay = p.has(c, 'onhit') ? p.n(c, 'onhit') !== 0 : true;   // Mugen characters: applies only while being hit
};
CTRL.hitadd = (p, c) => {
  const n = Math.trunc(p.n(c, 'value', 0)); if (!n) return;
  p.hitCount = (p.hitCount || 0) + n; p.uniqHitCount = (p.uniqHitCount || 0) + n;
  const t = p.targets && p.targets[0]; if (t) t.comboCount = (t.comboCount || 0) + n;
};
CTRL.sprpriority = (p, c) => { p.sprPriority = p.n(c, 'value', 0); };
// ---- PalFX / AllPalFX / AfterImage (Ikemen bytecode.go palFX.runSub, afterImage.runSub; char.go AfterImage.setup)
function readFx(p, c) {
  const v3 = (k, d) => { if (!p.has(c, k)) return d.slice(); const v = p.vals(c, k).map(num); return [v[0] ?? d[0], v[1] ?? d[1], v[2] ?? d[2]]; };
  const sin3 = k => { if (!p.has(c, k)) return [[0, 0, 0], 0]; const v = p.vals(c, k).map(num); let per = v[3] || 0, amp = [v[0] || 0, v[1] || 0, v[2] || 0]; if (per < 0) { per = -per; amp = amp.map(x => -x); } return [amp, per]; };
  const sin1 = k => { if (!p.has(c, k)) return [0, 0]; const v = p.vals(c, k).map(num); let per = v[1] || 0, amp = v[0] || 0; if (per < 0) { per = -per; amp = -amp; } return [amp, per]; };
  const [sa, sap] = sin3('sinadd'), [sm, smp] = sin3('sinmul'), [sc, scp] = sin1('sincolor'), [sh, shp] = sin1('sinhue'), [ss, ssp] = sin1('sinscroll');
  return { time: p.n(c, 'time', 1), add: v3('add', [0, 0, 0]), mul: v3('mul', [256, 256, 256]), color: p.has(c, 'color') ? p.n(c, 'color') : 256, invertall: p.has(c, 'invertall') && p.n(c, 'invertall') !== 0, invb: p.has(c, 'invertblend') ? Math.max(-1, Math.min(2, Math.trunc(p.n(c, 'invertblend')))) : -2,
    sinadd: sa, sinaddP: sap, sinmul: sm, sinmulP: smp, sincolor: sc, sincolorP: scp, hue: p.has(c, 'hue') ? p.n(c, 'hue') : 0, scroll: p.has(c, 'scroll') ? p.n(c, 'scroll') : 0, sinhue: sh, sinhueP: shp, sinscroll: ss, sinscrollP: ssp, t: 0 };
}
CTRL.palfx = (p, c) => { if (p.isHelper && !p.ownpal) return; p.palfx = readFx(p, c); };
CTRL.allpalfx = (p, c) => { const f = readFx(p, c); f.invb = Math.max(0, Math.min(1, f.invb)); p.g.allPalFX = f; };
// BGPalFX (Ikemen bytecode.go bgPalFX): the same colour effect, applied to the stage's backgrounds
CTRL.bgpalfx = (p, c) => { p.g.bgPalFX = readFx(p, c); };
// MapSet / MapAdd and their Parent / Root / Team forms (Ikemen char.go mapSet): a named number kept on the character, read back with Map(name)
function mapWrite(p, c, kind, add) {
  const raw = String(c.params.map ?? '').trim().replace(/^"|"$/g, '').toLowerCase(); if (!raw) return;
  const key = p.has(c, 'index') ? raw + '_' + Math.trunc(p.n(c, 'index')) : raw, v = p.n(c, 'value', 0);
  const put = t => { t.maps = t.maps || new Map(); t.maps.set(key, add ? (t.maps.get(key) || 0) + v : v); };
  if (kind === 'self') put(p);
  else if (kind === 'parent') put(p.parent || p);
  else if (kind === 'root') put(p.root || p);
  else { const r = p.root || p; for (const q of p.g.teams ? p.g.teams[r.side].members : p.g.players.filter(x => x.side === r.side)) put(q); }
}
for (const k of ['self', 'parent', 'root', 'team']) for (const add of [false, true]) CTRL[(k === 'self' ? '' : k) + 'map' + (add ? 'add' : 'set')] = (p, c) => mapWrite(p, c, k, add);
function transKind(p, c) {
  const kind = String(c.params.trans ?? 'none').trim().toLowerCase();
  if (kind === 'none' || kind === 'default' || !['add', 'add1', 'addalpha', 'sub', 'subadd'].includes(kind)) return null;
  const def = { add: [255, 255], add1: [255, 128], addalpha: [255, 0], sub: [255, 255], subadd: [255, 255] }[kind];
  let [s, d] = def; if (p.has(c, 'alpha')) { const v = p.vals(c, 'alpha'); if (v[0] !== undefined) s = num(v[0]); if (v[1] !== undefined) d = num(v[1]); }
  return { kind, s: Math.max(0, Math.min(255, s)), d: Math.max(0, Math.min(255, d)) };
}
CTRL.afterimage = (p, c) => {
  const v3 = (k, d) => { if (!p.has(c, k)) return d.slice(); const v = p.vals(c, k).map(num); return [v[0] ?? d[0], v[1] ?? d[1], v[2] ?? d[2]]; };
  p.aimg = {
    time: p.n(c, 'time', 1), length: Math.max(0, Math.min(60, Math.trunc(p.n(c, 'length', 20)))), timegap: Math.max(1, Math.trunc(p.n(c, 'timegap', 1))), framegap: Math.max(1, Math.trunc(p.n(c, 'framegap', 4))),
    trans: transKind(p, c), bright: v3('palbright', [30, 30, 30]), contrast: v3('palcontrast', [120, 120, 220]), post: v3('palpostbright', [0, 0, 0]), add: v3('paladd', [10, 10, 25]),
    mul: p.has(c, 'palmul') ? v3('palmul', [0.65, 0.65, 0.75]) : [0.65, 0.65, 0.75], hue: p.has(c, 'palhue') ? p.n(c, 'palhue') : 0, scroll: p.has(c, 'palscroll') ? p.n(c, 'palscroll') : 0, color: p.has(c, 'palcolor') ? p.n(c, 'palcolor') : 256, invertall: p.has(c, 'palinvertall') && p.n(c, 'palinvertall') !== 0,
    hist: [], count: 0,
  };
};
CTRL.afterimagetime = (p, c) => { if (!p.aimg) return; let t = p.n(c, 'time', 0); if (t === 1) t = 0; p.aimg.time = t; p.aimg.count = 0; };
// MakeDust: fightfx animation 120 (the "F" common effects), placed relative to the character, at most one per `spacing` ticks
CTRL.makedust = (p, c) => {
  const g = p.g, lb = g.lifebar; if (p.assert.has('nomakedust') || !(lb && lb.fxSff && lb.fxAir.has(120))) return;
  const spacing = Math.max(1, Math.trunc(p.n(c, 'spacing', 3)));
  if ((p.dustGap ?? 99) < spacing) return;
  p.dustGap = 0;
  const off = p.consts('size.draw.offset') || [0, 0];
  for (const k of ['pos', 'pos2']) {
    if (k === 'pos2' && !p.has(c, 'pos2')) break;
    const v = p.has(c, k) ? p.vals(c, k).map(num) : [0, 0];
    const r = new AnimRunner(lb.fxAir); r.set(120);
    g.fx.push({ owner: p, own: false, anim: r, x: p.pos[0] + ((v[0] || 0) - (off[0] || 0)) * p.facing, y: p.pos[1] + (v[1] || 0) - (off[1] || 0), facing: p.facing, age: 0 });
  }
};
// ---- ScreenBound / PlayerPush / Offset / StopSnd / SndPan / RemapPal / FallEnvShake (Ikemen bytecode.go)
// Defaults are restored every tick, so a controller must keep firing (Ikemen: setCSF defaults in Char.update)
CTRL.screenbound = (p, c) => { const v = p.vals(c, 'value'); p.screenBound = v && v[0] !== undefined ? truthy(v[0]) : false; const m = p.vals(c, 'movecamera'); p.moveCam = m && m[0] !== undefined ? truthy(m[0]) : false; };
CTRL.playerpush = (p, c) => { if (p.has(c, 'value')) p.pushOn = p.n(c, 'value') !== 0; };
CTRL.offset = (p, c) => { p.drawOff = [p.n(c, 'x', 0), p.n(c, 'y', 0)]; };
CTRL.stopsnd = (p, c) => { const ch = p.n(c, 'channel', -1); if (ch < 0) p.g.audio.stopAllOwners(); else p.g.audio.stopChannel(p.id, ch); };
CTRL.sndpan = (p, c) => { const ch = p.n(c, 'channel', -1), pan = p.has(c, 'abspan') ? p.n(c, 'abspan') : p.n(c, 'pan', 0); p.g.audio.panChannel(p.id, ch, pan); };
CTRL.remappal = (p, c) => {   // swap a palette bank for another one (SFFv2 palette groups); sprites keep their own palette otherwise
  const src = (p.vals(c, 'source') || []).map(num), dst = (p.vals(c, 'dest') || []).map(num);
  if (src[0] === undefined || dst[0] === undefined || src[0] < 0 || dst[0] < 0) return;
  (p.palRemap ||= new Map()).set(src[0] + ',' + (src[1] || 0), dst[0] + ',' + (dst[1] || 0)); p.palRemapSig = [...p.palRemap].join(';');
};
CTRL.fallenvshake = p => { const f = p.gh && p.gh.fallShake; if (f && f.time > 0) { p.g.shake = { t: f.time, ampl: Math.abs(f.ampl) || 4, freq: Math.max(1, f.freq) }; f.time = 0; } };
// VictoryQuote: which [Quotes] entry the victory screen shows for this player's team (-1 = random). Ikemen sets it on the root.
CTRL.victoryquote = (p, c) => { (p.root || p).winQuote = Math.trunc(p.n(c, 'value', -1)); };
// GameMakeAnim: a fightfx.air animation at pos (relative to the player, mirrored by facing), plus an optional random offset
CTRL.gamemakeanim = (p, c) => {
  const g = p.g, lb = g.lifebar, n = Math.trunc(p.n(c, 'value', 0)); if (!(lb && lb.fxSff && lb.fxAir.has(n))) return;
  const v = p.has(c, 'pos') ? p.vals(c, 'pos').map(num) : [0, 0], rn = p.has(c, 'random') ? p.vals(c, 'random').map(num) : [0, 0];
  const r = new AnimRunner(lb.fxAir); r.set(n);
  g.fx.push({ owner: p, own: false, anim: r, x: p.pos[0] + ((v[0] || 0) + (Math.random() * 2 - 1) * (rn[0] || 0)) * p.facing, y: p.pos[1] + (v[1] || 0) + (Math.random() * 2 - 1) * (rn[1] || 0), facing: p.facing, age: 0 });
};
for (const n of [
  'targetdrop',
  'bgpalfx', 'forcefeedback', 'screenremaptype', 'text', 'displaytoclipboard', 'appendtoclipboard', 'clearclipboard', 'mapset', 'turn_', 'lifeset_']) if (!CTRL[n]) CTRL[n] = () => {};

function setVars(p, c, add, tgt = p) {
  for (const vp of c.varParams) {
    const idx = Math.trunc(num(p.ev(vp.index)(p))), val = num(p.ev(vp.value)(p));
    const arr = vp.kind === 'var' ? tgt.vars : vp.kind === 'fvar' ? tgt.fvars : vp.kind === 'sysvar' ? tgt.sysvars : tgt.sysfvars;
    const isF = vp.kind.endsWith('fvar');
    if (idx < 0 || idx >= arr.length) continue;
    arr[idx] = add ? arr[idx] + val : val;
    if (!isF) arr[idx] = Math.trunc(arr[idx]);
  }
  if (c.params.v !== undefined) { const i = p.n(c, 'v'); const val = p.n(c, 'value'); p.vars[i] = add ? p.vars[i] + val : val; }
  if (c.params.fv !== undefined) { const i = p.n(c, 'fv'); const val = p.n(c, 'value'); p.fvars[i] = add ? p.fvars[i] + val : val; }
}

// sparkno is an expression like any other, and some characters use it to set a variable their own spark helper reads
// (Dr. Doom: "-1 + 0 * (var(33) := 8012)"). The optional F / S prefix is split off first.
function sparkRef(p, raw, dflt) {
  const m = /^\s*(?:([FfSs])(?=\s*[-\d(]))?\s*(.*)$/s.exec(raw === undefined || raw === null ? '' : String(raw));
  if (!m[2].trim() || /^-?\d+\s*$/.test(m[2])) return parseSparkRef(raw, dflt);
  return { ffx: (m[1] || 'f').toLowerCase(), n: Math.trunc(num(p.ev(m[2])(p))) };
}

export function parseHitDef(p, c) {
  const str = k => (c.params[k] || '').replace(/\s/g, '');
  const attr = (c.params.attr || '').split(',').map(s => s.trim().toUpperCase());
  const h = { attr: { state: attr[0] || 'S', types: attr.slice(1) }, raw: c.params };
  const v = k => p.vals(c, k);
  const nn = (k, d) => { const x = v(k); return x && x[0] !== undefined ? num(x[0]) : d; };
  h.damage = [nn('damage', 0), (v('damage') || [])[1] === undefined ? 0 : num(v('damage')[1])];
  h.pausetime = [nn('pausetime', 0), (v('pausetime') || [])[1] === undefined ? 0 : num(v('pausetime')[1])];
  h.shaketime = h.pausetime;
  h.groundType = str('ground.type') || 'High'; h.airType = str('air.type') || h.groundType;
  h.guardflag = str('guardflag').toUpperCase();
  h.hitflag = (str('hitflag') || 'MAF').toUpperCase();
  h.groundVel = [nn('ground.velocity', 0), (v('ground.velocity') || [])[1] === undefined ? 0 : num(v('ground.velocity')[1])];
  h.airVel = [nn('air.velocity', 0), (v('air.velocity') || [])[1] === undefined ? 0 : num(v('air.velocity')[1])];
  h.groundHitTime = nn('ground.hittime', 0); h.guardHitTime = nn('guard.hittime', h.groundHitTime); h.airHitTime = nn('air.hittime', 20);
  h.animType = str('animtype') || 'Light'; h.priority = parseInt((c.params.priority || '4').split(',')[0], 10) || 4; h.prioType = ((c.params.priority || '').split(',')[1] || 'Hit').trim(); h.fall = nn('fall', 0);
  h.id = nn('id', 0); h.chainid = nn('chainid', -1); h.nochainid = [nn('nochainid', -1)];
  h.execute = nn('mugenweb.execute', -1); h.p1stateno = nn('p1stateno', -1); h.p2stateno = nn('p2stateno', -1);
  h.spark = sparkRef(p, c.params.sparkno, p.consts('data.sparkno')[0]); h.guardSpark = sparkRef(p, c.params['guard.sparkno'], p.consts('data.guard.sparkno')[0]); h.sparkxy = v('sparkxy') || [0, 0];
  h.hitSound = parseSndRef(c.params.hitsound); h.guardSound = parseSndRef(c.params.guardsound); h.hitSndCh = nn('hitsound.channel', p.consts('data.hitsound.channel')[0]); h.guardSndCh = nn('guardsound.channel', p.consts('data.guardsound.channel')[0]);
  h.airJuggle = nn('air.juggle', 0); h.snap = v('snap'); h.kill = nn('kill', 1); h.guardKill = nn('guard.kill', 1); h.fallYvel = nn('fall.yvelocity', -4.5); h.fallXvel = c.params['fall.xvelocity'] !== undefined ? nn('fall.xvelocity', 0) : null; h.fallRecover = nn('fall.recover', 1); h.fallRecoverTime = nn('fall.recovertime', 4); h.fallDamage = nn('fall.damage', 0); h.fallKill = nn('fall.kill', 1); h.disintegrate = nn('mugenweb.disintegrate', 0);
  h.guardVel = c.params['guard.velocity'] !== undefined ? nn('guard.velocity', 0) : null; h.slideTime = nn('ground.slidetime', 0); h.guardSlideTime = nn('guard.slidetime', h.guardHitTime); h.airguardVel = v('airguard.velocity'); h.fallCurve = 0;
  h.cornerPush = {}; for (const k of ['ground', 'air', 'down', 'guard', 'airguard']) h.cornerPush[k] = c.params[k + '.cornerpush.veloff'] !== undefined ? nn(k + '.cornerpush.veloff', 0) : null;   // null = the 1.3x default
  h.fallShake = { time: nn('fall.envshake.time', 0), freq: nn('fall.envshake.freq', 60), ampl: nn('fall.envshake.ampl', -4) };
  h.givepower = [nn('getpower', -1)]; h.p1facing = nn('p1facing', 0); h.p2facing = nn('p2facing', 0);
  return h;
}
function parseSndRef(raw) {
  if (!raw) return null;
  const parts = raw.split(',').map(s => s.trim()); let fight = true, g = parts[0];
  const m = /^([FfSs])(.*)$/.exec(g); if (m) { fight = m[1].toUpperCase() === 'F'; g = m[2]; }
  return { fight, g: parseInt(g, 10) || 0, n: parseInt(parts[1], 10) || 0 };
}
function addNhb(p, c, kind) {
  const t = Math.max(1, p.n(c, 'time', 1));
  for (const k of ['value', 'value2']) if (c.params[k]) p.nhb.push({ kind, spec: c.params[k].split(',').map(s => s.trim().toUpperCase()), time: t + 1 });
}
export function attrMatch(attr, spec) {
  const states = spec[0] || '', types = spec.slice(1);
  if (![...attr.state].some(ch => states.includes(ch))) return false;
  const t = attr.types[0];
  return types.length === 0 || types.includes(t) || (!!t && types.includes('A' + t[1]));   // AA / AT / AP: every class of attack, throw or projectile
}
export { CTRL };
