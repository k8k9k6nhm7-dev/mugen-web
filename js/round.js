import { dismissAll } from './minion.js';
// Round / match flow, modelled on Ikemen GO's stepRoundState / roundEndDecision (src/system.go).
// All times are in ticks (60 per second). `intro` is Ikemen's sys.intro counter:
//   > ctrlTime+1 : pre-intro (RoundState 0)      > 0 : intro + "Fight" call (RoundState 1)
//   == 0 and no result : fighting (RoundState 2)   < 0 : round has ended (RoundState 3, then 4)
export const RC = {
  startWait: 30, ctrlTime: 30, slowTime: 60, slowFade: 45, slowSpeed: 0.25,
  overHit: 10, overWait: 45, overWin: 45, overTime: 210, forceWin: 900,
  timeSec: 99, matchWins: 2, maxDraws: 1, shutterTime: 15,
};

export class Round {
  constructor(game) {
    this.g = game; this.cfg = { ...RC };
    this.winTypes = [[], []];
    this.wins = [0, 0]; this.draws = 0; this.roundNo = 1; this.matchNo = 1; this.lastMatchWinner = -1;
    game.cover = null; game.skipPress = false;
    this.start();
  }
  applyCfg(c) { Object.assign(this.cfg, c); }
  // rounds a side needs to take the match (the page's Rounds-to-win options are per side, which is how a 1vX advantage is given)
  need(s) { const O = this.g.opts; return O ? O.rounds[s] : this.cfg.matchWins; }
  get players() { return this.g.players; }

  // ---- match / round setup
  newMatch() {
    dismissAll(this.g); this.g.roster = [];
    this.wins = [0, 0]; this.draws = 0; this.roundNo = 1; this.matchNo++; this.winTypes = [[], []];
    this.g.resetTeams();
    this.g.cover = null;
    this.start();
  }
  start() {
    const g = this.g;
    this.starts = (this.starts || 0) + 1;
    dismissAll(g); g.puffs = [];
    this.done = false;
    this.intro = this.cfg.startWait + this.cfg.ctrlTime + 1;
    g.applyLifeMax();
    this.maxTime = g.opts ? g.opts.time : this.cfg.timeSec;      // seconds; negative = no time limit
    this.curTime = this.maxTime * 60;
    this.finish = null;            // null | 'KO' | 'DKO' | 'TO' | 'TODraw'
    this.winTeam = -1; this.winType = ['normal', 'normal']; this.outroSkipped = false;
    this.effLoss = [false, false];
    this.winPoseTime = this.cfg.overWin; this.winWait = this.cfg.forceWin;
    this.slowTime = this.cfg.slowTime; this.counted = false; this.fightShown = 0;
    g.audio.stopFighters(); g.helpers = []; g.explods = []; g.projectiles = []; g.pause = null; g.shake = null; g.sparks = []; g.fx = []; g.koTimer = 0;
    g.resetStageView(); if (!g.stage) g.camera.x = 0; if (g.lifebar) g.lifebar.reset();
    g.ghosts = []; if (g.teams) g.teams.forEach(t => { t.cool = 0; });
    // everyone on a team starts the round fresh (Tag keeps its waiting members here too)
    const all = g.teams ? g.teams.flatMap(t => t.members) : g.players;
    all.forEach((p, i) => {
      if (g.teams && !g.players.includes(p)) { p.pos = [-1000, 0]; p.keepLife = p.keepLife || null; p.tagInv = 0; }
      const sd = g.teams ? p.side : i, sl = g.teams ? p.slot : 0;
      // super meter carries over between rounds, as in MUGEN / Ikemen; only a new match empties it
      p.life = p.keepLife || p.consts('data.life')[0]; p.keepLife = null; if (this.roundNo === 1) p.power = 0;
      const carry = this.roundNo === 1 && sd === 0 && g.opts && g.opts.carry ? g.opts.carry[g.teams ? g.teams[0].members.indexOf(p) : 0] : undefined;
      if (carry !== undefined && !p.minion) {
        p.life = Math.max(1, Math.round(carry * p.consts('data.life')[0]));
        if (g.teams && g.teams[0].mode === 'turns' && !g.players.includes(p)) p.keepLife = p.life;   // still waiting to come in
      }
      p.redLife = p.life; p.phase = 0; p.phaseFx = null; p.koT = 0; p.tagInv = 0; p.snapped = false;
      p.pos = [this.startPosX(sd, sl), 0]; p.vel = [0, 0]; p.facing = g.startPos ? g.startPos[sd].facing : (sd === 0 ? 1 : -1);
      p.gh = {}; p.nhb = []; p.targets = []; p.stateOwner = null; p.boundTo = null; p.hitPauseTime = 0; p.hist = []; p.dust = null;
      const kv = (p.c.consts['data.mugenweb.keepvar'] || [])[0], kept = kv >= 0 && this.roundNo > 1 ? p.vars[kv] : 0; p.vars.fill(0); if (kept) p.vars[kv] = kept; p.fvars.fill(0); p.comboCount = 0; p.juggleUsed = 0; p.overAlive = false; p.assert = new Set(); p.assertPrev = new Set();
      p.setState5900();
    });
  }
  nextRound() {
    this.g.advanceTeams(this);
    if (this.matchOver()) {
      // The match is decided: stop here instead of silently starting a new one. The page decides what happens next.
      this.done = true;
      if (this.g.onMatchEnd) this.g.onMatchEnd(this);
    } else { this.roundNo++; this.start(); }
  }
  // a side is out when its Turns members run out, or (Simul / Single) when it has lost matchWins rounds
  matchOver() { return this.g.teamEliminated(0, this) || this.g.teamEliminated(1, this); }
  matchWinner() { const a = this.g.teamEliminated(0, this), b = this.g.teamEliminated(1, this); return a && b ? -1 : a ? 1 : b ? 0 : -1; }

