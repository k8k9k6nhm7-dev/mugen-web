import { stunInput, stunTick, drawStun, drawStunBars } from './stun.js';
import { recordInput, drawInputs } from './training.js';
import { tickScore, drawScore } from './score.js';
import { tickTime, drawTime } from './timeattack.js';
import { BOSS_BUFF, tickBoss, tickPhases, drawPhases, isDark, darken, isCore } from './boss.js';
import { tickDust, drawDust, drawCaptives, drawCaptureSmoke, isCaptured } from './dust.js';
import { drawStones } from './stones.js';
import { trackDamage, drawDamage } from './dmgnum.js';
import { tickMinions, dismissAll, minionInput, tintMinion, drawMinionBars } from './minion.js';
// Game loop, rendering, and input.
import { Player, T, KEY, EV } from './engine.js';
import { compile } from './expr.js';
import { resolveHits, projectileCanHit, projectileOnHit } from './combat.js';
import { updateExplods, updateProjectiles } from './entities.js';
import { AudioManager } from './snd.js';
import { spriteToImageData, parseAct } from './sff.js';
import { Round } from './round.js';
import { Lifebar } from './lifebar.js';
import { ComboCounter } from './combo.js';
import { Stage, StageCamera } from './stage.js';
import { tickFx, drawFx } from './fx.js';

// extra input bits (not part of the character's commands): Tag swap forward / back
export const TAGF = 2048, TAGB = 4096, TAGM = TAGF | TAGB;

