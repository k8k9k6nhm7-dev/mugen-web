import { ReplayScreen } from './replayscreen.js';
// Title menu and character select driven by a loaded motif. Cursor movement, cell layout and drawing order follow
// Ikemen GO (external/script/start.lua: f_cellMovement, f_drawCursor, f_updateDrawList, f_selectScreen).
import { spriteToImageData, parseAct } from './sff.js';
import { nums } from './motif.js';
import { settings } from './settings.js';
import { faceShot } from './lifebar.js';
import { OptionsScreen } from './options.js';
import { buildLadder, rampLevel, randomPool, rankOf, survivalFoes, bossLadder, bestStreak } from './arcade.js';
import { pickPerk, perkInfo } from './boss.js';
import { Storyboard } from './storyboard.js';
import { clock, bestTime, saveTime } from './timeattack.js';
import { HiscoreScreen, placeOf, table } from './hiscore.js';

const MODES = [
  { key: 'arcade', label: 'ARCADE', title: 'ARCADE', both: false, cpu: true, arcade: true },
  { key: 'survival', label: 'SURVIVAL', title: 'SURVIVAL', both: false, cpu: true, arcade: true, survival: true },
  { key: 'bossrush', label: 'BOSS RUSH', title: 'BOSS RUSH', both: false, cpu: true, arcade: true, bossrush: true },
  { key: 'timeattack', label: 'TIME ATTACK', title: 'TIME ATTACK', both: false, cpu: true, arcade: true, timeattack: true },
  { key: 'coop', label: 'CO-OP', title: 'TEAM CO-OP', both: false, cpu: true, arcade: true, coop: true },
  { key: 'versus', label: 'VS MODE', title: 'VERSUS MODE', both: true },
  { key: 'training', label: 'TRAINING', title: 'TRAINING', both: false },
  { key: 'watch', label: 'WATCH', title: 'WATCH MODE', both: false, watch: true },
  { key: 'hiscore', label: 'HIGH SCORES', title: 'HIGH SCORES', scores: true },
  { key: 'replays', label: 'REPLAYS', title: 'REPLAYS', replays: true },
  { key: 'options', label: 'OPTIONS', title: 'OPTIONS', options: true },
];
// Palettes ("colours") a character offers: 1 plus every palN present (act file or SFF v2 palette 1,N)
export function validPals(ch) {
  const out = [];
  for (let i = 1; i <= 12; i++) if (i === 1 || (ch.palFiles && ch.palFiles[i]) || (ch.sff.palMap && ch.sff.palMap.get('1,' + i))) out.push(i);
  return out;
}
// Ikemen main.f_btnPalNo: a b c x y z = 1..6, +6 with Start held; validatePal then walks forward to the next palette that exists
export function palFromButtons(e, start) {
  const bits = [16, 32, 64, 128, 256, 512]; let n = 0;
  for (let i = 0; i < 6; i++) if (e & bits[i]) { n = i + 1; break; }
  return n ? n + (start ? 6 : 0) : 0;
}
export function pickPal(ch, wanted, avoid) {
  const v = validPals(ch); let p = wanted || 1;
  for (let k = 0; k < 12; k++) { if (v.includes(p)) break; p = p % 12 + 1; }
  if (avoid === p && v.length > 1) p = v[(v.indexOf(p) + 1) % v.length];
  return p;
}
const pad3 = a => [a[0], a[1] || 0, a[2] || 0];
const m0W = m => m.W;
const BTN = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;

const RANDOM = { random: true, name: 'Random' };

export class FrontEnd {
  // roster: array of loaded characters ({ name, ch }). onStart(mode, chP1, chP2)
  constructor(motif, audio, input, getRoster, onStart) {
    this.m = motif; this.audio = audio; this.input = input; this.getRoster = getRoster; this.onStart = onStart;
    this.active = false; this.state = 'title'; this.t = 0; this.fade = 0; this.fadeDir = 0; this.fadeLen = 10; this.next = null;
    this.prev = [0, 0, 0]; this.hold = [0, 0, 0]; this.bgm = null; this.bgmKind = null; this.pimg = new WeakMap();
    const T = motif.title, S = motif.select;
    this.menu = {
      pos: nums(T.get('menu.pos')), font: nums(T.get('menu.item.font')), act: nums(T.get('menu.item.active.font')), spacing: nums(T.get('menu.item.spacing')),
      box: nums(T.get('menu.boxcursor.coords')), visible: parseInt(T.get('menu.window.visibleitems') || '0', 10), top: 0, boxOn: T.get('menu.boxcursor.visible') !== '0',
      move: nums(T.get('cursor.move.snd')), done: nums(T.get('cursor.done.snd')), cancel: nums(T.get('cancel.snd')),
    };
    this.items = MODES.map(m => ({ ...m, label: (T.get('menu.itemname.' + m.key) || m.label).replace(/^"|"$/g, '') }));
    this.sel = 0; this.opt = new OptionsScreen(this); this.hi = new HiscoreScreen(this); this.rp = new ReplayScreen(this);
    const n = (k, d) => { const v = nums(S.get(k)); return v.length ? v : d; };
    // [Demo Mode] (Ikemen main.f_demo): the title screen left alone plays a computer fight; times are in ticks
    const D = motif.sec('Demo Mode'), nd = (k, d) => { const v = parseInt(D.get(k) ?? '', 10); return Number.isFinite(v) ? v : d; };
    this.demo = { on: nd('enabled', 1) !== 0, wait: Math.max(60, nd('title.waittime', 600)), end: Math.max(300, nd('fight.endtime', 1500)), playbgm: !!nd('fight.playbgm', 0), stopbgm: !!nd('fight.stopbgm', 0), bars: !!nd('fight.bars.display', 0), cycles: Math.max(0, nd('intro.waitcycles', 1)), idle: 0, shown: 0 };
    // [VS Screen] (Ikemen motif.go vs_screen): time counts after the fade-in, p1/p2 portrait + name, match text
    const VS = motif.sec('VS Screen'), nv = (k, d) => { const v = nums(VS.get(k)); return v.length ? v : d; };
    this.V = {
      time: parseInt(VS.get('time') || '150', 10), fadeIn: parseInt(VS.get('fadein.time') || '15', 10), fadeOut: parseInt(VS.get('fadeout.time') || '15', 10),
      match: { text: (VS.get('match.text') || 'Match %i').replace(/^"|"$/g, ''), off: nv('match.offset', [motif.W / 2, 20]), font: nv('match.font', [1, 0, 0]) },
      p: [1, 2].map(i => { const q = 'p' + i + '.'; return {
        spr: nv(q + 'spr', [9000, 1]), spacing: (v => v.length ? [v[0], v[1] ?? 0] : null)(nums(VS.get(q + 'spacing'))), off: nv(q + 'offset', [0, 0]), facing: parseInt(VS.get(q + 'facing') || (i === 1 ? '1' : '-1'), 10), scale: nv(q + 'scale', [1, 1]), win: nv(q + 'window', null),
        nameOff: nv(q + 'name.offset', [0, 0]), nameSp: nv(q + 'name.spacing', [0, 25]), nameFont: nv(q + 'name.font', [1, 0, i === 1 ? 1 : -1]),
      }; }),
    };
    // [Victory Screen] (Ikemen motif.go victory_screen): winner portrait, name and quote text; skipped when the section is missing or enabled = 0
    const VC = motif.sec('Victory Screen'), vc = (k, d) => { const v = nums(VC.get(k)); return v.length ? v : d; }, vt = (k, d) => (VC.get(k) || d).replace(/^"|"$/g, '');
    this.VC = {
      enabled: VC.get('enabled') !== undefined && parseInt(VC.get('enabled'), 10) !== 0, time: parseInt(VC.get('time') || '300', 10), fadeIn: parseInt(VC.get('fadein.time') || '8', 10), fadeOut: parseInt(VC.get('fadeout.time') || '15', 10),
      spr: vc('p1.spr', [9000, 1]), off: vc('p1.offset', [0, 0]), facing: parseInt(VC.get('p1.facing') || '1', 10), scale: vc('p1.scale', [1, 1]), win: vc('p1.window', null),
      nameOff: vc('p1.name.offset', [20, 348]), nameFont: pad3(vc('p1.name.font', [1, 0, 1])),
      qText: vt('winquote.text', 'Winner!'), qOff: vc('winquote.offset', [20, 369]), qFont: pad3(vc('winquote.font', [1, 0, 1])), qScale: vc('winquote.scale', [1, 1]), qWin: vc('winquote.window', null), qSp: vc('winquote.textspacing', [0, 0]),
    };
    this.matchNo = 0;
    this.TM_ITEMS = [{ key: 'single', label: 'Single' }, { key: 'simul', label: 'Simul' }, { key: 'turns', label: 'Turns' }, { key: 'tag', label: 'Tag' }];
    this.S = {
      rows: parseInt(S.get('rows') || '2', 10), cols: parseInt(S.get('columns') || '5', 10), wrap: S.get('wrapping') !== '0', pos: n('pos', [0, 0]),
      empty: S.get('showemptyboxes') !== '0', moveEmpty: S.get('moveoveremptyboxes') !== '0', size: n('cell.size', [29, 29]), spacing: (v => [v[0], v[1] ?? v[0]])(n('cell.spacing', [2, 2])),
      bg: n('cell.bg.spr', [150, 0]), bgScale: n('cell.bg.scale', [1, 1]),
      portrait: n('portrait.spr', [9000, 0]), pOff: n('portrait.offset', [0, 0]), pScale: n('portrait.scale', [1, 1]),
      title: { off: n('title.offset', [0, 0]), font: n('title.font', [1, 0, 0]) },
      // Ikemen motif.go [Select Info] stage.*: text "Stage %i: %s", random text, active/active2 blink every switchtime, done font + sound
      stage: {
        pos: n('stage.pos', [m0W(motif) / 2, motif.H - 20]), active: pad3(n('stage.active.font', [1, 0, 0])), active2: pad3(n('stage.active2.font', n('stage.active.font', [1, 0, 0]))),
        done: pad3(n('stage.done.font', n('stage.active.font', [1, 0, 0]))), switchtime: parseInt(S.get('stage.active.switchtime') || '2', 10),
        text: (S.get('stage.text') || 'Stage %i: %s').replace(/^"|"$/g, ''), random: (S.get('stage.random.text') || 'Stage: Random').replace(/^"|"$/g, ''),
        randomselect: parseInt(S.get('stage.randomselect') || '1', 10), moveSnd: n('stage.move.snd', [-1, 0]), doneSnd: n('stage.done.snd', [-1, 0]),
      },
      random: { spr: n('cell.random.spr', null), sc: n('cell.random.scale', [1, 1]), switch: parseInt(S.get('cell.random.switchtime') || '4', 10) },
      tm: [1, 2].map(i => { const q = 'p' + i + '.teammenu.'; return {
        pos: n(q + 'pos', [i === 1 ? 2 : motif.W - 3, 25]), bg: parseInt(S.get(q + 'bg.anim') || '-1', 10),
        selfT: { font: n(q + 'selftitle.font', [1, 0, i === 1 ? 1 : -1]), text: (S.get(q + 'selftitle.text') || 'TEAM MODE').replace(/^"|"$/g, '') },
        enemyT: { font: n(q + 'enemytitle.font', [1, 0, i === 1 ? 1 : -1]), text: (S.get(q + 'enemytitle.text') || 'ENEMY MODE').replace(/^"|"$/g, '') },
        mv: n(q + 'move.snd', [100, 0]), vsnd: n(q + 'value.snd', [100, 0]), done: n(q + 'done.snd', [100, 1]),
        off: n(q + 'item.offset', [0, 30]), sp: n(q + 'item.spacing', [0, 30]), font: n(q + 'item.font', [1, 0, i === 1 ? 1 : -1]), act: n(q + 'item.active.font', [1, 3, i === 1 ? 1 : -1]), act2: n(q + 'item.active2.font', n(q + 'item.active.font', [1, 3, 1])),
        cur: { off: n(q + 'item.cursor.offset', [-10, -3]), anim: parseInt(S.get(q + 'item.cursor.anim') || '-1', 10), sc: n(q + 'item.cursor.scale', [1, 1]) },
        ic: { off: n(q + 'value.icon.offset', [100, 0]), spr: n(q + 'value.icon.spr', null), sc: n(q + 'value.icon.scale', [1, 1]), eoff: n(q + 'value.empty.icon.offset', [100, 0]), espr: n(q + 'value.empty.icon.spr', null), esc: n(q + 'value.empty.icon.scale', [1, 1]), spacing: n(q + 'value.spacing', [i === 1 ? 15 : -15, 0]) },
      }; }),
      tmWrap: S.get('teammenu.move.wrapping') !== '0',
      cancelSnd: n('cancel.snd', [100, 2]), fadeIn: parseInt(S.get('fadein.time') || '10', 10), fadeOut: parseInt(S.get('fadeout.time') || '10', 10),
      p: [1, 2].map(i => {
        const p = 'p' + i + '.';
        return {
          start: n(p + 'cursor.startcell', [0, i === 1 ? 0 : 0]), act: parseInt(S.get(p + 'cursor.active.anim') || '-1', 10), actScale: n(p + 'cursor.active.scale', [1, 1]),
          done: n(p + 'cursor.done.spr', [-1, 0]), doneScale: n(p + 'cursor.done.scale', [1, 1]), doneOff: n(p + 'cursor.done.offset', [0, 0]),
          moveSnd: n(p + 'cursor.move.snd', [100, 0]), doneSnd: n(p + 'cursor.done.snd', [100, 1]),
          face: n(p + 'face.spr', [9000, 1]), faceOff: n(p + 'face.offset', [0, 0]), faceScale: n(p + 'face.scale', [1, 1]), faceFacing: parseInt(S.get(p + 'face.facing') || '1', 10), faceWin: n(p + 'face.window', null),
          nameOff: n(p + 'name.offset', [0, 0]), nameFont: n(p + 'name.font', [1, 0, 0]), nameSp: n(p + 'name.spacing', [0, 25]),
        };
      }),
    };
  }