  // ---- queries used by triggers
  roundState() {
    const C = this.cfg;
    if (this.intro > C.ctrlTime + 1) return 0;
    if (this.intro > 0) return 1;
    if (this.intro === 0 || this.finish === null) return 2;
    if (this.intro < -C.overWait) return 4;
    return 3;
  }
  ended() { return this.intro < -this.cfg.overHit; }
  over() { return this.intro < -(this.cfg.overWait + this.cfg.overTime); }
  canHit() { return this.intro <= 0 && !(this.intro <= -this.cfg.overHit && this.intro >= -this.cfg.overWait); }
  timerText() { return this.curTime < 0 ? '\u221E' : String(Math.max(0, Math.ceil(this.curTime / 60))); }
  win(p) { return this.winTeam === p.side; }
  lose(p) { return this.winTeam === (p.side ^ 1) && this.winTeam >= 0; }
  speed() {
    const C = this.cfg;
    if (this.slowTime > 0 && this.intro < 0 && this.curTime !== 0 && !this.players.some(p => p.assert.has('nokoslow'))) {
      let s = C.slowSpeed; const st = this.slowTime;
      if (st < C.slowFade) s += (1 - s) * ((C.slowFade - st) / C.slowFade);
      return s;
    }
    return 1;
  }

  // ---- skipping (Ikemen system.go runIntroSkip / winskipped): a press of a, b, c, x, y or z
  // Intros: only while a fighter is doing one (AssertSpecial Intro) and before the round call; a shutter closes, everyone is put
  // back at the starting spot in state 0, and the round call follows. Outro: once the KO moment is over, fade to the next round.
  // AssertSpecial RoundNotSkip blocks both.
  skipTick() {
    const g = this.g, C = this.cfg, press = g.skipPress; g.skipPress = false;
    const c = g.cover;
    if (c) {
      if (++c.t === c.len && c.act) { const act = c.act; c.act = null; act(); }
      if (c.t >= c.len * 2 || this.done) g.cover = null;
      return;
    }
    if (!press || this.done || g.chars().some(p => p.assert.has('roundnotskip'))) return;
    const len = Math.max(1, C.shutterTime);
    if (this.intro > C.ctrlTime && this.players.some(p => p.assert.has('intro'))) g.cover = { t: 0, len, kind: 'shutter', act: () => this.skipIntro() };
    else if (this.finish !== null && this.intro < -C.overWait && !this.outroSkipped) {
      this.outroSkipped = true;
      g.cover = { t: 0, len, kind: 'fade', act: () => this.skipOutro() };
    }
  }
  skipIntro() {
    const g = this.g, C = this.cfg; if (this.intro <= C.ctrlTime) return;
    this.intro = C.ctrlTime;
    g.audio.stopFighters(); g.helpers = []; g.explods = []; g.projectiles = []; g.pause = null; g.shake = null; g.sparks = []; g.fx = [];
    g.envColor = null; g.allPalFX = null; g.bgPalFX = null;
    g.resetStageView(); if (!g.stage) g.camera.x = 0;
    for (const p of this.players) {
      const sd = g.teams ? p.side : g.players.indexOf(p), sl = g.teams ? p.slot : 0;
      p.pos = [this.startPosX(sd, sl), 0]; p.vel = [0, 0]; p.facing = g.startPos ? g.startPos[sd].facing : (sd === 0 ? 1 : -1);
      p.gh = {}; p.nhb = []; p.targets = []; p.stateOwner = null; p.boundTo = null; p.hitPauseTime = 0; p.hist = []; p.palfx = null; p.aimg = null;
      p.enterState(0, { ctrl: false });
    }
  }
  skipOutro() {
    if (!this.counted) { if (this.effLoss[0] === false && this.effLoss[1] === false) this.draws++; this.counted = true; }
    this.g.audio.stopFighters();
    this.nextRound();
  }
  startPosX(sd, sl) {
    const g = this.g, gap = g.teams && g.teams[sd].n > 4 ? 102 / (g.teams[sd].n - 1) : 34;   // big teams stand closer so all start on screen
    return g.startX(sd) - (sd === 0 ? 1 : -1) * gap * sl;
  }

