// The REPLAYS screen of the title menu: watch or keep the last fight, and watch or delete the saved ones.
import { saved, keep, remove, label, when } from './replay.js';

export class ReplayScreen {
  constructor(fe) { this.fe = fe; this.last = null; }
  enter(then) { this.then = then; this.sel = 0; this.open = null; this.note = ''; this.t = 0; }
  rows() {
    if (this.open) { const r = this.open; return [['WATCH', () => this.fe.replay(r)], ['DELETE', () => { remove(r.at); this.back(); }], ['BACK', () => this.back()]]; }
    const out = [], last = this.last && this.last.len > 60 ? this.last : null;
    if (last) {
      out.push(['WATCH LAST FIGHT', () => this.fe.replay(last)]);
      out.push(['SAVE LAST FIGHT', () => { this.note = keep(last) ? 'SAVED' : 'NO ROOM TO SAVE IN THIS BROWSER'; }]);
    }
    for (const r of saved()) out.push([when(r) + '   ' + label(r), () => { this.open = r; this.sel = 0; this.note = ''; }]);
    out.push(['BACK', () => this.leave()]);
    return out;
  }
  back() { this.open = null; this.sel = 0; }
  leave() { const then = this.then; if (!then) return; this.then = null; then(); }
  act(i) { const row = this.rows()[i]; if (!row) return; this.fe.snd(this.fe.menu.done); row[1](); }
  // e: newly pressed buttons (U1 D2, anything 16 and up is an attack or Start)
  tick(e, esc) {
    this.t++;
    const n = this.rows().length; this.sel = Math.min(this.sel, n - 1);
    if (esc) { if (this.open) this.back(); else this.leave(); return; }
    if (e & 1) { this.sel = (this.sel + n - 1) % n; this.fe.snd(this.fe.menu.move); }
    else if (e & 2) { this.sel = (this.sel + 1) % n; this.fe.snd(this.fe.menu.move); }
    else if (e & ~15 && this.t > 20) this.act(this.sel);
  }
  top() { return Math.max(0, Math.min(this.sel - 4, this.rows().length - 9)); }
  // x, y in 640x480 terms
  tap(x, y) { const i = Math.floor((y - 133) / 32); if (i >= 0 && i < 9 && this.t > 20) { const at = this.top() + i; if (at < this.rows().length) { this.sel = at; this.act(at); } } }
  draw(ctx) {
    const fe = this.fe, m = fe.m, k = m.W / 640, rows = this.rows(), top = this.top();
    m.drawBG(ctx, m.victoryBG, 0);
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(0, 0, m.W, m.H);
    const text = (s, y, size, colour) => {
      ctx.font = 'bold ' + Math.round(size * k) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = size * k / 6; ctx.strokeStyle = '#000'; ctx.fillStyle = colour;
      ctx.strokeText(s, 320 * k, y * k, 600 * k); ctx.fillText(s, 320 * k, y * k, 600 * k);
    };
    fe.sayMid(ctx, fe.menu.act, 'REPLAYS', 70, 1.2);
    if (this.open) text(label(this.open), 110, 17, '#bbb');
    rows.slice(top, top + 9).forEach(([s], i) => text(s, 155 + i * 32, 19, top + i === this.sel ? '#ffd21f' : '#fff'));
    if (top > 0) text('▲', 128, 14, '#bbb');
    if (top + 9 < rows.length) text('▼', 443, 14, '#bbb');
    text(this.note || (rows.length <= 1 ? 'PLAY A FIGHT, THEN COME BACK HERE' : 'UP / DOWN    ATTACK: CHOOSE    ESC: BACK'), 458, 14, this.note ? '#ffd21f' : '#999');
    ctx.restore();
  }
}
