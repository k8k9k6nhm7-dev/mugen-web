// Combo counter drawn from a [Combo] section: the screenpack's own lifebar definition when a screenpack is loaded
// (font, position, slide-in, shake, wording), else the loaded lifebar's. It is enlarged if the pack's size would be
// too small to read and always kept inside the screen.
import { nums } from './motif.js';

export function parseCombo(map, lcW, fonts) {
  if (!map.size) return null;
  const teams = [0, 1].map(i => {
    const p = 'team' + (i + 1) + '.', get = k => map.get(p + k) ?? map.get(k);
    const n = (k, d) => { const v = nums(get(k)); return v.length ? v : d; };
    const font = k => { const v = nums(get(k)); return v.length && v[0] >= 0 && fonts.has(v[0]) ? { no: v[0], bank: v[1] || 0 } : null; };
    // older lifebars give one "pos": the right side mirrors it
    const pos = map.has(p + 'pos') || i === 0 ? n('pos', [10, 80]) : [lcW - n('pos', [10, 80])[0], n('pos', [10, 80])[1]];
    return {
      pos, startx: map.has(p + 'start.x') || i === 0 ? n('start.x', [-40])[0] : lcW + 40,
      counter: font('counter.font'), shake: n('counter.shake', [0])[0] !== 0, counterScale: n('counter.scale', [1, 1])[0],
      text: font('text.font'), words: String(get('text.text') || '%i').replace(/^"|"$/g, ''), textOff: n('text.offset', [0, 0]), textScale: n('text.scale', [1, 1])[0],
      display: n('displaytime', [90])[0],
    };
  });
  return teams.some(t => t.text || t.counter) ? { lcW, fonts, teams } : null;
}

export class ComboCounter {
  constructor() { this.side = [0, 1].map(() => ({ n: 0, live: false, idle: 0, age: 0, pop: 0 })); }
  tick(g, style) {
    const cmb = [0, 0];
    for (const p of g.players) { const q = g.enemyOf(p); if (q && q.comboCount >= 2 && q.lastAttacker && q.lastAttacker.side === p.side) cmb[p.side] = Math.max(cmb[p.side], q.comboCount); }
    this.side.forEach((s, i) => {
      if (s.pop > 0) s.pop--;
      if (cmb[i]) { if (!s.n) s.age = 0; if (cmb[i] !== s.n) s.pop = 8; s.n = cmb[i]; s.live = true; s.idle = 0; s.age++; }
      else if (s.n) { s.live = false; s.age++; if (++s.idle > (style ? style.teams[i].display : 90)) s.n = 0; }
    });
  }
  draw(ctx, style, screenW) {
    if (!style) return;
    const base = screenW / style.lcW;
    this.side.forEach((s, i) => {
      if (!s.n) return;
      const t = style.teams[i], fade = s.live ? 1 : Math.max(0, Math.min(1, (t.display - s.idle) / 20));
      const words = t.words.replace(/%i/g, String(s.n)), tf = t.text && style.fonts.get(t.text.no), cf = t.counter && style.fonts.get(t.counter.no);
      if (fade <= 0 || (!tf && !cf)) return;
      const h = f => (f && f.size && f.size[1]) || 0;
      const k = base * Math.max(1, 22 / (Math.max(h(tf) * t.textScale, h(cf) * t.counterScale) * base || 22));   // at least 22 px tall on a 320-wide screen
      const pop = t.shake ? 1 + s.pop * 0.06 : 1;
      const cs = k * t.counterScale * pop, ts = k * t.textScale * (cf ? 1 : pop);
      const num = cf ? String(s.n) : '', label = tf ? (cf ? words.replace(String(s.n), '').trim() || words : words) : '';
      const cw = cf ? cf.width(num, cs) : 0, gap = cf && tf ? (t.textOff[0] || 4) * k : 0, total = cw + gap + (tf ? tf.width(label, ts) : 0);
      const slide = Math.max(0, 1 - s.age / 8) * (t.startx - t.pos[0]) * base;
      let x = (i === 0 ? t.pos[0] * base : t.pos[0] * base - total) + slide;
      if (s.age >= 8 || !s.live) x = Math.max(4, Math.min(screenW - 4 - total, x));
      const y = Math.max(72, Math.min(150, t.pos[1] * base));
      ctx.save(); ctx.globalAlpha = fade;
      if (cf) cf.draw(ctx, num, x, y, t.counter.bank, 1, cs, cs);
      if (tf && label) tf.draw(ctx, label, x + cw + gap, y + (t.textOff[1] || 0) * k, t.text.bank, 1, ts, ts);
      ctx.restore();
    });
  }
}