  // ---- per-tick update (runs before the characters' states, as in Ikemen)
  step() {
    const C = this.cfg, ps = this.players;
    if (this.done) return;
    if (this.intro < 0 && this.slowTime > 0 && this.curTime !== 0 && !ps.some(p => p.assert.has('nokoslow'))) this.slowTime--;
    // intros
    if (this.intro > C.ctrlTime) {
      this.intro--;
      if (ps.some(p => p.assert.has('intro')) && this.intro <= C.ctrlTime) this.intro = C.ctrlTime + 1;
    } else if (this.intro > 0) {
      this.intro--;
      if (this.intro === 0) {
        for (const p of ps) if (p.life > 0) { p.overAlive = false; p.ctrl = true; if (p.stateNo !== 0) p.enterState(0, { ctrl: true }); }
      }
    }
    if (this.intro === 0) this.fightShown++;
    // timer
    if (this.intro === 0 && !ps.some(p => p.assert.has('timerfreeze'))) { if (this.curTime > 0) this.curTime--; }
    // post round
    if (this.ended() || this.decide()) this.post();
    else if (this.intro < 0) this.intro = 0;
  }

  // Ikemen roundEndDecision: KO / time over
  decide() {
    if (this.intro > 0) return false;
    const ps = this.players, g = this.g; if (ps.length < 2) return false;
    const grp = t => g.sideMembers(t), mx = p => p.consts('data.life')[0];
    const G = [grp(0), grp(1)];
    if (!G[0].length || !G[1].length) return false;
    const perfect = t => G[t].every(p => p.life >= mx(p));
    // Ikemen Options.Simul.LoseOnKO / Tag.LoseOnKO: one defeated member ends the round (Simul: only for human-controlled sides)
    const O = g.opts, lose = s => { const t = g.teams && g.teams[s]; if (!t || !O) return false; return (t.mode === 'simul' && O.simulLoseOnKO && !((g.aiLevels || [])[s] > 0)) || (t.mode === 'tag' && O.tagLoseOnKO); };
    const ko = G.map((m, s) => (lose(s) ? m.some(p => p.life <= 0 && !p.snapped) : m.every(p => p.life <= 0)));
    for (const l of [0, 1]) if (ko[l] && perfect(l ^ 1)) this.winType[l ^ 1] = 'perfect';
    if (this.curTime === 0) {
      const r = G.map(g => Math.round(g.reduce((a, p) => a + Math.max(0, p.life), 0) / g.reduce((a, p) => a + mx(p), 0) * 1000));
      if (r[0] !== r[1]) {
        const w = r[0] < r[1] ? 1 : 0;
        if (perfect(w)) this.winType[w] = 'perfect';
        this.finish = 'TO'; this.winTeam = w;
      } else { this.finish = 'TODraw'; this.winTeam = -1; }
    }
    if (this.intro >= -1 && (ko[0] || ko[1])) {
      if (ko[0] && ko[1]) { this.finish = 'DKO'; this.winTeam = -1; } else { this.finish = 'KO'; this.winTeam = ko[0] ? 1 : 0; }
    }
    const maxDraws = this.g.opts ? this.g.opts.draws : this.cfg.maxDraws;
    if (this.winTeam < 0) { for (const i of [0, 1]) this.effLoss[i] = maxDraws >= 0 && this.draws >= maxDraws; }
    else for (const i of [0, 1]) this.effLoss[i] = this.winTeam !== i;
    return ko[0] || ko[1] || this.curTime === 0;
  }

