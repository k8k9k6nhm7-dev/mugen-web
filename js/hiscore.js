// The high-score table (Ikemen GO's hiscore screen): a top five per mode, three initials when you make it, and a
// HIGH SCORES entry on the title menu to look them over. Ranked as Ikemen does: by score, survival by wins, time attack by time.
import { clock } from './timeattack.js';

const KEY = 'mugenweb.hiscore.v1', SIZE = 5, LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';
const TITLES = { arcade: 'ARCADE', coop: 'CO-OP', bossrush: 'BOSS RUSH', survival: 'SURVIVAL', timeattack: 'TIME ATTACK' };

let memory = {};
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return memory; } };
const save = all => { memory = all; try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage blocked */ } };
// time attack keeps one table per ladder length, so short runs don't beat long ones
export const tableKey = run => (run.mode === 'timeattack' ? 'timeattack:' + run.fights : run.mode);
const value = (key, e) => (key.startsWith('timeattack') ? -e.ticks : key === 'survival' ? e.wins * 1e9 + e.score : e.score);
export const table = key => load()[key] || [];
// where the run would go (0 = top), or -1 when it doesn't make the table
export function placeOf(run) {
  const key = tableKey(run), list = table(key);
  if (key === 'survival' ? run.wins < 1 : key.startsWith('timeattack') ? !run.cleared : run.score <= 0) return -1;
  let i = 0; while (i < list.length && value(key, list[i]) >= value(key, run)) i++;
  return i < SIZE ? i : -1;
}
export function insert(run, name) {
  const at = placeOf(run); if (at < 0) return -1;
  const all = load(), key = tableKey(run), list = (all[key] || []).slice();
  list.splice(at, 0, { name, score: run.score, wins: run.wins, ticks: run.ticks, who: run.who });
  all[key] = list.slice(0, SIZE); save(all);
  return at;
}
export const tableKeys = () => {
  const all = load(), times = Object.keys(all).filter(k => k.startsWith('timeattack:')).sort();
  return ['arcade', 'coop', 'bossrush', 'survival', ...(times.length ? times : ['timeattack:0'])];
};

// the two screens, driven by the front end: enter(run, then) after a run, browse(then) from the title
export class HiscoreScreen {
  constructor(fe) { this.fe = fe; this.last = 'AAA'; }
  enter(run, then) { this.run = run; this.then = then; this.typing = true; this.name = [...this.last]; this.pos = 0; this.t = 0; this.key = tableKey(run); this.mark = -1; }
  browse(then) { this.hold = 0; this.run = null; this.then = then; this.typing = false; this.page = 0; this.key = tableKeys()[0]; this.t = 0; this.mark = -1; }
  spin(d) { const n = LETTERS.length; this.name[this.pos] = LETTERS[(LETTERS.indexOf(this.name[this.pos]) + d + n) % n]; this.fe.snd(this.fe.menu.move); }
  next() {
    this.fe.snd(this.fe.menu.done);
    if (++this.pos < 3) return;
    this.last = this.name.join(''); this.mark = insert(this.run, this.last); this.typing = false; this.t = 0;
  }
  turn(d) { const keys = tableKeys(); this.page = (this.page + d + keys.length) % keys.length; this.key = keys[this.page]; this.fe.snd(this.fe.menu.move); }
  leave() { const then = this.then; if (!then) return; this.then = null; this.fe.snd(this.fe.menu.done); then(); }
  // e: newly pressed buttons (U1 D2 B4 F8, anything 16 and up is an attack or Start)
  tick(e, esc) {
    this.t++;
    if (this.typing) {
      if (e & 1) this.spin(1); else if (e & 2) this.spin(-1);
      else if (e & 4) this.pos = Math.max(0, this.pos - 1);
      else if (e & 8) this.pos = Math.min(2, this.pos + 1);
      else if (e & ~15 && this.t > 20) this.next();
      if (esc && this.typing) { this.pos = 2; this.next(); }
      return;
    }
    if (!this.run) { if (e & 4) this.turn(-1); else if (e & 8) this.turn(1); }
    if ((e & ~15 && this.t > 20) || esc || (this.run && this.t > 600) || (this.hold && this.t >= this.hold)) this.leave();
  }
  // x, y in 640x480 terms
  tap(x, y) {
    if (this.typing) {
      if (y > 370) { this.next(); return; }
      const i = Math.floor((x - 200) / 80); if (i < 0 || i > 2) return;
      this.pos = i; this.spin(y < 250 ? 1 : -1); return;
    }
    if (!this.run && (x < 160 || x > 480)) { this.turn(x < 160 ? -1 : 1); return; }
    if (this.t > 20) this.leave();
  }
  draw(ctx) {
    const fe = this.fe, m = fe.m, k = m.W / 640, big = fe.menu.act, font = fe.menu.font;
    m.drawBG(ctx, m.victoryBG, 0);
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(0, 0, m.W, m.H);
    const text = (s, x, y, size, colour = '#fff', align = 'center') => {
      ctx.font = 'bold ' + Math.round(size * k) + 'px sans-serif'; ctx.textAlign = align; ctx.lineJoin = 'round'; ctx.lineWidth = size * k / 6; ctx.strokeStyle = '#000'; ctx.fillStyle = colour;
      ctx.strokeText(s, x * k, y * k); ctx.fillText(s, x * k, y * k);
    };
    const kind = this.key.split(':')[0];
    fe.sayMid(ctx, big, this.typing ? 'NEW RECORD' : 'HIGH SCORES', 70, 1.2);
    fe.sayMid(ctx, font, TITLES[kind] + (kind === 'timeattack' && +this.key.split(':')[1] ? ' ' + this.key.split(':')[1] + ' FIGHTS' : ''), 110, 0.75);
    const shown = e => (kind === 'timeattack' ? clock(e.ticks) : kind === 'survival' ? e.wins + ' WINS' : String(e.score).padStart(6, '0'));
    if (this.typing) {
      text(shown(this.run), 320, 165, 30, '#ffd21f');
      this.name.forEach((c, i) => {
        const x = 240 + i * 80, on = i === this.pos;
        if (on) { text('▲', x, 215, 24, '#ffd21f'); text('▼', x, 335, 24, '#ffd21f'); }
        text(c === ' ' ? '_' : c, x, 295, 64, on ? '#ffd21f' : '#fff');
      });
      text('UP / DOWN: LETTER    ATTACK: NEXT', 320, 400, 17);
      text('ENTER YOUR INITIALS', 320, 432, 15, '#bbb');
    } else {
      const list = table(this.key);
      for (let i = 0; i < SIZE; i++) {
        const e = list[i], y = 175 + i * 52, c = i === this.mark && this.t % 30 < 20 ? '#ffd21f' : '#fff';
        text(String(i + 1), 70, y, 24, c);
        text(e ? e.name : '---', 140, y, 26, c, 'left');
        text(e ? shown(e) : '---', 390, y, 26, c, 'right');
        if (e) { let who = e.who || ''; if (who.length > 24) who = who.slice(0, 23) + '…'; text(who, 410, y, 14, c, 'left'); }
      }
      if (!this.run) text('◀ / ▶ : OTHER MODES    ATTACK: BACK', 320, 450, 15, '#bbb');
    }
    ctx.restore();
  }
}