// SFF v1 has no palette groups: every sprite carries its own 256 colours. A sprite follows the chosen .act only if its colours are (mostly) the
// character's main ones (sprite 0,0) at the indices it actually uses; super portraits, full-screen cut-ins and effects keep their own.
function usesMainPal(c, sp) {
  if (sp.mainPal !== undefined) return sp.mainPal;
  const ref = c.sff.sprites.get('0,0') || c.sff.sprites.get('0,1');
  if (!ref || !ref.pal || !sp.pal || !sp.pix || sp.pal === ref.pal) return (sp.mainPal = true);
  // body sprites may have been saved with any of the character's own palettes, so compare against each of them
  const refs = c.mainRefs ||= [ref.pal, ...Object.values(c.palFiles || {}).filter(Boolean).map(parseAct)];
  const used = new Set(sp.pix); used.delete(0);
  return (sp.mainPal = !used.size || refs.some(r => { let same = 0; for (const i of used) if (sp.pal[i] === r[i]) same++; return same / used.size >= 0.6; }));
}
export class Game {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.players = []; this.tickCount = 0; this.seed = 12345; this.exprCache = new Map();
    this.screenW = 320; this.screenH = 240; this.groundY = 200; this.camera = { x: 0, y: 0, scale: 1 }; this.stageHalf = 400; this.stage = null; this.scam = null; this.bgm = null;
    this.logs = []; this.imgCache = new Map(); this.sparks = []; this.fx = []; this.koTimer = 0; this.helpers = []; this.explods = []; this.projectiles = []; this.pause = null; this.shake = null; this.round = null; this.opts = null; this.teams = null; this.ghosts = []; this.tagPrev = [0, 0]; this.zoom = 1; this.focus = [0, -70]; this.cine = null; this.lifebar = null; this.audio = new AudioManager();
  }
  rand(n) { this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff; return (this.seed >> 8) % n; }
  warn(m) { if (this.logs.length < 200) this.logs.push(m); console.warn(m); }
  expr(src) {
    let f = this.exprCache.get(src);
    if (!f) {
      try { f = compile(src, T, m => this.warn(m + ' in "' + src + '"')); } catch (e) { this.warn('Bad expression "' + src + '": ' + e.message); f = () => 0; }
      const f0 = f; let depth = 0; f = pl => { if (depth++ === 0) EV.p = pl; try { return f0(pl); } finally { depth--; } };
      this.exprCache.set(src, f);
    }
    return f;
  }
  playSound(p, snd, group, no, opts) {
    if (opts.fight) {
      const lb = this.lifebar, k = group + ',' + no, src = lb && (lb.commonSnd.has(k) ? lb.commonSnd : lb.snd.has(k) ? lb.snd : null);
      if (src) this.audio.play(src, group, no, { ...opts, owner: p.id }); else if (!lb) this.audio.synth(group, no);
      return;
    }
    this.audio.play(snd, group, no, { ...opts, owner: p.id });
  }
  chars() { return this.helpers.length ? [...this.players, ...this.helpers] : this.players; }
  // Ikemen "enemy" / P2: the nearest opponent, preferring one that is still standing
  enemyOf(p) {
    const r = p.root || p; let best = null, bd = Infinity;
    for (const q of this.players) { if (q.side === r.side) continue; const d = Math.abs(q.pos[0] - r.pos[0]) + (q.life > 0 ? 0 : 1e6); if (d < bd) { bd = d; best = q; } }
    return best;
  }
  partnerOf(p) {
    const r = p.root || p; let best = null, bd = Infinity;
    for (const q of this.players) { if (q === r || q.side !== r.side) continue; const d = Math.abs(q.pos[0] - r.pos[0]); if (d < bd) { bd = d; best = q; } }
    return best;
  }
  // ---- teams. cfg[side] = { mode: 'single'|'simul'|'turns', members: [Player] }. players holds who is on screen, ordered
  // like Ikemen's player numbers: P1, P2, P3 (P1's partner), P4 (P2's partner), ...
  setupTeams(cfg) {
    this.teams = cfg.map(t => ({ mode: t.mode, n: t.members.length, members: t.members, idx: 0 }));
    this.teams.forEach((t, s) => t.members.forEach((m, k) => { m.side = s; m.slot = k; m.facing = s === 0 ? 1 : -1; m.keepLife = null; }));
    this.refreshTeams();
  }
  refreshTeams() {
    const T = this.teams, list = [], maxN = Math.max(...T.map(t => t.n));
    for (let k = 0; k < maxN; k++) for (let s = 0; s < 2; s++) {
      const t = T[s]; let p = null;
      if (t.mode === 'turns' || t.mode === 'tag') { if (k === 0) p = t.members[Math.min(t.idx, t.n - 1)]; } else p = t.members[k];
      if (!p) continue;
      p.side = s; p.slot = t.mode === 'simul' || t.mode === 'single' ? k : 0; p.pn = 2 * p.slot + s; list.push(p);
    }
    this.players = list.concat(this.players.filter(p => p.minion));
  }
  resetTeams() { if (!this.teams) return; this.teams.forEach(t => { t.idx = 0; t.members.forEach(m => { m.keepLife = null; }); }); this.refreshTeams(); }
  // after a round: Turns sides send in their next member (survivors keep their life), defeated ones are out
  advanceTeams(R) {
    if (!this.teams) return;
    this.teams.forEach((t, s) => {
      if (t.mode === 'tag') { t.idx = 0; t.cool = 0; return; }
      if (t.mode !== 'turns') return;
      const a = t.members[Math.min(t.idx, t.n - 1)], lost = a.life <= 0 || (R.finish === 'TO' && R.winTeam >= 0 && R.winTeam !== s);
      if (lost) { a.out = true; t.idx++; } else {
        a.keepLife = Math.max(1, a.life);
        // Ikemen Turns.Recovery: the winner wins back a share of max life, plus a bonus for the round time left (only when he won the round)
        const O = this.opts; if (O && (O.turnsBase || O.turnsBonus) && R.winTeam === s) { const mx = a.consts('data.life')[0], left = R.maxTime > 0 ? Math.max(0, R.curTime) / (R.maxTime * 60) : 0; a.keepLife = Math.min(mx, a.keepLife + Math.round(mx * (O.turnsBase + O.turnsBonus * left) / 100)); }
      }
    });
    this.refreshTeams();
  }
  // which lifebar layout a side uses: its own team mode's (Ikemen picks per side, so a solo fighter keeps the normal bar against a Simul team)
  lbKind(side) { const t = this.teams && this.teams[side]; return t && t.n > 1 ? (t.mode === 'simul' ? 'simul' : t.mode === 'turns' || t.mode === 'tag' ? 'turns' : 'single') : 'single'; }
  // Ikemen system.go: max life = data.life * Options.Life, then the team adjustments (single vs team bonus, team life share)
  applyLifeMax() {
    const O = this.opts, teams = this.teams;
    const sideMembers = s => teams ? teams[s].members : this.players.filter(p => p.side === s && !p.minion);
    for (const s of [0, 1]) {
      const mem = sideMembers(s), mode = teams ? teams[s].mode : 'single', other = teams ? teams[s ^ 1].mode : 'single', otherN = teams ? teams[s ^ 1].n : 1;
      const pct = O ? O.life[s] / 100 : 1;
      let avg = 0; for (const p of mem) avg += (p.c.consts['data.life'] || [1000])[0] * pct; avg /= Math.max(1, mem.length);
      for (const p of mem) {
        // arcade / survival's made-up boss is the lead of the opposing side (set up afresh every round)
        p.boss = O && O.boss && s === 1 && p === mem[0] ? { perk: O.boss, used: false } : null;
        let lm = (p.c.consts['data.life'] || [1000])[0] * pct;
        if (O) {
          if (mode === 'single' && mem.length === 1 && otherN > 1 && other !== 'single') lm *= O.singleVsTeam / 100;
          else if ((mode === 'simul' || mode === 'tag') && O.lifeShare) lm = avg;
          else if (mode === 'turns' && O.lifeShare && mem.length > 1) lm /= mem.length;
        }
        if (p.boss) lm *= BOSS_BUFF.life;
        p.setLifeMax(O ? Math.max(1, Math.round(lm)) : null);
      }
    }
  }
  // Training helpers: win life back after a quiet moment, keep power full
  trainingTick() {
    const O = this.opts; if (!O || O.mode !== 'training' || !this.round) return;
    const fighting = this.round.roundState() === 2;
    recordInput(this);
    if (O.damageNumbers) for (const p of this.players) trackDamage(this, p);   // also after the fight ends, so the killing blow shows
    if (!fighting) return;
    for (const p of this.players) {
      const mx = p.consts('data.life')[0];
      if (O.infPower) p.power = p.consts('data.power')[0] || 3000;
      if (O.autoRecover && p.life > 0 && p.life < mx && (this.tickCount - (p.lastHurt || 0)) > 75 && p.moveType === 'I' && p.hitPauseTime <= 0) p.life = Math.min(mx, p.life + Math.max(1, Math.round(mx / 90)));
      if (p.dmgSeen) p.dmgSeen.life = p.life;   // recovered life isn't counted back as damage
    }
  }
  // everyone who still counts for a side this round: Tag keeps its benched members in the fight
  sideMembers(s) { const t = this.teams && this.teams[s]; return t && t.mode === 'tag' ? t.members : this.players.filter(p => p.side === s && !p.minion); }
  // ---- Tag: one fighter on screen, the others wait. A swap brings the next living member in with a jump while the old one leaves.
  tagInputs(inputs) {
    this.teams.forEach((t, s) => {
      if (t.mode !== 'tag') return;
      if (t.cool > 0) t.cool--;
      const i = this.players.findIndex(p => p.side === s), m = i >= 0 ? (inputs[i] || 0) & TAGM : 0, hit = m & ~this.tagPrev[s]; this.tagPrev[s] = m;
      if (hit) this.tagSwap(s, hit & TAGF ? 1 : -1, false);
      const a = t.members[t.idx];
      // bench members win back life they can recover (Ikemen tag.zss: 0.5% of max life every 30 ticks, up to their red life)
      if (this.round && this.round.roundState() === 2 && this.tickCount % 30 === 0) for (const mb of t.members) if (mb !== a && mb.life > 0) { const cap = mb.redLife ?? mb.life; if (mb.life < cap) mb.life = Math.min(cap, mb.life + Math.ceil(mb.consts('data.life')[0] * 0.005)); }
      if (!a) return;
      // the active one went down: once it is lying defeated (or after a while), the next member jumps in
      if (a.life <= 0) { a.koT = (a.koT || 0) + 1; if ((a.stateNo === 5150 || a.koT > 150) && t.members.some(q => q.life > 0)) this.tagSwap(s, 1, true); } else a.koT = 0;
      // CPU side: swap now and then, sooner when it is hurt and a partner is healthier
      if ((this.aiLevels || [])[s] > 0 && this.round && this.round.roundState() === 2 && a.life > 0 && a.ctrl && a.moveType === 'I') {
        const mx = a.consts('data.life')[0], better = t.members.some(q => q !== a && q.life > a.life * 1.5);
        if (this.rand(better && a.life < mx * 0.3 ? 40 : 1200) === 0) this.tagSwap(s, 1, false);
      }
    });
  }
  tagSwap(s, dir, auto) {
    const t = this.teams[s], R = this.round, a = t.members[t.idx];
    if (!R || R.roundState() !== 2 || t.cool > 0 || this.pause) return false;
    if (!auto && !(a.ctrl && a.moveType === 'I' && a.stateType !== 'A' && a.pos[1] >= 0 && a.hitPauseTime <= 0 && a.life > 0 && !a.hitdef)) return false;
    let j = -1; for (let k = 1; k < t.n; k++) { const c = (t.idx + dir * k + t.n * 8) % t.n; if (t.members[c].life > 0) { j = c; break; } }
    if (j < 0) return false;
    const b = t.members[j];
    this.ghosts.push({ p: a, t: 0, dead: a.life <= 0, x: a.pos[0] });
    t.idx = j; t.cool = 24; a.koT = 0; this.refreshTeams();
    // the newcomer jumps in from just beyond the screen edge behind the one leaving
    const half = this.viewHalf(), tx = a.pos[0], fac = a.facing, sx = this.camera.x - fac * (half + 30);
    b.facing = fac; b.tagGoal = tx; b.pos = [sx, -2]; b.targets = []; b.hitdef = null; b.stateOwner = null; b.boundTo = null; b.hitPauseTime = 0; b.tagInv = 40; b.koT = 0;
    if (b.getState(50)) {
      const ya = b.consts('movement.yaccel')[0] || 0.5, air = 2 * 9 / ya;
      b.enterState(50, { ctrl: false }); b.ctrl = false; b.stateType = 'A'; b.physics = 'A'; b.vel = [(tx - sx) / air, -9]; b.moveType = 'I';
    } else { b.enterState(0, { ctrl: false }); b.pos = [tx - fac * 40, 0]; b.vel = [0, 0]; b.ctrl = true; }
    return true;
  }
  tickGhosts() { this.ghosts = this.ghosts.filter(g => { g.t++; g.p.pos[0] -= g.p.facing * (g.dead ? 0 : 6); return g.t < (g.dead ? 50 : 20); }); }
  teamEliminated(s, R) {
    const t = this.teams && this.teams[s]; if (!t) return R.wins[s ^ 1] >= R.need(s ^ 1);
    return t.mode === 'turns' ? t.idx >= t.n : R.wins[s ^ 1] >= R.need(s ^ 1);
  }
  sideName(s) { const t = this.teams && this.teams[s]; if (t && t.mode === 'turns') return t.members[Math.min(t.idx, t.n - 1)].c.name; const p = this.players.find(q => q.side === s); return p ? p.c.name : ''; }
  viewHalf() { return this.screenW / 2 / this.camera.scale; }
  edgeDist(p, front) { const half = this.viewHalf(); const left = this.camera.x - half, right = this.camera.x + half; const toRight = p.facing === 1; return (front === toRight) ? right - p.pos[0] : p.pos[0] - left; }   // signed: negative past that edge
  makePlayer(char, side, pal) { return new Player(this, char, side, { pal }); }
  addPlayer(char, x, palSel) { const p = new Player(this, char, this.players.length, { pal: palSel }); p.pos[0] = x; this.players.push(p); return p; }

  // ease the cinematic zoom toward what the fighter asks for, keeping the last focus while it pulls back out
  cineStep(a) {
    this.zoom += ((a ? a.cineZoom : 1) - this.zoom) * 0.16; if (!a && this.zoom < 1.005) this.zoom = 1;
    if (!a) return;
    const v = a.targets[0], x = v ? (a.pos[0] + v.pos[0]) / 2 : a.pos[0] + 35 * a.facing;
    this.focus = [x, -70];
  }
  tick(inputs) {
    const cine = this.cine = this.players.find(p => p.life > 0 && p.assert.has('mugenweb.cinematic')) || null;
    const live = (p) => !cine || p === cine || cine.targets.includes(p);
    if (this.teams && this.round && !this.round.done && !cine) this.tagInputs(inputs);
    this.players.forEach((p, i) => p.setInput(p.minion ? minionInput(this, p) : stunInput(p, (inputs[i] || 0) & ~TAGM)));
    if (this.ghosts.length) this.tickGhosts();
    this.tickEnvColor();   // age screen-wide effects before the controllers run, so a "time = 1" effect is still there when drawn
    if (this.opts && this.opts.mode === 'training') this.trainingTick();
    for (const p of this.players) {
      if (p.tagInv > 0) p.tagInv--;
      // steer a Tag jump-in so it comes down where the one who left was standing
      if (p.tagGoal !== undefined) {
        if (p.stateType === 'A' && p.pos[1] < 0 && p.tagInv > 0) { const ya = p.consts('movement.yaccel')[0] || 0.5, y = p.pos[1], vy = p.vel[1], t = (-vy + Math.sqrt(Math.max(0, vy * vy - 2 * ya * y))) / ya; p.vel[0] = (p.tagGoal - p.pos[0]) / Math.max(1, t); }
        else p.tagGoal = undefined;
      }
    }
    if (this.shake && --this.shake.t <= 0) this.shake = null;
    if (this.pause) {
      const ps = this.pause, el = ps.total - ps.t;
      for (const p of this.players) if (p.hitPauseTime <= 0 || true) { p.updateCommandsOnly(); }
      if (ps.owner && el < ps.move) ps.owner.step();
      for (const h of this.helpers) if (el < (ps.sup ? h.superMoveTime : h.pauseMoveTime)) h.step();   // Helper supermovetime / pausemovetime
      this.dropHelpers();
      if (--ps.t <= 0) this.pause = null;
      tickFx(this); tickDust(this);
      this.tickCount++; return;
    }
    const R = this.round;
    const mine = (h) => !cine || h.root === cine;
    for (const p of this.players) if (live(p)) p.step(true); else p.updateCommandsOnly();
    tickPhases(this);
    if (R) R.step();
    tickMinions(this);
    tickBoss(this);
    tickTime(this);
    tickScore(this);
    for (const h of this.helpers) if (mine(h)) h.step(true);
    for (const p of this.players) if (live(p)) p.advance();
    for (const h of this.helpers) if (mine(h)) h.advance();
    this.dropHelpers();
    for (const p of this.chars()) if (p.aimg && (p.isHelper ? mine(p) : live(p))) this.recAfterImage(p);
    updateExplods(this);
    if (!cine) { updateProjectiles(this, projectileOnHit(this), projectileCanHit(this)); this.pushApart(); }
    this.cineStep(cine);
    if (!R || R.canHit()) resolveHits(this);
    stunTick(this);
    tickPhases(this);
    for (const p of this.chars()) {
      const b = p.boundTo;
      if (b) { if (b.t < 0 || b.t-- > 0) { p.pos[0] = b.who.pos[0] + b.x * b.who.facing; p.pos[1] = b.who.pos[1] + b.y; if (b.face) p.facing = b.who.facing * b.face; } else p.boundTo = null; }
    }
    this.sparks = this.sparks.filter(s => ++s.t < 10);
    tickFx(this); tickDust(this);
    if (this.round) this.round.skipTick();
    for (const p of this.players) { if (p.ctrl && p.moveType === 'I') p.comboCount = 0; if (p.stateNo === 0) p.juggleUsed = 0; }
    if (R) { if (!R.done && R.over()) R.nextRound(); } else if (this.players.some(p => p.life <= 0 && p.stateNo === 5150)) { if (++this.koTimer > 200) this.reset(); } else this.koTimer = 0;
    if (this.stage) this.stageStep();
    else {
      // as on a stage: a screen-bound fighter can't leave the visible screen (a long launch used to carry both out of view)
      const half = this.viewHalf() - 20;
      for (const p of this.players) if (p.screenBound !== false && !(p.tagInv > 0)) p.pos[0] = Math.max(-this.stageHalf, this.camera.x - half, Math.min(this.stageHalf, this.camera.x + half, p.pos[0]));
      const xs = this.players.map(q => q.pos[0]);
      if (xs.length > 1) this.camera.x += (((Math.min(...xs) + Math.max(...xs)) / 2) - this.camera.x) * 0.2; else if (xs.length) this.camera.x = xs[0];
      this.camera.x = Math.max(-this.stageHalf + 160, Math.min(this.stageHalf - 160, this.camera.x));
    }
    if (this.lifebar && R) this.lifebar.tick(this);
    this.combo ||= new ComboCounter();
    this.combo.tick(this, this.comboStyle());
    this.tickCount++;
    // diagnostic: report rapid facing flips so they can be traced
    for (const p of this.players) {
      p._ff = p._ff || { f: p.facing, t: [] };
      if (p.facing !== p._ff.f) { p._ff.f = p.facing; p._ff.t.push(this.tickCount); p._ff.t = p._ff.t.filter(t => this.tickCount - t < 30); if (p._ff.t.length >= 4 && !p._ff.warned) { p._ff.warned = true; const q = this.enemyOf(p); this.warn('rapid turning: ' + p.c.name + ' state ' + p.stateNo + ' x=' + p.pos[0].toFixed(1) + ' vs ' + (q ? q.c.name + ' state ' + q.stateNo + ' x=' + q.pos[0].toFixed(1) : '-')); setTimeout(() => { p._ff.warned = false; }, 3000); } }
    }
  }
  // Ikemen order: players are clamped to the screen/stage limits, then the camera follows them
  stageStep() {
    const st = this.stage, sc = this.scam;
    this.stage.tick();
    const [lo, hi] = sc.limits();
    for (const p of this.players) {
      const front = (p.consts('size.screen.front') || [])[0] ?? p.widthFront(), back = (p.consts('size.screen.back') || [])[0] ?? p.widthBack();
      const a = lo + (p.facing > 0 ? back : front), b = hi - (p.facing > 0 ? front : back);
      let x = p.screenBound === false || p.tagInv > 0 ? p.pos[0] : a > b ? (a + b) / 2 : Math.min(Math.max(p.pos[0], a), b);   // ScreenBound 0: free of the screen edge, still inside the stage
      p.pos[0] = Math.min(Math.max(x, st.leftbound), st.rightbound);
    }
    sc.update(this.players.some(p => p.moveCam !== false) ? this.players.filter(p => p.moveCam !== false) : this.players, false);
    this.camera.x = sc.x; this.camera.y = sc.y; this.camera.scale = sc.scale;
  }
  // -1 / +1 when p stands against the left / right limit of the screen or stage (a cornered target can't be pushed back), else 0
  cornerOf(p) {
    let lo = -this.stageHalf, hi = this.stageHalf;
    if (this.stage && this.scam) {
      const [l, h] = this.scam.limits(), front = (p.consts('size.screen.front') || [])[0] ?? p.widthFront(), back = (p.consts('size.screen.back') || [])[0] ?? p.widthBack();
      lo = Math.max(l + (p.facing > 0 ? back : front), this.stage.leftbound); hi = Math.min(h - (p.facing > 0 ? front : back), this.stage.rightbound);
    }
    return p.pos[0] <= lo + 0.5 ? -1 : p.pos[0] >= hi - 0.5 ? 1 : 0;
  }
  async setStage(files, defKey) {
    const st = await Stage.load(files, defKey);
    this.clearStage(); this.stage = st; this.scam = new StageCamera(st);
    this.groundY = st.zoffset; this.stageHalf = Math.max(Math.abs(st.leftbound), Math.abs(st.rightbound));
    this.startPos = st.p;
    this.camera = { x: this.scam.x, y: this.scam.y, scale: this.scam.scale };
    if (st.music) { this.bgm = new Audio(st.music); this.bgm.loop = true; this.bgm.volume = Math.min(1, st.musicVol / 100 * 0.5); this.bgm.play().catch(() => {}); }
    if (this.round) this.round.start(); else this.resetStageView();
  }
  clearStage() {
    if (this.bgm) { this.bgm.pause(); this.bgm = null; }
    this.stage = null; this.scam = null; this.startPos = null; this.groundY = 200; this.stageHalf = 400; this.camera = { x: 0, y: 0, scale: 1 };
  }
  resetStageView() { if (this.scam) { this.stage.reset(); this.scam.init(); this.camera = { x: this.scam.x, y: this.scam.y, scale: this.scam.scale }; } }
  startX(i) { return this.startPos ? this.startPos[i & 1].x : (i === 0 ? -60 : 60); }
  async setLifebar(files, defKey) {
    this.lifebar = await Lifebar.load(files, defKey);
    if (this.round) { this.round.applyCfg(this.lifebar.cfg); this.round.start(); }
  }
  // EnvColor: full-screen colour wash (supers, transformations). time -1 = until replaced; under = behind the characters
  tickEnvColor() { const e = this.envColor; if (e && e.time > 0 && --e.time <= 0) this.envColor = null; const a = this.allPalFX; if (a) { a.t++; if (a.time > 0 && --a.time <= 0) this.allPalFX = null; } const b = this.bgPalFX; if (b) { b.t++; if (b.time > 0 && --b.time <= 0) this.bgPalFX = null; } }
  // BGPalFX on the stage: hue, inversion, saturation and brightness through the canvas filter; the add term as an overlay on the back layer
  bgFx(ctx, layer, fn) {
    const f = this.bgPalFX; if (!f) { fn(); return; }
    const s = sampleFx(f), m = (s.mul[0] + s.mul[1] + s.mul[2]) / 768;
    ctx.save(); ctx.filter = `hue-rotate(${(s.hue * 360).toFixed(1)}deg) ${s.inv ? 'invert(1) ' : ''}saturate(${Math.max(0, s.color / 256).toFixed(3)}) brightness(${Math.max(0, m).toFixed(3)})`;
    fn(); ctx.filter = 'none';
    if (layer === 0) { const a = s.add.map(v => Math.max(0, Math.min(255, v))); if (a.some(v => v > 0)) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = `rgb(${a[0] | 0},${a[1] | 0},${a[2] | 0})`; ctx.fillRect(0, 0, this.screenW, this.screenH); } }
    ctx.restore();
  }
  // ChangeAnim2 (throw victims): the animation data is the state owner's, but its sprite numbers (usually the standard get-hit groups 5000+)
  // resolve in the victim's own sprite file, so a thrown Goku stays Goku. Only when the victim lacks that sprite do we fall back to the owner's.
  sprOwner(p) {
    const a = p.animOwner; if (!a) return p;
    const f = p.curFrame(); if (!f) return p;
    const sp = p.c.sff.sprites.get(f.group + ',' + f.number);
    return sp && sp.w ? p : a;
  }
  // AfterImage: remember the character's drawn frame every timegap ticks; once its time runs out the images drain away
  recAfterImage(p) {
    const a = p.aimg;
    if (a.time !== 0 && a.length > 0) {
      if (a.time > 0) a.time--;
      if (a.count-- <= 0) {
        a.count = a.timegap - 1;
        const f = p.curFrame(); if (f) a.hist.push({ f, pos: [p.pos[0], p.pos[1]], facing: p.facing, ao: this.sprOwner(p) });
        const max = a.length * a.timegap + 1; while (a.hist.length > max) a.hist.shift();
      }
    } else if (a.hist.length) a.hist.shift(); else p.aimg = null;
  }
  // palette effect for afterimage number k (0 = nearest): Ikemen AfterImage.setup
  aimgFx(a, k) {
    let add = a.bright.slice(), mul = a.contrast.slice(), pb = a.post;
    for (let i = 1; i <= k; i++) { for (let j = 0; j < 3; j++) { add[j] = add[j] + a.add[j] + pb[j]; mul[j] = Math.trunc(mul[j] * a.mul[j]); } pb = [0, 0, 0]; }
    return { add, mul, color: a.color, hue: a.hue / 512, scroll: a.scroll / 256, inv: a.invertall, sig: 'ai' + add.join() + mul.join() + a.color + a.invertall + a.hue + a.scroll };
  }
  drawEnvColor(ctx, under) { const e = this.envColor; if (!e || !!e.under !== under) return; ctx.save(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = `rgb(${e.r},${e.g},${e.b})`; ctx.fillRect(0, 0, this.screenW, this.screenH); ctx.restore(); }
  comboStyle() { return this.screenCombo || (this.lifebar && this.lifebar.combo) || null; }
  clearLifebar() { this.lifebar = null; }
  newMatch() { dismissAll(this); this.roster = []; this.zoom = 1; this.cine = null; if (this.round) this.round.newMatch(); else this.round = new Round(this); if (this.lifebar) { this.round.applyCfg(this.lifebar.cfg); this.round.start(); } }
  // a destroyed helper takes its looping sounds with it (nothing else could stop them)
  dropHelpers() { this.helpers = this.helpers.filter(h => { if (h.destroyed) this.audio.stopLoops(l => l.owner === h.id); return !h.destroyed; }); }
  speed() { return (this.round ? this.round.speed() : 1) * (this.opts ? this.opts.speedMul : 1); }
  reset() {
    dismissAll(this); this.roster = []; this.puffs = [];
    this.audio.stopFighters();
    this.round = null;
    this.players.forEach((p, i) => {
      p.life = p.consts('data.life')[0]; p.power = 0; p.pos = [this.startX(i), 0]; p.vel = [0, 0]; p.facing = this.startPos ? this.startPos[i & 1].facing : (i & 1 ? -1 : 1);
      p.gh = {}; p.nhb = []; p.targets = []; p.stateOwner = null; p.boundTo = null; p.hitPauseTime = 0; p.hist = []; p.dust = null;
      p.enterState(0, { ctrl: true });
    });
    this.resetStageView();
    this.helpers = []; this.explods = []; this.projectiles = []; this.captures = []; this.pause = null; this.shake = null; this.envColor = null; this.zoom = 1; this.cine = null;
    this.koTimer = 0; this.sparks = []; this.fx = [];
  }
  pushApart() {
    const ps = this.players;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j]; if (a.side === b.side || a.pushOn === false || b.pushOn === false) continue;
      if (a.stateType === 'A' && a.pos[1] < -10 || b.stateType === 'A' && b.pos[1] < -10) continue;
      const dx = b.pos[0] - a.pos[0], dir = dx >= 0 ? 1 : -1;
      const wa = dir === 1 ? a.widthFront() : a.widthBack(), wb = dir === 1 ? b.widthBack() : b.widthFront();
      const overlap = wa + wb - Math.abs(dx);
      if (overlap > 0) { a.pos[0] -= dir * overlap / 2; b.pos[0] += dir * overlap / 2; }
    }
  }

  // ---- rendering
  palette(p, sp) {
    const sff = p.c.sff;
    if (p.palRemap && sp && sff.palKeys && sp.palIdx !== undefined && !(p.palSel > 0 && p.c.palFiles[p.palSel])) { const dk = p.palRemap.get(sff.palKeys[sp.palIdx]); const rp = dk && sff.palMap.get(dk); if (rp) return rp; }
    if (p.palSel > 0) {
      // only sprites that use the character's main palette (group 1) are recoloured; effects with their own palette keep it
      const mainPal = !sp || (!sff.palKeys || !sff.palKeys.length || sp.palIdx === undefined ? usesMainPal(p.c, sp) : (sff.palKeys[sp.palIdx] || '1,').startsWith('1,'));
      if (!mainPal) return null;
      const f = p.c.palFiles[p.palSel];
      if (f) {
        const pal = (p._act ||= {})[p.palSel] ||= parseAct(f);
        // a phase-2 boss: the white heart of the energy painted into these body sprites goes black (index 32, his eye elsewhere)
        return sp && isCore(p, sp) ? (p._core ||= {})[p.palSel] ||= pal.map((c, i) => (i === 32 ? 0xff080004 : c)) : pal;
      }
      const m = sff.palMap && sff.palMap.get('1,' + p.palSel);
      if (m) return m;
    }
    return null;
  }
  sprImage(p, sp, fxs) {
    let pal = this.palette(p, sp);
    const green = !!(p.root || p).minion;
    let k = p.id + ':' + sp.group + ',' + sp.number + ':' + p.palSel + (p.palRemapSig ? '/' + p.palRemapSig : '') + (green ? '|m' : '');
    if (fxs && fxs.length) { for (const e of fxs) { pal = applyPalFx(pal || sp.pal, e); k += '|' + e.sig; } if (this.imgCache.size > 3000) this.imgCache.clear(); }
    let im = this.imgCache.get(k);
    if (!im) {
      const id = spriteToImageData(sp, pal); if (green) tintMinion(id);
      im = document.createElement('canvas'); im.width = id.width; im.height = id.height;
      im.getContext('2d').putImageData(id, 0, 0); this.imgCache.set(k, im);
    }
    return im;
  }
  // a phase-2 boss's energy, recoloured black
  darkImage(owner, sp, glow) {
    const k = 'dark:' + owner.c.name + ':' + sp.group + ',' + sp.number + (glow ? '+' : '');
    let im = this.imgCache.get(k);
    if (!im) { const id = darken(spriteToImageData(sp, null), glow); im = document.createElement('canvas'); im.width = id.width; im.height = id.height; im.getContext('2d').putImageData(id, 0, 0); this.imgCache.set(k, im); }
    return im;
  }
  // the sprite's shape filled with one colour (the disintegration finisher's flash and char)
  silhouette(owner, sp, color) {
    const k = 'sil:' + owner.id + ':' + sp.group + ',' + sp.number + ':' + color;
    let im = this.imgCache.get(k);
    if (!im) { const src = this.sprImage(owner, sp); im = document.createElement('canvas'); im.width = src.width; im.height = src.height; const c = im.getContext('2d'); c.drawImage(src, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = color; c.fillRect(0, 0, im.width, im.height); this.imgCache.set(k, im); }
    return im;
  }
  // the shutter (intro skip) or fade (outro skip) over the whole picture
  drawCover() {
    const c = this.cover; if (!c) return;
    const { ctx, cv } = this, k = Math.max(0, Math.min(1, c.t <= c.len ? c.t / c.len : 2 - c.t / c.len));
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000';
    if (c.kind === 'fade') { ctx.globalAlpha = k; ctx.fillRect(0, 0, cv.width, cv.height); }
    else { const h = Math.ceil(cv.height / 2 * k); ctx.fillRect(0, 0, cv.width, h); ctx.fillRect(0, cv.height - h, cv.width, h); }
    ctx.restore();
  }
  render(debug) {
    const { ctx, cv } = this;
    const S = cv.width / this.screenW;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cam = this.camera, st = this.stage;
    if (st) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.setTransform(S, 0, 0, S, 0, 0); }
    else {
      const g = ctx.createLinearGradient(0, 0, 0, cv.height); g.addColorStop(0, '#2b3a5c'); g.addColorStop(1, '#6b5a4a');
      ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.setTransform(S, 0, 0, S, 0, 0);
      ctx.fillStyle = '#3d3326'; ctx.fillRect(0, this.groundY, this.screenW, this.screenH - this.groundY);
      ctx.fillStyle = '#d9c9a0'; for (let x = -this.stageHalf; x <= this.stageHalf; x += 40) { const sx = x - cam.x + this.screenW / 2; ctx.fillRect(sx - 0.5, this.groundY, 1, 4); }
    }
    const shake = this.shake ? (this.tickCount % 2 ? 1 : -1) * Math.min(4, this.shake.ampl) * 0.5 : 0;
    // cinematic zoom: everything but the HUD, about the focus point, never showing past the screen's own edges
    ctx.save();
    const Z = this.zoom;
    if (Z > 1) {
      const W = this.screenW, H = this.screenH, cx = W / 2, cy = H * 0.55, k = Math.min(1, (Z - 1) / 0.25);
      const at = (focus, mid, size) => Math.max(mid / Z, Math.min(size - (size - mid) / Z, mid + (focus - mid) * k));
      const fx = at(cx + (this.focus[0] - cam.x) * cam.scale, cx, W), fy = at(this.groundY + this.focus[1] * cam.scale - cam.y, cy, H);
      ctx.translate(cx, cy); ctx.scale(Z, Z); ctx.translate(-fx, -fy);
    }
    if (st) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, this.screenW, this.screenH); ctx.clip(); this.bgFx(ctx, 0, () => st.draw(ctx, 0, cam.x, cam.y, cam.scale, shake)); ctx.restore(); }
    this.drawEnvColor(ctx, true);
    ctx.imageSmoothingEnabled = cam.scale < 0.999;
    ctx.imageSmoothingQuality = 'high';
    if (shake) ctx.translate(0, shake);
    // world space: x/y are stage units, ground line at groundY, zoomed about the camera
    ctx.save(); ctx.translate(this.screenW / 2, this.groundY); ctx.scale(cam.scale, cam.scale); ctx.translate(-cam.x, -cam.y / cam.scale);
    // draw lists: back explods, characters (by sprpriority), projectiles, front explods
    const drawFrame = (owner, runner, pos, facing, sc, palOwner, jit, fx) => {
      const f = runner.frame(); if (!f) return null;
      const sp = owner.c.sff.sprites.get(f.group + ',' + f.number); if (!sp || !sp.w) return f;
      const sx = pos[0], sy = pos[1];
      const fl = f.flip.includes('H') ? -1 : 1, fv = f.flip.includes('V') ? -1 : 1;
      ctx.save(); const L = owner.c.ls || 1; ctx.translate(sx + (jit || 0), sy);
      if (fx && fx.rot) ctx.rotate(-fx.rot.a * facing * Math.PI / 180);   // AngleDraw: positive = counter-clockwise for a right-facing sprite
      ctx.scale(facing * fl * sc[0] * L * (fx && fx.ang ? fx.ang.sx : 1), fv * sc[1] * L * (fx && fx.ang ? fx.ang.sy : 1));
      const dark = isDark(palOwner, sp);
      let tr = fx && fx.tr ? fx.tr : (f._tr ||= parseTrans(f.trans));
      const glow = dark && !!tr && tr.op === 'lighter';
      if (glow) tr = { op: 'source-over', alpha: tr.alpha };   // black can't be added to a picture, so it is laid over it
      if (tr) {
        let op = tr.op;   // InvertBlend 1/2: an inverted palette also flips an additive blend into a subtractive one and back
        if (fx && fx.pfx && fx.pfx.some(q => q.inv && q.invb >= 1)) op = op === 'lighter' ? 'difference' : op === 'difference' ? 'lighter' : op;
        ctx.globalCompositeOperation = op; ctx.globalAlpha = tr.alpha;
      }
      ctx.drawImage(dark ? this.darkImage(palOwner, sp, glow) : fx && fx.tint ? this.silhouette(palOwner, sp, fx.tint) : this.sprImage(palOwner, sp, fx && fx.pfx), -sp.ox + f.x, -sp.oy + f.y); ctx.restore();
      return f;
    };
    // stage shadow: the sprite flattened and mirrored on the ground, tinted with the stage's shadow colour
    const stageShadow = (p) => {
      const f = p.curFrame(); if (!f) return; const ao = this.sprOwner(p);
      const sp = ao.c.sff.sprites.get(f.group + ',' + f.number); if (!sp || !sp.w) return;
      const sh = st.shadow, k = 'sh:' + ao.id + ':' + f.group + ',' + f.number + ':' + p.palSel + ':' + sh.color.join(',');
      let im = this.imgCache.get(k);
      if (!im) { const src = this.sprImage(ao, sp); im = document.createElement('canvas'); im.width = src.width; im.height = src.height; const c2 = im.getContext('2d'); c2.drawImage(src, 0, 0); c2.globalCompositeOperation = 'source-in'; c2.fillStyle = `rgb(${sh.color[0] | 0},${sh.color[1] | 0},${sh.color[2] | 0})`; c2.fillRect(0, 0, im.width, im.height); this.imgCache.set(k, im); }
      const L = p.c.ls || 1, sc = [p.consts('size.xscale')[0], p.consts('size.yscale')[0]];
      const fl = f.flip.includes('H') ? -1 : 1, fv = f.flip.includes('V') ? -1 : 1;
      ctx.save(); ctx.globalAlpha = 1 - sh.intensity / 256 > 0 ? Math.min(1, sh.intensity / 256) : 0;
      ctx.translate(p.pos[0], 0); ctx.scale(p.facing * fl * sc[0] * L, -fv * sc[1] * L * sh.yscale);
      ctx.drawImage(im, -sp.ox + f.x, -sp.oy + f.y - p.pos[1] / (sc[1] * L * sh.yscale) * 0); ctx.restore();
    };
    const shadow = (pos, p) => { if (st && st.shadow.intensity > 0) { if (p) stageShadow(p); return; } const h = Math.max(0, 1 - Math.abs(Math.min(0, pos[1])) / 150); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(pos[0], 1, 14 * h + 4, 3 * h + 1, 0, 0, 7); ctx.fill(); };
    const allFx = this.allPalFX ? { pfx: [sampleFx(this.allPalFX)] } : null;
    for (const e of this.explods) if (!e.ontop) drawFrame(e.owner, e.anim, e.pos, e.facing, e.scale, e.owner, 0, allFx);
    // Ikemen: lower sprpriority is drawn first. On a tie, whoever runs earlier ends up on top (CharList.updateRunOrder: attackers, then
    // roots, then helpers; idle before busy; then lower id), so a cape helper sits behind its owner unless it is given a higher priority.
    const run = p => { const f = p.assert && p.assert.has('runfirst'), l = p.assert && p.assert.has('runlast'); return f && !l ? 100 : l && !f ? -100 : p.moveType === 'A' ? 5 : (p.isHelper ? 1 : 3) + (p.moveType === 'I' ? 1 : 0); };
    const chars = this.chars().slice().sort((x, y) => (x.sprPriority || 0) - (y.sprPriority || 0) || run(x) - run(y) || y.id - x.id);
    drawCaptives(this, ctx);
    for (const gh of this.ghosts) {      // a member who just tagged out (or was knocked out) slides away and fades
      if (isCaptured(this, gh.p)) continue;
      const p = gh.p, ao = this.sprOwner(p), k = gh.t / (gh.dead ? 50 : 20), al = Math.max(1, Math.round(256 * (1 - k)));
      drawFrame(ao, { frame: () => p.curFrame() }, p.pos, p.facing, [ao.consts('size.xscale')[0], ao.consts('size.yscale')[0]], ao, 0, { tr: blendOf('add', al, 256 - al), pfx: [] });
    }
    for (const p of chars) { if (!p.isHelper && !(p.dust && p.dust.parts) && !isCaptured(this, p)) shadow(p.pos, p); }
    for (const p of chars) {
      if (p.assert && p.assert.has('invisible')) continue;
      if (isCaptured(this, p)) continue;
      const jit = p.hitPauseTime > 0 && p.moveType === 'H' ? (this.tickCount % 2 ? 1 : -1) : 0;
      const ao = this.sprOwner(p);   // ChangeAnim2: the thrower's animation, drawn with the victim's own sprites
      const pfx = this.fxList(p);
      const a = p.aimg;
      if (a && a.hist.length && !p.dust) {   // oldest first so nearer images paint over farther ones
        const n = Math.max(1, Math.floor(a.length / a.framegap)), tr = a.trans ? blendOf(a.trans.kind, a.trans.s, a.trans.d) : null;
        for (let k = n - 1; k >= 0; k--) { const idx = a.hist.length - 1 - (k + 1) * a.framegap + 1; const im = a.hist[idx]; if (!im) continue;
          drawFrame(im.ao, { frame: () => im.f }, im.pos, im.facing, [im.ao.consts('size.xscale')[0], im.ao.consts('size.yscale')[0]], im.ao, 0, { tr, pfx: [this.aimgFx(a, k), ...pfx] }); }
      }
      const fx = (p.transNow || p.angDraw || pfx.length) ? { tr: p.transNow ? blendOf(p.transNow.kind, p.transNow.s, p.transNow.d) : null, rot: p.angDraw && p.rot ? p.rot : null, ang: p.angDraw, pfx } : null;
      const body = (tint, alpha) => drawFrame(ao, { frame: () => p.curFrame() }, p.drawOff ? [p.pos[0] + p.drawOff[0] * p.facing, p.pos[1] + p.drawOff[1]] : p.pos, p.facing, [ao.consts('size.xscale')[0], ao.consts('size.yscale')[0]], ao, jit,
        tint ? { tr: { op: 'source-over', alpha }, tint, rot: fx && fx.rot, ang: fx && fx.ang } : fx);
      if (p.dust) { drawDust(this, ctx, p, body); continue; }
      const f = body();
      if (debug && f) {
        ctx.save(); ctx.translate(p.pos[0], p.pos[1]); ctx.scale(p.facing, 1); ctx.lineWidth = 0.5;
        const draw = (bx, col) => { ctx.strokeStyle = col; for (const [x1, y1, x2, y2] of bx) ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); };
        draw(f.clsn2, '#4af'); draw(f.clsn1, '#f44'); ctx.restore();
      }
    }
    for (const pr of this.projectiles) {
      const f = drawFrame(pr.owner, pr.anim, pr.pos, pr.facing, pr.scale, pr.owner, 0, allFx);
      if (debug && f) { ctx.save(); ctx.translate(pr.pos[0], pr.pos[1]); ctx.scale(pr.facing, 1); ctx.lineWidth = 0.5; ctx.strokeStyle = '#f44'; for (const [x1, y1, x2, y2] of f.clsn1) ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); ctx.restore(); }
    }
    drawCaptureSmoke(this, ctx);
    drawPhases(this, ctx);
    drawStun(this, ctx);
    drawMinionBars(this, ctx);
    drawStones(this, ctx);
    drawDamage(this, ctx); drawTime(this, ctx); drawScore(this, ctx); drawInputs(this, ctx);
    for (const e of this.explods) if (e.ontop) drawFrame(e.owner, e.anim, e.pos, e.facing, e.scale, e.owner, 0, allFx);
    drawFx(this, ctx);
    for (const s of this.sparks) {
      const sx = s.x, sy = s.y, r = (s.big ? 16 : 10) * (1 - s.t / 10) + 2;
      ctx.save(); ctx.translate(sx, sy); ctx.strokeStyle = s.guard ? '#8cf' : '#fff'; ctx.fillStyle = s.guard ? '#48f' : '#fe8'; ctx.lineWidth = 1.5;
      ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + s.t * 0.3; ctx.moveTo(Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.stroke();
      ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.arc(0, 0, r * 0.35, 0, 7); ctx.fill(); ctx.restore();
    }
    ctx.restore();
    if (st) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, this.screenW, this.screenH); ctx.clip(); this.bgFx(ctx, 1, () => { st.draw(ctx, 1, cam.x, cam.y, cam.scale, shake); st.draw(ctx, 2, cam.x, cam.y, cam.scale, shake); }); ctx.restore(); }
    this.drawEnvColor(ctx, false);
    if (this.pause && this.pause.dark) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 0, this.screenW, this.screenH); }
    ctx.restore();
    if (Z > 1) {   // letterbox bars slide in with the zoom
      const h = Math.min(1, (Z - 1) / 0.3) * this.screenH * 0.1;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.screenW, h); ctx.fillRect(0, this.screenH - h, this.screenW, h);
    }
    ctx.imageSmoothingEnabled = false;
    // HUD
    const [a, b] = this.players;
    const bar = (p, x, w, rev) => { const lm = p.consts('data.life')[0]; ctx.fillStyle = '#300'; ctx.fillRect(x, 10, w, 8); ctx.fillStyle = '#e8c020'; const ww = w * Math.max(0, p.life) / lm; ctx.fillRect(rev ? x + w - ww : x, 10, ww, 8); ctx.fillStyle = '#fff'; ctx.font = '7px sans-serif'; ctx.fillText(p.c.name, rev ? x + w - 60 : x, 26); drawStunBars(this, ctx, p, x, x + w, 19.5, rev); };
    const pw = (p, x) => { const mx = p.consts('data.power')[0]; ctx.fillStyle = '#123'; ctx.fillRect(x, 30, 80, 4); ctx.fillStyle = p.power >= 1000 ? '#6df' : '#36a'; ctx.fillRect(x, 30, 80 * Math.min(1, p.power / mx), 4); };
    const LB = this.lifebar && this.round;
    const bare = this.opts && this.opts.demo && !this.opts.demo.bars;
    if (LB) { this.lifebar.draw(ctx, this); } else if (!bare) { if (a) pw(a, 10); if (b) pw(b, 230); }
    const style = this.comboStyle();
    if (style) this.combo?.draw(ctx, style, this.screenW);
    else for (const p of this.players) { const q = this.enemyOf(p); if (q && q.comboCount >= 2 && q.lastAttacker === p) { ctx.fillStyle = '#fd4'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = p.side === 0 ? 'left' : 'right'; ctx.fillText(q.comboCount + ' HITS', p.side === 0 ? 10 : this.screenW - 10, 60); ctx.textAlign = 'left'; } }
    if (this.round && !LB) this.round.draw(ctx, this.screenW, this.screenH); else if (LB) {} else if (this.koTimer > 0) { ctx.fillStyle = '#fff'; ctx.font = 'bold 36px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('K.O.', this.screenW / 2, 100); ctx.textAlign = 'left'; }
    if (!LB && !bare) { if (a) bar(a, 10, 130, false); if (b) bar(b, 180, 130, true); }
    if (debug && a) { ctx.fillStyle = '#9f9'; ctx.font = '6px monospace'; ctx.fillText(`state ${a.stateNo} anim ${a.anim.no} t ${a.time} ctrl ${+a.ctrl} ${a.stateType}${a.moveType} ${a.physics} pos ${a.pos.map(v => v.toFixed(1))} vel ${a.vel.map(v => v.toFixed(1))}  cmds ${[...a.cmdSet].join(',')} mt ${a.moveType}`, 4, 232); }
  }
}