  post() {
    const C = this.cfg, ps = this.players, rs4t = -C.overWait;
    this.intro--;
    const winner = [this.effLoss[1], this.effLoss[0]];
    if (this.intro === -C.overHit && this.finish !== null) {
      winner.forEach((w, i) => { if (w) { this.wins[i]++; this.winTypes[i].push(this.winType[i] === 'perfect' ? 'perfect' : this.finish === 'TO' ? 't' : 'n'); } });
    }
    if (this.winPoseTime > 0) {
      if (this.winWait > 0 && this.intro === rs4t - 1) {
        for (const p of ps) {
          if (p.overAlive || p.stateNo === 5150) continue;
          if (p.ctrl && p.moveType === 'I' && p.stateType === 'S') continue;
          this.intro = rs4t; break; // somebody is still busy: hold the timer
        }
      }
      if (this.intro === rs4t - 1) for (const p of ps) p.ctrl = false;
    }
    if (this.intro < rs4t) this.winPoseTime--;
    if (this.winPoseTime === 0) {
      if (!winner[0] && !winner[1]) this.draws++;
      this.winWait = 0;
      this.counted = true;
    }
    if (this.winPoseTime <= 0) {
      for (const p of ps) {
        if (!p.overAlive && p.life > 0 && p.hitPauseTime <= 0) {
          p.overAlive = true;
          p.enterState(this.win(p) ? 180 : this.lose(p) ? 170 : 175, { ctrl: false });
        }
      }
    }
    if (this.winWait > 0) this.winWait--;
  }

  // ---- HUD
  draw(ctx, W, H) {
    const C = this.cfg, ps = this.players;
    ctx.save(); ctx.textAlign = 'center';
    const o = this.g.opts, bare = o && o.demo && !o.demo.bars;   // the demo fight: announcements only
    // timer
    if (!bare) {
    ctx.fillStyle = '#111'; ctx.fillRect(W / 2 - 14, 6, 28, 16);
    ctx.strokeStyle = '#ccc'; ctx.lineWidth = 0.7; ctx.strokeRect(W / 2 - 14, 6, 28, 16);
    ctx.fillStyle = this.curTime > 0 && this.curTime < 10 * 60 ? '#f66' : '#fff'; ctx.font = 'bold 13px sans-serif'; ctx.fillText(this.timerText(), W / 2, 19);
    }
    // round wins
    if (!bare) [0, 1].forEach(i => {
      for (let k = 0; k < this.need(i); k++) {
        const x = i === 0 ? 14 + k * 9 : W - 14 - k * 9;
        ctx.beginPath(); ctx.arc(x, 40, 3, 0, 7); ctx.fillStyle = k < this.wins[i] ? '#fc2' : '#333'; ctx.fill(); ctx.strokeStyle = '#999'; ctx.stroke();
      }
    });
    // banner
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.font = 'bold 30px sans-serif';
    const say = (t, y = 105, size = 30) => { ctx.font = 'bold ' + size + 'px sans-serif'; ctx.strokeText(t, W / 2, y); ctx.fillText(t, W / 2, y); };
    if (this.intro > C.ctrlTime) say('ROUND ' + this.roundNo);
    else if (this.intro > 0 || (this.intro === 0 && this.fightShown < 40)) say('FIGHT!');
    else if (this.finish) {
      const t = this.finish === 'KO' || this.finish === 'DKO' ? 'K.O.' : 'TIME OVER';
      if (this.intro > -C.overWait - 60 && this.winPoseTime > 0) say(t);
      else if (this.winPoseTime <= 0) {
        const w = this.winTeam;
        const matchEnd = this.matchOver();
        let line = w < 0 ? 'DRAW GAME' : (this.g.sideName(w) + ' WINS');
        if (w >= 0 && this.winType[w] === 'perfect') line = 'PERFECT! ' + line;
        say(line, 100, 18);
        if (matchEnd) { const mw = this.matchWinner(); say(mw >= 0 ? 'MATCH — ' + this.g.sideName(mw) : 'MATCH — DRAW', 125, 12); }
      }
    }
    ctx.restore();
  }
}