  // ---- lifecycle
  sync() { const a = this.input.mask(0, true), b = this.input.mask(1, true); this.prev = [a, b, a | b]; this.hold = [0, 0, 0]; }
  open() { this.active = true; this.sync(); this.goTitle(); }
  close(keepMusic = false) { this.active = false; if (this.story) { if (this.story.sb) this.story.sb.dispose(); this.story = null; } if (!keepMusic) this.stopBgm(); if (this.alarm) { this.alarm(); this.alarm = null; } }
  // ---- arcade (Ikemen: pick your side once, then fight down a ladder; lose and you get a countdown to continue)
  startArcade() {
    const mine = this.c[0].picks.map(p => ({ ...p })), foe = this.team[1];
    if (this.arc && this.arc.again) { this.arc.mine = mine; this.arc.again = false; }
    else {
      const survival = !!this.mode.survival, picks = mine.map(p => p.entry);
      const bossrush = !!this.mode.bossrush;
      const ladder = survival ? [survivalFoes(this.getRoster(), picks, foe.n, 0, null)] : (bossrush ? bossLadder : buildLadder)(this.getRoster(), picks, foe.n);
      this.arc = { survival, bossrush, timeattack: !!this.mode.timeattack, coop: !!this.mode.coop, ticks: 0, score: 0, carry: null, i: 0, ladder, mine, team: this.team.map(t => ({ ...t })), continues: 0, wins: 0, started: performance.now() };
      // arcade opens with the first fighter's own intro, when the character has one
      if (!survival && !bossrush && !this.mode.timeattack && this.playStory(mine[0].entry, 'intro', () => { this.arcadeMatch(); this.finish = 0; this.sync(); this.goVersus(); })) return;
    }
    this.arcadeMatch();
  }
  // fill in both sides for the current rung of the ladder
  arcadeMatch() {
    const a = this.arc, foes = a.ladder[a.i];
    this.team = a.team.map(t => ({ ...t }));
    this.c[0].picks = a.mine.map(p => ({ ...p }));
    this.c[1].picks = foes.map((entry, k) => { const same = a.mine.find(p => p.entry === entry); return { entry, pal: pickPal(entry.ch, 1 + (k && foes.indexOf(entry) < k ? k : 0), same ? same.pal : -1) }; });
    for (const c of this.c) { c.done = true; c.pick = c.picks[c.picks.length - 1].entry; c.pal = c.picks[0].pal; }
    const st = this.getStages ? this.getStages() : [];
    this.stageEntry = st.length ? st[Math.floor(Math.random() * st.length)] : null;
    this.matchNo = a.i; this.stg = null; this.finish = 28; a.warned = false;
    // the boss fight with nobody Boss-ranked in it: its lead gets a passive (kept for that rung, so a continue faces the same one)
    const bossFight = a.survival ? (a.i + 1) % 10 === 0 : a.i === a.ladder.length - 1;
    a.perk = bossFight && rankOf(foes[0]) < 3 ? (a.perks ||= {})[a.i] ||= pickPerk() : null;
  }
  // arcade ramps along the ladder; survival starts two below the chosen level and climbs one every third win
  get arcadeLevel() {
    const a = this.arc, base = settings.d.arcade.level;
    return !a ? null : a.survival ? Math.max(1, Math.min(8, base - 2 + Math.floor(a.wins / 3))) : a.bossrush ? base : rampLevel(base, a.i, a.ladder.length);
  }
  wake() { if (!this.active) { this.active = true; this.sync(); } }
  // called once the match (and its victory screen) is over
  arcadeAfter(won, carry = null, ticks = 0, score = null) {
    const a = this.arc; this.wake();
    if (!a) { this.goTitle(); return; }
    a.ticks += ticks;                                     // lost fights count too: continuing is not free
    if (score !== null) a.score = score;
    if (a.survival && !won) { a.best = bestStreak(a.wins); this.goEnd('gameover'); return; }
    if (!won) { a.carry = null; this.goEnd('continue'); return; }          // a continue starts that fight at full health
    if (a.wins > 0 && !a.timeattack) a.score += 30000 + (a.wins - 1) * 10000;   // Ikemen's win streak bonus
    a.wins++; a.i++;
    if (a.bossrush) a.carry = carry;
    if (a.survival) { a.carry = carry; a.ladder.push(survivalFoes(this.getRoster(), a.mine.map(p => p.entry), a.team[1].n, a.wins, a.ladder[a.i - 1][0])); }
    if (a.i >= a.ladder.length) {
      a.time = Math.round((performance.now() - a.started) / 1000);
      if (a.timeattack) { const who = a.mine.map(p => p.entry.name).join(' + '); a.record = saveTime(a.ladder.length, a.ticks, who); }
      if (a.bossrush || a.timeattack || !this.playStory(a.mine[0].entry, 'ending', () => this.goEnd('ending'))) this.goEnd('ending');
      return;
    }
    this.arcadeMatch(); this.finish = 0; this.sync(); this.goVersus();
  }
  goEnd(state) {
    // a finished run that makes the table takes your initials first
    const a = this.arc;
    if ((state === 'gameover' || state === 'ending') && a && !a.ranked) {
      a.ranked = true;
      const run = this.runOf(state === 'ending');
      if (placeOf(run) >= 0) {
        this.sync(); this.state = 'scores'; this.t = 0; this.leaving = false; this.esc = false; this.tapSkip = false; this.m.resetBG(this.m.victoryBG);
        this.stopBgm(); this.playBgm('title'); this.startFade(-1, 15); this.hi.enter(run, () => this.goEnd(state)); return;
      }
    }
    this.sync(); this.state = state; this.t = 0; this.leaving = false; this.tapSkip = false; this.m.resetBG(this.m.victoryBG);
    this.stopBgm(); this.startFade(-1, 15); this.playBgm('title');
  }
  // ---- the character's own cutscenes. Any attack button, Start, Esc or a tap skips. False when there is none to play.
  playStory(entry, kind, then) {
    const st = entry && entry.ch.story; if (!st || !st[kind]) return false;
    this.sync(); this.state = 'story'; this.t = 0; this.leaving = false; this.tapSkip = false; this.esc = false; this.fade = 0; this.fadeDir = 0; this.next = null;
    this.stopBgm(); this.finish = 0;
    const story = this.story = { sb: null, then };
    Storyboard.load(st.files, st[kind], st.dir).catch(e => { console.warn(kind + ' storyboard', e); return null; }).then(sb => {
      if (this.story !== story) { if (sb) sb.dispose(); return; }
      if (sb) story.sb = sb; else this.endStory();
    });
    return true;
  }
  tickStory() {
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true)) & BTN & ~15;
    const skip = this.tapSkip || !!e || this.esc; this.tapSkip = false; this.esc = false;
    const sb = this.story && this.story.sb; if (!sb) return;
    if (skip && this.t >= 30) { this.endStory(); return; }
    sb.tick();
    if (sb.music) {
      const m = sb.music.spec; sb.music = null; this.stopBgm();
      if (m) { const a = new Audio(m.url); a.loop = m.loop; a.volume = Math.min(1, 0.5 * (this.audio.muted ? 0 : this.audio.volume / 0.6)); this.bgm = a; a.play().catch(() => {}); }
    }
    if (sb.done) this.endStory();
  }
  endStory() {
    const s = this.story; if (!s) return; this.story = null;
    this.stopBgm(); if (s.sb) s.sb.dispose();
    s.then();
  }
  drawStory(ctx) {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.m.W, this.m.H);
    if (this.story && this.story.sb) this.story.sb.draw(ctx, this.m.W, this.m.H);
  }
  // continue: back to the select screen for your side only; the opponent you lost to is waiting
  continueArcade() {
    const a = this.arc; a.continues++; a.score = 0; a.ranked = false;     // as in Ikemen, a continue starts the score over
    if (a.timeattack) { this.arcadeMatch(); this.finish = 0; this.sync(); this.goVersus(); return; }   // Ikemen's quick continue
    a.again = true;
    this.goSelect(this.mode);
    this.tm.forEach((x, i) => { x.done = true; }); this.team = a.team.map(t => ({ ...t }));
  }
  tickEnd() {
    this.m.tickBG(this.m.victoryBG);
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true)) & BTN & ~15;
    const skip = this.tapSkip || !!e; this.tapSkip = false;
    const esc = this.esc; this.esc = false;
    if (this.leaving) return;
    const leave = then => { this.leaving = true; this.startFade(1, 15, then); };
    if (this.state === 'continue') {
      if (esc || this.t >= 600) { leave(() => this.goEnd('gameover')); return; }
      if (skip && this.t >= 30) { this.snd(this.menu.done); leave(() => this.continueArcade()); }
    } else if (this.t >= (this.state === 'ending' ? 1200 : 240) || ((skip || esc) && this.t >= 60)) leave(() => this.goTitle());
  }
  drawEnd(ctx) {
    const m = this.m, a = this.arc; m.drawBG(ctx, m.victoryBG, 0);
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.66)'; ctx.fillRect(0, 0, m.W, m.H); ctx.restore();
    const k = m.W / 640, mid = m.W / 2, font = this.menu.font, big = this.menu.act;
    const say = (spec, text, y, size) => this.sayMid(ctx, spec, text, y, size);
    if (this.state === 'continue') {
      say(big, 'CONTINUE?', 170); say(big, String(Math.max(0, 9 - Math.floor(this.t / 60))), 260, 1.8);
      say(font, document.body.classList.contains('touch') ? 'TAP TO CONTINUE' : 'PRESS A BUTTON', 340, 0.7);
    } else if (this.state === 'gameover' && a && a.survival) {
      say(big, 'GAME OVER', 170, 1.4); say(font, 'FIGHTS WON ' + a.wins, 270, 1); say(font, 'BEST ' + Math.max(a.best, a.wins), 320, 0.8);
      if (a.wins > a.best) say(big, 'NEW RECORD', 390);
    } else if (this.state === 'gameover') say(big, 'GAME OVER', 250, 1.4);
    else if (a) {
      say(big, 'CONGRATULATIONS', 80);
      const lead = a.mine[0], im = this.portrait(lead.entry, 1, lead.pal) || this.portrait(lead.entry, 0, lead.pal) || this.faceShot(lead.entry);
      if (im) { const s = Math.min(200 * k / im.width, 190 * k / im.height); ctx.drawImage(im, mid - im.width * s / 2, 100 * k, im.width * s, im.height * s); }
      say(font, a.mine.map(p => p.entry.name).join(' + '), 325, 0.8);
      say(font, a.timeattack ? 'TIME ATTACK CLEARED' : a.bossrush ? 'BOSS RUSH CLEARED' : 'ARCADE CLEARED', 355, 0.8);
      if (a.timeattack) {
        say(big, clock(a.ticks), 400, 1.1);
        say(font, !a.record || a.ticks < a.record.ticks ? 'NEW RECORD' : 'BEST ' + clock(a.record.ticks) + '  ' + a.record.who, 435, 0.65);
        say(font, 'CONTINUES ' + a.continues, 462, 0.55);
      } else say(font, 'WINS ' + a.wins + '   CONTINUES ' + a.continues + '   TIME ' + Math.floor(a.time / 60) + ':' + String(a.time % 60).padStart(2, '0'), 390, 0.65);
    }
  }
  // victory screen after a match: info = { entry, pal, name, quote }. Any button skips; then back to the title.
  openVictory(info) {
    this.active = true; this.sync(); this.vic = info; this.state = 'victory'; this.t = -this.VC.fadeIn; this.leaving = false; this.m.resetBG(this.m.victoryBG);
    this.stopBgm(); this.startFade(-1, this.VC.fadeIn); this.playBgm('title');
  }
  tickVictory() {
    this.m.tickBG(this.m.victoryBG);
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true));
    this.esc = false; const skip = this.tapSkip; this.tapSkip = false;
    if (this.leaving) return;
    if (this.t >= this.VC.time || (this.t >= 20 && (skip || (e & (BTN & ~15))))) { this.leaving = true; this.startFade(1, this.VC.fadeOut, this.vic && this.vic.then ? this.vic.then : () => this.goTitle()); }
  }
  // word wrap to a pixel width in motif units
  wrap(spec, text, maxW, sx) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (line && this.m.fontWidth(spec, t) * sx > maxW) { out.push(line); line = w; } else line = t; }
      out.push(line);
    }
    return out;
  }
  // a mixed-case font of the pack with real word spacing (some have a 2 px space, which runs words together)
  quoteFont() {
    for (const [no, f] of this.m.fonts) {
      const a = f && f.glyphs && f.glyphs.get(97), A = f && f.glyphs && f.glyphs.get(65);
      if (a && A && (a.w !== A.w || a.h !== A.h) && f.size[0] >= f.size[1] * 0.3) return no;
    }
    return null;
  }
  drawVictory(ctx) {
    const m = this.m, V = this.VC, v = this.vic; m.drawBG(ctx, m.victoryBG, 0); if (!v) return;
    const im = this.portrait(v.entry, V.spr[1], v.pal) || this.portrait(v.entry, 1, v.pal);
    if (im) {
      const kk = this.resFix(v.entry); ctx.save();
      if (V.win) { ctx.beginPath(); ctx.rect(V.win[0], V.win[1], V.win[2] - V.win[0] + 1, V.win[3] - V.win[1] + 1); ctx.clip(); }
      this.bigPortrait(ctx, im, V.off, V.facing, V.scale[0] * kk, V.scale[1] * kk, V.win); ctx.restore();
    }
    m.font(ctx, V.nameFont, v.name, V.nameOff[0], V.nameOff[1]);
    // The quote font is often a TrueType one (MS Sans Serif here) that the pack doesn't ship: stand in one of the pack's own.
    // Only a pack with no usable bitmap font at all gets the device's sans-serif.
    const alt = m.fonts.has(V.qFont[0]) ? null : this.quoteFont() ?? (m.fonts.has(V.nameFont[0]) ? V.nameFont[0] : null);
    const qFont = alt == null ? V.qFont : [alt, 0, V.qFont[2]];
    const bmp = m.fonts.has(qFont[0]), [sx, sy] = V.qScale, w = V.qWin, maxW = w ? w[2] - w[0] - (V.qOff[0] - w[0]) * 2 : m.W - V.qOff[0] * 2;
    const size = Math.round(m.W / 32), lh = V.qSp[1] || (bmp ? ((m.fonts.get(qFont[0]).size || [0, 22])[1] || 22) * sy * 1.1 : size * 1.3);
    ctx.save(); if (w) { ctx.beginPath(); ctx.rect(w[0], Math.min(w[1], w[3]), w[2] - w[0] + 1, Math.abs(w[3] - w[1]) + 1); ctx.clip(); }
    if (bmp) {
      const text = v.quote || V.qText, own = qFont !== V.qFont, h = (m.fonts.get(qFont[0]).size || [0, 22])[1] || 22;
      // the pack's scale is meant for its system font: the stand-in starts larger and shrinks only until the quote fits the window
      const first = own ? Math.min(1, 28 / h) : sx;
      let k = first, ky = own ? first : sy, lines = this.wrap(qFont, text, maxW, k), step = V.qSp[1] || h * ky * 1.05;
      while (own && w && k > first * 0.6 && V.qOff[1] + (lines.length - 1) * step > Math.max(w[1], w[3])) { k -= first * 0.05; ky = k; lines = this.wrap(qFont, text, maxW, k); step = h * ky * 1.05; }
      lines.forEach((ln, i) => m.font(ctx, qFont, ln, V.qOff[0], V.qOff[1] + (own ? h * ky * 0.3 : 0) + i * step, k, ky));
    }
    else {
      ctx.font = 'bold ' + size + 'px sans-serif'; ctx.textAlign = V.qFont[2] > 0 ? 'left' : V.qFont[2] < 0 ? 'right' : 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = size / 6; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
      const lines = []; let line = '';
      for (const word of String(v.quote || V.qText).split(/\s+/)) { const t = line ? line + ' ' + word : word; if (line && ctx.measureText(t).width > maxW) { lines.push(line); line = word; } else line = t; }
      lines.push(line);
      lines.forEach((ln, i) => { ctx.strokeText(ln, V.qOff[0], V.qOff[1] + i * lh); ctx.fillText(ln, V.qOff[0], V.qOff[1] + i * lh); });
    }
    ctx.restore();
    m.drawBG(ctx, m.victoryBG, 1);
  }
  goTitle() { this.demo.idle = 0; if (this.story) { if (this.story.sb) this.story.sb.dispose(); this.story = null; } this.arc = null; this.state = 'title'; this.t = 0; this.m.resetBG(this.m.titleBG); this.startFade(-1, this.fadeLen); this.playBgm('title'); }
  goSelect(mode) {
    this.startArm = [false, false];
    this.sync(); this.mode = mode; this.state = 'select'; this.t = 0; this.m.resetBG(this.m.selectBG);
    const S = this.S;
    this.c = [0, 1].map(i => ({ row: Math.min(S.rows - 1, S.p[i].start[0] || 0), col: Math.min(S.cols - 1, S.p[i].start[1] || 0), done: false, pick: null, picks: [], pal: 1 }));
    // team menu first (Ikemen start.f_teamMenu): item = Single / Simul / Turns, left/right sets the team size (2..4) per side
    this.tm = [0, 1].map(() => ({ item: 0, val: [1, 2, 2, 2], done: false }));
    this.team = [{ mode: 'single', n: 1 }, { mode: 'single', n: 1 }];
    // co-op: your side is always the two of you, so only the opposing team is chosen
    if (mode.coop) { this.team[0] = { mode: 'simul', n: 2 }; Object.assign(this.tm[0], { item: 1, done: true }); }
    this.startFade(-1, S.fadeIn); this.playBgm('select');
    this.finish = 0; this.stg = null; this.stageEntry = null;
  }
  // versus screen (Ikemen start.f_selectVersus): fade in, show both portraits and names for V.time ticks, any human button skips
  goVersus() {
    const a = this.arc;
    if (this.mode && this.mode.arcade && a && !a.warned && (a.perk || (a.survival ? rankOf(a.ladder[a.i][0]) === 3 : (a.bossrush || a.ladder.length > 1) && a.i === a.ladder.length - 1))) { this.goWarning(); return; }
    this.sync(); this.state = 'versus'; this.t = -this.V.fadeIn; this.matchNo++; this.leaving = false; this.m.resetBG(this.m.versusBG);
    this.stopBgm(); this.startFade(-1, this.V.fadeIn); this.playBgm('vs');
  }
  // the last rung of the arcade ladder is announced first: alarm, red flashes, the boss's portrait
  goWarning() {
    this.arc.warned = true; this.sync(); this.state = 'warning'; this.t = 0; this.leaving = false; this.tapSkip = false;
    this.stopBgm(); this.startFade(-1, 12); this.alarm = this.audio.alarm();
  }
  tickWarning() {
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true)) & BTN & ~15;
    const skip = this.tapSkip || !!e || this.esc; this.tapSkip = false; this.esc = false;
    if (this.leaving) return;
    if (this.t >= 260 || (skip && this.t >= 30)) { this.leaving = true; this.startFade(1, 12, () => { if (this.alarm) this.alarm(); this.alarm = null; this.goVersus(); }); }
  }
  drawWarning(ctx) {
    const m = this.m, k = m.W / 640, mid = m.W / 2, H = m.H, t = this.t;
    const foe = this.c[1].picks[0], beat = 0.5 + 0.5 * Math.sin(t / 60 * Math.PI * 2.4);
    ctx.fillStyle = '#080000'; ctx.fillRect(0, 0, m.W, H);
    const g = ctx.createRadialGradient(mid, H / 2, 20 * k, mid, H / 2, m.W * 0.7);
    g.addColorStop(0, `rgba(190,0,0,${0.35 + 0.4 * beat})`); g.addColorStop(1, 'rgba(40,0,0,0.2)'); ctx.fillStyle = g; ctx.fillRect(0, 0, m.W, H);
    // the portrait slides in from the right
    const im = this.portrait(foe.entry, 1, foe.pal) || this.portrait(foe.entry, 0, foe.pal) || this.faceShot(foe.entry);
    if (im) {
      const s = Math.min(260 * k / im.width, 210 * k / im.height), w = im.width * s, h = im.height * s, slide = Math.pow(Math.max(0, 1 - t / 25), 2) * m.W / 2;
      ctx.drawImage(im, mid - w / 2 + slide, 265 * k - h / 2, w, h);
    }
    // hazard tape, top and bottom, scrolling opposite ways
    for (const [y, dir] of [[18, 1], [430, -1]]) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, y * k, m.W, 32 * k); ctx.clip();
      ctx.fillStyle = '#f2c200'; ctx.fillRect(0, y * k, m.W, 32 * k); ctx.fillStyle = '#111';
      for (let x = -80 + ((t * 1.5 * dir) % 40); x < 700; x += 40) { ctx.beginPath(); ctx.moveTo(x * k, (y + 32) * k); ctx.lineTo((x + 20) * k, (y + 32) * k); ctx.lineTo((x + 52) * k, y * k); ctx.lineTo((x + 32) * k, y * k); ctx.fill(); }
      ctx.restore();
    }
    ctx.save(); ctx.globalAlpha = 0.55 + 0.45 * beat; this.sayMid(ctx, this.menu.act, 'WARNING', 112, 1.9); ctx.restore();
    this.sayMid(ctx, this.menu.font, this.arc && this.arc.survival ? 'BOSS FIGHT' : 'FINAL OPPONENT', 145, 0.75);
    const perk = this.arc && perkInfo(this.arc.perk);
    this.sayMid(ctx, this.menu.act, foe.entry.name, perk ? 382 : 405, perk ? 0.9 : 1.1);
    if (perk) { this.sayMid(ctx, this.menu.act, perk.name, 405, 0.7); this.sayMid(ctx, this.menu.font, perk.text, 424, 0.5); }
  }
  // a centred line in the screenpack's menu font; y and size in 640x480 terms
  sayMid(ctx, spec, text, y, size = 1) {
    const m = this.m, k = m.W / 640, mid = m.W / 2;
    const fnt = m.fonts.get(spec[0]), has = c => c === ' ' || (fnt && fnt.glyphs && (fnt.glyphs.has(c.charCodeAt(0)) || fnt.glyphs.has(c.toUpperCase().charCodeAt(0))));
    if ([...text].every(has)) { m.font(ctx, [spec[0], spec[1], 0, ...spec.slice(3)], text, mid, y * k, size, size); return; }
    // screenpack menu fonts often have no digits or punctuation: those lines are drawn plain
    ctx.save(); ctx.font = 'bold ' + Math.round(30 * size * k) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 5 * k; ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
    ctx.strokeText(text, mid, y * k); ctx.fillText(text, mid, y * k); ctx.restore();
  }
  startMatch() {
    const sel = this.c.map((c, i) => ({ mode: this.team[i].mode, picks: c.picks.map(p => ({ entry: p.entry, pal: p.pal })) }));
    this.close(); this.onStart(this.mode, sel[0].picks[0].entry.ch, sel[1].picks[0].entry.ch, sel[0].picks[0].pal, sel[1].picks[0].pal, this.stageEntry, sel);
  }
  tickVersus() {
    this.m.tickBG(this.m.versusBG);
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true));
    this.esc = false; const skip = this.tapSkip; this.tapSkip = false;
    if (this.leaving) return;
    if (this.t >= this.V.time || (this.t >= 0 && (skip || (e & (BTN & ~15))))) { this.leaving = true; this.startFade(1, this.V.fadeOut, () => this.startMatch()); }
  }
  startFade(dir, len, then) { this.fadeDir = dir; this.fadeLen = Math.max(1, len); this.fade = dir < 0 ? 1 : 0; this.next = then || null; }
  async playBgm(kind) {
    if (this.bgmKind === kind) return;
    this.stopBgm(); this.bgmKind = kind;
    const spec = this.m.music[kind]; if (!spec) return;
    const url = await this.m.musicUrl(spec); if (!url || this.bgmKind !== kind) return;
    const a = new Audio(url); a.loop = spec.loop; a.volume = Math.min(1, spec.vol * 0.5 * (this.audio.muted ? 0 : this.audio.volume / 0.6));
    this.bgm = a; a.play().catch(() => {});
  }
  stopBgm() { if (this.bgm) { this.bgm.pause(); this.bgm = null; } this.bgmKind = null; }
  snd(v) { if (v && v.length >= 2) this.audio.play(this.m.snd, v[0], v[1], { owner: 'motif' }); }

  // ---- roster helpers
  // the characters, then one Random cell right after the last of them
  slots() { const r = this.getRoster(); const n = this.S.rows * this.S.cols; return Array.from({ length: n }, (_, i) => r[i] || (i === r.length && r.length ? RANDOM : null)); }
  // the entry shown for a cell: a Random cell cycles through the roster like Ikemen's random portrait
  shown(e) { if (!e || !e.random) return e; const r = randomPool(this.getRoster()); return r.length ? r[Math.floor(this.t / Math.max(1, this.S.random.switch)) % r.length] : null; }
  cellXY(col, row) { const S = this.S; return [S.pos[0] + col * (S.size[0] + S.spacing[0]), S.pos[1] + row * (S.size[1] + S.spacing[1])]; }
  portrait(entry, no, pal = 1) {
    let m = this.pimg.get(entry); if (!m) this.pimg.set(entry, m = new Map());
    const key = no + ':' + pal;
    if (m.has(key)) return m.get(key);
    const sp = entry.ch.sff.sprites.get('9000,' + no); let c = null;
    if (sp && sp.w) {
      const f = pal > 1 && entry.ch.palFiles && entry.ch.palFiles[pal], po = pal > 1 && entry.ch.sff.palMap && entry.ch.sff.palMap.get('1,' + pal);
      const id = spriteToImageData(sp, f ? parseAct(f) : po || null); c = document.createElement('canvas'); c.width = id.width; c.height = id.height; c.getContext('2d').putImageData(id, 0, 0); c.sp = sp; }
    m.set(key, c); return c;
  }
  // A large portrait at the screenpack's position. One far bigger than the pack's window (art drawn for another
  // resolution) is shrunk so the whole picture sits inside the window instead of showing a random corner of it.
  bigPortrait(ctx, im, off, facing, sx, sy, win) {
    if (win) {
      const ww = Math.abs(win[2] - win[0]) + 1, wh = Math.abs(win[3] - win[1]) + 1;
      if (im.width * Math.abs(sx) > ww * 1.25 && im.height * Math.abs(sy) > wh * 1.25) {
        const s = Math.min(ww / im.width, wh / im.height), x = Math.min(win[0], win[2]) + ww / 2, y = Math.min(win[1], win[3]) + wh - im.height * s;
        ctx.translate(x, y); ctx.scale(facing * s, s); ctx.drawImage(im, -im.width / 2, 0); return;
      }
    }
    ctx.translate(off[0], off[1]); ctx.scale(facing * sx, sy); ctx.drawImage(im, -im.sp.ox, -im.sp.oy);
  }
  // The small picture in a select cell. A character without one gets a face shot cut from the standing sprite, and a
  // picture drawn far bigger than the cell (MUGEN would let it spill over the neighbours) is shrunk to fit.
  cellPortrait(ctx, e, x, y) {
    const S = this.S, im = this.portrait(e, S.portrait[1]) || this.faceShot(e); if (!im) return false;
    const k = this.resFix(e), sx = S.pScale[0] * k, sy = S.pScale[1] * k, [cw, ch] = S.size;
    if (im.fit || im.width * Math.abs(sx) > cw * 1.2 || im.height * Math.abs(sy) > ch * 1.2) {
      const s = Math.min(cw / im.width, ch / im.height), w = im.width * s, h = im.height * s;
      ctx.drawImage(im, x + (cw - w) / 2, y + (ch - h) / 2, w, h);
    } else { ctx.save(); ctx.translate(x + S.pOff[0], y + S.pOff[1]); ctx.scale(sx, sy); ctx.drawImage(im, -im.sp.ox, -im.sp.oy); ctx.restore(); }
    return true;
  }
  faceShot(entry) {
    let m = this.pimg.get(entry); if (!m) this.pimg.set(entry, m = new Map());
    if (!m.has('face')) m.set('face', faceShot(entry.ch.sff));
    return m.get('face');
  }
  // character scale to motif units: portraitscale * motif width / char localcoord width (Ikemen motif.go)
  resFix(entry) { return (entry.ch.ls || 1) * this.m.W / 320; }

  // ---- input
  edge(i, mask, rep = true) {
    const was = this.prev[i]; let hit = mask & ~was;
    if (mask === was && mask) { this.hold[i]++; if (rep && this.hold[i] > 14 && (this.hold[i] - 14) % 5 === 0) hit = mask; } else this.hold[i] = 0;
    this.prev[i] = mask; return hit;
  }
  tick() {
    if (!this.active) return;
    this.t++;
    if (this.fadeDir) { this.fade += this.fadeDir / this.fadeLen; if (this.fadeDir < 0 && this.fade <= 0) { this.fade = 0; this.fadeDir = 0; } if (this.fadeDir > 0 && this.fade >= 1) { this.fade = 1; this.fadeDir = 0; const nx = this.next; this.next = null; if (nx) nx(); } }
    this.m.tickRunners();
    if (this.state === 'options') { this.m.tickBG(this.m.titleBG); this.opt.tick(); if (this.esc) { this.esc = false; this.back(); } }
    else if (this.state === 'title') { this.m.tickBG(this.m.titleBG); this.tickTitle(); } else if (this.state === 'versus') this.tickVersus(); else if (this.state === 'victory') this.tickVictory(); else if (this.state === 'warning') this.tickWarning(); else if (this.state === 'story') this.tickStory(); else if (this.state === 'scores') this.tickScores(); else if (this.state === 'replays') this.tickReplays(); else if (this.state === 'continue' || this.state === 'gameover' || this.state === 'ending') this.tickEnd(); else { this.m.tickBG(this.m.selectBG); this.tickSelect(); }
  }
  tickTitle() {
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true));
    if (this.fadeDir > 0) return;
    // nothing held and nothing tapped for long enough: show the demo
    const D = this.demo, held = this.input.mask(0, true) | this.input.mask(1, true);
    D.idle = e || held || this.kbd ? 0 : D.idle + 1;
    if (D.on && D.idle >= D.wait) { D.idle = 0; this.startDemo(); return; }
    if (e & 1) this.move(-1); else if (e & 2) this.move(1);
    else if (e & (BTN & ~15)) this.pick(this.sel);
    if (this.kbd) this.kbd = 0;
  }
  // two random characters (never a Boss-ranked one), computer against computer on a random stage
  startDemo() {
    const pool = randomPool(this.getRoster()); if (!pool.length) return;
    const one = () => pool[Math.floor(Math.random() * pool.length)];
    const a = one(); let b = one(); for (let i = 0; i < 20 && b === a && pool.length > 1; i++) b = one();
    const palA = pickPal(a.ch, 1, -1), palB = pickPal(b.ch, 1, a === b ? palA : -1);
    const st = this.getStages ? this.getStages() : [], stage = st.length ? st[Math.floor(Math.random() * st.length)] : null;
    const mode = { key: 'demo', title: 'DEMO', watch: true, demo: { left: this.demo.end, bars: this.demo.bars, playbgm: this.demo.playbgm } };
    this.startFade(1, this.fadeLen, () => {
      this.close(!this.demo.stopbgm && !this.demo.playbgm);
      this.onStart(mode, a.ch, b.ch, palA, palB, stage, [{ mode: 'single', picks: [{ entry: a, pal: palA }] }, { mode: 'single', picks: [{ entry: b, pal: palB }] }]);
    });
  }
  // back from the demo: the title again, or the arcade high scores first after every few demos (Ikemen intro.waitcycles)
  endDemo() {
    this.active = true; this.sync(); const D = this.demo;
    if (++D.shown > D.cycles && table('arcade').length) { D.shown = 0; this.goScores(); this.hi.hold = 360; this.playBgm('title'); }
    else this.goTitle();
  }
  move(d) { this.sel = (this.sel + d + this.items.length) % this.items.length; this.snd(this.menu.move); }
  pick(i) { this.sel = i; this.snd(this.menu.done); this.startFade(1, this.fadeLen, () => (this.items[i].options ? this.goOptions() : this.items[i].scores ? this.goScores() : this.items[i].replays ? this.goReplays() : this.goSelect(this.items[i]))); }
  goScores() { this.sync(); this.state = 'scores'; this.t = 0; this.esc = false; this.tapSkip = false; this.m.resetBG(this.m.victoryBG); this.hi.browse(() => this.goTitle()); this.startFade(-1, this.fadeLen); }
  goReplays() { this.sync(); this.state = 'replays'; this.t = 0; this.esc = false; this.tapSkip = false; this.m.resetBG(this.m.victoryBG); this.rp.enter(() => this.goTitle()); this.startFade(-1, this.fadeLen); }
  replay(rec) { this.startFade(1, this.fadeLen, () => { this.close(); this.onReplay(rec); }); }
  tickReplays() {
    this.m.tickBG(this.m.victoryBG);
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true)), esc = this.esc; this.esc = false;
    if (!this.fade) this.rp.tick(e, esc);
  }
  // the run's numbers, as the high-score table wants them
  runOf(cleared) {
    const a = this.arc;
    return { mode: a.coop ? 'coop' : a.survival ? 'survival' : a.bossrush ? 'bossrush' : a.timeattack ? 'timeattack' : 'arcade', score: a.score, wins: a.wins, ticks: a.ticks, fights: a.ladder.length, cleared, who: a.mine.map(p => p.entry.name).join(' + ') };
  }
  tickScores() {
    this.m.tickBG(this.m.victoryBG);
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true)), esc = this.esc; this.esc = false;
    if (this.fadeDir > 0) return;
    this.hi.tick(e, esc);
  }
  goOptions() { this.sync(); this.state = 'options'; this.t = 0; this.opt.enter(); this.m.resetBG(this.m.titleBG); this.startFade(-1, this.fadeLen); }
  back() {
    if (this.state === 'options') { if (this.opt.back()) return; this.snd(this.menu.cancel); this.startFade(1, this.fadeLen, () => this.goTitle()); return; }
    if (this.state === 'select') {
      if (this.arc && this.arc.again) { this.snd(this.S.cancelSnd); this.startFade(1, this.S.fadeOut, () => this.goEnd('gameover')); return; }
      if (this.stg) { if (this.stg.done) return; this.stg = null; this.c[1].done = false; this.c[1].pick = null; this.snd(this.S.cancelSnd); return; }
      if (this.tm && !this.tm.every(x => x.done)) {
        const k = this.tm[1].done ? 1 : this.tm[0].done && !this.mode.coop ? 0 : -1;
        if (k >= 0) { this.tm[k].done = false; this.snd(this.S.cancelSnd); return; }
        this.snd(this.S.cancelSnd); this.startFade(1, this.S.fadeOut, () => this.goTitle()); return;
      }
      const un = [1, 0].find(k => this.c[k].picks.length);
      if (un !== undefined) { const c = this.c[un]; c.picks.pop(); c.done = false; c.pick = null; this.finish = 0; this.snd(this.S.cancelSnd); return; }
      if (this.tm && this.tm.every(x => x.done)) { this.tm.forEach((x, i) => { x.done = i === 0 && !!this.mode.coop; }); this.snd(this.S.cancelSnd); return; }
      this.snd(this.S.cancelSnd); this.startFade(1, this.S.fadeOut, () => this.goTitle());
    }
  }
  // which player's input moves cursor i: in training mode P1's keys drive both (P1 first, then the dummy)
  tickSelect() {
    const S = this.S, slots = this.slots();
    const m0 = this.input.mask(0, true), m1 = this.input.mask(1, true);
    const e0 = this.edge(0, m0), e1 = this.edge(1, m1);
    if (this.tm && !this.tm.every(x => x.done)) { this.tickTeam(e0, e1); return; }
    if (this.finish) { if (--this.finish <= 0) { this.finish = 0; this.startFade(1, S.fadeOut, () => this.goVersus()); } return; }
    if (this.stg) { this.tickStage(); return; }
    if (this.fadeDir > 0) return;
    const solo = !this.mode.both;
    // co-op: player 2 picks the second fighter (player 1 may too, for someone playing alone)
    const coop2 = !!this.mode.coop && this.c[0].picks.length === 1;
    const drive = i => (solo ? (i === 0 || this.c[0].done ? e0 | e1 : 0) : i === 0 ? e0 : e1);
    for (let i = 0; i < 2; i++) {
      const c = this.c[i]; if (c.done) continue;
      if (i === 1 && this.mode.arcade) continue;
      if (solo && i === 1 && !this.c[0].done) continue;
      const e = drive(i);
      if (i === 1 && solo && this.justDone) { this.justDone = false; continue; }
      if (e & 1) this.cell(c, 'U', i); else if (e & 2) this.cell(c, 'D', i); else if (e & 4) this.cell(c, 'L', i); else if (e & 8) this.cell(c, 'R', i);
      // Start doubles as the "colours 7-12" modifier, so on its own it only picks once it is let go with no attack pressed
      const held = (solo ? m0 | m1 : i ? m1 : m0) & 1024;
      if (e & (BTN & ~15 & ~1024)) { this.startArm[i] = false; this.confirm(i, slots, palFromButtons(e, held)); }
      else if (e & 1024) this.startArm[i] = true;
      else if (this.startArm[i] && !held) { this.startArm[i] = false; this.confirm(i, slots); }
    }
    if (this.esc) { this.esc = false; this.back(); }
  }
  // ---- team menu
  tickTeam(e0, e1) {
    if (this.fadeDir > 0) return;
    const solo = !this.mode.both, T = this.tm, S = this.S;
    for (let i = 0; i < 2; i++) {
      const t = T[i]; if (t.done) continue;
      if (solo && i === 1 && !T[0].done) continue;
      if (i === 1 && solo && this.justDoneTm) { this.justDoneTm = false; continue; }
      const e = solo ? e0 | e1 : i === 0 ? e0 : e1, P = S.tm[i], n = this.TM_ITEMS.length;
      if (e & 1) this.tmMove(i, -1); else if (e & 2) this.tmMove(i, 1);
      else if (e & 4) this.tmVal(i, -1); else if (e & 8) this.tmVal(i, 1);
      else if (e & (BTN & ~15)) this.tmDone(i);
    }
    if (this.esc) { this.esc = false; this.back(); }
  }
  get TM_MAX() { return Math.max(4, Math.min(8, settings.d.teamMax || 4)); }   // over 4 is the experimental setting
  tmMove(i, d) { const t = this.tm[i], n = this.TM_ITEMS.length; let k = t.item + d; if (k < 0) k = this.S.tmWrap ? n - 1 : 0; if (k >= n) k = this.S.tmWrap ? 0 : n - 1; if (k !== t.item) { t.item = k; this.snd(this.S.tm[i].mv); } }
  tmVal(i, d) { const t = this.tm[i]; if (!t.item) return; const v = Math.max(2, Math.min(this.TM_MAX, t.val[t.item] + d)); if (v !== t.val[t.item]) { t.val[t.item] = v; this.snd(this.S.tm[i].vsnd); } }
  tmDone(i) {
    const t = this.tm[i], it = this.TM_ITEMS[t.item]; t.done = true; this.snd(this.S.tm[i].done);
    this.team[i] = { mode: it.key, n: t.item ? t.val[t.item] : 1 };
    if (i === 0) this.justDoneTm = true;
    if (this.tm.every(x => x.done)) { this.sync(); this.justDone = true; }
  }
  confirm(i, slots, palBtn = 0) {
    const c = this.c[i]; let entry = slots[c.row * this.S.cols + c.col]; if (!entry) return;
    if (entry.random) { const r = randomPool(this.getRoster()); if (!r.length) return; entry = r[Math.floor(Math.random() * r.length)]; }
    const used = [...this.c[0].picks, ...this.c[1].picks].filter(x => x.entry === entry).map(x => x.pal).pop();
    const pal = pickPal(entry.ch, palBtn, used === undefined ? -1 : used);
    c.picks.push({ entry, pal, col: c.col, row: c.row }); c.pick = entry; c.pal = c.picks[0].pal; this.snd(this.S.p[i].doneSnd);
    if (c.picks.length < this.team[i].n) { c.pick = null; return; }
    c.done = true; c.pick = c.picks[c.picks.length - 1].entry;
    if (i === 0) this.justDone = true;
    if (this.mode.arcade) { if (this.c[0].done) this.startArcade(); }
    else if (this.c[0].done && this.c[1].done) this.afterPicks();
  }
  // both characters chosen: stage select if any stages are loaded (Ikemen start.f_stageMenu), else straight to the fight
  afterPicks() {
    const st = this.getStages ? this.getStages() : [];
    if (st.length) { const R = this.S.stage.randomselect; this.sync(); this.stg = { no: R === 0 ? 1 : 0, done: false, t: 0 }; } else this.finish = 28;
  }
  // 0 = random, 1..n = loaded stages (randomselect 0 disables random, 2 puts it at the end: we keep it first)
  tickStage() {
    const S = this.S.stage, list = this.getStages(), g = this.stg, n = list.length;
    const e = this.edge(2, this.input.mask(0, true) | this.input.mask(1, true));
    g.t++;
    if (g.done || this.fadeDir > 0) return;
    const lo = S.randomselect === 0 ? 1 : 0, step = d => { g.no += d; if (g.no < lo) g.no = n; if (g.no > n) g.no = lo; this.snd(S.moveSnd); };
    if (e & 4) step(-1); else if (e & 8) step(1);
    else if (e & 1) { for (let i = 0; i < 10; i++) step(-1); } else if (e & 2) { for (let i = 0; i < 10; i++) step(1); }
    else if (e & (BTN & ~15)) this.confirmStage();
    if (this.esc) { this.esc = false; this.back(); }
  }
  stagePress(d) { const S = this.S.stage, n = this.getStages().length, g = this.stg, lo = S.randomselect === 0 ? 1 : 0; g.no += d; if (g.no < lo) g.no = n; if (g.no > n) g.no = lo; this.snd(S.moveSnd); }
  confirmStage() {
    const g = this.stg, list = this.getStages(); if (g.done) return;
    g.done = true; g.pickNo = g.no === 0 ? 1 + Math.floor(Math.random() * list.length) : g.no; this.stageEntry = list[g.pickNo - 1];
    this.snd(this.S.stage.doneSnd); this.finish = 28;
  }
  // Ikemen f_cellMovement: step up to rows/cols cells, wrapping if enabled, stopping on the first allowed cell
  cell(c, dir, i) {
    const S = this.S, slots = this.slots(), ox = c.col, oy = c.row;
    const ok = (col, row) => (slots[row * S.cols + col] || S.moveEmpty);
    if (dir === 'U' || dir === 'D') {
      const d = dir === 'U' ? -1 : 1;
      for (let k = 0; k < S.rows; k++) { c.row += d; if (c.row < 0) c.row = S.wrap ? S.rows - 1 : oy; if (c.row >= S.rows) c.row = S.wrap ? 0 : oy; if (ok(c.col, c.row)) break; }
    } else {
      const d = dir === 'L' ? -1 : 1;
      for (let k = 0; k < S.cols; k++) { c.col += d; if (c.col < 0) c.col = S.wrap ? S.cols - 1 : ox; if (c.col >= S.cols) c.col = S.wrap ? 0 : ox; if (ok(c.col, c.row)) break; }
    }
    if (c.col !== ox || c.row !== oy) this.snd(S.p[i].moveSnd);
  }
  // pointer: coordinates already in motif space
  tap(x, y) {
    this.demo.idle = 0;
    if (!this.active || this.fadeDir > 0) return;
    if (['story', 'versus', 'warning', 'victory', 'continue', 'gameover', 'ending'].includes(this.state)) { this.tapSkip = true; return; }
    if (this.state === 'options') { this.opt.tap(x, y); return; }
    if (this.state === 'scores') { this.hi.tap(x * 640 / this.m.W, y * 640 / this.m.W); return; }
    if (this.state === 'replays') { if (!this.fade) this.rp.tap(x * 640 / this.m.W, y * 640 / this.m.W); return; }
    if (this.state === 'title') {
      const mn = this.menu;
      const n = this.items.length, shown = mn.visible > 0 ? Math.min(mn.visible, n) : n;
      // tapping just above or below the window scrolls to the hidden entries
      const step = Math.abs(mn.spacing[1]) || 20, last = mn.pos[1] + (shown - 1) * step;
      if (mn.top + shown < n && y > last + (mn.box[3] || 3) && y < last + step * 2) { this.sel = mn.top + shown; this.snd(mn.move); return; }
      if (mn.top > 0 && y < mn.pos[1] + (mn.box[1] || -18) && y > mn.pos[1] - step * 2) { this.sel = mn.top - 1; this.snd(mn.move); return; }
      for (let i = mn.top; i < mn.top + shown; i++) {
        const ty = mn.pos[1] + (i - mn.top) * mn.spacing[1], bx = mn.box;
        if (Math.abs(x - mn.pos[0]) <= (bx[2] || 150) && y >= ty + (bx[1] || -18) && y <= ty + (bx[3] || 3)) { if (this.sel === i) this.pick(i); else { this.sel = i; this.snd(mn.move); } return; }
      }
      return;
    }
    if (this.tm && !this.tm.every(x => x.done)) { this.tapTeam(x, y); return; }
    if (this.stg) { const g = this.stg; if (g.done) return; if (x < this.m.W / 3) this.stagePress(-1); else if (x > this.m.W * 2 / 3) this.stagePress(1); else this.confirmStage(); return; }
    const S = this.S, slots = this.slots();
    for (let r = 0; r < S.rows; r++) for (let q = 0; q < S.cols; q++) {
      const [cx, cy] = this.cellXY(q, r);
      if (x >= cx && x < cx + S.size[0] && y >= cy && y < cy + S.size[1]) {
        const i = this.c[0].done && !this.mode.arcade ? 1 : 0; if (this.c[i].done) return;
        const c = this.c[i];
        if (c.col === q && c.row === r) this.confirm(i, slots); else { c.col = q; c.row = r; this.snd(S.p[i].moveSnd); }
      }
    }
  }

  // ---- drawing
  draw(ctx, w, h) {
    const m = this.m; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.scale(w / m.W, h / m.H); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const clr = this.state === 'title' ? m.titleClear : this.state === 'versus' ? m.versusClear : this.state === 'select' ? m.selectClear : m.victoryClear; ctx.fillStyle = `rgb(${clr[0] | 0},${clr[1] | 0},${clr[2] | 0})`; ctx.fillRect(0, 0, m.W, m.H);
    if (this.state === 'options') this.opt.draw(ctx); else if (this.state === 'title') this.drawTitle(ctx); else if (this.state === 'versus') this.drawVersus(ctx); else if (this.state === 'victory') this.drawVictory(ctx); else if (this.state === 'select') this.drawSelect(ctx); else if (this.state === 'warning') this.drawWarning(ctx); else if (this.state === 'story') this.drawStory(ctx); else if (this.state === 'scores') this.hi.draw(ctx); else if (this.state === 'replays') this.rp.draw(ctx); else this.drawEnd(ctx);
    if (this.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${Math.min(1, this.fade)})`; ctx.fillRect(0, 0, m.W, m.H); }
    ctx.restore();
  }
  drawTitle(ctx) {
    const m = this.m, mn = this.menu;
    m.drawBG(ctx, m.titleBG, 0);
    const n = this.items.length, shown = mn.visible > 0 ? Math.min(mn.visible, n) : n;
    if (this.sel < mn.top) mn.top = this.sel; else if (this.sel >= mn.top + shown) mn.top = this.sel - shown + 1;
    mn.top = Math.max(0, Math.min(n - shown, mn.top));
    // small arrows when there is more above or below
    const arrow = (y, d) => { const h = m.H / 80; ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.beginPath(); ctx.moveTo(mn.pos[0] - h, y); ctx.lineTo(mn.pos[0] + h, y); ctx.lineTo(mn.pos[0], y + d * h); ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore(); };
    if (mn.top > 0) arrow(mn.pos[1] - mn.spacing[1] * 0.85, -1);
    if (mn.top + shown < n) arrow(mn.pos[1] + (shown - 1) * mn.spacing[1] + mn.spacing[1] * 0.2, 1);
    for (let i = mn.top; i < mn.top + shown; i++) {
      const y = mn.pos[1] + (i - mn.top) * mn.spacing[1], act = i === this.sel;
      if (act && mn.boxOn && mn.box.length >= 4) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.12 + 0.1 * Math.sin(this.t / 6);
        ctx.fillStyle = '#fff'; ctx.fillRect(mn.pos[0] + mn.box[0], y + mn.box[1], mn.box[2] - mn.box[0], mn.box[3] - mn.box[1]); ctx.restore();
      }
      m.font(ctx, act ? mn.act : mn.font, this.items[i].label, mn.pos[0], y);
    }
    m.drawBG(ctx, m.titleBG, 1);
  }
  drawTeamMenu(ctx) {
    const m = this.m, S = this.S, solo1 = !this.mode.both;
    for (let i = 0; i < 2; i++) {
      const P = S.tm[i], t = this.tm[i]; if (solo1 && i === 1 && !this.tm[0].done) continue;
      if (this.mode.coop && i === 0) continue;
      if (P.bg >= 0) m.anim(ctx, 'tmbg' + i, P.bg, P.pos[0], P.pos[1]);
      const T = solo1 && i === 1 ? P.enemyT : P.selfT; m.font(ctx, T.font, T.text, P.pos[0], P.pos[1]);
      this.TM_ITEMS.forEach((it, k) => {
        const x = P.pos[0] + P.off[0] + k * P.sp[0], y = P.pos[1] + P.off[1] + k * P.sp[1], act = k === t.item && !t.done;
        m.font(ctx, act ? (Math.floor(this.t / 4) % 2 ? P.act2 : P.act) : P.font, it.label, x, y);
        if (act && P.cur.anim >= 0) m.anim(ctx, 'tmcur' + i, P.cur.anim, x + P.cur.off[0], y + P.cur.off[1], { sx: P.cur.sc[0], sy: P.cur.sc[1] });
        if (k > 0) for (let v = 0; v < this.TM_MAX; v++) {
          const on = v < t.val[k], spr = on ? P.ic.spr : P.ic.espr, off = on ? P.ic.off : P.ic.eoff, sc = on ? P.ic.sc : P.ic.esc;
          if (spr) m.sprite(ctx, spr[0], spr[1], x + off[0] + v * P.ic.spacing[0], y + off[1] + v * P.ic.spacing[1], { sx: sc[0], sy: sc[1] });
        }
      });
    }
  }
  // tap on the team menu: row = pick it (tap again to confirm); an icon = set that team size
  tapTeam(x, y) {
    const S = this.S, solo1 = !this.mode.both;
    const order = solo1 ? [this.tm[0].done ? 1 : 0] : [x < this.m.W / 2 ? 0 : 1];
    for (const i of order) {
      const P = S.tm[i], t = this.tm[i]; if (t.done) continue;
      for (let k = 0; k < this.TM_ITEMS.length; k++) {
        const ix = P.pos[0] + P.off[0] + k * P.sp[0], iy = P.pos[1] + P.off[1] + k * P.sp[1];
        if (Math.abs(y - iy) > Math.max(12, P.sp[1] / 2 + 1)) continue;
        if (k > 0) for (let v = 0; v < this.TM_MAX; v++) {
          const cx = ix + P.ic.off[0] + v * P.ic.spacing[0];
          if (Math.abs(x - cx) <= Math.max(8, Math.abs(P.ic.spacing[0]) / 2) && v >= 1) { t.item = k; t.val[k] = v + 1; this.snd(P.vsnd); return; }
        }
        if (t.item === k) this.tmDone(i); else { t.item = k; this.snd(P.mv); }
        return;
      }
    }
  }
  drawVersus(ctx) {
    const m = this.m, V = this.V;
    m.drawBG(ctx, m.versusBG, 0);
    for (let i = 0; i < 2; i++) {
      const c = this.c[i], e = c.pick, P = V.p[i]; if (!e) continue;
      // a team shows every member: the leader in front, the others fanned out behind him (p1.spacing, else 40 px toward the middle)
      const list = c.picks && c.picks.length > 1 ? c.picks.map(pk => ({ e: pk.entry, pal: pk.pal })) : [{ e, pal: c.pal }];
      for (let k = list.length - 1; k >= 0; k--) {
        const im = this.portrait(list[k].e, P.spr[1], list[k].pal); if (!im) continue;
        const kk = this.resFix(list[k].e), sp = P.spacing || [i === 0 ? 40 : -40, 0];
        ctx.save();
        if (P.win) { ctx.beginPath(); ctx.rect(P.win[0], P.win[1], P.win[2] - P.win[0] + 1, P.win[3] - P.win[1] + 1); ctx.clip(); }
        if (k > 0) ctx.globalAlpha = 0.85;
        this.bigPortrait(ctx, im, [P.off[0] + sp[0] * k, P.off[1] + sp[1] * k], P.facing, P.scale[0] * kk, P.scale[1] * kk, P.win); ctx.restore();
      }
      c.picks.forEach((pk, k) => m.font(ctx, P.nameFont, pk.entry.name, P.nameOff[0] + P.nameSp[0] * k, P.nameOff[1] + P.nameSp[1] * k));
    }
    m.font(ctx, V.match.font, V.match.text.replace('%i', this.matchNo), V.match.off[0], V.match.off[1]);
    m.drawBG(ctx, m.versusBG, 1);
  }
  drawStage(ctx) {
    const S = this.S.stage, g = this.stg, list = this.getStages(), m = this.m;
    const nm = g.done ? list[g.pickNo - 1].name : g.no === 0 ? null : list[g.no - 1].name;
    const txt = nm === null ? S.random : S.text.replace('%i', g.no).replace('%s', nm);
    const font = g.done ? S.done : Math.floor(g.t / Math.max(1, S.switchtime)) % 2 ? S.active2 : S.active;
    m.font(ctx, font, txt, S.pos[0], S.pos[1]);
    if (!g.done) m.font(ctx, [2, 0, 0], (document.body.classList.contains('touch') ? 'TAP LEFT / RIGHT = STAGE   TAP CENTRE = OK' : 'LEFT / RIGHT = STAGE   BUTTON = OK   ESC = BACK'), m.W / 2, S.pos[1] - 24);
  }
  // Time Attack's best for this length of ladder, along the bottom of the select screen (Ikemen's "best record" line)
  drawRecord(ctx) {
    if (!this.mode || !this.mode.timeattack || !this.tm || !this.tm[1].done) return;
    // the ladder's length depends on who is left out of it: the pick, or else whoever the cursor is on
    const c = this.c[0], under = this.shown(this.slots()[c.row * this.S.cols + c.col]);
    const me = c.picks.length ? c.picks.map(p => p.entry) : under ? [under] : [], r = bestTime(buildLadder(this.getRoster(), me, 1).length);
    if (r) this.sayMid(ctx, this.menu.font, 'BEST ' + clock(r.ticks) + '  ' + r.who, 52, 0.55);
  }
  drawSelect(ctx) {
    const m = this.m, S = this.S, slots = this.slots();
    m.drawBG(ctx, m.selectBG, 0);
    m.font(ctx, S.title.font, this.mode.title, S.title.off[0], S.title.off[1]);
    this.drawRecord(ctx);
    // big faces (hovered character until confirmed)
    for (let i = 0; i < 2; i++) {
      const c = this.c[i], P = S.p[i], hov = slots[c.row * S.cols + c.col], e = this.shown(c.pick || hov); if (!e) continue;
      if (this.tm && !this.tm.every(x => x.done)) continue;
      if (i === 1 && this.mode.arcade) continue;
      const im = this.portrait(e, P.face[1], c.pick ? c.pal : 1);
      if (im) {
        const k = this.resFix(e);
        ctx.save();
        if (P.faceWin) { ctx.beginPath(); ctx.rect(P.faceWin[0], P.faceWin[1], P.faceWin[2] - P.faceWin[0] + 1, P.faceWin[3] - P.faceWin[1] + 1); ctx.clip(); }
        this.bigPortrait(ctx, im, P.faceOff, P.faceFacing, P.faceScale[0] * k, P.faceScale[1] * k, P.faceWin); ctx.restore();
      }
      // names of the members chosen so far, then the one under the cursor (stacked by name.spacing)
      const names = c.picks.map(x => x.entry.name); if (!c.done) names.push(hov && hov.random ? 'Random' : e.name);
      names.forEach((nm, k) => m.font(ctx, P.nameFont, nm, P.nameOff[0] + P.nameSp[0] * k, P.nameOff[1] + P.nameSp[1] * k));
      if (c.pick) m.font(ctx, [2, 0, P.nameFont[2]], 'COLOR ' + c.pal, P.nameOff[0], P.nameOff[1] + 26);
    }
    // cells
    for (let r = 0; r < S.rows; r++) for (let q = 0; q < S.cols; q++) {
      const e = slots[r * S.cols + q], [x, y] = this.cellXY(q, r);
      if (e || S.empty) m.sprite(ctx, S.bg[0], S.bg[1], x, y, { sx: S.bgScale[0], sy: S.bgScale[1] });
      if (e && e.random) {
        const R = S.random, se = this.shown(e);
        if (R.spr) m.sprite(ctx, R.spr[0], R.spr[1], x, y, { sx: R.sc[0], sy: R.sc[1] });
        else if (se) this.cellPortrait(ctx, se, x, y);
        if (!R.spr) { ctx.fillStyle = '#fff'; ctx.font = 'bold 18px sans-serif'; ctx.fillText('?', x + S.size[0] / 2 - 5, y + S.size[1] / 2 + 6); }
      } else if (e) {
        if (!this.cellPortrait(ctx, e, x, y)) { ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif'; ctx.fillText(e.name.slice(0, 8), x + 3, y + S.size[1] / 2); }
      }
    }
    // cursors: a done marker on every chosen cell, the animated cursor while still choosing
    const teamPhase = this.tm && !this.tm.every(x => x.done);
    for (let i = 0; i < 2 && !teamPhase; i++) {
      const c = this.c[i], P = S.p[i], [x, y] = this.cellXY(c.col, c.row);
      if (solo(this, i) || (i === 1 && this.mode.arcade)) continue;
      if (P.done[0] >= 0) for (const pk of c.picks) { const [px, py] = this.cellXY(pk.col, pk.row); m.sprite(ctx, P.done[0], P.done[1], px + P.doneOff[0], py + P.doneOff[1], { sx: P.doneScale[0], sy: P.doneScale[1] }); }
      if (!c.done && P.act >= 0) m.anim(ctx, 'cur' + i, P.act, x, y, { sx: P.actScale[0], sy: P.actScale[1] });
    }
    if (teamPhase) this.drawTeamMenu(ctx);
    m.drawBG(ctx, m.selectBG, 1);
    if (this.stg) this.drawStage(ctx);
    if (!this.stg && !teamPhase) m.font(ctx, [2, 0, 0], (document.body.classList.contains('touch') ? 'TAP TWICE = PICK   A B C X Y Z = COLOR   BACK = BACK' : 'A B C X Y Z = COLOR 1-6   (HOLD START: 7-12)   ESC = BACK'), m.W / 2, m.H - 20);
    if (this.mode && this.mode.coop && !this.c[0].done && !teamPhase) this.sayMid(ctx, this.menu.act, 'PLAYER ' + (this.c[0].picks.length + 1), 52, 0.6);
    if (this.mode && !this.mode.both && !this.mode.arcade) { const msg = this.c[0].done ? (this.mode.watch ? 'PLAYER 2 (CPU)' : 'PLAYER 2 (DUMMY)') : this.mode.watch ? 'PLAYER 1 (CPU)' : 'PLAYER 1'; m.font(ctx, S.title.font, msg, m.W / 2, S.pos[1] - 12); }
  }
}
// in training mode the dummy's cursor stays hidden until player 1 has chosen
function solo(fe, i) { return !fe.mode.both && i === 1 && !fe.c[0].done; }