// PalFX state -> list of palette effects (own PalFX first, then AllPalFX) at the current tick
function sampleFx(f) {
  const sn = (amp, per) => per > 0 ? amp * Math.sin(2 * Math.PI * f.t / per) : 0;
  const add = [0, 1, 2].map(i => f.add[i] + sn(f.sinadd[i], f.sinaddP)), mul = [0, 1, 2].map(i => f.mul[i] + sn(f.sinmul[i], f.sinmulP));
  const color = f.color + sn(f.sincolor, f.sincolorP);
  const hue = (f.hue + sn(f.sinhue, f.sinhueP)) / 512, scroll = (f.scroll + sn(f.sinscroll, f.sinscrollP)) / 256;
  return { add, mul, color, hue, scroll, inv: f.invertall, invb: f.invb ?? -2, sig: 'pf' + add.map(Math.round).join() + mul.map(Math.round).join() + Math.round(color) + f.invertall + hue.toFixed(3) + scroll.toFixed(3) };
}
Game.prototype.fxList = function (p) { const l = []; if (p.palfx && !(p.isHelper && !p.ownpal)) l.push(sampleFx(p.palfx)); if (this.allPalFX) l.push(sampleFx(this.allPalFX)); return l; };
// Ikemen's hue shift: rotate around the grey axis (Rodrigues), then restore the lost luma
function hueShift(r, g, b, d) {
  const a = d * 2 * Math.PI, cs = Math.cos(a), sn = Math.sin(a), k = 0.57735, kd = k * (k * r + k * g + k * b);
  const cx = k * b - k * g, cy = k * r - k * b, cz = k * g - k * r;   // cross(k, color)
  const o = [r * cs + cx * sn + kd * (1 - cs), g * cs + cy * sn + kd * (1 - cs), b * cs + cz * sn + kd * (1 - cs)];
  const lum = 0.299 * (r - o[0]) + 0.587 * (g - o[1]) + 0.114 * (b - o[2]);
  return o.map(v => Math.max(0, Math.min(1, v + lum)));
}
// Mugen PalFX: colour = clamp((c + add) * mul / 256) after saturation and optional inversion
function applyPalFx(pal, e) {
  const out = new Uint32Array(256), col = Math.max(0, e.color) / 256;
  for (let i = 0; i < 256; i++) {
    const c = pal[i]; if (i === 0) { out[i] = c; continue; }
    let r = c & 255, g = (c >> 8) & 255, b = (c >> 16) & 255; const al = c >>> 24;
    if (e.hue) { const [hr, hg, hb] = hueShift(r / 255, g / 255, b / 255, e.hue); r = hr * 255; g = hg * 255; b = hb * 255; }
    if (e.inv) { r = 255 - r; g = 255 - g; b = 255 - b; }
    if (col !== 1) { const av = (r + g + b) / 3; r += (av - r) * (1 - col); g += (av - g) * (1 - col); b += (av - b) * (1 - col); }
    if (e.scroll) { const sr = r / 255, sg = g / 255, sb = b / 255, l = (Math.max(sr, sg, sb) + Math.min(sr, sg, sb)) / 2, n = (l + e.scroll) - Math.floor(l + e.scroll), k = Math.min(n, 1 - n) / Math.max(Math.min(l, 1 - l), 1e-5); r = (n + (sr - l) * k) * 255; g = (n + (sg - l) * k) * 255; b = (n + (sb - l) * k) * 255; r = Math.max(0, Math.min(255, r)); g = Math.max(0, Math.min(255, g)); b = Math.max(0, Math.min(255, b)); }
    r = Math.max(0, Math.min(255, ((r + e.add[0]) * e.mul[0]) / 256)); g = Math.max(0, Math.min(255, ((g + e.add[1]) * e.mul[1]) / 256)); b = Math.max(0, Math.min(255, ((b + e.add[2]) * e.mul[2]) / 256));
    out[i] = ((al << 24) | ((b | 0) << 16) | ((g | 0) << 8) | (r | 0)) >>> 0;
  }
  return out;
}
// Blend mode for a transparency kind with source/dest factors (0-255; AIR strings use 0-256).
function blendOf(kind, s, d) {
  const a = Math.min(1, s / 255);
  if (kind === 'sub' || kind === 'subadd') return { op: 'difference', alpha: a };
  if (kind === 'add1') return { op: 'lighter', alpha: 0.75 };
  return { op: d >= 250 || s + d < 250 ? 'lighter' : 'source-over', alpha: a };
}
// Animation-element transparency (AIR column 7): A, A1, AS<s>D<d>, S. Black pixels vanish under additive blending.
function parseTrans(t) {
  const a = (t || '').trim().toLowerCase(); if (!a) return false;
  if (a === 'a1') return blendOf('add1', 255, 128);
  const m = /^as(\d*)d(\d*)$/.exec(a);
  if (m) return blendOf('add', Math.min(255, m[1] === '' ? 255 : +m[1]), m[2] === '' ? 0 : Math.min(255, +m[2]));
  if (a[0] === 'a') return blendOf('add', 255, 255);
  if (a[0] === 's') return blendOf('sub', 255, 255);
  return false;
}

// ---- keyboard / touch input -> mask (raw bits: up=1 down=2 left=4 right=8, buttons per KEY)
export function makeInput() {
  const keys = new Set(); const touchBits = new Set();
  const dirs = (u, d, l, r) => ({ [u]: 1, [d]: 2, [l]: 4, [r]: 8 });
  const btns = (a, b, c, x, y, z) => ({ [a]: KEY.a, [b]: KEY.b, [c]: KEY.c, [x]: KEY.x, [y]: KEY.y, [z]: KEY.z });
  // One-player layout: everything works for P1. Versus layout: P1 left side, P2 right side.
  let solo = { ...dirs('arrowup', 'arrowdown', 'arrowleft', 'arrowright'), ...dirs('w', 's', 'a', 'd'), ...btns('z', 'x', 'c', 'q', 'e', 'r'), ...btns('j', 'k', 'l', 'u', 'i', 'o'), enter: KEY.s, ' ': TAGF, b: TAGB };
  let vs1 = { ...dirs('w', 's', 'a', 'd'), ...btns('f', 'g', 'h', 'r', 't', 'y'), v: KEY.s, b: TAGF, n: TAGB };
  let vs2 = { ...dirs('arrowup', 'arrowdown', 'arrowleft', 'arrowright'), ...btns('j', 'k', 'l', 'u', 'i', 'o'), enter: KEY.s, '.': TAGF, ',': TAGB };
  let all = new Set([...Object.keys(solo), ...Object.keys(vs1), ...Object.keys(vs2)]);
  // custom bindings from the Options page: [P1 map, P2 map] of action -> key. With them the one-player layout is just P1's keys.
  const BITS = { up: 1, down: 2, left: 4, right: 8, a: KEY.a, b: KEY.b, c: KEY.c, x: KEY.x, y: KEY.y, z: KEY.z, start: KEY.s, tagf: TAGF, tagb: TAGB };
  const d0 = { solo, vs1, vs2 };
  const setKeys = km => {
    if (!km) { ({ solo, vs1, vs2 } = d0); all = new Set([...Object.keys(solo), ...Object.keys(vs1), ...Object.keys(vs2)]); return; }
    const mk = m => { const o = {}; for (const [a, k] of Object.entries(m)) if (k && BITS[a]) o[k] = (o[k] || 0) | BITS[a]; return o; };
    vs1 = mk(km[0]); vs2 = mk(km[1]); solo = { ...vs1 };
    all = new Set([...Object.keys(solo), ...Object.keys(vs1), ...Object.keys(vs2)]);
  };
  const norm = k => (k.length === 1 ? k.toLowerCase() : k.toLowerCase());
  const form = t => t && /^(input|textarea|select|button)$/i.test(t.tagName || '');
  // Cmd/Ctrl+V (paste) must not count as the game's V key (Start): on macOS the letter's keyup never arrives while Cmd is held, so it stayed pressed and kept confirming menus
  addEventListener('keydown', e => { if (form(e.target) || e.metaKey || e.ctrlKey) return; const k = norm(e.key); if (all.has(k)) { keys.add(k); if (!e.metaKey && !e.ctrlKey) e.preventDefault(); } });
  addEventListener('keyup', e => { keys.delete(norm(e.key)); if (e.key === 'Meta' || e.key === 'Control') keys.clear(); });
  addEventListener('paste', () => keys.clear());
  document.addEventListener('visibilitychange', () => keys.clear());
  addEventListener('blur', () => keys.clear());
  // ---- game controllers (Gamepad API, "standard" layout). Pad 1 drives P1 and pad 2 drives P2 (one-player layouts: either pad drives P1).
  // D-pad or left stick = directions. X Y RB = a b c, A B RT = x y z, Start = start, LB / LT = tag back / forward, Back = menu (Esc).
  const DPAD = { up: 12, down: 13, left: 14, right: 15, a: 2, b: 3, c: 5, x: 0, y: 1, z: 7, start: 9, tagf: 6, tagb: 4 };
  let PAD = [0, 1].map(() => ({}));   // per player: button number -> input bits (Options > Controls > Controller sets these)
  const setPads = pm => { PAD = [0, 1].map(i => { const o = {}; for (const [a, b] of Object.entries((pm && pm[i]) || DPAD)) if (b >= 0 && BITS[a]) o[b] = (o[b] || 0) | BITS[a]; return o; }); };
  setPads(null);
  const pads = () => { try { return [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(p => p && p.connected); } catch { return []; } };
  const padMask = (pad, pl) => {
    if (!pad) return 0; let m = 0; const map = PAD[pl];
    pad.buttons.forEach((b, i) => { if (b && (b.pressed || b.value > 0.5) && map[i]) m |= map[i]; });
    const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0; if (ax < -0.5) m |= 4; else if (ax > 0.5) m |= 8; if (ay < -0.5) m |= 1; else if (ay > 0.5) m |= 2;
    return m;
  };
  let backCb = null, backDown = false;
  const backWatch = () => { const pd = pads(), d = pd.some(p => p.buttons[8] && p.buttons[8].pressed); if (d && !backDown && backCb) backCb(); backDown = d; requestAnimationFrame(backWatch); };
  requestAnimationFrame(backWatch);
  const build = map => { let m = 0; for (const k of keys) if (map[k]) m |= map[k]; return m; };
  return {
    mask(slot, versus) {
      const pd = pads();
      if (!versus) return slot === 0 ? build(solo) | [...touchBits].reduce((a, b) => a | b, 0) | padMask(pd[0], 0) | padMask(pd[1], 0) : 0;
      return (slot === 0 ? build(vs1) | [...touchBits].reduce((a, b) => a | b, 0) | padMask(pd[0], 0) : build(vs2) | padMask(pd[1], 1));
    },
    setPads, onBack: f => { backCb = f; }, padCount: () => pads().length, padName: () => (pads()[0] || {}).id || '',
    touch: (bit, v) => { v ? touchBits.add(bit) : touchBits.delete(bit); },
    setKeys, clearKeys: () => keys.clear(),
  };
}
